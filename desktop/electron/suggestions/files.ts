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

function assertTreeHasNoLinks(dir: string) {
  for (const child of fs.readdirSync(dir, { withFileTypes: true })) {
    if (child.isSymbolicLink()) throw new Error('请缩小搜索范围，目录内含符号链接')
    if (child.isDirectory()) assertTreeHasNoLinks(path.join(dir, child.name))
  }
}

export function checkSuggestionRead(root: string, tool: string, args: Record<string, unknown>) {
  const searching = tool === 'glob' || tool === 'grep'
  const input = searching ? args.path : args.filePath
  if (typeof input !== 'string' || !input) throw new Error('请明确指定业务目录或文件')
  const file = workspacePath(root, input)
  const rel = path.relative(root, file).split(path.sep).join('/')
  const dirs = [
    'data/products',
    'data/exploration',
    'data/leads',
    'data/emails',
    'data/keywords',
    'data/suggestions',
  ]
  const files = ['data/mail/workspace.json', '.ftcs/site-release.json']
  if (rel.startsWith('data/mail/accounts/')) {
    const account = activeMailAccount(root)
    if (account) {
      const base = 'data/mail/accounts/' + account
      dirs.push(...['messages', 'sends', 'sync', 'copies'].map((name) => base + '/' + name))
      files.push(base + '/contacts.jsonl')
    }
  }
  const allowedDirectory = dirs.some((dir) => rel === dir || rel.startsWith(dir + '/'))
  if (!allowedDirectory && (searching || !files.includes(rel)))
    throw new Error('该路径不在建议任务的业务资料范围内')
  if (searching) {
    const glob = tool === 'glob' ? args.pattern : args.include
    if (typeof glob === 'string' && (glob.includes('..') || /[\\:]/.test(glob) || glob.startsWith('/')))
      throw new Error('搜索表达式须相对于所选业务目录')
  }
  if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) {
    if (searching) assertTreeHasNoLinks(file)
    else if (fs.readdirSync(file, { withFileTypes: true }).some((entry) => entry.isSymbolicLink()))
      throw new Error('目录内含符号链接')
  }
}
