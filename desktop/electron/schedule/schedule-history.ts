import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { dailyScheduleId, type ScheduleHistory } from '../../shared/schedule'
import type { TaskRecord } from '../tasks/lifecycle'

export async function readScheduleHistory(
  root: string, id: string, taskId: string | undefined, records: TaskRecord[], client?: OpencodeClient | null,
): Promise<ScheduleHistory> {
  if (!id) throw new Error('请选择定时任务')
  const tasks = records.filter(task => id === dailyScheduleId
    ? task.task_type === dailyScheduleId
    : task.origin === 'schedule' && task.schedule_id === id)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
  const selected = taskId ? tasks.find(task => task.task_id === taskId) : tasks[0]
  const result: ScheduleHistory = { tasks, selectedId: selected?.task_id ?? '', parts: [] }
  if (!selected?.session_id) return result
  if (!client) return { ...result, notice: '智能体服务尚未连接，暂时无法读取会话内容。' }
  try {
    const reply = await client.session.messages({ sessionID: selected.session_id, directory: root })
    if (!reply.data || reply.error) throw new Error('session unavailable')
    let foundPrompt = false
    for (const { info, parts } of reply.data) {
      // A workflow session may later be reused for free chat.
      if (info.role === 'user') {
        if (foundPrompt) break
        foundPrompt = true
      }
      for (const part of parts) {
        if (part.type === 'text' && part.text.trim()) {
          result.parts.push({ id: part.id, label: info.role === 'user' ? '任务指令' : '智能体', text: part.text })
        } else if (part.type === 'tool') {
          const state = part.state
          const status = { pending: '等待', running: '执行中', completed: '完成', error: '失败' }[state.status]
          const output = state.status === 'completed' ? state.output : ''
          const preview = output.length > 4000 ? output.slice(0, 4000) + '\n（以下内容已省略）' : output
          result.parts.push({ id: part.id, label: part.tool + ' · ' + status, detail: preview,
            text: state.status === 'error' ? state.error : 'title' in state ? state.title || '' : '' })
        }
      }
    }
    return result
  } catch {
    return { ...result, notice: '暂时无法读取这次 OpenCode 会话，执行状态仍可查看。' }
  }
}
