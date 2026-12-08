import type { PreparedSeo } from '../../shared/search-performance'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { TaskLifecycle, type Begin, type Done, type TaskRecord } from '../tasks/lifecycle'
import type { ToolIdentity } from '../tasks/bridge'
import { claimDay, readList, recoverList, SuggestionAttempt } from './store'
import { canAppendDailySuggestions, latestGeneration, canRetryDailyGeneration, type DailyList, localDay, type SuggestionResult } from '../../shared/daily-suggestions'
import { checkSuggestionRead } from './files'

export const suggestionSkill = 'generate-daily-suggestions'
const saveTool = 'lead-store_daily_suggestions_save'
const tools = ['skill', 'read', 'glob', 'grep', 'lead-store_task_begin', saveTool, 'lead-store_task_done']
interface Pending {
  manual: boolean
  attempt: SuggestionAttempt
  release: () => void
  result: Promise<SuggestionResult>
  finish: (result: SuggestionResult) => void
}
interface Run extends Pending {
  client: OpencodeClient
  abort: AbortController
  request: Begin
  seo?: PreparedSeo
  session?: string
  startupFinished?: boolean
}

export class DailySuggestionRunner {
  private pending?: Pending
  private run?: Run
  constructor(
    private readonly getRoot: () => string,
    private readonly lifecycle: TaskLifecycle,
    private readonly changed: () => void = () => {},
    private readonly recordStartup?: (task: TaskRecord) => void,
    private readonly prepareSeo?: (root: string, signal: AbortSignal) => Promise<PreparedSeo>,
  ) {}
  get currentDay() {
    return this.run?.attempt.root === this.getRoot() ? this.run.attempt.day : undefined
  }
  get busy() {
    return !!this.run
  }
  owns(session: string) {
    return !!session && this.run?.session === session
  }

  today() {
    const root = this.getRoot()
    const day = localDay()
    const own = [this.pending, this.run].find(owner => owner?.attempt.root === root && owner.attempt.day === day)
    if (own) return readList(root, day)
    return recoverList(root, day)
  }

  request(retry: boolean, appendAfter?: string) {
    const root = this.getRoot()
    const day = localDay()
    if (this.pending && (this.pending.attempt.day !== day || this.pending.attempt.root !== root))
      this.finishPending('cancelled', '排队请求的日期或工作区已改变')
    if (retry && appendAfter === undefined && this.pending) this.pending.manual = true
    const existing = this.today()
    const canStart = (list?: DailyList) => {
      if (appendAfter !== undefined)
        return !!list && canAppendDailySuggestions(list) && latestGeneration(list).attempt_id === appendAfter
      return !list || (retry && canRetryDailyGeneration(list.generation))
    }
    if (!canStart(existing)) return existing
    const release = claimDay(root, day)
    if (!release) return readList(root, day) ?? null
    try {
      const latest = readList(root, day)
      // Another owner may have finished between our initial read and acquisition.
      if (!canStart(latest) || latest?.generation.attempt_id !== existing?.generation.attempt_id) {
        release()
        return latest
      }
      const attempt = new SuggestionAttempt(root, day, appendAfter !== undefined ? 'append' : retry ? 'retry' : 'initial')
      let finish!: Pending['finish']
      const result = new Promise<SuggestionResult>(resolve => { finish = resolve })
      this.pending = { attempt, release, result, finish, manual: retry }
      this.changed()
      return attempt.current()
    } catch (error) {
      release()
      throw error
    }
  }

  withdrawAutomatic() {
    const pending = this.pending
    if (!pending || pending.manual) return
    if (pending.attempt.day !== localDay() || pending.attempt.root !== this.getRoot())
      return this.finishPending('cancelled', '排队请求的日期或工作区已改变')
    pending.attempt.withdraw()
    this.pending = undefined
    pending.release()
    pending.finish({ ok: false, message: '已撤回定时生成请求' })
    this.changed()
  }

  private recordBeforeBegin(attempt: SuggestionAttempt, session: string, state: 'preparing' | 'cancelled' | 'failed', message: string) {
    if (!this.recordStartup || attempt.root !== this.getRoot()) return
    const generation = attempt.generation(attempt.current())
    this.recordStartup({
      task_id: attempt.id, session_id: session, suggestion_date: attempt.day,
      task_type: suggestionSkill, origin: 'button', scope: {}, state,
      started_at: generation.requested_at, finished_at: generation.finished_at,
      revision: 0, message,
    })
  }

