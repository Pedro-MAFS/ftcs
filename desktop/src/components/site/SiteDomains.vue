<script setup lang="ts">
import SiteSteps from './SiteSteps.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ root: string; accountId: string; project: string; initial?: Data | null; initialError?: string }>()
const emit = defineEmits<{ initialized: [] }>()
type Data = Extract<Awaited<ReturnType<NonNullable<Window['ftcs']>['listSiteDomains']>>, { ok: true }>['value']
type Domain = Data['domains'][number]
const data = ref<Data | null>(null)
const busy = ref(false)
const error = ref('')
const note = ref('')
const step = ref(0)
const open = ref(false)
const name = ref('')
const kind = ref<'root' | 'subdomain' | ''>('')
const selected = ref<Domain | null>(null)
const checkedAt = ref('')
const showRetry = ref(false)
const deleting = ref<Domain | null>(null)
let removeListener: (() => void) | undefined
let refreshQueued = false
let sequence = 0
const current = () => `${props.root}\0${props.accountId}\0${props.project}`
function label(status: string): string {
  return ({ initializing: '初始化中', pending: '验证中', active: 'Cloudflare 已激活', deactivated: '未启用', blocked: '已阻止', error: '验证异常' } as Record<string, string>)[status] || '状态待确认'
}
const heading = computed(() => {
  if (deleting.value) return '确认删除域名？'
  if (data.value?.pending) return '域名添加结果待确认'
  if (step.value === 0) return open.value ? '添加自有域名' : '绑定自己的域名'
  if (step.value === 1) {
    if (open.value && kind.value === 'root') return '将根域名接入 Cloudflare DNS'
    if (open.value && kind.value === 'subdomain') return '在 DNS 服务商添加 CNAME'
    return '配置 DNS'
  }
  if (!selected.value) return '域名状态'
  return selected.value.name + ' · ' + label(selected.value.status)
})
function applyDomains(snapshot: Data) {
  data.value = snapshot; checkedAt.value = new Date().toLocaleString()
  if (selected.value) {
    selected.value = snapshot.domains.find(item => item.name === selected.value?.name) ?? null
    if (!selected.value) open.value = false
  }
  showRetry.value = !!snapshot.pending && !snapshot.domains.some(item => item.name === snapshot.pending?.name)
}
function startAdding() {
  name.value = ''; kind.value = ''; selected.value = null; deleting.value = null
  error.value = ''; note.value = ''; open.value = true; step.value = 0
}
function selectStep(index: number) {
  step.value = index
  deleting.value = null
  open.value = index === 1 && !!selected.value
}
async function refresh() {
  if (!window.ftcs || !props.root || !props.accountId || !props.project || busy.value) return
  const context = current(), request = ++sequence
  busy.value = true; error.value = ''; showRetry.value = false
  try {
    const result = await window.ftcs.listSiteDomains(props.root)
    if (request !== sequence || context !== current()) return
    if (!result.ok) { error.value = result.message; return }
    if (result.value.accountId !== props.accountId || result.value.project !== props.project) { error.value = 'Cloudflare 账号或项目已变化，请刷新页面。'; return }
    applyDomains(result.value)
  } catch { if (request === sequence) error.value = '无法查询 Cloudflare 域名列表，请重试。' }
  finally { if (request === sequence) busy.value = false }
}
async function add() {
  if (!window.ftcs || busy.value || !name.value.trim() || !kind.value) return
  const context = current(), request = ++sequence
  busy.value = true; error.value = ''; note.value = ''; selected.value = null
  try {
    const result = await window.ftcs.addSiteDomain(props.root, name.value, kind.value)
    if (request !== sequence || context !== current()) return
    if (result.ok) { step.value = 1; open.value = true; selected.value = result.value.domain; name.value = result.value.domain.name; note.value = '域名已添加；是否生效以 Cloudflare 状态为准。' }
    else error.value = result.message
  } catch { if (request === sequence) error.value = '添加结果待确认，请刷新域名列表后再操作。' }
  finally { if (request === sequence) busy.value = false }
  if (request === sequence && context === current()) {
    const addError = error.value
    await refresh()
    if (addError && context === current()) error.value = addError
  }
}
async function check() {
  if (!window.ftcs || !selected.value || busy.value) return
  const context = current(), request = ++sequence, domainName = selected.value.name
  busy.value = true; error.value = ''
  try {
    const result = await window.ftcs.checkSiteDomain(props.root, domainName)
    if (request !== sequence || context !== current()) return
    if (result.ok) { selected.value = result.value; checkedAt.value = new Date().toLocaleString(); if (data.value) data.value.domains = data.value.domains.map(item => item.name === domainName ? result.value : item) }
    else error.value = result.message
  } catch { if (request === sequence) error.value = '无法检查域名状态，请重试。' }
  finally { if (request === sequence) busy.value = false }
}
async function retryPending() {
  if (!window.ftcs || busy.value || !data.value?.pending) return
  const context = current(), request = ++sequence
  busy.value = true; error.value = ''
  try {
    const result = await window.ftcs.clearPendingSiteDomain(props.root)
    if (request !== sequence || context !== current()) return
    if (!result.ok) error.value = result.message
    else note.value = '已确认本次列表中没有该域名，可以重新添加。'
  } catch { if (request === sequence) error.value = '无法检查待确认状态，请重试。' }
  finally { if (request === sequence) busy.value = false }
  if (request === sequence && context === current()) {
    const retryError = error.value
    await refresh()
    if (retryError && context === current()) error.value = retryError
  }
}
async function removeDomain() {
  if (!window.ftcs || !deleting.value || busy.value) return
  const context = current(), request = ++sequence, domainName = deleting.value.name
  busy.value = true; error.value = ''; note.value = ''
  try {
    const result = await window.ftcs.deleteSiteDomain(props.root, domainName)
    if (request !== sequence || context !== current()) return
    if (result.ok) { note.value = result.value.message; deleting.value = null; selected.value = null; open.value = false; step.value = 2 }
    else error.value = result.message
  } catch { if (request === sequence) error.value = '删除结果待确认，请刷新域名列表或前往 Cloudflare 检查。' }
  finally { if (request === sequence) busy.value = false }
  if (request === sequence && context === current()) {
    const removalError = error.value
    await refresh()
    if (removalError && context === current()) error.value = removalError
  }
}
function showDomain(domain: Domain, nextStep: number) {
  if (selected.value?.name !== domain.name) kind.value = ''
  step.value = nextStep; selected.value = domain; name.value = domain.name; open.value = nextStep === 1
  deleting.value = null; error.value = ''; note.value = ''
}
async function openDomain(domain: Domain) { if (domain.status === 'active' && /^[a-z0-9.-]+$/.test(domain.name)) await window.ftcs?.openExternal(`https://${domain.name}`) }
async function connectDns() {
  if (!window.ftcs) return
  const account = /^[a-f0-9]{32}$/i.test(props.accountId) ? `/${props.accountId}` : ''
  await window.ftcs.openExternal(`https://dash.cloudflare.com${account}`)
}
async function copy(value: string) { try { await navigator.clipboard.writeText(value); note.value = '已复制。' } catch { note.value = '无法复制，请手动复制。' } }
watch(() => [props.root, props.accountId, props.project], () => { sequence++; step.value = 0; data.value = null; busy.value = false; selected.value = null; deleting.value = null; open.value = false; error.value = ''; note.value = ''; checkedAt.value = ''; showRetry.value = false
  if (props.initial && props.initial.accountId === props.accountId && props.initial.project === props.project) {
    applyDomains(props.initial)
    emit('initialized')
  } else if (props.initialError) { error.value = props.initialError; emit('initialized') }
  else void refresh()
}, { immediate: true })
watch(busy, value => { if (!value && refreshQueued) { refreshQueued = false; void refresh() } })
onMounted(() => { removeListener = window.ftcs?.onSiteDomainsChanged(value => { if (value.root !== props.root) return; if (busy.value) refreshQueued = true; else void refresh() }) })
onUnmounted(() => { sequence++; removeListener?.() })
</script>

