<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import type { Attempt, QueryResult, RunReview } from '../../../shared/keyword-review'
import { useMainViewTabs } from '../../composables/useMainViewTabs'

const props = defineProps<{ productId: string; runId: string; running: boolean; refresh: unknown }>()
const { openPageTab } = useMainViewTabs()
const report = ref<RunReview>()
const message = ref('')
const open = ref(false)
const filter = ref('全部')
let seq = 0
let timer: ReturnType<typeof setInterval> | undefined
async function load() {
  if (!open.value || !window.ftcs) return
  const n = ++seq
  try {
    const result = await window.ftcs.queryReview(props.productId, props.runId)
    if (seq === n) {
      report.value = result
      message.value = ''
    }
  } catch {
    if (seq === n) message.value = '暂时无法读取执行记录，请刷新重试'
  }
}
function schedule() {
  clearInterval(timer)
  if (open.value && props.running) timer = setInterval(load, 5000)
  void load()
}
watch([open, () => props.running], schedule)
watch(() => props.refresh, load)
watch([() => props.productId, () => props.runId], () => {
  seq++
  report.value = undefined
  filter.value = '全部'
  open.value = false
})
onActivated(schedule)
onDeactivated(() => clearInterval(timer))
onBeforeUnmount(() => {
  seq++
  clearInterval(timer)
})

const planned = computed(() => report.value?.rows.filter((r) => !r.excluded) ?? [])
const excluded = computed(() => report.value?.rows.filter((r) => r.excluded) ?? [])
const primary = (q: QueryResult) => q.attempts.filter((a) => a.role === 'primary')
const count = (q: QueryResult, kind: string) => q.companies.filter((c) => c.kind === kind).length
const totals = computed(() => {
  const rows = planned.value
  const added = rows.flatMap((q) => q.companies.filter((c) => c.kind === 'new'))
  return {
    tried: rows.filter((q) => primary(q).length).length,
    success: rows.filter((q) => primary(q).some((a) => a.ok)).length,
    cached: rows.filter((q) => q.cached).length,
    failed: rows.filter((q) => q.status === '失败').length,
    partial: rows.filter((q) => q.partial).length,
    skipped: rows.filter((q) => q.status === '未执行').length,
    unknown: rows.filter((q) => ['未知', '待核对', '已中断'].includes(q.status)).length,
    fresh: added.length,
    pending: added.filter((c) => !c.tier).length,
    high: added.filter((c) => c.tier === 'high').length,
    repeats: rows.reduce((sum, r) => sum + count(r, 'repeat'), 0),
  }
})
const visible = computed(() =>
  planned.value.filter((q) => {
    if (filter.value === '有重复') return !!count(q, 'repeat')
    if (filter.value === '有新增') return !!count(q, 'new')
    return filter.value === '全部' || filter.value === q.status
  }),
)
function label(a: Attempt) {
  if (a.ok == null) return props.running ? '等待结果' : '结果未知'
  if (!a.ok) return /LIMIT|QUOTA|BALANCE/.test(a.code ?? '') ? '配额或余额不足' : '请求失败 ' + (a.code || '')
  return [a.cached ? '命中缓存' : '成功', a.count == null ? '' : a.count + ' 条候选']
    .filter(Boolean)
    .join(' · ')
}
function outcome(q: QueryResult) {
  if (q.status === '筛选完成' && !q.companies.length)
    return report.value?.warning ? '结果待核对' : '未发现合适客户'
  return q.status
}
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
const tiers: Record<string, string> = { high: '高价值', medium: '中意向', low: '低意向', unknown: '评分未知' }
</script>