  private finishPending(state: 'cancelled' | 'failed', message: string) {
    const pending = this.pending
    if (!pending) return
    this.pending = undefined
    try {
      pending.attempt.finish(state, message)
      this.recordBeforeBegin(pending.attempt, '', state, message)
    } finally {
      pending.release()
      pending.finish({ ok: false, message })
      this.changed()
    }
  }

  advance(client: OpencodeClient | null, occupied: boolean, serviceError?: () => string | undefined) {
    const pending = this.pending
    if (!pending) return
    if (pending.attempt.root !== this.getRoot() || pending.attempt.day !== localDay())
      return this.finishPending('cancelled', '排队请求的日期或工作区已改变')
    if (occupied || this.run) return
    try {
      const reason = serviceError?.()
      if (reason) return this.finishPending('failed', reason)
    } catch (error) {
      return this.finishPending('failed', error instanceof Error ? error.message : '智能体配置读取失败')
    }
    if (!client) return
    const run: Run = {
      ...pending,
      client,
      abort: new AbortController(),
      request: {
        protocol_version: 1, request_id: randomUUID(), task_type: suggestionSkill,
        scope: {}, parameters: {},
      },
    }
    this.pending = undefined
    this.run = run
    void this.execute(run).then(run.finish, error =>
      run.finish({ ok: false, message: error instanceof Error ? error.message : '建议生成失败' }))
  }

  generate(client: OpencodeClient | null, occupied: boolean, serviceError?: () => string | undefined): Promise<SuggestionResult> {
    const list = this.request(true)
    const generation = list && latestGeneration(list)
    if (list?.generation.state === 'ready' && generation?.state !== 'queued' && generation?.state !== 'running')
      return Promise.resolve({ ok: true, list })
    const job = [this.pending, this.run].find(owner => owner && owner.attempt.id === generation?.attempt_id)
    if (!job) return Promise.resolve({ ok: false, busy: true, message: '此工作区已有建议正在生成' })
    this.advance(client, occupied, serviceError)
    return job.result
  }

  async stop(reason: string) {
    this.finishPending('cancelled', reason)
    const active = this.run
    if (active) {
      await this.cancel(reason)
      await active.result
    }
  }

  private requireRun(session: string) {
    const run = this.run
    if (!run || !this.owns(session) || run.attempt.root !== this.getRoot() || run.abort.signal.aborted)
      throw new Error('建议任务会话已失效')
    return run
  }

  guard(session: string, tool: string, args: Record<string, unknown>) {
    const run = this.requireRun(session)
    if (!tools.includes(tool)) throw new Error('建议会话只可查阅业务资料和保存清单')
    if (tool === 'skill' && args.name !== suggestionSkill) throw new Error('请选择每日建议 Skill')
    if (['glob', 'grep', 'read'].includes(tool)) {
      if (this.lifecycle.current?.session_id !== session || this.lifecycle.current.state !== 'running')
        throw new Error('请先开始建议任务')
      return checkSuggestionRead(run.attempt.root, tool, args, run.seo && 'binding_id' in run.seo ? run.seo.binding_id : undefined)
    }
  }

  begin(session: string, input: Begin) {
    const run = this.requireRun(session)
    if (
      input.protocol_version !== 1 ||
      input.task_type !== suggestionSkill ||
      input.request_id !== run.request.request_id ||
      Object.keys(input.scope).length ||
      Object.keys(input.parameters).length
    )
      throw new Error('建议任务启动参数不匹配')
    return this.lifecycle.begin(session, 'button', input, async () => ({ ...run.attempt.begin(), seo: run.seo }), run.attempt.id)
  }

  authorize(ctx: ToolIdentity, args: Record<string, unknown>) {
    this.requireRun(ctx.sessionID)
    if (ctx.tool === 'lead-store_task_begin' || ctx.tool === 'lead-store_task_done') return
    const task = this.lifecycle.current
    if (
      ctx.tool !== saveTool ||
      task?.task_type !== suggestionSkill ||
      task.session_id !== ctx.sessionID ||
      task.state !== 'running' ||
      task.task_id !== args.task_id
    )
      throw new Error('该工具调用不属于正在运行的建议任务')
    return task.task_id
  }

  async save(ctx: ToolIdentity, input: Record<string, unknown>) {
    const run = this.requireRun(ctx.sessionID)
    const guard = () => {
      if (!ctx.taskID || this.authorize(ctx, input) !== ctx.taskID) throw new Error('建议任务已结束')
    }
    const receipt = await run.attempt.submit(input, guard, run.seo)
    // A ready list can now receive user feedback, even while the session is closing.
    run.release()
    this.changed()
    return receipt
  }

