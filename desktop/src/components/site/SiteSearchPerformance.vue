<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { SearchBinding } from '../../../shared/search-console'
import type { SavedPerformance, SearchMetrics } from '../../../shared/search-performance'

const props = defineProps<{ root: string; binding: SearchBinding; revision: number; busy: boolean; syncing: boolean }>()
defineEmits<{ sync: [] }>()
const saved = shallowRef<SavedPerformance>()
const error = ref('')
const selected = ref('')
const pageNumber = ref(1)
const trendMetric = ref<'clicks' | 'impressions'>('impressions')
const report = computed(() => saved.value?.report)
const page = computed(() => report.value?.pages.find(row => row.key === selected.value))
const rows = computed(() => page.value ? page.value.queries ?? [] : report.value?.pages ?? [])
const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / 20)))
const visible = computed(() => rows.value.slice((pageNumber.value - 1) * 20, pageNumber.value * 20))
const metrics: { key: keyof SearchMetrics; label: string }[] = [
  { key: 'clicks', label: '点击次数' }, { key: 'impressions', label: '展示次数' },
  { key: 'ctr', label: '点击率' }, { key: 'position', label: '平均排名' },
]
function format(key: keyof SearchMetrics, data?: SearchMetrics | null) {
  if (!data || (key === 'position' && !data.impressions)) return '—'
  if (key === 'ctr') return (100 * data.ctr).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '%'
  return data[key].toLocaleString('zh-CN', { maximumFractionDigits: 1 })
}
function showPage(key: string) { selected.value = key; pageNumber.value = 1 }
const trend = computed(() => {
  const data = report.value
  if (!data) return []
  const start = Date.parse(data.periods[0].startDate + 'T00:00:00Z')
  const byDate = new Map(data.days.map(day => [day.date, day]))
  return Array.from({ length: 28 }, (_, i) => {
    const date = new Date(start + i * 86400000).toISOString().slice(0, 10)
    return { date, value: byDate.get(date)?.[trendMetric.value] }
  })
})
const maxValue = computed(() => Math.max(1, ...trend.value.map(day => day.value ?? 0)))
watch(() => [props.root, props.binding.id, props.revision] as const, async (_, __, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  try {
    const result = await window.ftcs!.getSearchPerformance(props.root, props.binding.id)
    if (!current) return
    if (!result.ok) throw new Error(result.message)
    if (report.value?.id !== result.value.report?.id) showPage('')
    saved.value = result.value
    error.value = ''
  } catch (err) {
    if (current) error.value = err instanceof Error ? err.message : '读取搜索表现失败。'
  }
}, { immediate: true })
</script>

