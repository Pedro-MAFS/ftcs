<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import { localDay, type DailyList } from '../../../shared/daily-suggestions'
import Icon from '../shared/Icon.vue'
import DailySuggestionRows from './DailySuggestionRows.vue'

const list = ref<DailyList | null>(null)
const today = ref(localDay())
const readError = ref('')
const retrying = ref(false)
const generation = computed(() => list.value?.generation)
const date = computed(() => list.value?.date ?? today.value)
const calendar = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' })
const dateLabel = computed(() => calendar.format(new Date(date.value + 'T00:00:00Z')))

const work = computed(() => {
  const current = list.value
  if (current?.generation.state !== 'ready' || current.generation.outcome !== 'has_items') return null
  const pending = current.items.filter(item => item.feedback.state === 'pending')
  const done = current.items.filter(item => item.feedback.state === 'done')
  const skipped = current.items.filter(item => item.feedback.state === 'not_applicable')
  const applicable = pending.length + done.length
  let progress = '今日建议均已标记为不适用'
  if (applicable) {
    const remaining = pending.length ? `待处理 ${pending.length} 项` : '今日适用事项已完成'
    progress = `${remaining} · 已完成 ${done.length}/${applicable}`
  }
  return {
    pending, progress,
    history: [
      { label: '已完成', items: done },
      { label: '不适用', items: skipped },
    ].filter(group => group.items.length),
  }
})

const status = computed(() => {
  if (readError.value) return '读取今日建议失败'
  switch (generation.value?.state) {
    case 'queued': return '已排队，等待智能体空闲'
    case 'running': return '正在生成今日建议…'
    case 'failed': return '今日建议生成失败'
    case 'cancelled': return '今日建议生成已取消'
    case 'ready':
      if (generation.value.outcome === 'insufficient_data') return '工作区资料还不足以生成今日建议。'
      if (generation.value.outcome === 'nothing_due') return '今天暂无需要跟进的事项。'
      return ''
    default: return '正在读取今日建议…'
  }
})

const canRetry = computed(() => generation.value?.state === 'failed' || generation.value?.state === 'cancelled')
const detail = computed(() => {
  const message = readError.value || (canRetry.value ? generation.value?.error : generation.value?.note)
  return message?.trim() === status.value ? '' : message?.trim()
})

let active = false
let revision = 0
let unsubscribe: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined

async function refresh(mode: 'ensure' | 'read' | 'retry' = 'ensure') {
  if (!active || document.visibilityState === 'hidden') return
  const version = ++revision
  today.value = localDay()
  if (list.value && list.value.date !== today.value) list.value = null
  try {
    const ftcs = window.ftcs
    if (!ftcs) throw new Error('桌面服务尚未连接')
    let current: DailyList | null
    if (mode === 'read') current = await ftcs.getDailySuggestions()
    else if (mode === 'retry') current = await ftcs.retryDailySuggestions()
    else current = await ftcs.ensureDailySuggestions()
    if (version !== revision) return
    today.value = localDay()
    list.value = current?.date === today.value ? current : null
    readError.value = ''
  } catch (err) {
    if (version === revision) {
      list.value = null
      const message = err instanceof Error ? err.message : String(err ?? '')
      readError.value = message.replace(/^Error invoking remote method '[^']+': Error: /, '').trim() || '读取今日建议失败'
    }
  }
}

function onVisible() { void refresh() }
async function retry() {
  if (retrying.value) return
  retrying.value = true
  try { await refresh(readError.value ? 'read' : 'retry') } finally { retrying.value = false }
}

function scheduleRefresh() {
  const now = new Date()
  const midnight = new Date(now)
  midnight.setHours(24, 0, 0, 0)
  timer = setTimeout(() => {
    onVisible()
    scheduleRefresh()
  }, Math.min(30_000, midnight.getTime() - now.getTime()))
}

function start() {
  if (active) return
  active = true
  unsubscribe = window.ftcs?.onDailySuggestionsChanged?.(onVisible)
  document.addEventListener('visibilitychange', onVisible)
  scheduleRefresh()
  onVisible()
}
function stop() {
  active = false
  revision++
  list.value = null
  readError.value = ''
  unsubscribe?.()
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', onVisible)
}
onMounted(start)
onActivated(start)
onDeactivated(stop)
onUnmounted(stop)
</script>

<template>
  <section class="home-suggestions" aria-labelledby="home-suggestions">
    <header class="daily-heading">
      <div class="daily-heading__title">
        <Icon name="sparkles" :size="18" />
        <h2 id="home-suggestions">今日工作</h2>
        <time :datetime="date">{{ dateLabel }}</time>
      </div>
      <span class="daily-progress" role="status">{{ work?.progress }}</span>
    </header>

    <div v-if="status" class="daily-status">
      <div role="status">
        <p>{{ status }}</p>
        <p v-if="detail" class="daily-status__detail">{{ detail }}</p>
      </div>
      <button v-if="readError || canRetry" class="btn-secondary" type="button" :disabled="retrying" @click="retry">
        {{ readError ? '重新读取' : '重试' }}
      </button>
    </div>

    <div v-if="work && list" :key="list.date + '/' + list.generation.attempt_id">
      <DailySuggestionRows v-if="work.pending.length" :items="work.pending" />
      <div v-if="work.history.length" class="daily-history">
        <details v-for="group in work.history" :key="group.label">
          <summary>{{ group.label }}（{{ group.items.length }}）</summary>
          <DailySuggestionRows :items="group.items" />
        </details>
      </div>
    </div>
  </section>
</template>
