import type { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { dailyScheduleDue, readDailySchedule } from './daily-schedule'
import { IPC } from '../ipc/types'
import { getWorkspaceRoot } from '../config/paths'
import { computeLastDueAt, isDueNow, slotKey } from './workflow-schedule-types'
import { listWorkflowSchedules, markWorkflowScheduleRun } from './workflow-schedules'

export type ScheduleTriggerPayload = {
  scheduleId: string
  productId: string
  planId: string
  executionId: string
  reason: 'due'
}

interface SchedulerDeps {
  getMainWindow: () => BrowserWindow | null
  agentBusy: () => boolean
  checkSuggestions: (request: boolean, workflowBusy: boolean) => void
}

interface DuePlan {
  key: string
  due: Date
  payload: ScheduleTriggerPayload
}

let deps: SchedulerDeps | undefined
let timer: ReturnType<typeof setInterval> | undefined
let wake: ReturnType<typeof setImmediate> | undefined
let root: string | undefined
let rendererReady = false
let manualPlan: string | undefined
const waiting = new Map<string, DuePlan>()
let dispatched: DuePlan | undefined

export function workflowOccupied() {
  return !!(manualPlan || dispatched || waiting.size)
}

export function ownsWorkflow(id: string) {
  return root === getWorkspaceRoot() && (manualPlan === id || dispatched?.payload.executionId === id)
}

export function scheduledExecution(id?: string) {
  const payload = dispatched?.payload
  if (payload && payload.executionId === id && root === getWorkspaceRoot())
    return { schedule_id: payload.scheduleId, execution_id: payload.executionId }
}

export function wakeWorkflowScheduler() {
  if (!deps || wake) return
  wake = setImmediate(() => {
    wake = undefined
    tickWorkflowScheduler()
  })
}

export function startWorkflowScheduler(nextDeps: SchedulerDeps) {
  deps = nextDeps
  if (timer) clearInterval(timer)
  timer = setInterval(tickWorkflowScheduler, 30_000)
  wakeWorkflowScheduler()
}

export function stopWorkflowScheduler() {
  deps = undefined
  if (wake) clearImmediate(wake)
  wake = undefined
  if (timer) clearInterval(timer)
  timer = undefined
  resetScheduleWorkspace()
}

export function resetScheduleWorkspace() {
  waiting.clear()
  dispatched = undefined
  manualPlan = undefined
  root = undefined
}

export function scheduleRendererReady(ready: boolean) {
  rendererReady = ready
  if (!ready) {
    // A previously delivered plan may already have executed some steps.
    if (dispatched && root === getWorkspaceRoot())
      markWorkflowScheduleRun(dispatched.payload.scheduleId, dispatched.due.toISOString(), root)
    dispatched = undefined
    manualPlan = undefined
  }
  wakeWorkflowScheduler()
}

export function claimManualWorkflow() {
  if (workflowOccupied() || deps?.agentBusy()) throw new Error('智能体正在执行其他任务')
  root = getWorkspaceRoot()
  manualPlan = randomUUID()
  return manualPlan
}

export function releaseManualWorkflow(id: string) {
  if (manualPlan === id) {
    manualPlan = undefined
    wakeWorkflowScheduler()
  }
}

export function tickWorkflowScheduler(opts: { now?: Date } = {}) {
  if (!deps) return
  const now = opts.now ?? new Date()
  const currentRoot = getWorkspaceRoot()
  if (root !== currentRoot) {
    if (root) resetScheduleWorkspace()
    root = currentRoot
  }
  const plans = listWorkflowSchedules(root)
  for (const [key, item] of waiting) {
    if (!plans.some(plan => plan.enabled && plan.id === item.payload.scheduleId &&
        plan.productId === item.payload.productId && plan.planId === item.payload.planId &&
        computeLastDueAt(plan, item.due)?.getTime() === item.due.getTime())) waiting.delete(key)
  }
  for (const plan of plans) {
    if (!isDueNow(plan, now)) continue
    const due = computeLastDueAt(plan, now)!
    const key = slotKey(plan.id, due)
    if (waiting.has(key) || dispatched?.key === key) continue
    waiting.set(key, { key, due, payload: { executionId: randomUUID(), scheduleId: plan.id,
      productId: plan.productId, planId: plan.planId, reason: 'due' } })
  }
  const win = deps.getMainWindow()
  const hasWindow = !!win && !win.isDestroyed()
  if (hasWindow && rendererReady && !manualPlan && !dispatched && !deps.agentBusy()) {
    const next = [...waiting.values()].sort((a, b) => a.due.getTime() - b.due.getTime())[0]
    if (next) {
      try {
        dispatched = next
        win.webContents.send(IPC.SCHEDULE_TRIGGER, next.payload)
        waiting.delete(next.key)
      } catch (error) {
        dispatched = undefined
        console.warn('[ftcs:schedule] send trigger failed', error)
      }
    }
  }
  try {
    deps.checkSuggestions(dailyScheduleDue(readDailySchedule(currentRoot), now), !!(manualPlan || dispatched || (hasWindow && waiting.size)))
  } catch (error) {
    console.warn('[ftcs:suggestions] check failed', error)
  }
}

export function handleScheduleRunResult(input: { scheduleId: string; executionId?: string; skipped?: boolean }) {
  const plan = dispatched
  if (!plan || plan.payload.executionId !== input.executionId ||
      plan.payload.scheduleId !== input.scheduleId || root !== getWorkspaceRoot()) return
  dispatched = undefined
  if (input.skipped) {
    waiting.set(plan.key, plan)
    // Allow the renderer to finish updating its busy state before redelivery.
    return
  }
  markWorkflowScheduleRun(input.scheduleId, plan.due.toISOString(), root)
  wakeWorkflowScheduler()
}
