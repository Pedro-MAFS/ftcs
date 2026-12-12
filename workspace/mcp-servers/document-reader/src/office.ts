import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import type { Format } from './parse.js'
import { coordinate, type Query } from './query.js'

type Office = Exclude<Format, 'pdf'>
const exec = promisify(execFile)
const MB = 1024 * 1024

export function converterPath() {
  const configured = process.env.FTCS_LIBREOFFICE_PATH
  const defaults = process.platform === 'win32'
    ? [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
        .flatMap(base => base ? ['soffice.com', 'soffice.exe'].map(name => path.join(base, 'LibreOffice', 'program', name)) : [])
    : process.platform === 'darwin'
      ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
      : ['/usr/bin/libreoffice', '/usr/bin/soffice']
  return (configured ? [configured] : defaults).find(file => path.isAbsolute(file) && existsSync(file))
}

async function temporary<T>(run: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ftcs-reader-'))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

// Do not reuse a running LibreOffice or the user's trusted macro settings.
const settings = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting">
  <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
  <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
</item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update">
  <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
</item>
</oor:items>`

export function convertLegacy(bytes: Buffer, format: Office, exe: string, signal: AbortSignal) {
  return temporary(async dir => {
    const profile = path.join(dir, 'profile')
    const source = path.join(dir, 'input.' + format.slice(0, -1))
    const output = path.join(dir, 'input.' + format)
    // OfficeCLI 1.0.144 rejects the newer Word table alignment "start".
    // LibreOffice's Word 2007 filter emits the compatible "left" / "right".
    const filter = format === 'docx' ? 'docx:MS Word 2007 XML' : format
    await mkdir(path.join(profile, 'user'), { recursive: true })
    await writeFile(path.join(profile, 'user/registrymodifications.xcu'), settings, 'utf8')
    await writeFile(source, bytes, { mode: 0o600, signal })
    try {
      await exec(exe, ['-env:UserInstallation=' + pathToFileURL(profile).href, '--headless', '--nologo', '--nodefault',
        '--norestore', '--convert-to', filter, '--outdir', dir, source], { signal, windowsHide: true, cwd: dir })
      if ((await stat(output)).size > 100 * MB) throw new Error()
      return await readFile(output, { signal })
    } catch {
      signal.throwIfAborted()
      throw new Error('旧版 Office 转换失败，请检查文件格式、加密状态和大小，或另存为新版格式。')
    }
  })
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

async function officeRun(format: Office, bytes: Buffer, exe: string, signal: AbortSignal, screenshot?: Query) {
  const selection = screenshot && screenshotArgs(format, screenshot)
  if (screenshot) checkRelationships(bytes)
  return temporary(async dir => {
    const file = path.join(dir, 'input.' + format)
    const out = path.join(dir, 'view.png')
    await writeFile(file, bytes, { mode: 0o600, signal })
    const command = selection
      ? ['view', file, 'screenshot', '--render', 'html', ...selection, '--out', out, '--json']
      : ['get', file, format === 'docx' ? '/body' : '/', '--depth', '3', '--json']
    try {
      const { stdout } = await exec(exe, command, { signal, windowsHide: true, maxBuffer: 48 * MB, encoding: 'utf8' })
      if (!selection) return { json: stdout }
      if ((await stat(out)).size > 24 * MB) throw new Error()
      return { png: await readFile(out, { signal }) }
    } catch (error) {
      signal.throwIfAborted()
      const { code, stdout, stderr } = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
      if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('Office 结构超过 48 MB，请拆分文档。')
      if (code === 'ENOENT' && !existsSync(exe)) throw new Error('找不到 OfficeCLI，请在环境设置中重新安装。')
      if (selection) {
        if (/out of range|sheet not found/i.test(String(stdout) + stderr))
          throw new Error('页码越界或工作表不存在，请用 document_info 确认。')
        throw new Error('Office 截图失败，请检查页码、工作表和区域，确认 OfficeCLI 及 Chrome 或 Edge 可用。可以用 document_read 读取文字或导出 PDF 后重试。')
      }
      if (/not a valid enumeration value/i.test(String(stdout) + stderr))
        throw new Error('OfficeCLI 无法解析此文档的排版属性，请用 document_render 核对相关页面。')
      throw new Error('Office 读取失败，请检查文件是否加密、损坏或格式不正确。')
    }
  })
}

export async function officeJob(format: Office, bytes: Buffer, exe: string, signal: AbortSignal) {
  const { json } = await officeRun(format, bytes, exe, signal)
  return { format, json: json! }
}

export async function officeScreenshot(format: Office, bytes: Buffer, exe: string, args: Query, signal: AbortSignal) {
  const { png } = await officeRun(format, bytes, exe, signal, args)
  return png!
}
