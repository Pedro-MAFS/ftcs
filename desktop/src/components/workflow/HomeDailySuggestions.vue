<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { localDay, type DailyHomeList, type DailyItemRef, type FeedbackChoice } from '../../../shared/daily-suggestions'
import { useMainViewTabs } from '../../composables/useMainViewTabs'
import { useWorkspace } from '../../composables/useWorkspace'
import { showToast } from '../../composables/useToast'
import ConfirmDialog from '../shared/ConfirmDialog.vue'
import { pendingMailTarget } from '../mailbox/mail-navigation'
import { pendingRelease, unsavedReview } from './daily-navigation'
import Icon from '../shared/Icon.vue'
import DailySuggestionRows from './DailySuggestionRows.vue'

const list = ref<DailyHomeList | null>(null)
const tabs = useMainViewTabs()
const { selectProduct, activeProductId } = useWorkspace()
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
  const productBefore = activeProductId.value
  const valid = (product = productBefore) => isCurrent(row) && request === navigation && activeProductId.value === product &&
    list.value?.items.some(item => item.id === id && item.feedback.state === 'pending')
  discardFor.value = ''
  delete errors.value[id]
  try {
    const target = await window.ftcs!.resolveDailySuggestionTarget(row)
    if (!valid()) return
    if (target.kind === 'mail_message') {
      const state = await window.ftcs!.mailbox.snapshot()
      if (!valid()) return
      if (state.active !== target.account_id || state.context.root !== row.workspaceContext.root)
        throw new Error('当前托管邮箱已改变')
      pendingMailTarget.value = { context: state.context, account: target.account_id, contact: target.contact_id, message: target.message_id, suggestion: true }
      await tabs.openPageTab('mailbox')
    } else if (target.kind === 'site_commit') {
      pendingRelease.value = { root: row.workspaceContext.root, commit: target }
      await tabs.openPageTab('site')
    } else {
      const edits = unsavedReview.value
      if (edits && (edits.product !== target.product_id || (target.kind === 'outreach_draft' &&
          (edits.lead !== target.lead_id || edits.recipient !== target.recipient_key || edits.draftId !== target.draft_id)))) {
        if (!discardApproved) { discardFor.value = id; return }
        edits.discard()
      }
      if (target.product_id !== activeProductId.value) {
        await selectProduct(target.product_id)
        if (!valid(target.product_id)) return
      }
      if (target.kind === 'explore') await tabs.openPageTab('explore')
      else {
        const query = { productId: target.product_id, leadId: target.lead_id, suggestion: row.itemId + '/' + request }
        if (target.kind === 'lead') await tabs.openPageTab('leads', query)
        else await tabs.openPageTab('email', { ...query, recipientKey: target.recipient_key, draftId: target.draft_id })
      }
    }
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
    let current: DailyHomeList | null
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
