<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import SiteSearchPerformance from './SiteSearchPerformance.vue'
import SiteSteps from './SiteSteps.vue'
import Icon from '../shared/Icon.vue'
import { showToast } from '../../composables/useToast'
import { coversProduction, readableProperty, type SearchAction, type SearchSnapshot } from '../../../shared/search-console'

const props = defineProps<{ root: string; active: boolean; deploymentId?: string; publishing: boolean; agentBusy: boolean; sourceChanged: boolean }>()
const emit = defineEmits<{ publish: []; progress: [status: string]; edit: [prompt: string]; addTag: [url: string, tag: string] }>()
const state = ref<SearchSnapshot>()
const selected = ref(1)
const choice = ref('')
const property = ref('')
const map = ref('')
const request = ref('')
const openingConsole = ref(false)
const error = ref('')
let alive = true
let removeChange: (() => void) | undefined
let removeDomains: (() => void) | undefined
const names = ['授权 Google', '选择或新增站点', '发布验证标签', '验证并绑定', '提交 sitemap']
const busy = computed(() => request.value || state.value?.busy)
const verificationTag = computed(() => {
  const token = state.value?.setup?.token
  return token ? '<meta name="google-site-verification" content="' + token + '" />' : ''
})
const authed = computed(() => !!state.value?.account && !state.value.reauth)
const validSite = computed(() => !!state.value?.setup && state.value.addresses.includes(state.value.setup.productionUrl))
const bound = computed(() => !!state.value?.binding && validSite.value && authed.value)
function usesPagesDomain(address?: string) {
  if (!address) return false
  try { return new URL(address).hostname.endsWith('.pages.dev') }
  catch { return false }
}
const showPagesDomainNotice = computed(() => {
  if (selected.value === 2) return authed.value && usesPagesDomain(choice.value)
  return selected.value === 5 && bound.value && usesPagesDomain(state.value?.binding?.productionUrl)
})
const panel = ref<'performance' | 'settings'>('settings')
watch(() => bound.value && state.value?.binding?.id, id => {
  panel.value = id && state.value?.setup?.submittedAt ? 'performance' : 'settings'
})
function syncPerformance() {
  if (state.value?.binding) void act({ kind: 'performance', bindingId: state.value.binding.id })
}
const current = computed(() => {
  if (!authed.value) return 1
  if (!validSite.value || !state.value?.setup) return 2
  if (bound.value) return 5
  if (state.value.setup.mode === 'existing') return 2
  return state.value.setup.verifiedAt || state.value.setup.onlineTag ? 4 : 3
})
const options = computed(() => (state.value?.properties ?? []).filter(p => coversProduction(p.siteUrl, choice.value))
  .sort((a, b) => Number(a.siteUrl.startsWith('sc-domain:')) - Number(b.siteUrl.startsWith('sc-domain:')) || b.siteUrl.length - a.siteUrl.length))
const roles: Record<string, string> = { siteOwner: '所有者', siteFullUser: '完全访问', siteRestrictedUser: '受限访问', siteUnverifiedUser: '未验证' }
watch(options, rows => {
  if (!rows.some(p => p.siteUrl === property.value && readableProperty(p)))
    property.value = rows.find(readableProperty)?.siteUrl ?? ''
}, { flush: 'sync' })

function apply(snapshot: SearchSnapshot) {
  if (!alive || state.value && snapshot.revision < state.value.revision) return
  const previous = state.value
  const wasCurrent = selected.value === current.value
  state.value = snapshot
  if (!snapshot.addresses.includes(choice.value)) choice.value =
    snapshot.addresses.includes(snapshot.setup?.productionUrl ?? '') ? snapshot.setup!.productionUrl : snapshot.addresses[0] || ''
  if (!map.value || previous?.setup?.mapUrl !== snapshot.setup?.mapUrl) map.value = snapshot.setup?.mapUrl || ''
  if (!previous || wasCurrent) selected.value = current.value
}
async function readState() {
  try {
    const result = await window.ftcs!.getSearchConsole(props.root)
    if (!result.ok) throw new Error(result.message)
    apply(result.value)
  } catch (err) { if (alive) error.value = err instanceof Error ? err.message : '读取接入进度失败。' }
}

async function openSearchConsole() {
  if (openingConsole.value) return
  openingConsole.value = true
  try {
    const browser = window.ftcs
    if (!browser) throw new Error('内置浏览器暂不可用。')
    const { key } = await browser.openBuiltinBrowserTab()
    if (!await browser.navigateBuiltinBrowser(key, 'https://search.google.com/search-console')) {
      throw new Error('浏览器标签页已关闭，请重新打开 Google Search Console。')
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : '无法打开 Google Search Console。', { tone: 'error' })
  } finally { openingConsole.value = false }
}

