import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'

// OpenCode 1.18 uses ripgrep from PATH or downloads it to its XDG cache.
function ripgrep() {
  const name = process.platform === 'win32' ? 'rg.exe' : 'rg'
  return Bun.which(name) || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'opencode', 'bin', name)
}

export async function searchSuggestionFiles(tool, args, scope) {
  const directory = (await stat(scope.path)).isDirectory()
  if (!directory && tool === 'glob') throw new Error('glob 的起点必须是目录')
  const cwd = directory ? scope.path : path.dirname(scope.path)
  const glob = tool === 'glob' ? args.pattern : args.include
  const flags = ['--no-config', '--no-follow', '--hidden', '--no-messages', '--color=never']
  // A later positive glob re-opens the active account directory. Keep the
  // user's file selection independent from that directory traversal rule.
  if (!glob || glob.startsWith('!')) flags.push('--glob=**/*')
  if (glob) flags.push('--glob=' + glob)
  for (const group of [scope.accounts, scope.seo].filter(Boolean)) {
    // Keep both account rules in the same ripgrep glob group so their order
    // applies. The managed directory can vary in case, but the ID must match.
    const dir = group.directory.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`)
    const prefix = dir ? '/' + dir + '/' : '/'
    flags.push('--glob=!' + prefix + '*')
    if (group.active) flags.push('--glob=' + prefix + group.active)
  }
  for (const name of scope.exclude) flags.push('--iglob=!**/' + name)
  if (tool === 'glob') flags.push('--files', '--', '.')
  else flags.push('--line-number', '--with-filename', '--no-heading', '--max-columns=2000', '--max-columns-preview',
    '--', args.pattern, directory ? '.' : './' + path.basename(scope.path))

  const child = spawn(ripgrep(), flags, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let error = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { error = (error + chunk).slice(-2048) })
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  const lines = []
  let bytes = 0
  let truncated = false
  const collect = async () => {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      const text = tool === 'glob' ? path.resolve(cwd, line) : line
      bytes += Buffer.byteLength(text)
      if (lines.length >= 100 || bytes > 50 * 1024) {
        truncated = true
        child.kill()
        break
      }
      lines.push(text)
    }
  }
  const [code] = await Promise.all([exited, collect()])
  if (!truncated && code !== 0 && code !== 1) throw new Error(error.trim() || '工作区搜索失败')
  const metadata = tool === 'glob' ? { count: lines.length, truncated } : { matches: lines.length, truncated }
  if (truncated) lines.push('结果已截断，可缩小搜索范围后继续。')
  return { title: tool === 'glob' ? scope.path : args.pattern, metadata, output: lines.join('\n') || 'No files found' }
}
