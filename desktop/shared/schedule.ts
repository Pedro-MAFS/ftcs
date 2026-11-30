import type { TaskRecord } from '../electron/tasks/lifecycle'
import type { WorkflowSchedule } from '../electron/schedule/workflow-schedule-types'
import type { DailyHomeList, DailyList } from './daily-suggestions'

export const dailyScheduleId = 'generate-daily-suggestions'
export type ScheduleContext = DailyHomeList['workspaceContext']
export interface DailyScheduleSettings {
  enabled: boolean
  timeLocal: string
}
export interface ScheduleList {
  ok: boolean
  context: ScheduleContext
  schedules: WorkflowSchedule[]
  daily: DailyScheduleSettings
  dailyState?: DailyList['generation']['state']
}
export interface HistoryPart {
  id: string
  label: string
  detail?: string
  text: string
}
export interface ScheduleHistory {
  tasks: TaskRecord[]
  selectedId: string
  parts: HistoryPart[]
  notice?: string
}
