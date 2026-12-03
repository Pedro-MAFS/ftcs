import { shallowRef } from 'vue'
import type { Context } from '../../electron/mailbox/types'
import type { ScheduleContext } from '../../shared/schedule'
import { useWorkspaceLayout } from './useWorkspaceLayout'

export type ExecutionHistoryView =
  | { kind: 'schedule'; id: string; name: string; context: ScheduleContext }
  | { kind: 'mail'; id: string; name: string; context: Context; account: string; attempt: string }

export const executionHistoryView = shallowRef<ExecutionHistoryView | null>(null)

export function openExecutionHistory(view: ExecutionHistoryView) {
  const layout = useWorkspaceLayout()
  if (layout.fill.value === 'main') layout.exitFill()
  if (layout.agentCollapsed.value) layout.toggleAgentCollapsed()
  executionHistoryView.value = view
}
