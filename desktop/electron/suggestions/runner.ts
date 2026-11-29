import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { TaskLifecycle, type Begin, type Done } from '../tasks/lifecycle'
import type { ToolIdentity } from '../tasks/bridge'
import { claimDay, localDay, readList, recoverList, SuggestionAttempt } from './store'
import type { SuggestionResult } from '../../shared/daily-suggestions'
import { checkSuggestionRead } from './files'

export const suggestionSkill = 'generate-daily-suggestions'
const saveTool = 'lead-store_daily_suggestions_save'
const tools = ['skill', 'read', 'glob', 'grep', 'lead-store_task_begin', saveTool, 'lead-store_task_done']
interface Run {
  attempt: SuggestionAttempt
  client: OpencodeClient
  abort: AbortController
  request: Begin
  session?: string
  release: () => void
  result?: Promise<SuggestionResult>
}

export class DailySuggestionRunner {
  private run?: Run
  constructor(
    private readonly getRoot: () => string,
    private readonly lifecycle: TaskLifecycle,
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
    if (this.run?.attempt.root === root && this.run.attempt.day === day) return this.run.attempt.current()
    return recoverList(root, day)
  }

  generate(client: OpencodeClient | null, occupied: boolean): Promise<SuggestionResult> {
    const root = this.getRoot()
    const day = localDay()
    const existing = this.today()
    if (existing?.generation.state === 'ready') return Promise.resolve({ ok: true, list: existing })
    if (this.run?.attempt.root === root && this.run.attempt.day === day && this.run.result)
      return this.run.result
    if (occupied || this.run)
      return Promise.resolve({ ok: false, busy: true, message: '智能体正在运行其他任务' })
    if (!client) return Promise.resolve({ ok: false, message: '智能体服务尚未就绪' })
    const release = claimDay(root, day)
    if (!release) return Promise.resolve({ ok: false, busy: true, message: '此工作区已有建议正在生成' })
    let attempt: SuggestionAttempt
    try {
      const latest = readList(root, day)
      if (latest?.generation.state === 'ready') {
        release()
        return Promise.resolve({ ok: true, list: latest })
      }
      attempt = new SuggestionAttempt(root, day)
    } catch (error) {
      release()
      throw error
    }
    const run: Run = {
      release,
      attempt,
      client,
      abort: new AbortController(),
      request: {
        protocol_version: 1,
        request_id: randomUUID(),
        task_type: suggestionSkill,
        scope: {},
        parameters: {},
      },
    }
    this.run = run
    run.result = this.execute(run)
    return run.result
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
      checkSuggestionRead(run.attempt.root, tool, args)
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
    return this.lifecycle.begin(session, 'button', input, async () => run.attempt.begin(), run.attempt.id)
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
    return run.attempt.submit(input, guard)
  }

  done(session: string, input: Done) {
    const run = this.requireRun(session)
    const saved = run.attempt.current().generation.state === 'ready'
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
      if (list.generation.state === 'ready' && task.state === 'running')
        this.lifecycle.done(
          run.session,
          { task_id: task.task_id, outcome: 'succeeded', message: '今日建议已保存' },
          () => {},
        )
      else this.lifecycle.interrupt(run.session, cancelled ? 'cancelled' : 'interrupted', reason)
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
                '。按 prepared 取证，通过 daily_suggestions_save 保存整份清单，然后 task_done。',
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
      return list.generation.state === 'ready'
        ? { ok: true, list }
        : { ok: false, message: list.generation.error || reason }
    } finally {
      if (this.run === run) this.run = undefined
      run.release()
    }
  }
}