async function act(action: SearchAction) {
  if (!state.value || (busy.value && action.kind !== 'cancel')) return
  if (action.kind !== 'cancel') request.value = action.kind
  error.value = ''
  try {
    const result = await window.ftcs!.searchConsoleAction(props.root, state.value.revision, action)
    if (!result.ok) { await readState(); throw new Error(result.message) }
    apply(result.value)
    if (!alive) return
    if (action.kind === 'disconnect') { choice.value = ''; map.value = '' }
    if (action.kind === 'verify' && !bound.value && authed.value && validSite.value) selected.value = 4
    else if (action.kind !== 'maps' && action.kind !== 'cancel') selected.value = current.value
  } catch (err) { if (alive) error.value = err instanceof Error ? err.message : '操作失败，请重试。' }
  finally { if (alive && action.kind !== 'cancel') request.value = '' }
}

function stepStatus(n: number) {
  const s = state.value
  if (busy.value === 'connect' && n === 1) return '等待授权'
  if (n === 1) return authed.value ? '已授权' : s?.reauth ? '需重新授权' : '待授权'
  if (!authed.value) return '待授权'
  if (n === 2) return validSite.value ? '已选择' : '待选择'
  if (!validSite.value || !s?.setup) return '待选择站点'
  if (s.setup.mode === 'existing' && bound.value && (n === 3 || n === 4)) return '沿用已有资源'
  if (n === 3) {
    if (s.setup.onlineTag || bound.value) return '已确认'
    if (!s.setup.token) return '待获取标签'
    if (s.setup.localTag !== 'ready') return '待添加'
    return props.sourceChanged ? '待发布' : '待检查线上标签'
  }
  if (n === 4) return bound.value ? '已绑定' : s.setup.verifiedAt ? '待绑定' : '待验证'
  return !bound.value ? '待绑定' : s.setup.mapListed === false && s.setup.submittedAt ? '待复查' : s.setup.submittedAt ? '已提交' : '待提交'
}
const statuses = computed(() => names.map((_, i) => stepStatus(i + 1)))
const heading = computed(() => {
  const s = state.value
  if (!s) return '读取接入进度'
  if (selected.value === 1) {
    if (busy.value === 'connect') return '等待 Google 授权'
    return s.reauth ? '需要重新授权 Google' : authed.value ? 'Google 账号已授权' : '连接 Google Search Console'
  }
  if (!authed.value) return '请先授权 Google'
  if (selected.value === 2) {
    if (!s.addresses.length) return '等待确认正式网址'
    return property.value ? '绑定已有 Google 资源' : '为正式网址新增站点'
  }
  if (!s.setup || !validSite.value) return '请选择当前正式网址'
  if (selected.value === 3) {
    if (bound.value && s.setup.mode === 'existing') return '沿用已有资源的验证结果'
    if (s.setup.onlineTag) return '线上首页已找到验证标签'
    if (!s.setup.token) return '准备 Google 验证标签'
    if (s.setup.localTag !== 'ready') return '将验证标签添加到首页'
    return props.sourceChanged ? '验证标签已写入，等待上线' : '检查线上验证标签'
  }
  if (selected.value === 4) return bound.value ? 'Google 资源已绑定' : s.setup.verifiedAt ? '已确认所有权，继续绑定' : '请 Google 验证所有权'
  if (!bound.value) return '等待绑定站点资源'
  if (busy.value === 'maps') return '正在检查地图记录'
  if (s.setup.submittedAt) return s.setup.mapListed === false ? 'Google 最近未列出此地图' : '站点地图已提交'
  return '提交站点地图'
})
watch(() => state.value ? names[current.value - 1] + ' · ' + statuses.value[current.value - 1] : '', value => emit('progress', value))
async function refresh() { if (!state.value) await readState(); if (authed.value && !busy.value) await act({ kind: 'refresh' }) }
watch(() => props.deploymentId, (id, previous) => { if (id && id !== previous) void refresh() })
onMounted(async () => {
  removeChange = window.ftcs?.onSearchConsoleChanged(({ root }) => { if (root === props.root) void readState() })
  removeDomains = window.ftcs?.onSiteDomainsChanged(({ root }) => { if (root === props.root) void refresh() })
  await readState()
  await refresh()
})
onUnmounted(() => { alive = false; removeChange?.(); removeDomains?.() })
</script>

