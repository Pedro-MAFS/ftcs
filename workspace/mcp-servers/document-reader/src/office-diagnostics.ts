import { constants } from 'node:os'
import path from 'node:path'
import type { Operation } from './query.js'

const stages = {
  authorize: '文档授权失败，请重新选择。',
  queue: '文档等待读取失败。',
  cli_check: '无法访问 OfficeCLI，请在环境设置中检查安装。',
  original: '无法读取原件，请检查文件权限或重新选择。',
  validate: '无法校验 Office 文档或读取范围。',
  temp_create: '无法创建 Office 临时目录，请检查临时目录权限和磁盘空间。',
  temp_write: '无法写入 Office 临时副本，请检查临时目录权限和磁盘空间。',
  cli_get: 'OfficeCLI 读取失败。',
  cli_screenshot: 'OfficeCLI 截图失败。',
  screenshot_read: '无法读取 OfficeCLI 生成的截图。',
  temp_cleanup: '无法清理 Office 临时副本，请检查文件占用和临时目录权限。',
  parse: 'Office 文档解析失败。',
  render: 'Office 截图处理失败。',
  query: 'Office 文档查询失败。',
  finish: '文档读取后的授权复核失败。',
}

// Never forward the command, paths, error.message or process output. Even
// syscall can contain the executable path (e.g. "spawn C:\\Users\\...").
function details(error: unknown) {
  const { code, errno, syscall, signal, stdout, stderr } = (error ?? {}) as {
    code?: string | number; errno?: number; syscall?: string; signal?: string; stdout?: string; stderr?: string
  }
  const fields: string[] = []
  if (typeof code === 'number') fields.push('exit=' + code)
  if (typeof code === 'string' && (Object.hasOwn(constants.errno, code) ||
    ['ERR_CHILD_PROCESS_STDIO_MAXBUFFER', 'ABORT_ERR', 'UNKNOWN'].includes(code))) fields.push('code=' + code)
  if (typeof errno === 'number') fields.push('errno=' + errno)
  if (signal && Object.hasOwn(constants.signals, signal)) fields.push('signal=' + signal)
  const op = syscall?.split(' ', 1)[0]
  if (op && /^(open|read|write|stat|fstat|close|mkdtemp|mkdir|unlink|rmdir|scandir|lstat|spawn|chmod)$/.test(op))
    fields.push('syscall=' + op)
  if (stdout || stderr) {
    const output = (stderr ?? '').slice(0, 8192) + '\n' + (stdout ?? '').slice(0, 8192)
    if (/used by another process|sharing violation|另一个进程|其他进程正在使用/i.test(output)) fields.push('reason=file_locked')
    else if (/access .{0,512}denied|unauthorizedaccess|permission denied|拒绝访问/i.test(output)) fields.push('reason=access_denied')
    else if (/encrypted|password.protected|已加密/i.test(output)) fields.push('reason=encrypted')
    else if (/not a valid enumeration value/i.test(output)) fields.push('reason=invalid_enum')
    else if (/out of range|sheet not found/i.test(output)) fields.push('reason=invalid_range')
  }
  return fields.join(' ')
}

// One instance per tool call, including time spent in the read queue.
export class OfficeTrace {
  stage: keyof typeof stages = 'authorize'
  private readonly started = performance.now()
  private cleanup?: string

  cleanupFailed(error: unknown) {
    this.cleanup = details(error) || 'failed'
  }

  failure(name: Operation, file: string, error: unknown, aborted: boolean) {
    const format = path.extname(file).slice(1).toLowerCase()
    if (!['docx', 'xlsx', 'pptx'].includes(format)) return
    const cause = error instanceof Error ? error.cause ?? error : error
    const line = [
      '[FTCS Office]', 'tool=' + name, 'format=' + format, 'stage=' + this.stage,
      aborted && 'aborted=true', details(cause), this.cleanup && 'cleanup=(' + this.cleanup + ')',
      'platform=' + process.platform + '-' + process.arch, 'node=' + process.versions.node,
      'elapsed_ms=' + Math.round(performance.now() - this.started),
    ].filter(Boolean).join(' ')
    return { fallback: stages[this.stage], line }
  }
}
