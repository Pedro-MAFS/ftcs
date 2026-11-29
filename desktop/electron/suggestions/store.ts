import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { save } from '../mailbox/storage'
import { workspacePath } from './files'
import { suggestionsOutcomeValid, validateSuggestions } from './validation'
import {
  saveSuggestionsInput,
  suggestionItem,
} from '../../../workspace/mcp-servers/lead-store/src/daily-suggestions'

import type { DailyList } from '../../shared/daily-suggestions'

export function localDay(now = new Date()) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}

function filename(root: string, day: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('清单日期无效')
  return workspacePath(root, 'data/suggestions', day.slice(0, 7), day + '.json')
}

export function readList(root: string, day: string): DailyList | undefined {
  const file = filename(root, day)
  if (!fs.existsSync(file)) return
  const list: DailyList = JSON.parse(fs.readFileSync(file, 'utf8'))
  const g = list?.generation
  if (
    list.v !== 1 ||
    list.date !== day ||
    !Array.isArray(list.items) ||
    !g?.attempt_id ||
    !['queued', 'running', 'ready', 'failed', 'cancelled'].includes(g.state)
  )
    throw new Error('建议清单损坏或版本不受支持')
  if (g.state === 'ready') {
    if (
      !g.coverage_through ||
      !Number.isFinite(Date.parse(g.coverage_through)) ||
      !g.outcome ||
      !suggestionsOutcomeValid(g.outcome, list.items.length)
    )
      throw new Error('已生成的建议清单不完整')
    for (const { id, feedback, ...fields } of list.items) {
      if (
        !suggestionItem.safeParse(fields).success ||
        !id ||
        !['pending', 'done', 'not_applicable'].includes(feedback?.state)
      )
        throw new Error('建议条目损坏')
    }
  }
  return list
}

/** Elect one writer even if two desktop processes open the same workspace.
 * Unique owner filenames let us reclaim a dead process without deleting a
 * replacement writer's lock. Contenders can retry after either owner exits. */
export function claimDay(root: string, day: string): (() => void) | undefined {
  const dir = path.dirname(filename(root, day))
  fs.mkdirSync(dir, { recursive: true })
  const prefix = '.' + day + '.'
  const name = prefix + process.pid + '.' + randomUUID() + '.lock'
  const file = path.join(dir, name)
  fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 })
  const release = () => fs.rmSync(file, { force: true })
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (entry === name || !entry.startsWith(prefix) || !entry.endsWith('.lock')) continue
      const pid = Number(entry.slice(prefix.length).split('.')[0])
      if (!Number.isSafeInteger(pid) || pid <= 0) continue
      try {
        process.kill(pid, 0)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
          fs.rmSync(path.join(dir, entry), { force: true })
          continue
        }
      }
      release()
      return
    }
    return release
  } catch (error) {
    release()
    throw error
  }
}

export function recoverList(root: string, day: string) {
  const current = readList(root, day)
  if (!current || !['queued', 'running'].includes(current.generation.state)) return current
  const release = claimDay(root, day)
  if (!release) return current
  try {
    const list = readList(root, day)
    if (list && ['queued', 'running'].includes(list.generation.state)) {
      Object.assign(list.generation, {
        state: 'failed',
        error: '上次建议生成中断，可以重试',
        finished_at: new Date().toISOString(),
      })
      save(filename(root, day), list)
    }
    return list
  } finally {
    release()
  }
}

export function* previousLists(root: string, today: string) {
  const dir = workspacePath(root, 'data/suggestions')
  if (!fs.existsSync(dir)) return
  for (const month of fs
    .readdirSync(dir)
    .filter((n) => /^\d{4}-\d\d$/.test(n))
    .sort()
    .reverse()) {
    if (month > today.slice(0, 7)) continue
    const files = fs
      .readdirSync(workspacePath(root, 'data/suggestions', month))
      .sort()
      .reverse()
    for (const name of files) {
      const day = name.slice(0, 10)
      if (
        name !== day + '.json' ||
        day.slice(0, 7) !== month ||
        !/^\d{4}-\d\d-\d\d$/.test(day) ||
        day >= today
      )
        continue
      const list = readList(root, day)
      if (list?.generation.state === 'ready') yield list
    }
  }
}

export class SuggestionAttempt {
  readonly id = randomUUID()
  constructor(
    readonly root: string,
    readonly day: string,
  ) {
    if (readList(root, day)?.generation.state === 'ready') throw new Error('当天已有清单')
    save(filename(root, day), {
      v: 1,
      date: day,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      generation: { attempt_id: this.id, state: 'queued', requested_at: new Date().toISOString() },
      items: [],
    })
  }

  current(): DailyList {
    const list = readList(this.root, this.day)
    if (!list || list.generation.attempt_id !== this.id) throw new Error('建议生成请求已被替换')
    return list
  }

  begin() {
    const list = this.current()
    if (list.generation.state !== 'queued') throw new Error('建议任务已开始或结束')
    const first = previousLists(this.root, this.day).next().value
    const through = new Date().toISOString()
    Object.assign(list.generation, {
      state: 'running',
      started_at: through,
      coverage_through: through,
      coverage_from: first?.generation.coverage_through ?? null,
    })
    save(filename(this.root, this.day), list)
    return {
      date: this.day,
      timezone: list.timezone,
      coverage_from: list.generation.coverage_from,
      coverage_through: through,
    }
  }

  async submit(input: unknown, guard: () => void) {
    const data = saveSuggestionsInput.parse(input)
    guard()
    let list = this.current()
    const receipt = (saved: DailyList, already_saved: boolean) => ({
      ok: true,
      date: this.day,
      item_count: saved.items.length,
      already_saved,
    })
    if (list.generation.state === 'ready') return receipt(list, true)
    if (list.generation.state !== 'running') throw new Error('建议任务已结束')
    if (!suggestionsOutcomeValid(data.outcome, data.items.length)) throw new Error('建议数量与清单结论不一致')
    const items = await validateSuggestions(
      this.root,
      data.items,
      previousLists(this.root, this.day),
      list.generation.coverage_through!,
    )
    guard()
    list = this.current()
    if (list.generation.state === 'ready') return receipt(list, true)
    if (list.generation.state !== 'running') throw new Error('建议任务已结束')
    list.items = items.map((item) => ({ ...item, id: randomUUID(), feedback: { state: 'pending' } }))
    Object.assign(list.generation, {
      state: 'ready',
      outcome: data.outcome,
      note: data.note,
      finished_at: new Date().toISOString(),
    })
    save(filename(this.root, this.day), list)
    return receipt(list, false)
  }

  finish(state: 'failed' | 'cancelled', message: string) {
    const list = this.current()
    if (list.generation.state !== 'running' && list.generation.state !== 'queued') return list
    Object.assign(list.generation, {
      state,
      finished_at: new Date().toISOString(),
      error: message.slice(0, 500),
    })
    save(filename(this.root, this.day), list)
    return list
  }
}
