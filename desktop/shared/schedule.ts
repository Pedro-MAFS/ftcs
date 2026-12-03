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
export interface ViewedSession {
  items: import('./agent-timeline').AgentTimelineItem[]
  notice?: string
}
export interface SessionViewUpdate extends ViewedSession {
  closed?: boolean
  token: string
}
