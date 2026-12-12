import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { open, mkdtemp, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import type { Document, Format } from './parse.js'
import { queryDocument, type Operation, type Query } from './query.js'

export type Grant = {
  file: string
  stamp: string
  officeCli?: string
  temporary: boolean
  session: string
  receipt: string
}
export type Job =
  | { format: 'pdf'; bytes: Uint8Array; start?: number; end?: number; info: boolean }
  | { format: 'docx' | 'xlsx' | 'pptx'; json: string }

const MB = 1024 * 1024
const exec = promisify(execFile)
const cache = new Map<string, { doc: Document; size: number }>()
let cachedBytes = 0
let active = 0

// Keep derived data out of the workspace. Temporary files are scoped to the
// granting session. Every cache lookup follows a fresh desktop authorization.
function remember(key: string, doc: Document) {
  const size = Buffer.byteLength(JSON.stringify(doc))
  if (size > 24 * MB || cache.has(key)) return
  while (cachedBytes + size > 32 * MB || cache.size >= 16) {
    const oldest = cache.keys().next().value!
    cachedBytes -= cache.get(oldest)!.size
    cache.delete(oldest)
  }
  cache.set(key, { doc, size })
  cachedBytes += size
}

function parse(job: Job, signal: AbortSignal): Promise<Document> {
  signal.throwIfAborted()
  const worker = new Worker(new URL(import.meta.url), {
    workerData: job, resourceLimits: { maxOldGenerationSizeMb: 320 },
    transferList: job.format === 'pdf' ? [job.bytes.buffer as ArrayBuffer] : [],
  })
  return new Promise<Document>((resolve, reject) => {
    const stop = () => { reject(signal.reason); void worker.terminate() }
    signal.addEventListener('abort', stop, { once: true })
    worker.once('message', ({ doc, error }) => error ? reject(new Error(error)) : resolve(doc))
    worker.once('error', () => reject(new Error('解析进程出错或内存不足，请拆分文档。')))
    worker.once('exit', () => {
      signal.removeEventListener('abort', stop)
      reject(new Error('解析进程已退出。'))
    })
  })
}

async function officeJob(format: Exclude<Format, 'pdf'>, bytes: Buffer, exe: string, signal: AbortSignal): Promise<Job> {
  // Supply immutable bytes, not a user-controlled CLI argument or a live Office file.
  const dir = await mkdtemp(path.join(tmpdir(), 'ftcs-reader-'))
  try {
    const file = path.join(dir, 'input.' + format)
    await writeFile(file, bytes, { mode: 0o600, signal })
    const { stdout } = await exec(exe, ['get', file, format === 'docx' ? '/body' : '/', '--depth', '3', '--json'], {
      signal, windowsHide: true, encoding: 'utf8', maxBuffer: 48 * MB,
    })
    return { format, json: stdout }
  } catch (error) {
    signal.throwIfAborted()
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('Office 结构超过 48 MB，请拆分文档。')
    if (code === 'ENOENT') throw new Error('找不到 OfficeCLI，请在环境设置中重新安装。')
    throw new Error('Office 读取失败，请检查文件是否加密、损坏或格式不正确。')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function original(grant: Grant, signal: AbortSignal) {
  const handle = await open(grant.file, 'r')
  try {
    const s = await handle.stat({ bigint: true })
    if (!s.isFile() || [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') !== grant.stamp)
      throw new Error('原件已变化，请重新读取。')
    if (s.size > 100 * MB) throw new Error('文件超过 100 MB，请拆分文档。')
    return await handle.readFile({ signal })
  } finally {
    await handle.close()
  }
}

export async function readDocument(grant: Grant, name: Operation, args: Query, signal: AbortSignal) {
  if (active >= 2) throw new Error('已有两个文档正在读取，请稍后重试。')
  active++
  try {
    const format = path.extname(grant.file).slice(1).toLowerCase() as Format
    const pdf = format === 'pdf'
    if (!pdf && !grant.officeCli) throw new Error('未安装 OfficeCLI，请在 FTCS 环境设置中安装后重试。')
    const bytes = await original(grant, signal)
    const digest = createHash('sha256').update(bytes).digest('hex')
    const info = name === 'document_info'
    const parser = pdf ? 'docutext-1.2.1' : [grant.officeCli, (await stat(grant.officeCli!)).mtimeMs]
    const key = JSON.stringify([grant.temporary ? grant.session : '', digest, format, parser, pdf && [args.start, args.end, info]])
    let doc = cache.get(key)?.doc
    if (!doc) {
      const job: Job = pdf
        ? { format, bytes, start: args.start, end: args.end, info }
        : await officeJob(format, bytes, grant.officeCli!, signal)
      doc = await parse(job, signal)
      signal.throwIfAborted()
      if (!doc.blocks.some(b => b.issue === '本页解析失败')) remember(key, doc)
    }
    return queryDocument(doc, name, args, key)
  } finally {
    active--
  }
}