<template>
  <SiteSteps label="域名设置" :steps="['添加域名', 'DNS 配置', '域名状态']" :selected="step" @select="selectStep">
  <section class="domain-card">
    <div class="section-header"><div><h2>{{ heading }}</h2><p>Cloudflare Pages · {{ project }}<span v-if="data?.subdomain"> · {{ data.subdomain }}</span></p></div><div class="site-actions"><button class="btn secondary" :disabled="busy" @click="refresh">刷新列表</button><button v-if="!open" class="btn primary" :disabled="busy || !!data?.pending" @click="startAdding">添加域名</button></div></div>
    <p v-if="error" role="alert">{{ error }}</p><p v-if="note" role="status">{{ note }}</p><p v-if="checkedAt">最近检查：{{ checkedAt }}</p>
    <p v-if="data && !data.domains.length && !data.pending && !error">尚未添加自有域名。</p>
    <p v-if="step === 1 && !open && data?.domains.length">请选择要配置 DNS 的域名。</p>
    <div v-for="domain in (!open ? data?.domains : [])" :key="domain.name" class="local-row"><div><strong>{{ domain.name }}</strong><p>{{ label(domain.status) }}<span v-if="domain.validation?.error"> · {{ domain.validation.error }}</span><span v-if="domain.verification?.error"> · {{ domain.verification.error }}</span></p></div><div class="site-actions"><button class="btn secondary" @click="showDomain(domain, 1)">查看配置</button><button class="btn secondary" :disabled="busy" @click="showDomain(domain, 2); check()">检查配置</button><button v-if="domain.status === 'active'" class="btn secondary" @click="openDomain(domain)">打开网站</button><button class="btn secondary" :disabled="busy" @click="deleting = domain; error = ''">删除</button></div></div>
    <button v-if="step === 2 && selected && ['error', 'blocked', 'deactivated'].includes(selected.status)" class="btn secondary" @click="connectDns">打开 Cloudflare</button>
    <div v-if="deleting" class="inline-box"><strong>移除 {{ deleting.name }}？</strong><p>将从 Cloudflare Pages 移除域名关联，网站可能无法通过该域名访问；FTCS 不会主动修改 DNS，请自行检查相关记录。</p><div class="site-actions"><button class="btn primary" :disabled="busy" @click="removeDomain">确认移除</button><button class="btn secondary" :disabled="busy" @click="deleting = null">取消</button></div></div>
    <div v-if="data?.pending" class="inline-box"><strong>域名 {{ data.pending.name }} 的添加结果待确认</strong><p>请先刷新列表或到 Cloudflare 控制台检查；确认不存在后可重新添加。</p><button v-if="showRetry" class="btn secondary" :disabled="busy" @click="retryPending">我已检查，允许重新添加</button></div>
    <div v-if="open" class="domain-form" aria-label="自有域名配置">
      <strong>{{ selected ? '域名配置' : '添加自有域名' }}</strong>
      <template v-if="!selected"><p>填写完整域名，并选择域名类型。</p><div class="site-actions"><input v-model="name" class="local-input" placeholder="www.example.com" aria-label="完整域名" :disabled="busy" /><select v-model="kind" class="local-input" :disabled="busy"><option value="" disabled>选择域名类型</option><option value="subdomain">子域名，例如 www.example.com</option><option value="root">根域名，例如 example.com</option></select><button class="btn primary" :disabled="busy || !name.trim() || !kind || !!data?.pending" @click="add">添加域名</button></div></template>
      <p v-else><label>选择域名类型以查看指引： <select v-model="kind" class="local-input"><option value="" disabled>选择域名类型</option><option value="subdomain">子域名</option><option value="root">根域名</option></select></label></p>
      <template v-if="kind === 'root'"><p>根域名需要先接入当前 Cloudflare 账号的 DNS。请在 Cloudflare 添加域名、核对已有 DNS 记录，再到注册商按 Cloudflare 提供的地址修改 nameserver。域名可继续在原注册商续费。</p><p>返回后，如添加未成功，请重新添加；已添加的域名可在列表检查状态。</p><button class="btn primary" @click="connectDns">去连接域名</button></template>
      <template v-else-if="kind === 'subdomain' && selected"><p>请在当前 DNS 服务商添加以下记录（部分服务商只需填写主机记录部分）：</p><p>类型：CNAME</p><p>名称：{{ selected.name }} <button class="text-button" @click="copy(selected.name)">复制</button></p><p>记录值：{{ data?.subdomain || '请刷新列表确认' }} <button v-if="data?.subdomain" class="text-button" @click="copy(data.subdomain)">复制</button></p><p>同名记录存在时请先核对现有业务，FTCS 不会修改 DNS。</p></template>
      <template v-if="selected"><p>Cloudflare 状态：{{ label(selected.status) }}</p><p v-if="selected.validation?.status">验证状态：{{ selected.validation.status }} {{ selected.validation.error }}</p><p v-if="selected.verification?.status">所有权状态：{{ selected.verification.status }} {{ selected.verification.error }}</p><template v-if="selected.validation?.method === 'txt' && selected.validation.txtName && selected.validation.txtValue"><p>TXT 名称：{{ selected.validation.txtName }} <button class="text-button" @click="copy(selected.validation.txtName!)">复制</button></p><p>TXT 值：{{ selected.validation.txtValue }} <button class="text-button" @click="copy(selected.validation.txtValue!)">复制</button></p></template><p v-if="selected.status === 'active'">Cloudflare 已激活；各地 DNS 生效情况可能不同。默认模板如需 sitemap，请设置 SITE_URL 并重新构建。</p><button v-if="kind === 'subdomain'" class="btn secondary" :disabled="busy" @click="check">检查配置</button></template>
      <button class="btn secondary" :disabled="busy" @click="open = false">关闭</button>
    </div>
  </section>
  </SiteSteps>
</template>

<style scoped>
.domain-card { padding: 22px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-panel); color: var(--text); font-size: 13px; }
h2 { margin: 0; font-size: 21px; }
.domain-form { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); }
.domain-form > button { margin-top: 12px; }
.section-header, .local-row { flex-wrap: wrap; }
[role="alert"] { color: var(--danger); }
.inline-box { margin-top: 12px; padding: 14px; border-radius: 6px; background: var(--bg-hover); }
.section-header,.local-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.local-row { padding: 12px 0; border-top: 1px solid var(--border); }
.site-actions { display: flex; gap: 8px; flex-wrap: wrap; }
p { margin: 6px 0; color: var(--text-secondary); overflow-wrap: anywhere; }
.btn { display: inline-flex; align-items: center; justify-content: center; border-radius: 6px; padding: 8px 12px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.secondary { color: var(--text); background: var(--bg-elevated); border: 1px solid var(--border); }
.primary { color: white; background: var(--accent); border: 1px solid var(--accent); }
.text-button { color: var(--accent); background: none; border: 0; cursor: pointer; font-size: 12px; }
.local-input { min-width: 180px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg-elevated); color: var(--text); padding: 8px; }
</style>
