import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { OfficeTrace } from './office-diagnostics.js'
import { officeDocument, pdfDocument } from './parse.js'
import type { Operation, Query } from './query.js'
import { readDocument, type Grant, type Job } from './reader.js'

async function desktop(route: string, body: object, signal: AbortSignal) {
  const { FTCS_TASK_URL, FTCS_DOCUMENT_KEY } = process.env
  if (!FTCS_TASK_URL || !FTCS_DOCUMENT_KEY) throw new Error('请在 FTCS 桌面会话中使用文档工具。')
  const response = await fetch(FTCS_TASK_URL + route, {
    method: 'POST', signal, headers: { authorization: `Bearer ${FTCS_DOCUMENT_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const value = await response.json() as Grant & { message?: string }
  if (!response.ok) throw new Error(value.message || '文档授权已过期，请重新选择。')
  return value
}

function call(name: Operation) {
  return async ({ _ticket, ...args }: Query & { _ticket?: string }, extra: { signal: AbortSignal }) => {
    const signal = AbortSignal.any([extra.signal, AbortSignal.timeout(75000)])
    const trace = new OfficeTrace()
    try {
      if (!_ticket) throw new Error('缺少桌面会话授权，请重启 FTCS 后重试。')
      const identity = { name, file_path: args.file_path }
      const grant = await desktop('/document_open', { ...identity, _ticket }, signal)
      const { result, hasText, image, hasImage } = await readDocument(grant, name, args, signal, trace)
      trace.stage = 'finish'
      await desktop('/document_finish', { ...identity, _ticket: grant.receipt, hasText, hasImage }, signal)
      return { content: [
        { type: 'text' as const, text: JSON.stringify(result) },
        ...(image ? [{ type: 'image' as const, mimeType: 'image/png', data: image }] : []),
      ] }
    } catch (e) {
      const diagnostic = trace.failure(name, args.file_path, e, signal.aborted)
      const message = signal.aborted ? '读取已取消或超时，请缩小范围或拆分文件。' :
        e instanceof Error && !('code' in e) ? e.message : diagnostic?.fallback ?? '无法读取原件，请检查文件权限或重新选择。'
      if (diagnostic) console.error(diagnostic.line)
      const text = diagnostic ? message + '\n' + diagnostic.line : message
      return { isError: true, content: [{ type: 'text' as const, text }] }
    }
  }
}

async function start() {
  const server = new McpServer({ name: 'document-reader', version: '0.1.0' })
  const base = {
    file_path: z.string().min(1).max(4096).describe('工作区原件路径或本会话用户选择的附件绝对路径。仅支持 PDF、DOCX、XLSX、PPTX。旧版 Office 请用户先另存为对应新版格式。'),
    cursor: z.string().max(4096).optional().describe('续读只需用同一工具传原 file_path 和上次的 next_cursor，自动恢复范围、工作表与搜索词。'),
    _ticket: z.string().optional().describe('桌面自动注入，请省略'),
  }
  const fields = {
    ...base,
    start: z.number().int().positive().optional().describe('起始位置（含），从 1 开始。PDF 页、Word 内容块、PPT 幻灯片或 Excel 行'),
    end: z.number().int().positive().optional().describe('结束位置（含），默认到末尾'),
    sheet: z.string().min(1).max(128).optional().describe('Excel 工作表原名'),
    range: z.string().min(1).max(32).optional().describe('Excel 区域，如 A1 或 A1:F20，需指定 sheet，不能与 start/end 同用'),
  }
  server.tool('document_info', '查看原件结构、定位单位和总数。PDF 返回页数，Word 返回标题和表格，PPT 返回幻灯片摘要，Excel 返回工作表及末行。', base, call('document_info'))
  server.tool('document_search', '在原件的可提取文字中搜索字面词，返回位置、上下文及无法搜索的部分。继续到 next_cursor 为空才完成当前范围。', {
    ...fields, query: z.string().trim().min(1).max(256).optional().describe('首次搜索必填，续读可省略。型号、术语或短句，不区分大小写'),
  }, call('document_search'))
  server.tool('document_read', '读取 PDF、DOCX、PPTX 或 XLSX 的文字与表格。可指定范围，长结果使用 next_cursor 续读。Excel 空单元格省略，保留原坐标。', fields, call('document_read'))
  server.tool('document_render', '查看图表、嵌图、扫描件或核对版面。每次一页，Excel 用 sheet 和 range。默认返回 PNG，纯文字模型自动改用本机 OCR。OCR 可能误识别，请核实关键字段。', {
    file_path: base.file_path, _ticket: base._ticket,
    page: z.number().int().min(1).max(100000).optional().describe('PDF 文件页、PPT 幻灯片或 Word 模拟分页，默认第 1 页。Excel 请省略'),
    sheet: fields.sheet, range: fields.range,
    size: z.enum(['thumbnail', 'normal']).optional().describe('缩略预览或正常尺寸，OCR 建议使用正常尺寸'),
    mode: z.enum(['image', 'ocr', 'both']).optional().describe('页面图片、本地文字识别或两者。默认 image'),
    language: z.enum(['chi_sim+eng', 'chi_sim', 'eng']).optional().describe('OCR 语言，默认简体中文和英文'),
    crop: z.object({
      x: z.number().min(0).lt(100), y: z.number().min(0).lt(100),
      width: z.number().min(1).max(100), height: z.number().min(1).max(100),
    }).optional().describe('局部区域，左上角 x、y 和宽高均为页面百分比 0–100'),
  }, call('document_render'))
  await server.connect(new StdioServerTransport())
}

if (isMainThread) {
  await start()
} else {
  const job = workerData as Job
  try {
    const doc = job.format === 'render'
      ? await (await import('./render.js')).render(job)
      : job.format === 'pdf'
        ? pdfDocument(job.bytes, job.start, job.end, job.info)
        : officeDocument(job.format, job.json)
    parentPort!.postMessage({ doc })
  } catch (error) {
    parentPort!.postMessage({ error: job.format === 'render'
      ? (error instanceof Error && /[一-龥]/.test(error.message) ? error.message : '页面渲染或 OCR 失败，请检查文件和范围。')
      : job.format === 'pdf'
        ? 'PDF 无法解析，请检查是否加密或损坏，或用 document_render 查看指定页。'
        : 'OfficeCLI 未返回有效结构，请检查格式并更新 OfficeCLI。' })
  }
}
