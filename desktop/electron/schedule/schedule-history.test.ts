import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import type { TaskRecord } from '../tasks/lifecycle'
import { dailyScheduleId } from '../../shared/schedule'
import { readScheduleHistory } from './schedule-history'

test('history uses the recorded session for the selected schedule and excludes later free chat', async () => {
  const task: TaskRecord = { task_id: 'step1', session_id: 's1', schedule_id: 'sch1', execution_id: 'run1',
    started_at: '2026-11-30T10:00:00Z', state: 'succeeded', task_type: 'discover-leads',
    origin: 'schedule', scope: {}, revision: 3, message: '完成' }
  const records: TaskRecord[] = [
    task, { ...task, task_id: 'step2', session_id: 's2', started_at: '2026-11-30T10:01:00Z' },
    { ...task, task_id: 'other', schedule_id: 'sch2' },
    { ...task, task_id: 'legacy', schedule_id: undefined },
    { ...task, task_id: 'daily', task_type: dailyScheduleId, origin: 'button', schedule_id: undefined },
  ]
  const calls: unknown[] = []
  const client = { session: { messages: async (input: unknown) => {
    calls.push(input)
    return { data: ['user','assistant','user','assistant'].map((role, i) => ({
      info: { role }, parts: [{ type: 'text', id: String(i), text: 'message' + i }],
    })) }
  } } } as unknown as OpencodeClient
  const history = await readScheduleHistory('/workspace', 'sch1', undefined, records, client)
  assert.deepEqual(history.tasks.map(t => t.task_id), ['step2','step1'])
  assert.deepEqual(calls, [{ sessionID: 's2', directory: '/workspace' }])
  assert.deepEqual(history.parts.map(p => p.text), ['message0','message1'])
  assert.equal((await readScheduleHistory('/workspace', 'sch1', 'other', records, client)).selectedId, '')
  assert.equal(calls.length, 1)
  assert.equal((await readScheduleHistory('/workspace', 'sch1', 'step1', records, client)).selectedId, 'step1')
  assert.equal((await readScheduleHistory('/workspace', dailyScheduleId, undefined, records, null)).selectedId, 'daily')
})
