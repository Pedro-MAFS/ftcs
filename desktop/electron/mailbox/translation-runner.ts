import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import type { Context } from './types'
import type { TranslationLanguage } from './compose-types'
import type { MessageRow } from './conversations'
import type { MailTranslation, TranslationState, TranslationSection, TranslationText } from '../../shared/mail-translation'
import { accountDir, read, save, uuid } from './storage'
import { translatedSections, translationSource } from './translation-source'
import { TaskLifecycle, type Begin, type Done } from '../tasks/lifecycle'
import type { ToolIdentity } from '../tasks/bridge'

export const translationSkill = 'translate-mail-message'
const saveTool = 'lead-store_mail_translation_save'
const tools = ['skill', 'lead-store_task_begin', saveTool, 'lead-store_task_done']
export interface TranslationAccess {
  context: Context
  account: string
  message: (id: string) => Pick<MessageRow, 'subject' | 'text_body' | 'html_body'>
  check: () => void
}
export type DraftAccess = Omit<TranslationAccess, 'message'>
interface DraftTask {
  language: TranslationLanguage
  sections: TranslationSection[]
  update: (state: TranslationState, fields: Pick<MailTranslation, 'translation' | 'error'>) => void
}
type Job =
  | { access: TranslationAccess; message: string; file: string; record: MailTranslation; draft?: never }
  | { access: DraftAccess; draft: DraftTask; file: string; record: Pick<MailTranslation, 'attempt_id' | 'state'> }
type Run = Job & { client: OpencodeClient; abort: AbortController; begin: Begin; session?: string; stopping?: Promise<unknown> }
function active(state: TranslationState) { return state === 'queued' || state === 'running' }

export class MailTranslationRunner {
  private readonly appRunId = randomUUID()
  private readonly queue = new Map<string, Job>()
  private readonly lifecycle = new TaskLifecycle(() => {})
  private run?: Run
  constructor(
    private readonly changed: (access: TranslationAccess, id: string) => void,
    private readonly wake: () => void,
  ) {}

  get busy() { return !!this.run }
  owns(session: string) { return !!session && this.run?.session === session }

  sessionForAttempt(context: Context, account: string, message: string, attempt: string) {
    const file = this.file(context, account, message)
    const record = fs.existsSync(file) ? read<MailTranslation>(file) : undefined
    if (!record?.session_id || record.attempt_id !== attempt || !uuid(attempt))
      throw new Error('这次翻译没有可查看的会话，或已重新翻译')
    return record.session_id
  }

  private file(context: Context, account: string, id: string) {
    if (!uuid(id)) throw new Error('邮件标识无效')
    return path.join(accountDir(path.join(context.root, 'data/mail'), account), 'translations', id, 'zh-CN.json')
  }

  private write(job: Job, state: TranslationState, fields: Partial<MailTranslation> = {}) {
    if (job.draft) {
      job.draft.update(state, fields)
      job.record.state = state
      return
    }
    const record = { ...job.record, ...fields, state, updated_at: new Date().toISOString() }
    save(job.file, record)
    job.record = record
    this.changed(job.access, job.message)
  }

  status(access: TranslationAccess, id: string) {
    access.check()
    const file = this.file(access.context, access.account, id)
    if (!fs.existsSync(file)) return null
    const record = read<MailTranslation>(file)
    if (record.v !== 1 || !uuid(record.attempt_id)) throw new Error('译文记录无效')
    const job = { access, message: id, record, file }
    if (active(record.state)) {
      const owner = this.queue.get(file) ?? (this.run?.file === file ? this.run : undefined)
      if (record.app_run_id !== this.appRunId || owner?.record.attempt_id !== record.attempt_id)
        this.write(job, 'interrupted', { error: '翻译已中断' })
    }
    if (translationSource(access.message(id)).hash !== record.source_hash) return null
    return job.record
  }

