import { localSearchBinding } from '../search-console/service'
import fs from 'node:fs'
import path from 'node:path'

/** Walk existing components, including dangling links, before reading or creating a file. */
export function workspacePath(root: string, ...parts: string[]): string {
  const file = path.resolve(root, ...parts)
  let relative = path.relative(root, file)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    relative = path.relative(fs.realpathSync(root), file)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('资料不属于当前工作区')
  let cursor = root
  for (const part of relative.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part)
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) throw new Error('建议任务不能访问符号链接')
  }
  return path.resolve(root, relative)
}

export function activeMailAccount(root: string): string | null {
  const file = workspacePath(root, 'data/mail/workspace.json')
  if (!fs.existsSync(file)) return null
  const { active_account_id: account } = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (account == null) return null
  if (typeof account !== 'string' || !/^[a-f0-9-]{36}$/i.test(account)) throw new Error('当前托管邮箱无效')
  return account
}

// The same basename rules cover direct reads and every recursive ripgrep call.
const credentialNames = ['.env', '.env.*', '.npmrc', '.netrc', '_netrc', '.git-credentials', '.ssh', '.git',
  '.aws', '.gnupg', 'auth.json', 'credentials.json', 'client_secret*.json', '*.pem', '*.key', '*.p12', '*.pfx',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']
const credentialPatterns = credentialNames.map(name => new RegExp('^' +
  name.split('*').map(part => part.replaceAll('.', '\\.')).join('.*') + '$', 'i'))

export interface SuggestionReadScope {
  path: string
  exclude: string[]
  seo?: { directory: string; active: string | null }
  accounts?: { directory: string; active: string | null }
}

export function checkSuggestionRead(root: string, tool: string, args: Record<string, unknown>): SuggestionReadScope {
  const searching = tool === 'glob' || tool === 'grep'
  const input = searching ? args.path ?? '.' : args.filePath
  if (typeof input !== 'string' || !input) throw new Error('请指定工作区内的路径')
  const requested = workspacePath(root, input)
  // Normalize case, drive aliases and Windows short names before checking identity.
  const realRoot = fs.realpathSync.native(root)
  const file = fs.existsSync(requested) ? fs.realpathSync.native(requested) : path.resolve(realRoot, path.relative(root, requested))
  const relative = path.relative(realRoot, file)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('资料不属于当前工作区')
  const parts = relative.split(path.sep)
  if (process.platform === 'win32' && parts.some(part => /[. ]$|:/.test(part)))
    throw new Error('请指定标准工作区路径')
  if (parts.some(part => credentialPatterns.some(pattern => pattern.test(part))))
    throw new Error('建议任务不能读取凭据文件')
  const scope: SuggestionReadScope = { path: file, exclude: credentialNames }
  const accounts = 'data/mail/accounts'
  const rel = parts.join('/').toLowerCase()
  if (rel.startsWith(accounts + '/')) {
    if (parts[3] !== activeMailAccount(root)) throw new Error('建议任务只可读取当前托管邮箱')
  } else if (rel === accounts || (searching && (!rel || accounts.startsWith(rel + '/')))) {
    // An unreadable account index excludes all mailboxes from a broad search.
    // The rest of the workspace and the index itself can still be inspected.
    let active: string | null = null
    try { active = activeMailAccount(root) } catch { /* no verified active mailbox */ }
    scope.accounts = { directory: accounts.split('/').slice(rel ? parts.length : 0).join('/'), active }
  }
  const seo = 'data/seo'
  if (rel === seo || rel.startsWith(seo + '/') || searching && (!rel || seo.startsWith(rel + '/'))) {
    let active: string | null = null
    const indexOnly = tool === 'read' && parts.length === 4 && parts[3] === 'latest.json'
    try { active = localSearchBinding(root, indexOnly)?.id ?? null } catch { /* other workflows remain available */ }
    if (rel.startsWith(seo + '/')) {
      if (parts[2] !== active) throw new Error('建议任务只可读取本轮绑定站点的搜索表现')
    } else scope.seo = { directory: seo.split('/').slice(rel ? parts.length : 0).join('/'), active }
  }
  if (searching) {
    const glob = tool === 'glob' ? args.pattern : args.include
    if (typeof glob === 'string' && (glob.split('/').includes('..') || /[\\:]/.test(glob) || glob.startsWith('/')))
      throw new Error('搜索表达式须相对于所选目录')
  }
  return scope
}