  done(session: string, input: Done) {
    const run = this.requireRun(session)
    const saved = run.attempt.generation(run.attempt.current()).state === 'ready'
    if (!saved && (input.outcome === 'succeeded' || input.outcome === 'partial'))
      throw new Error('请先保存当日清单')
    const result: Done = saved
      ? { task_id: input.task_id, outcome: 'succeeded', message: '今日建议已保存' }
      : input
    const task = this.lifecycle.done(session, result, () => {})
    if (!saved) run.attempt.finish(input.outcome === 'cancelled' ? 'cancelled' : 'failed', input.message)
    return task
  }

  private closeAttempt(run: Run, cancelled: boolean, reason: string) {
    let list
    try {
      list = run.attempt.finish(cancelled ? 'cancelled' : 'failed', reason)
    } catch (error) {
      if (run.session) this.lifecycle.interrupt(run.session, 'interrupted', '建议清单不可读写')
      throw error
    }
    const task = this.lifecycle.current
    if (run.session && task?.session_id === run.session) {
      if (run.attempt.generation(list).state === 'ready' && task.state === 'running')
        this.lifecycle.done(
          run.session,
          { task_id: task.task_id, outcome: 'succeeded', message: '今日建议已保存' },
          () => {},
        )
      else this.lifecycle.interrupt(run.session, cancelled ? 'cancelled' : 'interrupted', reason)
    }
    if (!this.lifecycle.snapshot().some(record => record.task_id === run.attempt.id) && !run.startupFinished) {
      run.startupFinished = true
      this.recordBeforeBegin(run.attempt, run.session ?? '', cancelled ? 'cancelled' : 'failed', reason)
    }
    return list
  }

  async cancel(reason = '用户已取消建议生成') {
    const run = this.run
    if (!run) return
    run.abort.abort(new Error(reason))
    try {
      this.closeAttempt(run, true, reason)
    } finally {
      if (run.session) await run.client.session.abort({ sessionID: run.session }).catch(() => undefined)
    }
  }

  private async execute(run: Run): Promise<SuggestionResult> {
    let reason = '建议会话结束时尚未保存清单'
    try {
      try {
        run.seo = await this.prepareSeo?.(run.attempt.root, AbortSignal.any([run.abort.signal, AbortSignal.timeout(32000)]))
      } catch (error) {
        run.seo = { status: 'unavailable', reason: error instanceof Error ? error.message : '搜索表现暂不可用' }
      }
      run.abort.signal.throwIfAborted()
      if (run.attempt.root !== this.getRoot()) throw new Error('工作区已变更')
      const created = await run.client.session.create(
        {
          title: '生成今日工作建议',
          directory: run.attempt.root,
          permission: [
            { permission: '*', pattern: '*', action: 'deny' },
            // OpenCode can classify a non-Git FTCS workspace as external. The host
            // hook still checks every tool's actual path and workspace ownership.
            ...[...new Set([run.attempt.root, fs.realpathSync(run.attempt.root)])].flatMap((root) =>
              [root, path.join(root, '*')].map((pattern) => ({
                permission: 'external_directory',
                pattern: pattern.split(path.sep).join('/'),
                action: 'allow' as const,
              })),
            ),

            ...tools.map((permission) => ({
              permission,
              pattern: permission === 'skill' ? suggestionSkill : '*',
              action: 'allow' as const,
            })),
          ],
        },
        { signal: run.abort.signal },
      )
      if (!created.data?.id) throw new Error('无法创建建议会话')
      run.session = created.data.id
      this.requireRun(run.session)
      this.recordBeforeBegin(run.attempt, run.session, 'preparing', '正在启动建议会话')
      const reply = await run.client.session.prompt(
        {
          sessionID: run.session,
          directory: run.attempt.root,
          parts: [
            {
              type: 'text',
              text:
                '加载 Skill generate-daily-suggestions。调用 lead-store.task_begin，完整参数为 ' +
                JSON.stringify(run.request) +
                '。按 prepared.mode 和 Skill 取证，通过 daily_suggestions_save 提交本轮建议，然后 task_done。',
            },
          ],
        },
        { signal: run.abort.signal },
      )
      if (reply.error || reply.data?.info.error) reason = '建议会话执行失败，请检查智能体服务后重试'
    } catch (error) {
      reason = error instanceof Error ? error.message : '生成建议失败'
    }
    try {
      const list = this.closeAttempt(run, run.abort.signal.aborted, reason)
      const generation = run.attempt.generation(list)
      return generation.state === 'ready'
        ? { ok: true, list }
        : { ok: false, message: generation.error || reason }
    } finally {
      if (this.run === run) this.run = undefined
      run.release()
      this.changed()
    }
  }
}
