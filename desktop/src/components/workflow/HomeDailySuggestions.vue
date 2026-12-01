<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { canAppendDailySuggestions, latestGeneration, canRetryDailyGeneration, localDay, type DailyHomeList, type DailyItemRef, type FeedbackChoice } from '../../../shared/daily-suggestions'
import { showToast } from '../../composables/useToast'
import ConfirmDialog from '../shared/ConfirmDialog.vue'
import { useDailySuggestionNavigation } from './daily-navigation'
import Icon from '../shared/Icon.vue'
import DailySuggestionRows from './DailySuggestionRows.vue'

const list = ref<DailyHomeList | null>(null)
const navigate = useDailySuggestionNavigation()
const busy = ref(new Set<string>())
const errors = ref<Record<string, string>>({})
const skipId = ref('')
const reason = ref('')
const discardFor = ref('')
const skipItem = computed(() => list.value?.items.find(i => i.id === skipId.value && i.feedback.state === 'pending'))
let navigation = 0

function itemRef(id: string): DailyItemRef {
  const current = list.value!
  return { workspaceContext: { ...current.workspaceContext }, date: current.date, attemptId: current.generation.attempt_id, itemId: id }
}
function isCurrent(row: DailyItemRef) {
  return active && row.date === localDay() && row.attemptId === list.value?.generation.attempt_id &&
    row.workspaceContext.generation === list.value?.workspaceContext?.generation &&
    row.workspaceContext.root === list.value?.workspaceContext?.root
}
function errorText(err: unknown) {
  return (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': Error: /, '')
}
async function feedback(id: string, choice: FeedbackChoice) {
  if (!id || busy.value.has(id)) return
  const row = itemRef(id)
  busy.value.add(id)
  delete errors.value[id]
  try {
    const result = await window.ftcs!.setDailySuggestionFeedback(row, choice)
    if (!isCurrent(row)) return
    // Terminal feedback is immutable. Merge committed rows even if two IPC replies arrive out of order.
    revision++
    const committed = new Map(result.list.items.filter(i => i.feedback.state !== 'pending').map(i => [i.id, i.feedback]))
    for (const item of list.value!.items) item.feedback = committed.get(item.id) ?? item.feedback
    if (result.conflict) showToast('该建议已处理，已显示最新反馈')
    if (skipId.value === id) skipId.value = ''
  } catch (err) {
    if (isCurrent(row)) errors.value[id] = errorText(err)
  } finally { busy.value.delete(id) }
}
async function openTarget(id: string, discardApproved = false) {
  const row = itemRef(id)
  const request = ++navigation
  const valid = () => isCurrent(row) && request === navigation &&
    !!list.value?.items.some(item => item.id === id && item.feedback.state === 'pending')
  discardFor.value = ''
  delete errors.value[id]
  try {
    if (await navigate(row, valid, discardApproved) === 'confirm') discardFor.value = id
  } catch (err) {
    if (active && request === navigation) errors.value[id] = errorText(err)
  }
}
watch(() => [list.value?.generation.attempt_id, list.value?.workspaceContext?.generation, list.value?.workspaceContext?.root].join('/'), () => {
  navigation++
  skipId.value = discardFor.value = reason.value = ''
  errors.value = {}
})
const today = ref(localDay())
const readError = ref('')
const loaded = ref(false)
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
  const batch = list.value?.append
  if (batch) {
    if (batch.state === 'queued') return '下一步建议已排队，等待智能体空闲'
    if (batch.state === 'running') return '正在获取下一步建议…'
    if (batch.state === 'failed') return '获取下一步建议失败'
    if (batch.state === 'cancelled') return '已取消获取下一步建议'
    if (batch.state === 'ready' && batch.added_count === 0) return '暂时没有新的建议'
  }
  switch (generation.value?.state) {
    case 'queued': return '已排队，等待智能体空闲'
    case 'running': return '正在生成今日建议…'
    case 'failed': return '今日建议生成失败'
    case 'cancelled': return '今日建议生成已取消'
    case 'ready':
      if (generation.value.outcome === 'insufficient_data') return '工作区资料还不足以生成今日建议。'
      if (generation.value.outcome === 'nothing_due') return '今天暂无需要跟进的事项。'
      return ''
    default: return loaded.value ? '今日建议尚未生成。' : '正在读取今日建议…'
  }
})