  request(access: TranslationAccess, id: string, retryAttempt?: string) {
    const existing = this.status(access, id)
    if (existing && (existing.attempt_id !== retryAttempt || existing.state === 'ready' || active(existing.state))) return existing
    access.check()
    const file = this.file(access.context, access.account, id)
    const source = translationSource(access.message(id))
    if (!source.sections.length) throw new Error('此邮件没有可翻译的文字')
    const previous = this.queue.get(file) ?? (this.run?.file === file ? this.run : undefined)
    if (previous && active(previous.record.state)) this.stopJob(previous, 'interrupted', '邮件原文已更新')
    const record: MailTranslation = {
      v: 1, target_language: 'zh-CN', source_hash: source.hash, state: 'queued',
      attempt_id: randomUUID(), app_run_id: this.appRunId, updated_at: new Date().toISOString(),
    }
    const job = { access, message: id, file, record }
    save(file, record)
    this.queue.set(file, job)
    this.changed(access, id)
    this.wake()
    return record
  }

  requestDraft(access: DraftAccess, attempt: string, draft: DraftTask) {
    access.check()
    const file = 'draft:' + attempt
    this.queue.set(file, { access, draft, file, record: { state: 'queued', attempt_id: attempt } })
    this.wake()
  }

  cancelDraft(attempt: string) {
    const key = 'draft:' + attempt
    const job = this.queue.get(key) ?? (this.run?.file === key ? this.run : undefined)
    if (job?.draft && active(job.record.state)) this.stopJob(job, 'cancelled', '用户已取消')
  }

  cancel(access: TranslationAccess, id: string, attempt: string) {
    access.check()
    const file = this.file(access.context, access.account, id)
    const job = this.queue.get(file) ?? (this.run?.file === file ? this.run : undefined)
    if (job && job.record.attempt_id === attempt && active(job.record.state))
      this.stopJob(job, 'cancelled', '用户已取消')
  }

  private stopJob(job: Job, state: 'interrupted' | 'cancelled', reason: string) {
    const run = this.run
    if (this.queue.get(job.file) === job) this.queue.delete(job.file)
    try {
      if (active(job.record.state) && (job.draft || (fs.existsSync(job.file) && read<MailTranslation>(job.file).attempt_id === job.record.attempt_id)))
        this.write(job, state, { error: reason })
    } finally {
      if (run && job === run) {
        run.abort.abort()
        if (run.session) {
          this.lifecycle.interrupt(run.session, state, reason)
          run.stopping ??= run.client.session.abort({ sessionID: run.session }).catch(() => {})
        }
      }
    }
  }

  stop(reason: string) {
    for (const job of this.queue.values()) this.stopJob(job, 'interrupted', reason)
    if (this.run) this.stopJob(this.run, 'interrupted', reason)
  }

  advance(client: OpencodeClient | null, occupied: boolean, serviceError: () => string | undefined) {
    if (this.run || occupied) return
    const job = this.queue.values().next().value
    if (!job) return
    let reason: string | undefined
    try { job.access.check(); reason = serviceError() } catch (e) { reason = (e as Error).message }
    if (reason) {
      this.queue.delete(job.file)
      if (job.draft || fs.existsSync(job.file)) this.write(job, 'failed', { error: reason })
      this.wake()
      return
    }
    if (!client) return
    this.queue.delete(job.file)
    const run: Run = { ...job, client, abort: new AbortController(), begin: {
      protocol_version: 1, request_id: randomUUID(), task_type: translationSkill, scope: {}, parameters: {},
    } }
    this.run = run
    void this.execute(run).catch(e => console.error('[mail-translation]', e))
  }

  private owner(session: string) {
    const run = this.run
    if (!run || !this.owns(session) || run.abort.signal.aborted) throw new Error('翻译请求已失效')
    run.access.check()
    return run
  }

  guard(session: string, tool: string, args: Record<string, unknown>) {
    this.owner(session)
    if (!tools.includes(tool) || (tool === 'skill' && args.name !== translationSkill))
      throw new Error('此会话仅可翻译选定邮件')
  }

