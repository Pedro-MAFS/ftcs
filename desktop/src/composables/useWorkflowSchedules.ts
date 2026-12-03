import { computed, ref, shallowRef } from 'vue'
import type { ScheduleList } from '../../shared/schedule'
import { executionHistoryView, openExecutionHistory } from './useExecutionHistory'

const listing = shallowRef<ScheduleList>()
const schedules = computed(() => listing.value?.schedules ?? [])
const loading = ref(false)
const listError = ref('')
let request = 0

export function openScheduleHistory(id: string, name: string) {
  if (listing.value) openExecutionHistory({ kind: 'schedule', id, name, context: listing.value.context })
}

async function reloadSchedules() {
  const id = ++request
  loading.value = true
  listError.value = ''
  try {
    const result = await window.ftcs?.listWorkflowSchedules?.()
    if (id !== request) return
    if (!result?.ok) throw new Error('无法读取定时任务')
    const viewed = executionHistoryView.value
    if (viewed?.kind === 'schedule' && (viewed.context.root !== result.context.root || viewed.context.generation !== result.context.generation))
      executionHistoryView.value = null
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
