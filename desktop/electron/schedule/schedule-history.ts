import type { TaskRecord } from '../tasks/lifecycle'
import { dailyScheduleId } from '../../shared/schedule'

export function scheduleTasks(id: string, records: TaskRecord[]): TaskRecord[] {
  if (!id) throw new Error('请选择定时任务')
  return records.filter(task => id === dailyScheduleId
    ? task.task_type === dailyScheduleId
    : task.origin === 'schedule' && task.schedule_id === id)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
}
