import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once, EventEmitter } from 'node:events'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import type { TaskRecord } from '../tasks/lifecycle'
import { dailyScheduleId, type ViewedSession } from '../../shared/schedule'
import { scheduleTasks } from './schedule-history'
import { observeSession } from '../opencode/view-session'

test('only tasks belonging to the selected schedule locate viewable sessions', () => {
  const task: TaskRecord = { task_id: 'step1', session_id: 's1', schedule_id: 'sch1', execution_id: 'run1',
    started_at: '2026-11-30T10:00:00Z', state: 'succeeded', task_type: 'discover-leads',
    origin: 'schedule', scope: {}, revision: 3, message: '完成' }
  const records: TaskRecord[] = [task, { ...task, task_id: 'step2', session_id: 's2', started_at: '2026-11-30T10:01:00Z' },
    { ...task, task_id: 'other', schedule_id: 'sch2' }, { ...task, task_id: 'legacy', schedule_id: undefined },
    { ...task, task_id: 'daily', task_type: dailyScheduleId, origin: 'button', schedule_id: undefined }]
  assert.deepEqual(scheduleTasks('sch1', records).map(t => t.session_id), ['s2','s1'])
  assert.equal(scheduleTasks(dailyScheduleId, records)[0].task_id, 'daily')
})

test('open reads all turns, streams only the selected session, and closes only its subscription', { timeout: 3000 }, async t => {
  const events = new EventEmitter()
  const views = new EventEmitter()
  const output = 'z'.repeat(5500)
  let signal!: AbortSignal
  const client = { event: { subscribe: async (_: unknown, options: { signal: AbortSignal }) => {
    signal = options.signal
    return { stream: (async function* () {
      while (!signal.aborted) yield (await once(events, 'event', { signal }))[0]
    })() }
  } }, session: { messages: async (args: unknown) => {
    assert.deepEqual(args, { directory: '/work', sessionID: 's1' })
    return { data: ['user','assistant','user','assistant'].map((role,i) => ({
      info: { role, id: 'm'+i, time: { created: 10 } },
      parts: [{ type: 'text', id: 'p'+i, text: 'turn'+i }, ...(i !== 1 ? [] : [{ type: 'tool', id: 'tool', tool: 'read',
        state: { status: 'completed', input: { _ticket: 'hidden' }, output, metadata: {} } }])],
    })) }
  } } } as unknown as OpencodeClient
  const next = async (): Promise<ViewedSession> => (await once(views, 'snapshot'))[0]
  const initial = next()
  const close = observeSession(client, '/work', 's1', view => views.emit('snapshot', view))
  t.after(close)
  const first = await initial
  assert.deepEqual(first.items.filter(i => i.kind !== 'tool').map(i => i.body), ['turn0','turn1','turn2','turn3'])
  const tool = first.items.find(i => i.kind === 'tool')!
  assert.ok(tool.body.includes(output) && !tool.body.includes('hidden'))
  const delta = (sessionID: string, delta: string) => ({ type: 'message.part.delta', properties: { sessionID, messageID: 'm3', partID: 'p3', field: 'text', delta } })
  const update = next()
  events.emit('event', delta('other', 'wrong'))
  await new Promise(resolve => setImmediate(resolve))
  events.emit('event', delta('s1', '+live'))
  assert.equal((await update).items.at(-1)?.body, 'turn3+live')
  close()
  assert.ok(signal.aborted)
})