  private source(run: Run) {
    if (run.draft) return run.draft.sections
    const source = translationSource(run.access.message(run.message))
    if (source.hash !== run.record.source_hash) {
      this.stopJob(run, 'interrupted', '邮件原文已更新，请重新翻译')
      throw new Error('邮件原文已更新')
    }
    return source.sections
  }

  begin(session: string, input: Begin) {
    const run = this.owner(session)
    if (!isDeepStrictEqual(run.begin, input)) throw new Error('翻译启动参数不匹配')
    return this.lifecycle.begin(session, 'button', input, async () => {
      this.owner(session)
      const sections = this.source(run)
      this.write(run, 'running')
      return { target_language: run.draft?.language ?? 'zh-CN', sections }
    }, run.record.attempt_id)
  }

  authorize(ctx: ToolIdentity, args: Record<string, unknown>) {
    const run = this.owner(ctx.sessionID)
    if (ctx.tool === 'lead-store_task_begin' || ctx.tool === 'lead-store_task_done') return
    if (ctx.tool !== saveTool || this.lifecycle.current?.state !== 'running' ||
        args.task_id !== run.record.attempt_id) throw new Error('翻译任务与会话不匹配')
    return run.record.attempt_id
  }

  submit(ctx: ToolIdentity, args: Record<string, unknown>) {
    const run = this.owner(ctx.sessionID)
    if (!ctx.taskID || this.authorize(ctx, args) !== ctx.taskID) throw new Error('翻译保存凭据无效')
    if (run.record.state !== 'ready') {
      const translation = translatedSections(this.source(run), args.blocks as TranslationText[])
      this.write(run, 'ready', { translation, translated_at: new Date().toISOString() })
    }
    return { ok: true, task_id: ctx.taskID, attempt_id: run.record.attempt_id, state: 'ready' }
  }

  done(session: string, input: Done) {
    const run = this.owner(session)
    const ready = run.record.state === 'ready'
    if (!ready && ['succeeded', 'partial'].includes(input.outcome)) throw new Error('请先保存完整译文')
    const result = this.lifecycle.done(session, ready ? { ...input, outcome: 'succeeded' } : input, () => {})
    if (active(run.record.state)) this.write(run, input.outcome === 'cancelled' ? 'cancelled' : 'failed', { error: input.message })
    return result
  }

  private async execute(run: Run) {
    let state: 'failed' | 'interrupted' = 'interrupted'
    let reason = '翻译会话已结束，尚未保存译文'
    try {
      const directory = run.access.context.root
      const opts = { signal: run.abort.signal }
      const created = await run.client.session.create({ directory, title: run.draft ? '草稿翻译' : '邮件翻译', permission: [
        { permission: '*', pattern: '*', action: 'deny' },
        ...tools.map(permission => ({ permission, pattern: permission === 'skill' ? translationSkill : '*', action: 'allow' as const })),
      ] }, opts)
      if (!created.data?.id) throw new Error('无法创建翻译会话')
      run.session = created.data.id
      this.owner(run.session)
      if (!run.draft) this.write(run, run.record.state, { session_id: run.session })
      const reply = await run.client.session.prompt({ sessionID: run.session, directory, parts: [{ type: 'text',
        text: '加载 Skill translate-mail-message，调用 lead-store.task_begin，参数为 ' + JSON.stringify(run.begin) +
          '。按 Skill 将 prepared.sections 译为 prepared.target_language 指定的语言，通过 mail_translation_save 保存后 task_done。' }] }, opts)
      if (reply.error || reply.data?.info.error) throw new Error('翻译执行失败，请检查模型通道后重试')
    } catch (e) {
      state = 'failed'
      reason = e instanceof Error ? e.message : '邮件翻译失败'
    } finally {
      try {
        if (!run.abort.signal.aborted && active(run.record.state)) this.write(run, state, { error: reason })
        if (run.session) this.lifecycle.interrupt(run.session, 'interrupted', reason)
      } finally {
        await run.stopping
        this.run = undefined
        this.wake()
      }
    }
  }
}
