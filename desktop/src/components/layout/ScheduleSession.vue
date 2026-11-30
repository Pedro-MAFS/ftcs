<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { ScheduleContext, ViewedSession } from '../../../shared/schedule'
import type { TaskRecord } from '../../../electron/tasks/lifecycle'
import { SESSION_STATUS_LABELS, SKILL_LABELS, type CopySessionSource } from './copy-agent-session'
import AgentTimeline from './AgentTimeline.vue'

const props = defineProps<{ view: { context: ScheduleContext; id: string; name: string } }>()
const filter = ref('')
const tasks = shallowRef<TaskRecord[]>([])
const selected = computed(() => filter.value ? tasks.value.find(t => t.task_id === filter.value) : tasks.value[0])
const groups = computed(() => {
  const runs = new Map<string, TaskRecord[]>()
  for (const task of tasks.value) {
    const id = task.execution_id ?? task.task_id
    if (!runs.has(id)) runs.set(id, [])
    runs.get(id)!.unshift(task)
  }
  return [...runs.values()]
})
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
const session = shallowRef<ViewedSession>()
const copySource = computed<Omit<CopySessionSource, 'copiedAt'> | null>(() => {
  const task = selected.value
  const items = session.value?.items
  if (!task?.session_id || !items?.length) return null
  return {
    items, skill: task.task_type, status: task.state, sessionId: task.session_id,
    productId: task.scope?.product_id ?? '', meta: [], awaiting: null,
  }
})
defineExpose({ copySource })
const listError = ref('')
const loaded = ref(false)
let token = ''
let revision = 0
let offSession: (() => void) | undefined
let offDaily: (() => void) | undefined
let offAgent: (() => void) | undefined
const errorText = (err: unknown) => String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': Error: /, '')

async function refresh() {
  const request = ++revision
  try {
    const records = await window.ftcs!.getScheduleHistory(props.view.context, props.view.id)
    if (request !== revision) return
    tasks.value = records
    if (filter.value && !records.some(t => t.task_id === filter.value)) filter.value = ''
    loaded.value = true
    listError.value = ''
  } catch (err) {
    if (request !== revision) return
    tasks.value = []
    listError.value = errorText(err)
  }
}
function close() {
  if (token) void window.ftcs!.closeScheduleSession(token).catch(() => {})
  token = ''
}
async function open() {
  close()
  session.value = undefined
  const task = selected.value
  if (!task?.session_id) return
  const current = token = crypto.getRandomValues(new Uint32Array(4)).join('-')
  try {
    await window.ftcs!.openScheduleSession(props.view.context, props.view.id, task.task_id, current)
  } catch (err) {
    if (current === token) session.value = { items: [], notice: errorText(err) }
  }
}
watch(() => [selected.value?.task_id, selected.value?.session_id].join('/'), open)
onMounted(() => {
  offSession = window.ftcs!.onScheduleSession(update => {
    if (update.token === token) session.value = update
  })
  offDaily = window.ftcs?.onDailySuggestionsChanged?.(refresh)
  offAgent = window.ftcs?.onAgentEvent?.(event => {
    if (event.type === 'task.changed' && event.task.schedule_id === props.view.id) void refresh()
  })
  void refresh()
})
onUnmounted(() => { revision++; close(); offSession?.(); offDaily?.(); offAgent?.() })
</script>

<template>
  <div class="session-controls">
    <strong>{{ view.name }}</strong>
    <select v-if="tasks.length > 1" v-model="filter" class="text-input" aria-label="选择执行会话">
      <option value="">跟随最近执行的步骤</option>
      <optgroup v-for="group in groups" :key="group[0].task_id" :label="time(group[0].started_at)">
        <option v-for="task in group" :key="task.task_id" :value="task.task_id">{{ SKILL_LABELS[task.task_type] || task.task_type }} · {{ SESSION_STATUS_LABELS[task.state] }}</option>
      </optgroup>
    </select>
    <span v-if="selected">{{ time(selected.started_at) }} · {{ SESSION_STATUS_LABELS[selected.state] }}</span>
    <span v-if="listError || session?.notice" role="alert">{{ listError || session?.notice }}
      <button class="btn-ghost" @click="listError ? refresh() : open()">重试</button>
    </span>
  </div>
  <AgentTimeline :key="selected?.session_id" viewed :items="session?.items ?? []"
    :empty-label="listError || session?.notice ? '' : !loaded ? '正在读取…' : !selected ? '暂无执行记录' :
      !selected.session_id ? selected.message || '尚未创建会话' : !session ? '正在打开会话…' : '会话暂无消息'" />
</template>

<style scoped>
.session-controls { display: grid; gap: 5px; padding: 9px 12px; border-bottom: 1px solid var(--border-subtle); }
.session-controls strong { color: var(--text); font-size: 13px; }
.session-controls span { color: var(--text-secondary); font-size: 12px; }
.session-controls select { width: 100%; min-width: 0; }
</style>
