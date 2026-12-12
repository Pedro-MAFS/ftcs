import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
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
    try {
      if (!_ticket) throw new Error('缺少桌面会话授权，请重启 FTCS 后重试。')
      const identity = { name, file_path: args.file_path }
      const grant = await desktop('/document_open', { ...identity, _ticket }, signal)
      const { result, hasText } = await readDocument(grant, name, args, signal)
      await desktop('/document_finish', { ...identity, _ticket: grant.receipt, hasText }, signal)
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
    } catch (e) {
      const message = signal.aborted ? '读取已取消或超时，请缩小范围或拆分文件。' :
        e instanceof Error && !('code' in e) ? e.message : '无法读取原件，请检查文件权限或重新选择。'
      return { isError: true, content: [{ type: 'text' as const, text: message }] }
    }
  }
}

async function start() {
  const server = new McpServer({ name: 'document-reader', version: '0.1.0' })
  const base = {
    file_path: z.string().min(1).max(4096).describe('工作区原件路径或本会话用户选择的附件绝对路径'),
    cursor: z.string().max(80).optional().describe('续查时传上次的 next_cursor，其他参数保持不变'),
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
    ...fields, query: z.string().trim().min(1).max(256).describe('型号、术语或短句，不区分大小写'),
  }, call('document_search'))
  server.tool('document_read', '读取 PDF、DOCX、PPTX 或 XLSX 的文字与表格。可指定范围，长结果使用 next_cursor 续读。Excel 空单元格省略，保留原坐标。', fields, call('document_read'))
  await server.connect(new StdioServerTransport())
}

if (isMainThread) {
  await start()
} else {
  const job = workerData as Job
  try {
    const doc = job.format === 'pdf'
      ? pdfDocument(job.bytes, job.start, job.end, job.info)
      : officeDocument(job.format, job.json)
    parentPort!.postMessage({ doc })
  } catch {
    parentPort!.postMessage({ error: job.format === 'pdf'
      ? 'PDF 无法解析，请检查是否加密或损坏。'
      : 'OfficeCLI 未返回有效结构，请检查格式并更新 OfficeCLI。' })
  }
}
