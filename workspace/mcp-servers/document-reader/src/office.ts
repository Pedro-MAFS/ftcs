import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import type { OfficeTrace } from './office-diagnostics.js'
import type { Format } from './parse.js'
import { coordinate, type Query } from './query.js'

type Office = Exclude<Format, 'pdf'>
const exec = promisify(execFile)
const MB = 1024 * 1024

async function temporary<T>(trace: OfficeTrace, run: (dir: string) => Promise<T>) {
  trace.stage = 'temp_create'
  const dir = await mkdtemp(path.join(tmpdir(), 'ftcs-reader-'))
  const clean = () => rm(dir, { recursive: true, force: true, maxRetries: 3 })
  let result: T
  try {
    result = await run(dir)
  } catch (error) {
    // A locked temporary file must not hide the original OfficeCLI failure.
    await clean().catch(cleanup => trace.cleanupFailed(cleanup))
    throw error
  }
  trace.stage = 'temp_cleanup'
  await clean()
  return result
}

function screenshotArgs(format: Office, args: Query): string[] {
  if (format !== 'xlsx') return ['--page', String(args.page ?? 1)]
  const { sheet, range } = args
  if (!sheet || !range || args.page || /[!\x00-\x1f/\\:\[\]*?]/.test(sheet) || sheet.startsWith('-'))
    throw new Error('Excel 截图请同时提供 sheet 和 range（如 A1:F20），不要指定 page。')
  const [first, last = first, extra] = range.split(':')
  const a = coordinate(first), b = coordinate(last)
  if (extra !== undefined || b.row < a.row || b.column < a.column || b.row - a.row >= 60 || b.column - a.column >= 20)
    throw new Error('请提供不超过 60 行、20 列的矩形区域。')
  return ['--range', sheet + '!' + first.toUpperCase() + ':' + last.toUpperCase()]
}

// Do not pass linked media or external data relationships to the HTML renderer.
// Plain hyperlinks are inert when taking a screenshot.
function checkRelationships(bytes: Buffer) {
  let size = 0
  const relationships = unzipSync(bytes, { filter(entry) {
    if (!entry.name.endsWith('.rels')) return false
    size += entry.originalSize
    if (size > 4 * MB) throw new Error('Office 资源关系过大，请拆分文档。')
    return true
  } })
  for (const xml of Object.values(relationships)) {
    const text = new TextDecoder(xml[0] === 0xff ? 'utf-16le' : 'utf-8').decode(xml)
    for (const [tag] of text.matchAll(/<[^>]+>/g)) {
      if (/TargetMode\s*=\s*['"]External['"]/i.test(tag) && !/\/hyperlink['"]/i.test(tag))
        throw new Error('该文件含外部资源引用，请先将图片嵌入文档，或改用 document_read。')
    }
  }
}

async function officeRun(format: Office, bytes: Buffer, exe: string, signal: AbortSignal, trace: OfficeTrace, screenshot?: Query) {
  const selection = screenshot && screenshotArgs(format, screenshot)
  if (screenshot) checkRelationships(bytes)
  return temporary(trace, async dir => {
    const file = path.join(dir, 'input.' + format)
    const out = path.join(dir, 'view.png')
    trace.stage = 'temp_write'
    await writeFile(file, bytes, { mode: 0o600, signal })
    const command = selection
      ? ['view', file, 'screenshot', '--render', 'html', ...selection, '--out', out, '--json']
      : ['get', file, format === 'docx' ? '/body' : '/', '--depth', '3', '--json']
    trace.stage = selection ? 'cli_screenshot' : 'cli_get'
    let json: string
    try {
      // Each copy is disposable. No resident should keep it open after exec.
      const { stdout } = await exec(exe, command, {
        signal, windowsHide: true, maxBuffer: 48 * MB, encoding: 'utf8',
        env: { ...process.env, OFFICECLI_NO_AUTO_RESIDENT: '1' },
      })
      json = stdout
    } catch (error) {
      signal.throwIfAborted()
      const { code, stdout, stderr } = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
      const failure = (message: string) => new Error(message, { cause: error })
      if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw failure('Office 结构超过 48 MB，请拆分文档。')
      if (code === 'ENOENT' && !existsSync(exe)) throw failure('找不到 OfficeCLI，请在环境设置中重新安装。')
      if (code === 'EACCES' || code === 'EPERM') throw failure('无法启动 OfficeCLI，请检查程序执行权限。')
      if (selection) {
        if (/out of range|sheet not found/i.test(String(stdout) + stderr))
          throw failure('页码越界或工作表不存在，请用 document_info 确认。')
        throw failure('Office 截图失败，请检查页码、工作表和区域，确认 OfficeCLI 及 Chrome 或 Edge 可用。可以用 document_read 读取文字或导出 PDF 后重试。')
      }
      if (/not a valid enumeration value/i.test(String(stdout) + stderr))
        throw failure('OfficeCLI 无法解析此文档的排版属性，请用 document_render 核对相关页面。')
      throw failure('Office 读取失败，请检查文件是否加密、损坏或格式不正确。')
    }
    if (!selection) return { json }
    trace.stage = 'screenshot_read'
    if ((await stat(out)).size > 24 * MB) throw new Error('Office 截图超过 24 MB，请缩小截图范围。')
    return { png: await readFile(out, { signal }) }
  })
}

export async function officeJob(format: Office, bytes: Buffer, exe: string, signal: AbortSignal, trace: OfficeTrace) {
  const { json } = await officeRun(format, bytes, exe, signal, trace)
  return { format, json: json! }
}

export async function officeScreenshot(format: Office, bytes: Buffer, exe: string, args: Query, signal: AbortSignal, trace: OfficeTrace) {
  const { png } = await officeRun(format, bytes, exe, signal, trace, args)
  return png!
}