<template>
  <section class="console" aria-label="Google Search Console">
    <div class="console-actions">
      <div v-if="bound" class="sections" aria-label="Google SEO 视图">
        <button class="secondary" :aria-pressed="panel === 'performance'" @click="panel = 'performance'">搜索表现</button>
        <button class="secondary" :aria-pressed="panel === 'settings'" @click="panel = 'settings'">接入设置</button>
      </div>
      <button type="button" class="secondary" :disabled="openingConsole" title="在 FTCS 内置浏览器中打开" @click="openSearchConsole">
        <Icon name="app-window" />打开 Google Search Console
      </button>
    </div>
    <p v-if="!state && !error" role="status">正在读取搜索接入进度…</p>
    <p v-if="error || state?.error" role="alert">{{ error || state?.error }}</p>
    <button v-if="!state && error" class="secondary" @click="readState">重新加载</button>
    <SiteSearchPerformance v-if="active && panel === 'performance' && bound && state?.binding" :key="state.binding.id"
      :root="root" :binding="state.binding" :revision="state.revision" :busy="!!busy" :syncing="busy === 'performance'" @sync="syncPerformance" />
    <SiteSteps v-if="state && (!bound || panel === 'settings')" label="接入进度" :steps="names" :statuses="statuses" :selected="selected - 1" @select="selected = $event + 1">
      <div class="detail" :aria-busy="!!busy">
        <small>Google Search Console · {{ statuses[selected - 1] }}</small>
        <h2>{{ heading }}</h2>
        <p v-if="showPagesDomainNotice" class="domain-notice" role="status">
          当前使用 Cloudflare 免费域名（*.pages.dev），Google 可能无法正常读取站点地图。建议绑定自有域名后再接入 Google Search Console。
        </p>
        <template v-if="selected === 1">
          <p v-if="state.account">Google 账号 · {{ state.account.email }}</p>
          <p>允许 FTCS 读取搜索表现、验证本站所有权并提交站点地图。</p>
          <button class="primary" :disabled="!!busy" @click="act({ kind: 'connect' })">{{ busy === 'connect' ? '等待浏览器授权…' : state.reauth ? '重新授权' : authed ? '更换 Google 账号' : '连接 Google' }}</button>
          <button v-if="busy === 'connect'" class="secondary" @click="act({ kind: 'cancel' })">取消授权</button>
          <button v-if="state.account" :disabled="!!busy" class="secondary" @click="act({ kind: 'disconnect' })">断开本机连接</button>
        </template>
        <p v-else-if="!authed">请先在第一步连接 Google 账号。</p>
        <template v-else-if="selected === 2">
          <p v-if="state.addressNotice">{{ state.addressNotice }}</p>
          <p v-if="!state.addresses.length">尚未确认正式网址。请先发布独立站，并检查生产部署状态。</p>
          <button v-if="!state.addresses.length" class="primary" :disabled="publishing" @click="emit('publish')">去发布</button>
          <template v-else>
            <label>正式网址<select v-model="choice" :disabled="!!busy"><option v-for="address in state.addresses" :key="address">{{ address }}</option></select></label>
            <label v-if="options.length">Google 资源<select v-model="property" :disabled="!!busy"><option v-for="p in options" :key="p.siteUrl" :value="p.siteUrl" :disabled="!readableProperty(p)">{{ p.siteUrl }} · {{ roles[p.permissionLevel] || p.permissionLevel }}</option></select></label>
            <p v-else>该账号暂无覆盖此网址的资源，可以新增网址前缀站点。</p>
            <button v-if="property" class="primary" :disabled="!!busy" @click="act({ kind: 'bind', productionUrl: choice, property })">绑定已有资源</button>
            <button class="secondary" :disabled="!!busy" @click="act({ kind: 'prepare', productionUrl: choice })">新增站点</button>
          </template>
          <button class="secondary" :disabled="!!busy" @click="refresh">刷新资源</button>
        </template>
        <p v-else-if="!state.setup || !validSite">请先在第二步选择当前工作区已上线的正式网址。</p>
        <template v-else-if="selected === 3">
          <p v-if="state.setup.mode === 'existing'">此资源使用 Google 已有的验证结果。</p>
          <template v-else>
            <p>{{ state.setup.productionUrl }} · {{ state.setup.onlineTag ? '已在正式首页找到验证标签。' : state.setup.localTag === 'ready' ? (sourceChanged ? '验证标签已写入本地首页，发布后回来检查线上标签。' : '本地首页已有验证标签，请检查线上首页是否已包含它。') : '将以下标签加入正式首页的 head，再发布站点。' }}</p>
            <code v-if="verificationTag">{{ verificationTag }}</code>
            <button v-if="!state.setup.token" class="primary" :disabled="!!busy" @click="act({ kind: 'prepare', productionUrl: state.setup.productionUrl })">准备验证标签</button>
            <button v-if="verificationTag && !state.setup.onlineTag && state.setup.localTag !== 'ready'" type="button" class="secondary"
              :disabled="!!busy || agentBusy || publishing"
              :title="agentBusy ? '请先完成当前对话或任务' : '发送给智能体，检查并添加此验证标签'"
              @click="emit('addTag', state.setup.productionUrl, verificationTag)">去添加</button>
            <button class="secondary" :disabled="publishing || !!busy" @click="emit('publish')">去发布</button>
            <button class="secondary" :disabled="!state.setup.token || !!busy" @click="act({ kind: 'check' })">检查线上标签</button>
            <button v-if="state.setup.token && !state.setup.onlineTag && !bound" class="secondary" :disabled="!!busy" @click="act({ kind: 'verify' })">验证并绑定</button>
          </template>
        </template>
        <template v-else-if="selected === 4">
          <p v-if="bound">已绑定 · {{ state.binding?.siteUrl }}</p>
          <template v-else><p>{{ state.setup.verifiedAt ? 'Google 已确认所有权，可以继续绑定资源。' : state.setup.token ? '标签发布后，点击下方按钮，由 Google 访问正式首页并确认所有权。' : '请先准备 Google 验证标签。' }}</p>
            <button class="primary" :disabled="!!busy || !state.setup.token || state.setup.mode !== 'new'" @click="act({ kind: 'verify' })">验证并绑定</button>
          </template>
        </template>
        <template v-else-if="bound">
          <label>线上地图地址<input v-model="map" type="url" list="ftcs-search-sitemaps" :disabled="!!busy" placeholder="https://example.com/sitemap.xml"></label>
          <datalist id="ftcs-search-sitemaps"><option v-for="url in state.setup.maps" :key="url" :value="url" /></datalist>
          <p v-if="state.setup.submittedAt">已提交 · {{ state.setup.mapUrl }} · {{ new Date(state.setup.submittedAt).toLocaleString() }}</p>
          <p v-else>地图缺失时，请检查构建环境的 SITE_URL 并重新发布。</p>
          <p v-if="state.setup.submittedAt && state.setup.mapListed === false">Google 最近的列表中未查到此地图，可重新检查或提交。</p>
          <button class="primary" :disabled="!!busy || !map.trim()" @click="act({ kind: 'submit', url: map.trim() })">提交地图</button>
          <button class="secondary" :disabled="!!busy" @click="act({ kind: 'maps' })">检查地图</button>
          <button class="secondary" @click="emit('edit', '请检查本独立站的 sitemap 与正式网址 ' + state.setup.productionUrl + ' 是否匹配，并帮我修复。')">去修改站点</button>
          <button class="secondary" :disabled="publishing || !!busy" @click="emit('publish')">去发布</button>
        </template>
        <p v-else>站点绑定后即可提交地图。</p>
        <p v-if="busy && busy !== 'connect'" role="status">正在检查接入状态…</p>
      </div>
    </SiteSteps>
  </section>
