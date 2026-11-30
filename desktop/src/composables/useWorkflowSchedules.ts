import { computed, ref, shallowRef } from 'vue'
import type { ScheduleContext, ScheduleList } from '../../shared/schedule'
import { useWorkspaceLayout } from './useWorkspaceLayout'

const listing = shallowRef<ScheduleList>()
const schedules = computed(() => listing.value?.schedules ?? [])
const loading = ref(false)
const listError = ref('')
let request = 0

export const scheduleHistoryView = shallowRef<{ id: string; name: string; context: ScheduleContext } | null>(null)

export function openScheduleHistory(id: string, name: string) {
  if (!listing.value) return
  const layout = useWorkspaceLayout()
  if (layout.fill.value === 'main') layout.exitFill()
  if (layout.agentCollapsed.value) layout.toggleAgentCollapsed()
  scheduleHistoryView.value = { id, name, context: listing.value.context }
}

async function reloadSchedules() {
  const id = ++request
  loading.value = true
  listError.value = ''
  try {
    const result = await window.ftcs?.listWorkflowSchedules?.()
    if (id !== request) return
    if (!result?.ok) throw new Error('无法读取定时任务')
    const viewed = scheduleHistoryView.value?.context
    if (viewed && (viewed.root !== result.context.root || viewed.generation !== result.context.generation))
      scheduleHistoryView.value = null
    listing.value = result
  } catch (error) {
    if (id === request) {
      listing.value = undefined
      listError.value = error instanceof Error ? error.message : String(error)
    }
  } finally {
    if (id === request) loading.value = false
  }
}

export function useWorkflowSchedules() {
  return { listing, schedules, loading, listError, reloadSchedules }
}
