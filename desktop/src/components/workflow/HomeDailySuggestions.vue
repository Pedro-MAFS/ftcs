<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import type { DailyList } from '../../../shared/daily-suggestions'
import Icon from '../shared/Icon.vue'

const list = ref<DailyList | null>(null)
const error = ref('')
const retrying = ref(false)
const state = computed(() => list.value?.generation.state)
const summary = computed(() => {
  if (error.value) return error.value
  const generation = list.value?.generation
  switch (generation?.state) {
    case 'queued': return '已排队，等待智能体空闲'
    case 'running': return '正在生成今日建议…'
    case 'failed': return generation.error || '今日建议生成失败'
    case 'cancelled': return generation.error || '今日建议生成已取消'
    case 'ready':
      if (generation.outcome === 'insufficient_data') return generation.note || '工作区的业务资料还不足以生成建议。'
      if (generation.outcome === 'nothing_due') return generation.note || '今天暂无需要跟进的事项。'
      return ''
    default: return '正在读取今日建议…'
  }
})

let active = false
let revision = 0
let unsubscribe: (() => void) | undefined
let timer: ReturnType<typeof setInterval> | undefined

async function refresh(retry = false) {
  if (!active || document.visibilityState === 'hidden') return
  const version = ++revision
  try {
    if (!window.ftcs) throw new Error('桌面服务尚未连接')
    const current = retry ? await window.ftcs.retryDailySuggestions() : await window.ftcs.ensureDailySuggestions()
    if (version === revision) {
      list.value = current
      error.value = ''
    }
  } catch (err) {
    if (version === revision) {
      list.value = null
      error.value = err instanceof Error ? err.message : '读取今日建议失败'
    }
  }
}

function onVisible() { void refresh() }
async function retry() {
  if (retrying.value) return
  retrying.value = true
  try { await refresh(true) } finally { retrying.value = false }
}

function start() {
  if (active) return
  active = true
  unsubscribe = window.ftcs?.onDailySuggestionsChanged?.(onVisible)
  document.addEventListener('visibilitychange', onVisible)
  timer = setInterval(onVisible, 30_000)
  onVisible()
}
function stop() {
  active = false
  revision++
  unsubscribe?.()
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisible)
}
onMounted(start)
onActivated(start)
onDeactivated(stop)
onUnmounted(stop)
</script>

<template>
  <section class="home-suggestions" aria-labelledby="home-suggestions">
    <Icon name="sparkles" :size="18" />
    <div>
      <h2 id="home-suggestions">今日工作</h2>
      <p v-if="summary" role="status">{{ summary }}</p>
      <button v-if="error || state === 'failed' || state === 'cancelled'" type="button" :disabled="retrying" @click="retry">重试</button>
      <ol v-if="state === 'ready' && list?.items.length">
        <li v-for="item in list.items" :key="item.id">{{ item.title }}</li>
      </ol>
    </div>
  </section>
</template>
