import '../opencode/register-electron-mock'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { BrowserWindow } from 'electron'
import type { ScheduleTriggerPayload } from './workflow-scheduler'

test('07:00, afternoon wake and a whole scheduled plan share one admission decision', async t => {
  const scheduler = await import('./workflow-scheduler')
  const { saveWorkflowSchedule, listWorkflowSchedules } = await import('./workflow-schedules')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-daily-tick-'))
  const previous = process.env.FTCS_WORKSPACE
  process.env.FTCS_WORKSPACE = root
  t.after(() => {
    scheduler.stopWorkflowScheduler()
    if (previous === undefined) delete process.env.FTCS_WORKSPACE
    else process.env.FTCS_WORKSPACE = previous
    fs.rmSync(root, { recursive: true, force: true })
  })
  const triggers: ScheduleTriggerPayload[] = []
  const checks: boolean[][] = []
  let chat = true
  const hiddenWindow = { isDestroyed: () => false, webContents: {
    send: (_event: string, payload: ScheduleTriggerPayload) => triggers.push(payload),
  } } as unknown as BrowserWindow
  scheduler.startWorkflowScheduler({
    getMainWindow: () => hiddenWindow, agentBusy: () => chat,
    checkSuggestions: (due, reserved) => checks.push([due, reserved]),
  })
  scheduler.scheduleRendererReady(true)
  const tick = (hour: number, minute: number) => scheduler.tickWorkflowScheduler({ now: new Date(2026, 10, 29, hour, minute) })
  saveWorkflowSchedule({ productId: 'p', planId: 'start', recurrence: 'daily', timeLocal: '07:00' })
  tick(6, 59)
  assert.deepEqual(checks.at(-1), [false, false])
  tick(7, 0)
  assert.equal(triggers.length, 0)
  assert.deepEqual(checks.at(-1), [true, true])
  chat = false
  tick(7, 12)
  assert.equal(triggers.length, 1)
  const plan = triggers[0]
  assert.ok(scheduler.ownsWorkflow(plan.executionId))
  assert.deepEqual(scheduler.scheduledExecution(plan.executionId), { schedule_id: plan.scheduleId, execution_id: plan.executionId })
  assert.equal(scheduler.scheduledExecution('other'), undefined)
  scheduler.handleScheduleRunResult({ ...plan, executionId: 'stale' })
  tick(7, 13)
  assert.deepEqual(checks.at(-1), [true, true])
  assert.throws(() => scheduler.claimManualWorkflow(), /其他任务/)
  scheduler.handleScheduleRunResult({ ...plan, skipped: true })
  tick(7, 14)
  assert.equal(triggers.length, 2)
  scheduler.handleScheduleRunResult(triggers[1])
  assert.equal(listWorkflowSchedules(root)[0].lastDueAt, new Date(2026, 10, 29, 7).toISOString())
  tick(7, 15)
  assert.deepEqual(checks.at(-1), [true, false])
  const manual = scheduler.claimManualWorkflow()
  tick(15, 0)
  assert.deepEqual(checks.at(-1), [true, true])
  scheduler.releaseManualWorkflow(manual)
  tick(15, 1)
  assert.deepEqual(checks.at(-1), [true, false])
  assert.equal(scheduler.scheduledExecution(plan.executionId), undefined)
  const { readDailySchedule, saveDailySchedule } = await import('./daily-schedule')
  assert.deepEqual(readDailySchedule(root), { enabled: true, timeLocal: '07:00' })
  saveDailySchedule(root, { enabled: true, timeLocal: '17:15' })
  tick(17, 14)
  assert.deepEqual(checks.at(-1), [false, false])
  tick(17, 15)
  assert.deepEqual(checks.at(-1), [true, false])
  saveDailySchedule(root, { enabled: false, timeLocal: '17:15' })
  tick(23, 59)
  assert.deepEqual(checks.at(-1), [false, false])
  assert.equal(readDailySchedule(root).enabled, false)
  assert.equal(readDailySchedule(path.join(root, 'other')).timeLocal, '07:00')
  assert.throws(() => saveDailySchedule(root, { enabled: true, timeLocal: '24:00' }))
})