const canAppend = computed(() => !!list.value && canAppendDailySuggestions(list.value))
const canRetry = computed(() => canRetryDailyGeneration(generation.value))
const detail = computed(() => {
  const latest = list.value && latestGeneration(list.value)
  const message = readError.value || (latest?.state === 'ready' ? latest.note : latest?.error)
  return message?.trim() === status.value ? '' : message?.trim()
})

let active = false
let revision = 0
let unsubscribe: (() => void) | undefined
let timer: ReturnType<typeof setTimeout> | undefined

async function refresh(mode: 'ensure' | 'read' | 'retry' | 'append' = 'ensure') {
  if (!active || document.visibilityState === 'hidden') return
  const version = ++revision
  today.value = localDay()
  if (list.value && list.value.date !== today.value) list.value = null
  try {
    const ftcs = window.ftcs
    if (!ftcs) throw new Error('桌面服务尚未连接')
    let current: DailyHomeList | null
    if (mode === 'read') current = await ftcs.getDailySuggestions()
    else if (mode === 'retry') current = await ftcs.retryDailySuggestions()
    else if (mode === 'append') {
      const day = list.value
      if (!day || !canAppendDailySuggestions(day)) return
      current = await ftcs.appendDailySuggestions({
        date: day.date, attemptId: latestGeneration(day).attempt_id, workspaceContext: { ...day.workspaceContext },
      })
    } else current = await ftcs.ensureDailySuggestions()
    if (version !== revision) return
    today.value = localDay()
    loaded.value = true
    list.value = current?.date === today.value ? current : null
    readError.value = ''
  } catch (err) {
    if (version === revision) {
      if (mode === 'append') {
        showToast(errorText(err))
        return
      }
      list.value = null
      const message = err instanceof Error ? err.message : String(err ?? '')
      readError.value = message.replace(/^Error invoking remote method '[^']+': Error: /, '').trim() || '读取今日建议失败'
    }
  }
}

function onVisible() { void refresh() }
defineExpose({ reload: () => refresh('read') })
async function requestGeneration(mode: 'retry' | 'append') {
  if (retrying.value) return
  retrying.value = true
  try { await refresh(readError.value ? 'read' : mode) } finally { retrying.value = false }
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
  loaded.value = false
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
      <button v-if="canAppend" class="btn-secondary" type="button" :disabled="retrying" @click="requestGeneration('append')">获取下一步建议</button>
      <slot />
    </header>

    <div v-if="status" class="daily-status">
      <div role="status">
        <p>{{ status }}</p>
        <p v-if="detail" class="daily-status__detail">{{ detail }}</p>
      </div>
      <button v-if="readError || canRetry" class="btn-secondary" type="button" :disabled="retrying" @click="requestGeneration('retry')">
        {{ readError ? '重新读取' : generation?.state === 'ready' ? '重新生成' : '重试' }}
      </button>
    </div>

    <div v-if="work && list" :key="list.date + '/' + list.generation.attempt_id">
      <DailySuggestionRows v-if="work.pending.length" :items="work.pending" :busy="busy" :errors="errors"
        @open="openTarget" @done="id => feedback(id, { state: 'done' })"
        @skip="id => { skipId = id; reason = ''; delete errors[id] }" />
      <div v-if="work.history.length" class="daily-history">
        <details v-for="group in work.history" :key="group.label">
          <summary>{{ group.label }}（{{ group.items.length }}）</summary>
          <DailySuggestionRows :items="group.items" />
        </details>
      </div>
    </div>
    <ConfirmDialog :open="!!skipItem" title="将建议标为不适用" :message="skipItem?.title ?? ''"
      confirm-label="确认不适用" :busy="busy.has(skipId)" @cancel="skipId = ''"
      @confirm="feedback(skipId, { state: 'not_applicable', reason })">
      <label class="daily-feedback-label">原因（选填）<textarea v-model="reason" rows="3" class="text-input" /></label>
      <p v-if="errors[skipId]" role="alert">{{ errors[skipId] }}</p>
    </ConfirmDialog>
    <ConfirmDialog :open="!!discardFor" title="有未保存的开发信" message="打开这条建议将切换编辑对象，放弃当前修改吗？"
      confirm-label="放弃修改并前往" @cancel="discardFor = ''" @confirm="openTarget(discardFor, true)" />
  </section>
</template>