<template>
  <section class="performance" aria-label="搜索表现">
    <header>
      <div><h2>搜索表现</h2><small>{{ binding.productionUrl }}</small></div>
      <button class="primary" :disabled="busy" @click="$emit('sync')">{{ syncing ? '正在同步…' : '同步搜索数据' }}</button>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="saved?.latest?.status === 'failed'" role="status">上次同步失败 · {{ saved.latest.error }}<span v-if="report">。下方显示上次成功同步的数据。</span></p>
    <p v-if="!saved && !error">正在读取本地数据…</p>
    <p v-else-if="saved && !saved.latest">首次同步后可查看 Google 搜索带来的点击、展示和搜索词。</p>
    <template v-if="report">
      <p>上次同步成功于 {{ new Date(report.syncedAt).toLocaleString() }}<span v-if="report.latestDataDay"> · 最近有数据的日期 {{ report.latestDataDay }}</span></p>
      <p>本期 {{ report.periods[0].startDate }} 至 {{ report.periods[0].endDate }} · 上期 {{ report.periods[1].startDate }} 至 {{ report.periods[1].endDate }}（太平洋时间）</p>
      <p v-if="!report.days.length && !report.pages.length && !report.periods.some(period => period.total)" role="status">这两个统计周期内，Google 暂未返回已定稿的搜索表现数据。</p>
      <template v-else>
        <div class="totals">
          <div v-for="m in metrics" :key="m.key"><small>{{ m.label }}</small><strong>{{ format(m.key, report.periods[0].total) }}</strong><small>上期 {{ format(m.key, report.periods[1].total) }}</small></div>
        </div>
        <section>
          <header><h3>本期每日趋势</h3><select v-model="trendMetric" aria-label="每日趋势指标"><option value="impressions">展示次数</option><option value="clicks">点击次数</option></select></header>
          <div class="chart"><div v-for="d in trend" :key="d.date" :title="d.date + ' · ' + (d.value ?? '无数据')">
            <i v-if="d.value !== undefined" :style="{ height: Math.max(2, d.value / maxValue * 100) + '%' }"></i>
          </div></div>
          <div class="axis"><small>{{ report.periods[0].startDate }}</small><small>空白表示当天无返回数据</small><small>{{ report.periods[0].endDate }}</small></div>
        </section>
        <section>
          <header><h3>{{ page ? '页面搜索词' : '着陆页' }} · {{ rows.length }}</h3><button v-if="page" @click="showPage('')">返回着陆页</button></header>
          <p v-if="page">{{ page.key }} · {{ page.queryNotice || '仅展示 Google 返回的搜索词。' }}</p>
          <p v-else>按两期较高的展示量排序，前 10 个页面可查看搜索词。<span v-if="report.pageLimitReached">每期最多取回 2,500 个页面。</span></p>
          <p v-if="report.pages.some(p => p.queryNotice && !p.queries)" role="status">部分页面的搜索词未能同步，可重新同步。</p>
          <div v-if="rows.length" class="scroll"><table><thead><tr><th>{{ page ? '搜索词' : '页面' }}</th><th v-for="m in metrics" :key="m.key">{{ m.label }}<small>本期 / 上期</small></th></tr></thead>
            <tbody><tr v-for="r in visible" :key="r.id">
              <td><button v-if="!page && report.pages.find(p => p.id === r.id)?.queries" class="link" :title="r.key" @click="showPage(r.key)">{{ r.key }}</button><span v-else>{{ r.key }}</span></td>
              <td v-for="m in metrics" :key="m.key">{{ format(m.key, r.current) }}<small>{{ format(m.key, r.previous) }}</small></td>
            </tr></tbody>
          </table></div>
          <p v-else>{{ page ? 'Google 未返回该页的搜索词。' : 'Google 未返回着陆页明细。' }}</p>
          <nav v-if="pageCount > 1" aria-label="搜索表现分页"><button :disabled="pageNumber <= 1" @click="pageNumber--">上一页</button> {{ pageNumber }} / {{ pageCount }} <button :disabled="pageNumber >= pageCount" @click="pageNumber++">下一页</button></nav>
        </section>
      </template>
    </template>
  </section>
</template>

<style scoped>
.performance { display: grid; gap: 14px; min-width: 0; padding: 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-panel); }
header, .axis, nav { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
h2, h3, p { margin: 0; }
h2 { font-size: 20px; }
h3 { font-size: 15px; }
p, small { color: var(--text-secondary); overflow-wrap: anywhere; }
small { font-size: 12px; }
button, select { padding: 5px 9px; cursor: pointer; border: 1px solid var(--border); background: var(--bg-elevated); color: var(--text); border-radius: 6px; font: inherit; }
button:disabled { opacity: .55; cursor: default; }
.primary { background: var(--accent); border-color: var(--accent); color: white; }
.totals { display: grid; grid-template-columns: repeat(auto-fit,minmax(105px,1fr)); gap: 8px; }
.totals > div { display: grid; gap: 5px; border: 1px solid var(--border); padding: 12px; border-radius: 8px; }
strong { font-size: 20px; }
.chart { margin-top: 10px; display: flex; gap: 3px; height: 82px; border-bottom: 1px solid var(--border); }
.chart > div { flex: 1; display: flex; align-items: flex-end; }
.chart i { width: 100%; background: var(--accent); }
.axis, section > p, nav { margin-top: 6px; }
.scroll { margin-top: 8px; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
td, th { text-align: right; padding: 6px; border-bottom: 1px solid var(--border); }
td:first-child, th:first-child { text-align: left; overflow-wrap: anywhere; }
td small, th small { display: block; font-weight: normal; }
.link { background: none; border: 0; padding: 0; color: var(--accent); text-align: left; overflow-wrap: anywhere; }
nav { justify-content: flex-end; }
</style>
