import fs from 'node:fs'
import path from 'node:path'
import type { ChatReference } from './chat-references'
import type { TaskRecord } from '../tasks/lifecycle'

export const isDocument = (file: string) => /\.(pdf|docx|xlsx|pptx)$/i.test(file)
const same = (a: string, b: string) => path.relative(a, b) === ''

/** Only the desktop can convert a model path to an authorized original. */
export function documentAccess(root: string, input: unknown, task: TaskRecord | undefined, refs: ChatReference[]) {
  if (typeof input !== 'string' || input.includes('\0') || !isDocument(input)) {
    const ext = typeof input === 'string' ? path.extname(input).toLowerCase() : ''
    if (['.doc', '.xls', '.ppt'].includes(ext))
      throw new Error(`不支持旧版 ${ext} 文件，请先另存为 ${ext}x 后重新选择。`)
    throw new Error('请指定 PDF、DOCX、XLSX 或 PPTX 原件。')
  }
  if (task && (task.state !== 'running' || task.task_type !== 'extract-product-profile' || !task.scope.product_id))
    throw new Error('当前任务不能读取文档。')

  const target = path.resolve(root, input)
  const local = !task && refs.find(ref => ref.kind === 'local' && same(ref.workspaceRoot, root) && same(ref.path, target))
  const rel = path.relative(root, target)
  const parts = rel.split(path.sep)
  const inLibrary = parts[0] === 'data' && parts[1] === 'library' && parts[2] === 'files'
  const snapshot = parts[0] === 'data' && parts[1] === 'products' && parts[3] === 'inputs'
  if (task ? !snapshot || parts[2] !== task.scope.product_id : !local && !inLibrary && !snapshot)
    throw new Error('文档超出当前资料范围。请在聊天中选择具体附件，画像任务请使用当前产品的 inputs 原件。')

  try {
    const file = fs.realpathSync(target)
    // Reject redirection through a linked parent, even within the workspace.
    const expected = local ? local.realPath : path.resolve(fs.realpathSync(root), rel)
    if (!same(file, expected) || path.extname(file).toLowerCase() !== path.extname(target).toLowerCase())
      throw new Error()
    const stat = fs.statSync(file, { bigint: true })
    if (!stat.isFile()) throw new Error()
    return { file, stamp: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'), temporary: !!local }
  } catch {
    throw new Error('原件缺失、路径已变化或不可访问，请重新选择资料。')
  }
}