</template>

<style scoped>
.console-actions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.console-actions button { display: inline-flex; align-items: center; gap: 6px; }
.sections { display: flex; gap: 4px; margin-right: auto; }
.sections [aria-pressed="true"] { color: var(--accent); border-color: var(--accent); }
.detail { padding: 24px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-panel); color: var(--text); }
h2 { font-size: 21px; margin: 10px 0 16px; }
p, small { color: var(--text-secondary); overflow-wrap: anywhere; }
p { margin: 6px 0; font-size: 13px; }
.domain-notice { margin-bottom: 12px; padding: 9px 12px; border-left: 3px solid var(--warning); background: var(--warning-bg); color: var(--text); line-height: 1.6; }
button, select, input { font: inherit; color: var(--text); }
button { border-radius: 6px; cursor: pointer; font-size: 13px; padding: 6px 10px; }
button:disabled { opacity: .55; cursor: default; }

.detail button { margin: 4px 5px 0 0; }
.primary { background: var(--accent); color: white; border: 1px solid var(--accent); }
.secondary, select, input { background: var(--bg-elevated); border: 1px solid var(--border); }
label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; margin: 6px 0; }
input, select { border-radius: 5px; padding: 5px 8px; max-width: 100%; }
input { width: min(420px, 100%); }
code { display: block; overflow-wrap: anywhere; user-select: all; }
[role="alert"] { color: var(--danger, var(--text)); }
</style>