<template>
  <button class="btn-secondary btn-secondary--sm" :aria-expanded="open" @click="open = !open">
    {{ open ? '收起搜索词' : '本次搜索词' }}
  </button>
  <div v-if="open" class="results">
    <p v-if="message || !report">{{ message || '正在读取…' }}</p>
    <template v-else>
      <p v-if="report.warning">{{ report.warning }}</p>
      <template v-if="planned.length">
        <div class="overview">
          <strong>计划 {{ planned.length }} 条 · 版本 {{ report.version?.slice(0, 8) }}</strong>
          <select v-model="filter" class="text-input" aria-label="筛选搜索结果">
            <option
              v-for="item in ['全部', '未执行', '失败', '部分完成', '零候选', '有重复', '有新增']"
              :key="item"
            >
              {{ item }}
            </option>
          </select>
        </div>
        <template v-if="!report.warning?.includes('没有逐词')">
          <p>
            尝试 {{ totals.tried }} · 成功 {{ totals.success }}（缓存 {{ totals.cached }}）· 失败
            {{ totals.failed }} · 未执行 {{ totals.skipped }} · 部分完成 {{ totals.partial
            }}<span v-if="totals.unknown"> · 待核对 {{ totals.unknown }}</span>
          </p>
          <p>
            已确认新增 {{ totals.fresh }} 家 · 重复命中 {{ totals.repeats }} 次 · 待评分
            {{ totals.pending }} 家 · 高价值 {{ totals.high }} 家
          </p>
          <small v-if="report.scoredAt">按当前评分展示 · {{ time(report.scoredAt) }}</small>
        </template>
        <p v-if="!visible.length">没有符合筛选条件的词</p>
        <details v-for="q in visible" :key="q.query_id">
          <summary>
            <b>{{ q.word?.query || primary(q)[0]?.query || q.query_id }}</b>
            <span>{{ outcome(q) }}{{ q.cached ? ' · 缓存' : '' }}</span>
            <span v-if="q.count != null">候选 {{ q.count }}</span>
            <span v-if="primary(q).length > 1">尝试 {{ primary(q).length }} 次</span>
            <span v-if="count(q, 'new')">新增 {{ count(q, 'new') }}</span>
            <span v-if="count(q, 'repeat')">重复 {{ count(q, 'repeat') }}</span>
          </summary>
          <p>
            {{
              [
                q.query_id,
                q.word?.round,
                q.word?.site_id,
                q.word?.market,
                q.word?.language,
                q.word?.buyer_type,
              ]
                .filter(Boolean)
                .join(' · ')
            }}
          </p>
          <p v-if="q.word?.intent">{{ q.word.intent }}</p>
          <p v-if="q.reason">{{ q.reason }}</p>
          <p v-for="(a, i) in q.attempts" :key="i">
            {{ time(a.at) }} · {{ a.role === 'primary' ? '主搜' : '辅助' }} · {{ a.tool }} · {{ label(a) }}
            <small>{{
              [a.provider, a.query, a.language, a.region, a.include_domains?.join(', ')]
                .filter(Boolean)
                .join(' · ')
            }}</small>
          </p>
          <p v-for="c in q.companies" :key="c.id || c.name">
            <button v-if="c.id" class="company" @click="openPageTab('leads', { leadId: c.id })">
              {{ c.name }}
            </button>
            <span v-else>{{ c.name }}</span>
            · {{ c.kind === 'new' ? '首次发现' : c.kind === 'repeat' ? '重复命中' : '来源待核对' }} ·
            {{ c.tier ? tiers[c.tier] : '待评分' }}
          </p>
        </details>
      </template>
      <details v-if="excluded.length">
        <summary>未纳入本次 · {{ excluded.length }} 条</summary>
        <p v-for="r in excluded" :key="r.query_id">{{ r.word?.query || r.query_id }} · {{ r.reason }}</p>
      </details>
      <details v-if="report.unassigned.length">
        <summary>未关联调用 · {{ report.unassigned.length }} 次</summary>
        <p v-for="(a, i) in report.unassigned" :key="i">
          {{ time(a.at) }} · {{ a.tool }} · {{ a.query }} · {{ label(a) }}
        </p>
      </details>
    </template>
  </div>
</template>

<style scoped>
.results {
  font-size: 12px;
  margin: 10px 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
  max-height: 54vh;
  overflow: auto;
}
.overview {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
select.text-input {
  width: auto;
  height: 28px;
  font-size: 12px;
}
summary {
  cursor: pointer;
  padding: 10px 0;
  line-height: 1.8;
}
summary span {
  color: var(--text-muted);
  margin-left: 12px;
  white-space: nowrap;
}
details {
  border-top: 1px solid var(--border);
  margin-top: 6px;
}
p {
  margin: 5px 0;
  color: var(--text-secondary);
  line-height: 1.6;
}
small {
  color: var(--text-muted);
  display: block;
}
.company {
  background: none;
  border: none;
  color: var(--accent);
  padding: 0;
  cursor: pointer;
}
</style>
