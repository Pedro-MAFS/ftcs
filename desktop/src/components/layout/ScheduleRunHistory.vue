<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { ScheduleContext, ScheduleHistory } from '../../../shared/schedule'
import { SKILL_LABELS } from './copy-agent-session'

const props = defineProps<{ view: { context: ScheduleContext; id: string; name: string } }>()
defineEmits<{ close: [] }>()
const filter = ref('')
const history = shallowRef<ScheduleHistory>()
const error = ref('')
const selected = computed(() => history.value?.tasks.find(task => task.task_id === history.value?.selectedId))
const labels = { preparing: '准备中', running: '运行中', succeeded: '已完成', partial: '部分完成',
  cancelled: '已取消', failed: '失败', interrupted: '已中断' }
const steps = computed(() => {
  const groups = new Map<string, NonNullable<typeof history.value>['tasks']>()
  for (const task of history.value?.tasks ?? []) {
    const id = task.execution_id ?? task.task_id
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.unshift(task)
  }
  return [...groups.values()]
})
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })
const name = (skill: string) => skill === 'generate-daily-suggestions' ? '生成今日工作建议' : SKILL_LABELS[skill] || skill

let open = true
let reading = false
let pending = false
let timer: ReturnType<typeof setTimeout> | undefined
let offDaily: (() => void) | undefined
let offAgent: (() => void) | undefined
async function refresh() {
  if (!open) return
  clearTimeout(timer)
  if (reading) { pending = true; return }
  reading = true
  const id = filter.value
  try {
    const result = await window.ftcs!.getScheduleHistory(props.view.context, props.view.id, id || undefined)
    if (open && id === filter.value) {
      history.value = result
      error.value = ''
    }
  } catch (err) {
    if (open && id === filter.value) {
      history.value = undefined
      error.value = String(err instanceof Error ? err.message : err).replace(/^Error invoking remote method '[^']+': Error: /, '')
    }
  } finally {
    reading = false
    if (open && pending) {
      pending = false
      void refresh()
    } else if (open && selected.value && (!selected.value.finished_at ||
        Date.now() - Date.parse(selected.value.finished_at) < 15_000)) {
      timer = setTimeout(refresh, 2000)
    }
  }
}
watch(filter, () => { history.value = history.value && { ...history.value, selectedId: '', parts: [] }; void refresh() })
onMounted(() => {
  offDaily = window.ftcs?.onDailySuggestionsChanged?.(refresh)
  offAgent = window.ftcs?.onAgentEvent?.(event => {
    if (event.type === 'task.changed' && event.task.schedule_id === props.view.id) void refresh()
  })
  void refresh()
})
onUnmounted(() => { open = false; clearTimeout(timer); offDaily?.(); offAgent?.() })
</script>

<template>
  <header class="agent-panel__head">
    <strong>执行记录</strong>
    <button type="button" class="btn-ghost" @click="$emit('close')">返回聊天</button>
  </header>
  <section class="schedule-history">
    <h3>{{ view.name }}</h3>
    <label v-if="steps.length" class="history-filter">
      <span>执行记录</span>
      <select v-model="filter" class="text-input">
        <option value="">跟随最近一次执行</option>
        <optgroup v-for="group in steps" :key="group[0].task_id" :label="time(group[0].started_at)">
          <option v-for="task in group" :key="task.task_id" :value="task.task_id">
            {{ name(task.task_type) }} · {{ labels[task.state] }}
          </option>
        </optgroup>
      </select>
    </label>
    <p v-if="error" role="alert">{{ error }} <button class="btn-ghost" @click="refresh">重试</button></p>
    <p v-else-if="!history">正在读取执行记录…</p>
    <p v-else-if="!steps.length">暂无执行记录。任务启动后可在这里查看。</p>
    <template v-if="selected">
      <p class="history-meta">{{ time(selected.started_at) }} · {{ labels[selected.state] }}</p>
      <p v-if="selected.message">{{ selected.message }}</p>
      <p v-if="history?.notice" role="status">{{ history.notice }} <button class="btn-ghost" @click="refresh">重试</button></p>
      <article v-for="part in history?.parts" :key="part.id">
        <strong>{{ part.label }}</strong>
        <pre v-if="part.text">{{ part.text }}</pre>
        <details v-if="part.detail"><summary>查看工具输出</summary><pre>{{ part.detail }}</pre></details>
      </article>
    </template>
  </section>
</template>

<style scoped>
.schedule-history { flex: 1; min-height: 0; overflow: auto; padding: 12px; color: var(--text); font-size: 13px; }
h3 { font-size: 15px; margin: 0 0 12px; }
.history-filter { display: grid; gap: 5px; }
.history-filter select { width: 100%; min-width: 0; }
.history-filter span, .history-meta { color: var(--text-secondary); }
article { padding: 10px 0; border-top: 1px solid var(--border-subtle); overflow-wrap: anywhere; }
article strong { font-size: 12px; }
pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; margin: 5px 0; }
summary { cursor: pointer; color: var(--text-secondary); }
</style>
