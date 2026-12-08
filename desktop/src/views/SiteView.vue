<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import Icon from '../components/shared/Icon.vue'
import SiteSearchConsole from '../components/site/SiteSearchConsole.vue'
import SiteDomains from '../components/site/SiteDomains.vue'
import SiteSteps from '../components/site/SiteSteps.vue'
import { pendingRelease, pendingSiteSuggestion } from '../components/workflow/daily-navigation'
import { showToast } from '../composables/useToast'
import { useWorkspace } from '../composables/useWorkspace'
import { useWorkspaceLayout } from '../composables/useWorkspaceLayout'
import { executionHistoryView } from '../composables/useExecutionHistory'
import { RUNTIME_NOT_READY } from '../config/user-facing'
import { readSitePage } from './site-page-state'
import { runSiteRelease } from './site-release-flow'
defineOptions({ name: 'SiteView' })
type SiteState = Awaited<ReturnType<NonNullable<Window['ftcs']>['getSite']>>
type SiteRuntimeState = Awaited<ReturnType<NonNullable<Window['ftcs']>['getSiteRuntime']>>
type SiteSourceState = Awaited<ReturnType<NonNullable<Window['ftcs']>['getSiteSource']>>
const pageState = ref<'loading' | 'ready' | 'error'>('loading')
const pageError = ref('')
const initialDomains = ref<Awaited<ReturnType<typeof readSitePage>>['domains']>(null)
let pageGeneration = 0
let pageActive = false
let deferredRefreshRoot: string | undefined
let connectionRevision = 0
const site = ref<SiteState | null>(null)
const { agentPrompt, dialogueBusy, generating, pendingPermission, awaitingUserReply } = useWorkspace()
const agentBusy = computed(() => dialogueBusy.value || generating.value || !!pendingPermission.value || !!awaitingUserReply.value)
const { fill, agentCollapsed, toggleAgentCollapsed, exitFill } = useWorkspaceLayout()
function showAgentPanel() {
  if (fill.value === 'main') exitFill()
  if (agentCollapsed.value && fill.value === 'none') toggleAgentCollapsed()
  executionHistoryView.value = null
}
async function editWithAgent(prompt?: string) {
  showAgentPanel()
  if (!agentPrompt.value.trim()) agentPrompt.value = prompt || '请帮我修改独立站：'
  await nextTick()
  window.dispatchEvent(new Event('ftcs:focus-agent-composer'))
}
async function addVerificationTag(url: string, tag: string) {
  if (agentBusy.value) return
  const send = window.ftcs?.sendAgentMessage
  if (!send) { showToast(RUNTIME_NOT_READY, { tone: 'error' }); return }
  const prompt = [
    '请检查当前工作区 website/ 中的独立站，并为正式首页 ' + url + ' 添加 Google Search Console 所有权验证标签：',
    tag,
    '确保构建后的首页 HTML 的 <head> 中包含这个完整标签。已有相同标签时直接告诉我；缺少时补上，并保留其他验证标签。本次只处理本地站点，发布由我确认。',
  ].join('\n')
  dialogueBusy.value = true
  try {
    showAgentPanel()
    const result = await send(prompt)
    if (!result.ok || !result.accepted) showToast(result.message || '验证标签请求未发送，请重试。', { tone: 'error' })
  } catch (err) {
    showToast(err instanceof Error ? err.message : RUNTIME_NOT_READY, { tone: 'error' })
  } finally { dialogueBusy.value = false }
}
const suggestionRequest = ref('')
const suggestionContext = computed(() => pendingSiteSuggestion.value?.ref.workspaceContext.root === site.value?.workspaceRoot ? pendingSiteSuggestion.value : undefined)
const suggestedPageUrl = computed(() => suggestionContext.value?.target.kind === 'website_seo' ? suggestionContext.value.target.page_url : undefined)
watch(suggestionContext, context => {
  suggestionRequest.value = context?.target.prompt ?? ''
  if (context) tab.value = 'workspace'
})
async function startSuggestedEdit() {
  const context = suggestionContext.value
  if (!context || agentBusy.value || !suggestionRequest.value.trim() || !window.ftcs) return
  dialogueBusy.value = true
  try {
    const target = await window.ftcs.resolveDailySuggestionTarget(context.ref)
    if (context !== suggestionContext.value || !pageActive || target.kind !== context.target.kind ||
        (target.kind === 'website_seo' && context.target.kind === 'website_seo' &&
          (target.binding_id !== context.target.binding_id || target.page_url !== context.target.page_url)))
      throw new Error('建议或站点已改变，请重新打开建议。')
    showAgentPanel()
    const result = await window.ftcs.sendAgentMessage(suggestionRequest.value.trim())
    if (!result.ok || !result.accepted) throw new Error(result.message || '请求未发送，请重试。')
    openLocal(1)
  } catch (err) { showToast(err instanceof Error ? err.message : RUNTIME_NOT_READY, { tone: 'error' }) }
  finally { dialogueBusy.value = false }
}
const source = ref<SiteSourceState | null>(null)
const localRun = ref<SiteRuntimeState | null>(null)
const localError = ref('')
const installChoice = ref<'' | 'install' | 'preview'>('')
const addressInput = ref('')
const outputInput = ref('')
const editingOutput = ref(false)
let removeRuntimeListener: (() => void) | undefined
let removeSourceListener: (() => void) | undefined
let removeRefreshListener: (() => void) | undefined
let removeAgentReleaseListener: (() => void) | undefined
function applySiteSource(snapshot: SiteSourceState) {
  if (site.value && snapshot.workspaceRoot !== site.value.workspaceRoot) return
  if (source.value?.workspaceRoot === snapshot.workspaceRoot && source.value.sequence > snapshot.sequence) return
  source.value = snapshot
}
async function refreshSource() {
  if (!site.value || !window.ftcs) return
  const root = site.value.workspaceRoot
  try { const snapshot = await window.ftcs.getSiteSource(root); if (site.value?.workspaceRoot === root) applySiteSource(snapshot) }
  catch { if (site.value?.workspaceRoot === root) applySiteSource({ workspaceRoot: root, sequence: 0, state: 'unknown', message: '无法检查站点源码，请刷新重试。', watching: false }) }
}
const buildSourceMessage = computed(() => {
  if (localRun.value?.build.state !== 'succeeded') return ''
  if (!source.value?.watching || source.value.workspaceRoot !== localRun.value.workspaceRoot || !source.value.hash || !localRun.value.build.sourceHash) return '当前源码构建状态待确认。'
  return source.value.hash === localRun.value.build.sourceHash ? '构建结果对应当前源码。' : '源码已变化，需重新检查构建。'
})
const runBusy = (state?: string) => !!state && ['starting', 'running', 'address_pending', 'stopping'].includes(state)
const labels: Record<string, string> = { idle: '尚未开始', starting: '正在启动', running: '运行中', address_pending: '地址待确认', stopping: '正在停止', succeeded: '已完成', failed: '失败', cancelled: '已停止' }
const previewHeading = computed(() => {
  const run = localRun.value
  if (!run || site.value?.status !== 'ready') return '本地预览'
  if (installChoice.value === 'preview') return '安装依赖后启动预览'
  if (runBusy(run.install.state)) return '正在安装项目依赖'
  if (run.preview.state === 'idle' && run.install.state === 'failed') return '项目依赖安装失败'
  const headings = { idle: '预览尚未启动', starting: '正在启动开发服务', address_pending: '预览地址待确认', running: '本地预览运行中', stopping: '正在停止预览', cancelled: '本地预览已停止', succeeded: '本地预览已停止', failed: '本地预览启动失败' }
  return headings[run.preview.state]
})
const buildHeading = computed(() => {
  const run = localRun.value
  if (!run || site.value?.status !== 'ready') return '构建检查'
  if (editingOutput.value || !run.outputDir) return '设置静态产物目录'
  if (run.build.state === 'succeeded') {
    if (source.value?.watching && source.value.hash && run.build.sourceHash && source.value.hash !== run.build.sourceHash) return '构建后源码已修改'
    return '本地构建通过'
  }
  if (run.build.state === 'idle') return '本地构建尚未运行'
  return '本地构建 · ' + labels[run.build.state]
})
function applySiteRuntime(snapshot: SiteRuntimeState) {
  if (site.value && snapshot.workspaceRoot !== site.value.workspaceRoot) return
  if (localRun.value?.workspaceRoot === snapshot.workspaceRoot && localRun.value.sequence > snapshot.sequence) return
  localRun.value = snapshot
  if (!editingOutput.value) outputInput.value = snapshot.outputDir || ''
}
watch(agentBusy, (running, previouslyRunning) => {
  if (previouslyRunning && !running && pageActive && site.value?.status !== 'ready') void refreshSite()
})
async function refreshSiteRuntime() {
  if (!site.value || !window.ftcs?.getSiteRuntime) return
  try { applySiteRuntime(await window.ftcs.getSiteRuntime(site.value.workspaceRoot)) }
  catch { localError.value = '无法读取本地运行状态，请重试。' }
}
async function localAction(action: () => Promise<{ ok: boolean; message?: string }>) {
  localError.value = ''
  try { const result = await action(); if (!result.ok) localError.value = result.message || '操作失败，请重试。' }
  catch (error) { localError.value = error instanceof Error ? error.message : '操作失败，请重试。' }
}
async function startPreview() {
  if (!site.value || !localRun.value || !window.ftcs) return
  if (localRun.value.dependencies === 'missing') { installChoice.value = 'preview'; return }
  await localAction(() => window.ftcs!.startSitePreview(site.value!.workspaceRoot))
}
async function installDependencies() {
  if (!site.value || !localRun.value || !window.ftcs) return
  const root = site.value.workspaceRoot
  const choice = installChoice.value
  const reinstall = localRun.value.dependencies === 'unknown'
  installChoice.value = ''
  if (runBusy(localRun.value.preview.state)) {
    const id = localRun.value.preview.id
    const stopped = await window.ftcs.cancelSiteRun(root, 'preview', id)
    if (!stopped.ok) { localError.value = stopped.message || '无法停止预览。'; return }
    for (let i = 0; i < 60; i++) {
      const snapshot = await window.ftcs.getSiteRuntime(root)
      applySiteRuntime(snapshot)
      if (!runBusy(snapshot.preview.state)) break
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    if (runBusy(localRun.value?.preview.state)) { localError.value = '预览尚未停止，请检查后重试。'; return }
  }
  await localAction(() => window.ftcs!.installSiteDependencies(root, reinstall, choice === 'preview'))
}
async function cancelLocal(kind: 'install' | 'preview' | 'build') {
  if (!site.value || !localRun.value || !window.ftcs) return
  await localAction(() => window.ftcs!.cancelSiteRun(site.value!.workspaceRoot, kind, localRun.value![kind].id))
}
async function openPreview() {
  if (!site.value || !localRun.value || !window.ftcs) return
  await localAction(() => window.ftcs!.openSitePreview(site.value!.workspaceRoot, localRun.value!.preview.id, suggestedPageUrl.value))
}
async function submitAddress() {
  if (!site.value || !localRun.value || !window.ftcs) return
  await localAction(() => window.ftcs!.setSitePreviewAddress(site.value!.workspaceRoot, localRun.value!.preview.id, addressInput.value))
}
async function saveOutput() {
  if (!site.value || !window.ftcs) return
  await localAction(() => window.ftcs!.setSiteOutput(site.value!.workspaceRoot, outputInput.value))
  if (!localError.value) { editingOutput.value = false; await Promise.all([refreshSiteRuntime(), refreshSource()]) }
}
async function buildLocal() {
  if (!site.value || !window.ftcs) return
  await localAction(() => window.ftcs!.buildSite(site.value!.workspaceRoot))
}
const tabs = [
  { id: 'workspace', label: '工作区', icon: 'app-window' },
  { id: 'publish', label: '发布管理', icon: 'share-2' },
  { id: 'domains', label: '自有域名', icon: 'globe' },
  { id: 'search', label: 'Google SEO', icon: 'search' },
] as const
const tab = ref<typeof tabs[number]['id']>('workspace')
const workspaceStep = ref(0)
const releaseSteps = ['发布准备', '仓库与分支', '构建与推送', '关联 Pages', '生产部署']
const releaseSelection = ref<number | null>(null)
const searchProgress = ref('')
const domainsError = ref('')
function selectTab(id: typeof tabs[number]['id']) {
  tab.value = id
  if (id === 'publish') releaseSelection.value = null
}
function showPublishEntry() {
  selectTab('publish')
}
const siteOperation = ref<{ root: string; action: 'create' | 'adopt' } | null>(null)
const siteBusy = computed(() => !!siteOperation.value && siteOperation.value.root === site.value?.workspaceRoot)
const siteMessage = ref('')
const confirmRecreate = ref(false)
let siteRequest = 0
const siteLabel = computed(() => {
  const labels: Record<SiteState['status'], string> = { not_created: '创建你的独立站', empty: '在空目录中初始化', existing: '使用工作区里的已有站点', ready: '本地站点已就绪', missing: '原站点目录丢失', invalid: '站点项目不完整', error: '站点目录无法读取' }
  return site.value ? labels[site.value.status] : '正在检查'
})
async function refreshSite() {
  if (!pageActive || pageState.value !== 'ready' || !window.ftcs?.getSite) return
  const request = ++siteRequest
  try {
    const state = await window.ftcs.getSite()
    if (request !== siteRequest) return
    if (state.workspaceRoot !== site.value?.workspaceRoot) { await refreshAll(); return }
    site.value = state
    confirmRecreate.value = false
    await refreshSiteRuntime()
    await refreshSource()
    await refreshRelease()
    await refreshAgentRelease()
  } catch { if (request === siteRequest) siteMessage.value = '无法检查本地站点，请重试。' }
}
async function changeSite(action: 'create' | 'adopt') {
  if (!window.ftcs || !site.value || siteBusy.value) return
  const root = site.value.workspaceRoot
  siteOperation.value = { root, action }
  siteMessage.value = ''
  try {
    const result = action === 'create' ? await window.ftcs.createSite(root) : await window.ftcs.adoptSite(root)
    await refreshSite()
    if (site.value?.workspaceRoot === root) siteMessage.value = result.ok ? (action === 'create' ? '站点项目已创建。' : '已使用当前工作区中的站点项目。') : (result.message || '操作失败，请检查后重试。')
  } catch { siteMessage.value = '站点操作失败，请检查后重试。'; await refreshSite() }
  finally { if (siteOperation.value?.root === root) siteOperation.value = null }
}
async function openSiteDirectory(kind: 'project' | 'workspace') {
  if (!site.value) return
  try { const result = await window.ftcs?.openSiteDirectory(kind, site.value.workspaceRoot); if (!result?.ok) siteMessage.value = result?.message || '无法打开目录。' }
  catch { siteMessage.value = '无法打开目录。' }
}
const connected = ref(false)
const login = ref('')
const authorized = ref(false)
const installUrl = ref('')
const busy = ref(false)
const code = ref('')
const message = ref('')
const deviceUrl = 'https://github.com/login/device'
const cfConnected = ref(false)
const cfAuthorized = ref(false)
const cfAccountId = ref('')
const cfAccountName = ref('')
const cfAccounts = ref<Array<{ id: string; name: string }>>([])
const cfChoose = ref(false)
const cfBusy = ref(false)
const cfMessage = ref('')
const githubCheckFailed = ref(false)
const cfCheckFailed = ref(false)
let cfAttempt = 0
function applyCloudflareState(state: { connected: boolean; checkFailed?: boolean; authorized?: boolean; accountId?: string; accountName?: string; accounts?: Array<{ id: string; name: string }>; message?: string }) {
  connectionRevision++
  cfCheckFailed.value = !!state.checkFailed
  cfConnected.value = state.connected && !state.checkFailed
  cfAuthorized.value = state.authorized ?? false
  cfAccountId.value = state.accountId ?? ''
  cfAccountName.value = state.accountName ?? ''
  cfAccounts.value = state.accounts ?? []
  cfMessage.value = state.message ?? ''
  if (state.connected) cfChoose.value = false
}
async function connectCloudflare() {
  if (!window.ftcs?.connectCloudflare || cfBusy.value) return
  const current = ++cfAttempt
  cfBusy.value = true
  cfMessage.value = ''
  try {
    let result = await window.ftcs.connectCloudflare()
    if (current !== cfAttempt) return
    if (result.needsPageAuthorization) {
      cfMessage.value = '账号授权完成，请在浏览器继续确认 Pages 权限。'
      result = await window.ftcs.connectCloudflare()
    }
    if (current === cfAttempt) applyCloudflareState(result)
  }
  catch { if (current === cfAttempt) cfMessage.value = 'Cloudflare 连接失败，请重试。' }
  finally { if (current === cfAttempt) cfBusy.value = false }
}
async function cancelCloudflare() {
  cfAttempt++
  try { await window.ftcs!.cancelCloudflareAuth() } finally { cfBusy.value = false; cfMessage.value = '已取消 Cloudflare 授权。' }
}
async function chooseCloudflareAccount(accountId: string) {
  if (!accountId || cfBusy.value) return
  const current = ++cfAttempt
  cfBusy.value = true
  try { const result = await window.ftcs!.selectCloudflareAccount(accountId); if (current === cfAttempt) applyCloudflareState(result) }
  catch { cfMessage.value = '无法选择 Cloudflare 账号，请重试。' }
  finally { if (current === cfAttempt) cfBusy.value = false }
}
async function disconnectCloudflare() {
  cfAttempt++
  try { await window.ftcs!.disconnectCloudflare(); applyCloudflareState({ connected: false, message: '已移除本机 Cloudflare 授权。' }); cfBusy.value = false }
  catch { cfMessage.value = '移除 Cloudflare 授权失败，请重试。' }
}
async function refreshAll(): Promise<boolean> {
  if (!pageActive) return false
  const generation = ++pageGeneration
  const connectionAtStart = connectionRevision
  const agentAtStart = agentReleaseSequence
  siteRequest++
  pageState.value = 'loading'
  pageError.value = ''
  try {
    if (!window.ftcs) throw new Error('无法连接 FTCS 桌面端。')
    const snapshot = await readSitePage(window.ftcs)
    if (generation !== pageGeneration) return false
    if (connectionAtStart !== connectionRevision) return refreshAll()
    site.value = snapshot.site
    confirmRecreate.value = false
    applySiteRuntime(snapshot.runtime)
    applySiteSource(snapshot.source)
    applyGithubState(snapshot.github)
    applyCloudflareState(snapshot.cloudflare)
    release.value = snapshot.release
    deployment.value = snapshot.deployment
    deploymentError.value = snapshot.deploymentError
    domainsError.value = snapshot.domainsError
    initialDomains.value = snapshot.domains
    if (agentAtStart === agentReleaseSequence) agentPublishing.value = snapshot.agentRunning
    pageState.value = 'ready'
    return true
  } catch (error) {
    if (generation === pageGeneration) {
      pageError.value = error instanceof Error ? error.message : '请检查网络后重试。'
      pageState.value = 'error'
    }
    return false
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
let attempt = 0
function applyGithubState(state: Awaited<ReturnType<NonNullable<Window['ftcs']>['getGithubState']>>) {
  connectionRevision++
  githubCheckFailed.value = !!state.checkFailed
  connected.value = state.connected && !state.checkFailed
  authorized.value = state.authorized ?? false
  installUrl.value = state.installUrl ?? ''
  login.value = state.login ?? ''
  message.value = state.message ?? ''
}
function poll(current: number, interval: number) {
  timer = setTimeout(async () => {
    if (current !== attempt) return
    try {
      const result = await window.ftcs!.pollGithubAuth()
      if (current !== attempt) return
      if (result.status === 'pending') { poll(current, result.interval ?? interval); return }
      busy.value = false
      code.value = ''
      if (result.status === 'connected') { const state = await window.ftcs!.getGithubState(); if (current === attempt) applyGithubState(state) }
      else message.value = result.message ?? 'GitHub 授权失败，请重试。'
    } catch { busy.value = false; code.value = ''; message.value = '无法检查 GitHub 授权，请重试。' }
  }, interval * 1000)
}
async function connect() {
  if (busy.value) return
  message.value = ''
  busy.value = true
  const current = ++attempt
  try {
    const result = await window.ftcs!.startGithubAuth()
    if (current !== attempt) return
    if (!result.ok || !result.userCode) { busy.value = false; message.value = result.message ?? '无法启动授权。'; return }
    code.value = result.userCode
    poll(current, result.interval ?? 5)
    const opened = await window.ftcs!.openExternal(deviceUrl)
    if (!opened.ok) message.value = '无法打开浏览器，请点击下方链接打开 GitHub。'
  } catch { busy.value = false; message.value = '无法启动 GitHub 授权，请重试。' }
}
async function cancel() {
  attempt++
  if (timer) clearTimeout(timer)
  await window.ftcs!.cancelGithubAuth()
  busy.value = false
  code.value = ''
  message.value = ''
}
async function disconnect() {
  try { await window.ftcs!.disconnectGithub(); applyGithubState({ connected: false, message: '已移除本机 GitHub 授权。' }) }
  catch { message.value = '移除授权失败，请重试。' }
}
async function openDevice() { await window.ftcs!.openExternal(deviceUrl) }
async function openInstall() { if (installUrl.value) await window.ftcs!.openExternal(installUrl.value) }
async function copyCode() {
  try { await navigator.clipboard.writeText(code.value); message.value = '授权码已复制。' }
  catch { message.value = '无法复制，请手动输入授权码。' }
}
async function openGithubNewRepository() { await window.ftcs?.openExternal('https://github.com/new') }
async function openGithubInstallations() { await window.ftcs?.openExternal('https://github.com/settings/installations') }
type Repository = NonNullable<Awaited<ReturnType<NonNullable<Window['ftcs']>['listGithubRepositories']>>['repositories']>[number]
type Branch = NonNullable<Awaited<ReturnType<NonNullable<Window['ftcs']>['listGithubBranches']>>['branches']>[number]
const publishOpen = ref(false)
const publishStarting = ref(false)
const publishBusy = ref(false)
const preparingRelease = ref(false)
const cancellingRelease = ref(false)
const publishError = ref('')
const publishStatus = ref('')
const repositories = ref<Repository[]>([])
const selectedRepository = ref<number | null>(null)
const branches = ref<Branch[]>([])
const selectedBranch = ref('')
const repoSearch = ref('')
const createRepoOpen = ref(false)
const newRepoName = ref('')
const newRepoPrivate = ref(true)
const acceptInitialReadme = ref(false)
type Release = Extract<Awaited<ReturnType<NonNullable<Window['ftcs']>['getSiteRelease']>>, { ok: true }>['value']
type Pages = Extract<Awaited<ReturnType<NonNullable<Window['ftcs']>['listSitePages']>>, { ok: true }>['value']['projects']
type Deployment = Extract<Awaited<ReturnType<NonNullable<Window['ftcs']>['getSitePagesStatus']>>, { ok: true }>['value']
const release = ref<Release | null>(null)
const records = ref<HTMLElement>()
watch([pendingRelease, pageState, records], ([pending, state, section]) => {
  if (!pending || !pageActive || state !== 'ready') return
  if (pending.root !== site.value?.workspaceRoot) { pendingRelease.value = undefined; return }
  tab.value = 'publish'
  releaseSelection.value = 2
  if (!section) return
  pendingRelease.value = undefined
  const { repo_id, branch, commit_sha } = pending.commit
  const row = Array.from(section.querySelectorAll<HTMLElement>('[data-commit]')).find(el =>
    el.dataset.repo === String(repo_id) && el.dataset.branch === branch && el.dataset.commit === commit_sha)
  if (!row) { showToast('原站点发布记录已不存在'); return }
  const history = row.closest('details')
  if (history) history.open = true
  row.focus({ preventScroll: true })
  row.scrollIntoView({ block: 'center' })
}, { flush: 'post' })
const agentPublishing = ref(false)
let agentReleaseSequence = 0
function applyAgentRelease(value: { root: string; running: boolean }) {
  if (value.root !== site.value?.workspaceRoot) return
  agentReleaseSequence++
  agentPublishing.value = value.running
  if (!value.running) { void refreshRelease(); void refreshSource() }
}
async function refreshAgentRelease() {
  if (!site.value || !window.ftcs) return
  const root = site.value.workspaceRoot
  const sequence = agentReleaseSequence
  try { const running = await window.ftcs.getAgentSiteRelease(root); if (site.value?.workspaceRoot === root && sequence === agentReleaseSequence) agentPublishing.value = running } catch { /* workspace changed */ }
}
const pageProjects = ref<Pages>([])
const selectedPage = ref('')
const showPages = ref(false)
const createPageOpen = ref(false)
const pageName = ref('')
const pageNodeVersion = ref('24')
const confirmClearPage = ref(false)
const confirmClearDeployment = ref(false)
const deployment = ref<Deployment | null>(null)
const deploymentError = ref('')
const hasTarget = computed(() => !!release.value?.target && !!release.value.commitSha)
const accountMismatch = computed(() => !!release.value?.cloudflare && release.value.cloudflare.accountId !== cfAccountId.value)
const releaseRunning = computed(() => !!publishStatus.value || agentPublishing.value)
const pushOutcome = ref('')
const releaseStep = computed(() => {
  if (releaseRunning.value) return 2
  if (release.value?.pending) return connected.value ? 2 : 0
  if (release.value?.pendingPages) return cfConnected.value && release.value.pendingPages.accountId === cfAccountId.value ? 3 : 0
  if (release.value?.pendingDeployment) return cfConnected.value && !accountMismatch.value ? 4 : 0
  if (site.value?.status !== 'ready' || !localRun.value?.outputDir || !connected.value || !cfConnected.value || accountMismatch.value) return 0
  if (publishOpen.value || !hasTarget.value) return 1
  return release.value?.cloudflare ? 4 : 3
})
const displayedReleaseStep = computed(() => releaseSelection.value ?? releaseStep.value)
const currentOnline = computed(() => cfConnected.value && !!release.value?.cloudflare && !accountMismatch.value && deployment.value?.state === 'success' && deployment.value.productionCurrent === true)
const deploymentTitle = computed(() => {
  if (release.value?.pendingDeployment) return '部署请求结果待确认'
  if (accountMismatch.value) return '请连接项目所属的 Cloudflare 账号'
  const status = deployment.value
  if (!status || status.state === 'unknown') return '生产部署状态待确认'
  if (status.state === 'success') {
    if (currentOnline.value) return '当前版本已上线'
    return status.productionCurrent === false ? '部署成功，生产指向另一版本' : '部署成功，生产版本待确认'
  }
  return { waiting: '项目已关联，尚无本版本的生产部署', building: 'Cloudflare 正在构建或部署', failed: '生产部署失败', skipped: '本次部署被跳过' }[status.state]
})
const workspaceTitle = computed(() => {
  if (siteBusy.value && siteOperation.value?.action === 'create') return '正在创建站点'
  if (confirmRecreate.value && site.value?.status === 'missing') return '确认重新创建站点？'
  if (site.value?.status !== 'ready') return siteLabel.value
  if (releaseRunning.value) return agentPublishing.value ? '智能体正在发布网站' : publishStatus.value
  if (release.value?.pending) return 'GitHub 提交结果待确认'
  if (release.value?.pendingPages) return '项目创建结果待确认'
  if (release.value?.pendingDeployment) return deploymentTitle.value
  if (hasTarget.value && !release.value?.cloudflare) return '代码已推送，接下来关联 Pages'
  if (hasTarget.value && !currentOnline.value) return deploymentTitle.value
  if (source.value?.state === 'changed') return '本地有修改待发布'
  if (source.value?.state === 'unknown') return '本地修改状态待确认'
  return currentOnline.value ? '线上网站运行中' : '本地站点已就绪'
})
const preparationTitle = computed(() => {
  if (githubCheckFailed.value || cfCheckFailed.value) return '连接状态待确认'
  if (accountMismatch.value || release.value?.pendingPages && release.value.pendingPages.accountId !== cfAccountId.value) return '请连接项目所属的 Cloudflare 账号'
  if (code.value) return '在 GitHub 完成授权'
  if (cfBusy.value) return '等待 Cloudflare 授权'
  if (busy.value) return '正在连接 GitHub'
  if (cfAccounts.value.length > 1 && !cfConnected.value) return '选择 Cloudflare 账号'
  if (authorized.value && !connected.value) return '完成 GitHub App 安装'
  if (connected.value && !cfConnected.value) return '连接 Cloudflare'
  if (!connected.value || !cfConnected.value) return '连接发布账号'
  return releaseStep.value === 0 ? '准备发布条件' : '发布条件已就绪'
})
const publishingBlocked = computed(() => publishBusy.value || publishStarting.value || agentPublishing.value)
function openLocal(step: number) {
  tab.value = 'workspace'
  workspaceStep.value = step
}
const deploymentKey = computed(() => JSON.stringify([
  site.value?.workspaceRoot, release.value?.target?.id, release.value?.target?.branch,
  release.value?.commitSha, release.value?.cloudflare?.project, cfAccountId.value, cfConnected.value,
]))
watch(deploymentKey, () => { deployment.value = null; deploymentError.value = '' }, { flush: 'sync' })
let checkingDeployment = ''
let deploymentTimer: ReturnType<typeof setInterval> | undefined
let publishRequest = 0
const filteredRepositories = computed(() => repositories.value.filter(repo => repo.fullName.toLowerCase().includes(repoSearch.value.toLowerCase().trim())))
const chosenRepository = computed(() => repositories.value.find(repo => repo.id === selectedRepository.value))
const chosenBranch = computed(() => branches.value.find(branch => branch.name === selectedBranch.value))
async function loadRepositories() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  const root = site.value.workspaceRoot
  const request = ++publishRequest
  publishBusy.value = true
  publishError.value = ''
  selectedRepository.value = null
  selectedBranch.value = ''
  branches.value = []
  try {
    const result = await window.ftcs.listGithubRepositories(root)
    if (request !== publishRequest || site.value?.workspaceRoot !== root) return
    if (!result.ok) { repositories.value = []; publishError.value = result.message || '无法读取 GitHub 仓库。'; return }
    repositories.value = result.repositories || []
  } catch { if (request === publishRequest) publishError.value = '无法读取 GitHub 仓库，请检查网络后重试。' }
  finally { if (request === publishRequest) publishBusy.value = false }
}
async function chooseRepository(id: number) {
  if (!site.value || !window.ftcs || publishBusy.value) return
  selectedRepository.value = id
  acceptInitialReadme.value = false
  selectedBranch.value = ''
  branches.value = []
  publishError.value = ''
  const repo = repositories.value.find(item => item.id === id)
  if (!repo) return
  const root = site.value.workspaceRoot
  const request = ++publishRequest
  publishBusy.value = true
  try {
    const result = await window.ftcs.listGithubBranches(root, id)
    if (request !== publishRequest || site.value?.workspaceRoot !== root) return
    if (!result.ok) { publishError.value = result.message || '无法读取分支。'; return }
    branches.value = result.branches || []
    selectedBranch.value = branches.value.find(branch => branch.name === repo.defaultBranch)?.name || ''
  } catch { if (request === publishRequest) publishError.value = '无法读取分支，请重试。' }
  finally { if (request === publishRequest) publishBusy.value = false }
}
async function refreshRelease() {
  const generation = pageGeneration
  if (pageState.value !== 'ready' || !site.value || !window.ftcs) return
  const root = site.value.workspaceRoot
  const result = await window.ftcs.getSiteRelease(root)
  if (generation !== pageGeneration || site.value?.workspaceRoot !== root) return
  if (result.ok) {
    release.value = result.value
    if (result.value.cloudflare) await refreshDeployment()
    else { deployment.value = null; deploymentError.value = '' }
  }
}
async function refreshDeployment() {
  if (pageState.value !== 'ready' || !site.value || !release.value?.cloudflare || !cfConnected.value || accountMismatch.value || !window.ftcs) return
  const generation = pageGeneration
  const root = site.value.workspaceRoot
  const key = deploymentKey.value
  const request = generation + key
  if (checkingDeployment === request) return
  checkingDeployment = request
  const current = () => generation === pageGeneration && deploymentKey.value === key
  try {
    const result = await window.ftcs.getSitePagesStatus(root)
    if (!current()) return
    if (result.ok) {
      deployment.value = result.value; deploymentError.value = ''
      if (result.value.deploymentId) {
        const latest = await window.ftcs.getSiteRelease(root)
        if (latest.ok && current()) release.value = latest.value
      }
    }
    else { deploymentError.value = result.message; deployment.value = null }
  } catch { if (current()) { deploymentError.value = '无法查询 Cloudflare 部署状态。'; deployment.value = null } }
  finally { if (checkingDeployment === request) checkingDeployment = '' }
}
async function publishTarget(repositoryId: number, branch: string, acceptReadme = false) {
  if (!site.value || !window.ftcs || publishBusy.value || agentPublishing.value) return
  const root = site.value.workspaceRoot
  const request = ++publishRequest
  releaseSelection.value = null
  pushOutcome.value = ''
  publishBusy.value = true; preparingRelease.value = true; publishError.value = ''; publishStatus.value = '正在检查源码并构建…'
  try {
    const result = await runSiteRelease({
      prepare: () => window.ftcs!.prepareSiteRelease(root, repositoryId, branch, acceptReadme),
      commit: id => window.ftcs!.commitSiteRelease(root, id),
      isCurrent: () => request === publishRequest && site.value?.workspaceRoot === root && !cancellingRelease.value,
      onCommit: () => { preparingRelease.value = false; publishStatus.value = '构建通过，正在推送到 GitHub…' },
    })
    if (request !== publishRequest || site.value?.workspaceRoot !== root) return
    if (result.status === 'complete') {
      release.value = result.value; deployment.value = null; deploymentError.value = ''; publishOpen.value = false
      message.value = result.noChanges ? (result.value.cloudflare ? '站点源码没有变化，已确认当前发布版本。' : '站点源码没有变化，已确认当前发布版本；请在工作区独立站中关联 Cloudflare Pages。') : result.value.cloudflare ? '已推送到 GitHub，请查看 Cloudflare 部署状态。' : '已推送到 GitHub，请在工作区独立站中关联 Cloudflare Pages。'
      await refreshSource(); await refreshDeployment()
    } else {
      releaseSelection.value = 2
      if (result.status === 'stopped') pushOutcome.value = '本次发布已取消'
      else {
        publishError.value = result.message
        pushOutcome.value = result.status === 'prepare-error' ? '发布前检查未通过' : 'GitHub 提交未确认'
        if (result.status === 'commit-error') await refreshRelease()
      }
    }
  } catch { if (request === publishRequest) publishError.value = '无法完成发布，请检查发布记录后重试。' }
  finally { if (request === publishRequest) { publishBusy.value = false; preparingRelease.value = false; cancellingRelease.value = false; publishStatus.value = '' } }
}
async function prepareRelease() {
  if (!chosenRepository.value || !selectedBranch.value) return
  await publishTarget(chosenRepository.value.id, selectedBranch.value, acceptInitialReadme.value)
}
async function cancelReleaseBuild() {
  if (!site.value || !window.ftcs || cancellingRelease.value) return
  cancellingRelease.value = true
  try { const result = await window.ftcs.cancelSiteRelease(site.value.workspaceRoot); if (!result.ok) { publishError.value = result.message; cancellingRelease.value = false } }
  catch { publishError.value = '无法取消构建检查，请重试。'; cancellingRelease.value = false }
}
async function recoverRelease() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  publishBusy.value = true; publishError.value = ''
  const root = site.value.workspaceRoot
  try { const result = await window.ftcs.recoverSiteRelease(root); if (site.value?.workspaceRoot !== root) return; if (result.ok) { release.value = result.value; deployment.value = null; deploymentError.value = ''; publishError.value = ''; pushOutcome.value = ''; releaseSelection.value = null; message.value = result.value.recovery === 'matched' ? 'GitHub 分支文件与这次发布快照一致，已更新发布记录。' : result.value.recovery === 'unchanged' ? 'GitHub 分支目前仍是提交前版本，未发现这次发布的变更；请重新检查后再发布。' : '当前没有待检查的提交。'; await refreshSource(); await refreshDeployment() } else message.value = result.message }
  catch { message.value = '无法确认提交结果，请检查 GitHub 后重试。' }
  finally { publishBusy.value = false }
}
async function loadPages() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  const root = site.value.workspaceRoot
  publishBusy.value = true; deploymentError.value = ''; showPages.value = true
  try { const result = await window.ftcs.listSitePages(root); if (site.value?.workspaceRoot !== root) return; if (result.ok) { pageProjects.value = result.value.projects; if (release.value?.pendingPages?.accountId === result.value.accountId && pageProjects.value.some(p => p.name === release.value?.pendingPages?.project)) selectedPage.value = release.value.pendingPages.project } else deploymentError.value = result.message }
  catch { deploymentError.value = '无法读取 Cloudflare Pages 项目。' }
  finally { publishBusy.value = false }
}
async function createPages() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  const root = site.value.workspaceRoot
  publishBusy.value = true; deploymentError.value = ''
  try {
    const result = await window.ftcs.createSitePages(root, pageName.value.trim(), pageNodeVersion.value)
    if (site.value?.workspaceRoot !== root) return
    if (result.ok) { release.value = result.value; releaseSelection.value = null; createPageOpen.value = false; await refreshDeployment(); if (result.value.buildNotice) deploymentError.value = result.value.buildNotice }
    else { await refreshRelease(); deploymentError.value = `${result.message} 请检查项目创建结果；如需授权 GitHub，请在 Cloudflare 控制台完成。` }
  } catch { await refreshRelease(); deploymentError.value = '项目创建结果未知，请先检查 Cloudflare，避免重复创建。' }
  finally { publishBusy.value = false }
}
async function clearPendingPage() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  publishBusy.value = true
  try { const result = await window.ftcs.clearPendingSitePages(site.value.workspaceRoot); if (result.ok) { release.value = result.value; confirmClearPage.value = false; deploymentError.value = '' } else deploymentError.value = result.message }
  catch { deploymentError.value = '无法清除待确认状态。' }
  finally { publishBusy.value = false }
}
async function bindPages() {
  if (!site.value || !window.ftcs || !selectedPage.value || publishBusy.value) return
  const root = site.value.workspaceRoot
  publishBusy.value = true; deploymentError.value = ''
  try {
    const result = await window.ftcs.bindSitePages(root, selectedPage.value)
    if (site.value?.workspaceRoot !== root) return
    if (result.ok) { release.value = result.value; releaseSelection.value = null; showPages.value = false; await refreshDeployment(); if (result.value.buildNotice) deploymentError.value = result.value.buildNotice }
    else deploymentError.value = result.message
  } catch { deploymentError.value = '无法关联 Cloudflare Pages 项目。' }
  finally { publishBusy.value = false }
}
async function startDeployment() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  const root = site.value.workspaceRoot
  publishBusy.value = true; deploymentError.value = ''
  try {
    const result = await window.ftcs.startSiteDeployment(root)
    if (site.value?.workspaceRoot !== root) return
    if (result.ok) { release.value = result.value; await refreshDeployment() }
    else { await refreshRelease(); deploymentError.value = result.message }
  } catch { await refreshRelease(); deploymentError.value = '构建请求结果未知，请先到 Cloudflare 检查。' }
  finally { publishBusy.value = false }
}
async function clearPendingDeployment() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  publishBusy.value = true
  try { const result = await window.ftcs.clearSitePendingDeployment(site.value.workspaceRoot); if (result.ok) { release.value = result.value; confirmClearDeployment.value = false; deploymentError.value = ''; await refreshDeployment() } else deploymentError.value = result.message }
  catch { deploymentError.value = '无法清除待确认状态。' }
  finally { publishBusy.value = false }
}
async function openCloudflarePages() {
  if (!/^[a-f0-9]{32}$/i.test(cfAccountId.value)) { deploymentError.value = '请先连接并选择 Cloudflare 账号。'; return }
  await window.ftcs?.openExternal(`https://dash.cloudflare.com/${cfAccountId.value}/pages`)
}
async function openOnlineSite(url: string) {
  try { const parsed = new URL(url); if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.pages.dev')) throw new Error('invalid'); await window.ftcs?.openExternal(parsed.href) }
  catch { deploymentError.value = '网站地址无效，请在 Cloudflare 控制台查看。' }
}
async function createRepository() {
  if (!site.value || !window.ftcs || publishBusy.value) return
  const root = site.value.workspaceRoot
  const request = ++publishRequest
  publishBusy.value = true
  publishError.value = ''
  try {
    const result = await window.ftcs.createGithubRepository(root, newRepoName.value.trim(), newRepoPrivate.value)
    if (request !== publishRequest || site.value?.workspaceRoot !== root) return
    if (!result.ok) { publishError.value = `${result.message || '创建请求未完成。'} 请先到 GitHub 检查仓库是否已创建，再决定是否重试。`; return }
    createRepoOpen.value = false
    newRepoName.value = ''
    publishBusy.value = false
    preparingRelease.value = false
    cancellingRelease.value = false
    await loadRepositories()
    if (site.value?.workspaceRoot !== root) return
    const created = repositories.value.find(repo => repo.fullName === result.repository?.fullName)
    if (created) await chooseRepository(created.id)
    else publishError.value = `仓库 ${result.repository?.fullName || ''} 已创建。如列表中没有它，请在 GitHub 为 FTCS App 授权该仓库后刷新。`
  } catch { if (request === publishRequest) publishError.value = '创建结果未知，请先到 GitHub 检查仓库是否已创建，再决定是否重试。' }
  finally { if (request === publishRequest) publishBusy.value = false }
}
async function publish(changeTarget = false) {
  if (publishStarting.value || publishBusy.value || agentPublishing.value) return
  message.value = ''; publishError.value = ''
  showPublishEntry()
  publishStarting.value = true
  try {
    if (!await refreshAll()) return
    if (site.value?.status !== 'ready') { message.value = '发布前请先创建或恢复本地站点。'; return }
    if (!localRun.value?.outputDir) { openLocal(2); editingOutput.value = true; return }
    if (!connected.value || !cfConnected.value) {
      const missing = [!connected.value ? 'GitHub' : '', !cfConnected.value ? 'Cloudflare' : ''].filter(Boolean).join(' 和 ')
      message.value = `发布前请先连接 ${missing}。`
      return
    }
    const latest = release.value!
    if (accountMismatch.value) { message.value = '请先切回 Pages 项目所属的 Cloudflare 账号。'; return }
    if (latest.pending || latest.pendingPages || latest.pendingDeployment) { message.value = '上一次发布操作的结果待确认，请先检查工作区独立站或发布记录。'; return }
    if (!changeTarget && latest.target && latest.commitSha) {
      publishOpen.value = false
      await publishTarget(latest.target.id, latest.target.branch)
    } else {
      publishOpen.value = true
      await loadRepositories()
    }
  } catch { message.value = '无法检查发布条件，请检查连接后重试。' }
  finally { publishStarting.value = false }
}
watch(() => site.value?.workspaceRoot, (next, previous) => {
  if (previous && next !== previous) {
    tab.value = 'workspace'
    workspaceStep.value = 0
    releaseSelection.value = null
    searchProgress.value = ''
    publishRequest++
    publishOpen.value = false
    publishBusy.value = false
    repositories.value = []
    selectedRepository.value = null
    branches.value = []
    selectedBranch.value = ''
    createRepoOpen.value = false
    publishError.value = ''
    publishStatus.value = ''
    pushOutcome.value = ''
    release.value = null
    agentPublishing.value = false
    deployment.value = null
    pageProjects.value = []
    showPages.value = false
    siteMessage.value = ''
    attempt++
    cfAttempt++
    if (timer) clearTimeout(timer)
    code.value = ''
    busy.value = false
    cfBusy.value = false
    message.value = ''
    cfMessage.value = ''
    addressInput.value = ''
    repoSearch.value = ''
    newRepoName.value = ''
    selectedPage.value = ''
    localError.value = ''
    editingOutput.value = false
    installChoice.value = ''
    createPageOpen.value = false
    confirmClearDeployment.value = false
    confirmClearPage.value = false
  }
}, { flush: 'sync' })
function activatePage() {
  if (pageActive) return
  pageActive = true
  void refreshAll()
}
function requestTabRefresh({ root }: { root: string }) {
  if (!pageActive || (site.value && site.value.workspaceRoot !== root)) return
  // Let the current read finish, especially when it is checking the user's publish request.
  if (pageState.value === 'loading') deferredRefreshRoot = root
  else void refreshAll()
}
watch(pageState, state => {
  if (state === 'loading' || !deferredRefreshRoot) return
  const root = deferredRefreshRoot
  deferredRefreshRoot = undefined
  requestTabRefresh({ root })
})
function deactivatePage() {
  pendingRelease.value = undefined
  deferredRefreshRoot = undefined
  pageActive = false
  pageGeneration++
  siteRequest++
  pageState.value = 'loading'
}
onMounted(() => {
  removeRuntimeListener = window.ftcs?.onSiteRuntime?.(applySiteRuntime)
  removeSourceListener = window.ftcs?.onSiteSource?.(applySiteSource)
  removeRefreshListener = window.ftcs?.onSiteRefreshRequested?.(requestTabRefresh)
  removeAgentReleaseListener = window.ftcs?.onAgentSiteRelease?.(applyAgentRelease)
  activatePage()
  window.addEventListener('focus', refreshSite)
  deploymentTimer = setInterval(() => void refreshDeployment(), 15000)
})
onActivated(activatePage)
onDeactivated(deactivatePage)
onUnmounted(() => {
  deactivatePage()
  removeRuntimeListener?.()
  removeSourceListener?.()
  removeAgentReleaseListener?.()
  removeRefreshListener?.()
  window.removeEventListener('focus', refreshSite)
  publishRequest++
  cfAttempt++
  attempt++
  if (timer) clearTimeout(timer)
  if (deploymentTimer) clearInterval(deploymentTimer)
  void window.ftcs?.cancelGithubAuth?.()
  void window.ftcs?.cancelCloudflareAuth?.()
})
</script>

<template>
  <div v-if="pageState !== 'ready'" class="site-page page-status" :aria-busy="pageState === 'loading'">
    <div v-if="pageState === 'loading'" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p>正在加载独立站状态…</p>
    </div>
    <div v-else>
      <div role="alert"><strong>独立站状态加载失败</strong><p>{{ pageError }}</p></div>
      <button class="btn secondary" type="button" @click="refreshAll">重新加载</button>
    </div>
  </div>
  <div v-else class="site-page">
    <header class="page-header">
      <h1>独立站</h1>
      <button class="text-button" type="button" @click="refreshAll"><Icon name="refresh-cw" :size="15" /> 刷新</button>
    </header>
    <nav class="site-tabs" aria-label="独立站栏目">
      <button v-for="item in tabs" :key="item.id" type="button" :aria-current="tab === item.id ? 'page' : undefined" @click="selectTab(item.id)">
        <Icon :name="item.icon" :size="16" />{{ item.label }}
      </button>
    </nav>

    <section v-if="suggestionContext && tab === 'workspace'" class="task-card site-advice">
      <h2>{{ suggestionContext.target.title }}</h2>
      <p v-if="suggestedPageUrl" class="site-path">{{ suggestedPageUrl }}</p><p>{{ suggestionContext.target.basis }}</p>
      <label>修改要求<textarea v-model="suggestionRequest" rows="5" /></label>
      <div class="site-actions"><button class="btn primary" :disabled="agentBusy || !suggestionRequest.trim() || site?.status !== 'ready'" @click="startSuggestedEdit">开始修改</button>
        <button class="btn secondary" @click="pendingSiteSuggestion = undefined">关闭建议</button></div>
    </section>
    <SiteSteps v-if="tab === 'workspace'" label="工作区站点" :steps="['站点项目', '本地预览', '构建检查']" :selected="workspaceStep" @select="openLocal">
      <p v-if="siteMessage" class="notice" role="status">{{ siteMessage }}</p>
      <p v-if="localError" class="notice" role="alert">{{ localError }}</p>
      <section v-if="workspaceStep === 0" class="task-card">
        <span class="task-icon"><Icon name="app-window" /></span>
        <h2>{{ workspaceTitle }}</h2>
        <p v-if="siteBusy && siteOperation?.action === 'create'" role="status">正在将起始模板写入当前工作区。</p>
        <p v-else-if="site?.status === 'not_created'">从本地模板开始，和智能体一起完善公司介绍与产品内容。</p>
        <aside v-if="site?.status === 'not_created' && !siteBusy" class="template-preview" aria-label="起始模板示意">
          <small><Icon name="app-window" :size="14" /> 本地起始模板</small><strong>欢迎来到我的独立站</strong>
        </aside>
        <dl v-if="site?.status === 'ready'" class="facts">
          <dt>本地源码</dt><dd>{{ source?.message || '待检查' }}</dd>
          <dt>GitHub 推送</dt><dd>{{ release?.commitSha?.slice(0, 12) || '暂无已确认提交' }}</dd>
          <template v-if="currentOnline"><dt>当前生产版本</dt><dd>{{ release?.commitSha?.slice(0, 12) }} · {{ deployment?.productionUrl }}</dd></template>
          <template v-else-if="release?.lastOnline"><dt>最近确认上线</dt><dd>{{ release.lastOnline.commitSha.slice(0, 12) }} · {{ release.lastOnline.url }} · {{ new Date(release.lastOnline.confirmedAt).toLocaleString() }}</dd></template>
        </dl>
        <div v-if="site" class="site-local">
          <p v-if="site.status !== 'ready' && !siteBusy">{{ site.message }}</p><p class="site-path" :title="site.projectPath">{{ site.projectPath }}</p>
          <div class="site-actions">
            <template v-if="site.status === 'ready'">
              <button v-if="currentOnline && deployment?.productionUrl" class="btn" :class="source?.state === 'changed' ? 'secondary' : 'primary'" @click="openOnlineSite(deployment.productionUrl)">打开网站</button>
              <button v-if="(hasTarget && !currentOnline) || release?.pending || release?.pendingPages || release?.pendingDeployment || releaseRunning"
                class="btn primary" @click="showPublishEntry">查看发布进度</button>
              <button v-else-if="!currentOnline || source?.state !== 'clean'" class="btn primary" :disabled="publishingBlocked" @click="publish()">{{ hasTarget ? '发布更新' : '发布网站' }}</button>
              <button class="btn secondary" @click="openLocal(1)">本地预览</button>
            </template>
            <button v-if="site.status === 'ready'" class="btn secondary" type="button" @click="editWithAgent()">让智能体修改</button>
            <button v-if="site.status === 'not_created' || site.status === 'empty'" class="btn primary" type="button" :disabled="siteBusy" @click="changeSite('create')">{{ siteBusy ? '正在创建…' : site.status === 'empty' ? '在此初始化' : '创建站点' }}</button>
            <button v-if="site.status === 'existing'" class="btn primary" type="button" :disabled="siteBusy" @click="changeSite('adopt')">使用此站点</button>
            <button v-if="site.status === 'missing' && !confirmRecreate" class="btn secondary" type="button" :disabled="siteBusy" @click="confirmRecreate = true">重新创建</button>
            <button v-if="['ready', 'existing', 'empty', 'invalid'].includes(site.status)" class="btn secondary" type="button" @click="openSiteDirectory('project')">打开站点目录</button>
            <button v-if="['missing', 'invalid', 'error'].includes(site.status)" class="btn secondary" type="button" @click="openSiteDirectory('workspace')">打开工作区</button>
            <button v-if="site.status !== 'ready' && site.status !== 'not_created'" class="btn secondary" type="button" :disabled="siteBusy" @click="refreshSite">重新检查</button>
          </div>
          <div v-if="confirmRecreate" class="recreate-confirm"><p>将创建新的站点模板。原站点如有备份，可先恢复到此目录；重新创建后需检查原有发布关联。</p><div class="site-actions"><button class="btn primary" type="button" :disabled="siteBusy" @click="changeSite('create')">确认重新创建</button><button class="btn secondary" type="button" @click="confirmRecreate = false">取消</button></div></div>
        </div>
      </section>
      <template v-else-if="workspaceStep === 1">
        <section class="section">
          <div class="section-header"><div><h2>{{ previewHeading }}</h2><p>在发布前查看当前工作区的网站</p></div></div>
          <div v-if="site?.status !== 'ready' || !localRun" class="empty-preview"><Icon name="globe" :size="28" /><strong>还没有可预览的站点</strong><p>请先创建或恢复站点。</p></div>
          <div v-else class="local-panel">
            <div class="local-row"><div><strong>项目依赖</strong><p>{{ localRun.dependencies === 'missing' ? '尚未安装' : localRun.dependencies === 'not_required' ? '项目未声明依赖' : '状态待验证' }}<span v-if="localRun.install.message"> · {{ localRun.install.message }}</span></p></div><div class="site-actions"><button v-if="!runBusy(localRun.install.state) && localRun.dependencies !== 'not_required'" class="btn secondary" type="button" :disabled="runBusy(localRun.build.state)" @click="installChoice = 'install'">{{ localRun.dependencies === 'missing' ? '安装依赖' : '重新安装依赖' }}</button><button v-if="runBusy(localRun.install.state)" class="btn secondary" type="button" @click="cancelLocal('install')">取消安装</button></div></div>
            <div v-if="installChoice" class="inline-box"><strong>{{ installChoice === 'preview' ? '安装依赖并启动预览' : '安装项目依赖' }}</strong><p>将使用 FTCS 的 Node/npm 在站点目录安装依赖，可能联网并执行项目及依赖的安装脚本。</p><p v-if="localRun.dependencies === 'unknown'">项目已有依赖目录，使用锁文件重装时 npm 会先清理 node_modules。</p><p v-if="runBusy(localRun.preview.state)">安装前会先停止当前预览。</p><div class="site-actions"><button class="btn primary" type="button" @click="installDependencies">确认安装</button><button class="btn secondary" type="button" @click="installChoice = ''">取消</button></div></div>
            <div class="local-row"><div><strong>开发服务 · {{ labels[localRun.preview.state] }}</strong><p>{{ localRun.preview.message || '启动后可在 FTCS 中浏览网站。' }}</p><p v-if="localRun.preview.url" class="site-path">{{ localRun.preview.url }}</p><p v-if="localRun.preview.node">{{ localRun.preview.node }}</p></div><div class="site-actions"><button v-if="!runBusy(localRun.preview.state)" class="btn primary" type="button" :disabled="runBusy(localRun.install.state)" @click="startPreview">启动预览</button><button v-if="localRun.preview.url && ['running', 'address_pending'].includes(localRun.preview.state)" class="btn primary" type="button" @click="openPreview">{{ localRun.preview.state === 'address_pending' ? '打开地址核对' : '打开预览' }}</button><button v-if="runBusy(localRun.preview.state)" class="btn secondary" type="button" :disabled="localRun.preview.state === 'stopping'" @click="cancelLocal('preview')">{{ localRun.preview.state === 'starting' ? '取消启动' : '停止预览' }}</button></div></div>
            <div v-if="localRun.preview.state === 'address_pending'" class="site-actions"><input v-model="addressInput" class="local-input" placeholder="http://127.0.0.1:端口/" aria-label="本地预览地址" /><button class="btn secondary" type="button" @click="submitAddress">检查地址</button></div>
            <details v-if="localRun.install.log"><summary>安装日志</summary><pre>{{ localRun.install.log }}</pre></details>
            <details v-if="localRun.preview.log"><summary>预览日志</summary><pre>{{ localRun.preview.log }}</pre></details>
          </div>
        </section>
      </template>
      <template v-else>
        <section class="section"><div class="section-header"><div><h2>{{ buildHeading }}</h2><p>生成并检查可发布的静态文件</p></div></div>
          <div v-if="site?.status === 'ready' && localRun" class="local-panel">
            <div class="local-row"><div><strong>静态产物目录</strong><p>{{ localRun.outputDir || '尚未设置' }}</p></div><button v-if="!editingOutput" class="btn secondary" type="button" :disabled="runBusy(localRun.build.state)" @click="editingOutput = true">{{ localRun.outputDir ? '修改' : '设置目录' }}</button></div>
            <div v-if="editingOutput" class="site-actions"><input v-model="outputInput" class="local-input" placeholder="站点内的相对目录，例如 dist" aria-label="静态产物目录" /><button class="btn primary" type="button" @click="saveOutput">保存</button><button class="btn secondary" type="button" @click="editingOutput = false; outputInput = localRun.outputDir || ''">取消</button></div>
            <div class="local-row"><div><strong>构建 · {{ labels[localRun.build.state] }}</strong><p>{{ localRun.build.message || '尚未执行构建。' }}</p><p v-if="buildSourceMessage">{{ buildSourceMessage }}</p><p v-if="localRun.build.finishedAt">完成时间：{{ new Date(localRun.build.finishedAt).toLocaleString() }}</p><p v-if="localRun.build.node">{{ localRun.build.node }}</p></div><div class="site-actions"><button v-if="!runBusy(localRun.build.state)" class="btn primary" type="button" :disabled="runBusy(localRun.install.state) || !localRun.outputDir" @click="buildLocal">检查构建</button><button v-else class="btn secondary" type="button" :disabled="localRun.build.state === 'stopping'" @click="cancelLocal('build')">取消构建</button></div></div>
            <details v-if="localRun.build.log"><summary>构建日志</summary><pre>{{ localRun.build.log }}</pre></details>
          </div><div v-else class="empty-record">创建站点后可以检查构建。</div>
        </section>
      </template>
      <div v-if="workspaceStep === 0 && site?.status === 'ready'" class="management">
        <h3>站点管理</h3>
        <button @click="showPublishEntry"><strong>发布管理</strong><span>{{ releaseSteps[releaseStep] }}</span><Icon name="chevron-right" /></button>
        <button @click="selectTab('domains')"><strong>自有域名</strong><span>{{ release?.cloudflare?.project || '待关联 Pages' }}</span><Icon name="chevron-right" /></button>
        <button @click="selectTab('search')"><strong>Google SEO</strong><span>{{ searchProgress || '查看接入进度' }}</span><Icon name="chevron-right" /></button>
      </div>
    </SiteSteps>

    <SiteSteps v-if="tab === 'publish'" label="发布流程" :steps="releaseSteps" :selected="displayedReleaseStep" @select="releaseSelection = $event">
      <p v-if="message" class="notice" role="status">{{ message }}</p>
      <p v-if="publishError" class="notice" role="alert">{{ publishError }}</p>
      <section v-if="displayedReleaseStep === 0" class="task-card">
        <span class="task-icon"><Icon name="share-2" /></span>
        <h2>{{ preparationTitle }}</h2>
        <p v-if="site?.status !== 'ready'">请先创建或恢复本地站点。</p>
        <button v-if="site?.status !== 'ready'" class="btn primary" @click="openLocal(0)">查看本地项目</button>
        <template v-else-if="!localRun?.outputDir"><p>发布前请指定站点的静态产物目录。</p><button class="btn primary" @click="openLocal(2); editingOutput = true">设置产物目录</button></template>
        <p v-else>GitHub 保存站点源码，Cloudflare 托管线上网站。两项连接都就绪后即可发布。</p>
        <p v-if="accountMismatch && cfConnected" role="alert">请切回 Pages 项目 {{ release?.cloudflare?.project }} 所属的 Cloudflare 账号。</p>
        <p v-if="githubCheckFailed || cfCheckFailed" role="alert">服务连接状态待确认，请重新检查。</p>
    <div class="connections" aria-label="账号连接">
      <div class="connection"><button v-if="githubCheckFailed" class="btn secondary" @click="refreshAll">重新检查 GitHub</button><button v-else-if="!connected && !authorized" class="btn secondary" type="button" :disabled="busy" @click="connect"><Icon name="plus" /> {{ busy ? '正在连接 GitHub' : '连接 GitHub' }}</button><template v-else><span class="connection-status"><span class="dot" /> GitHub · {{ login }} · {{ connected ? '已连接' : '待完成安装' }}</span><button v-if="installUrl" class="text-button" type="button" @click="openInstall">安装 GitHub App</button><button class="text-button" type="button" @click="disconnect">断开</button></template></div>
      <div class="connection"><button v-if="cfCheckFailed" class="btn secondary" @click="refreshAll">重新检查 Cloudflare</button><button v-else-if="!cfConnected" class="btn secondary" type="button" :disabled="cfBusy" @click="connectCloudflare"><Icon name="plus" /> {{ cfBusy ? '正在连接 Cloudflare' : '连接 Cloudflare' }}</button><span v-else class="connection-status" :title="cfAccountId"><span class="dot" /> Cloudflare · {{ cfAccountName }} · 已连接</span><button v-if="cfConnected && cfAccounts.length > 1" class="text-button" type="button" @click="cfChoose = !cfChoose">切换账号</button><button v-if="cfAuthorized" class="text-button" type="button" @click="disconnectCloudflare">断开</button></div>
      <span class="context">当前工作区的站点连接</span>
    </div>
    <div v-if="code" class="auth-panel" role="status"><div><strong>在 GitHub 完成授权</strong><p>在浏览器输入下方授权码，并按 GitHub 提示选择账号和授权范围。</p></div><div class="auth-actions"><code>{{ code }}</code><button class="btn secondary" type="button" @click="copyCode">复制</button><button class="btn secondary" type="button" @click="openDevice">打开 GitHub</button><button class="text-button" type="button" @click="cancel">取消</button></div><p>等待 GitHub 确认授权…</p></div>
    <div v-if="cfBusy" class="auth-panel" role="status"><strong>等待 Cloudflare 授权</strong><p>请在浏览器登录并授权，完成后返回 FTCS。</p><div class="auth-actions"><button class="btn secondary" type="button" @click="cancelCloudflare">取消</button></div></div>
    <div v-if="(!cfConnected || cfChoose) && cfAccounts.length > 1" class="auth-panel"><strong>选择 Cloudflare 账号</strong><p>请选择用于独立站的账号。</p><div class="auth-actions"><button v-for="account in cfAccounts" :key="account.id" class="btn secondary" type="button" :disabled="cfBusy" @click="chooseCloudflareAccount(account.id)">{{ account.name }}</button></div></div>
        <p v-if="cfMessage" class="notice" role="status">{{ cfMessage }}</p>
        <button v-if="releaseStep !== 0" class="btn primary" @click="releaseSelection = null">继续{{ releaseSteps[releaseStep] }}</button>
      </section>
      <template v-else-if="displayedReleaseStep === 1">
        <section v-if="releaseStep === 0" class="task-card"><h2>发布条件待完成</h2><button class="btn primary" @click="releaseSelection = 0">查看发布准备</button></section>
        <template v-else-if="publishOpen">
          <section class="publish-panel" aria-label="发布准备">
            <div class="section-header"><div><h2>发布准备 · 选择 GitHub 仓库</h2><p>选择网站源码的目标仓库和生产分支。当前步骤不会上传站点或发布网站。</p></div><button class="text-button" type="button" :disabled="publishBusy" @click="publishOpen = false">关闭</button></div>

            <div class="site-actions"><input v-model="repoSearch" class="local-input" placeholder="搜索已授权的仓库" aria-label="搜索仓库" /><button class="btn secondary" type="button" :disabled="publishBusy" @click="loadRepositories">刷新仓库</button><button class="btn secondary" type="button" :disabled="publishBusy" @click="createRepoOpen = !createRepoOpen">创建个人仓库</button><button class="text-button" type="button" @click="openGithubNewRepository">在 GitHub 创建</button><button class="text-button" type="button" @click="openGithubInstallations">管理仓库授权</button></div>
            <div v-if="createRepoOpen" class="inline-box"><strong>创建 {{ login }} 的个人仓库</strong><p>将在 GitHub 创建仓库并用 README 初始化分支；不会上传站点。即使仓库为私有，网站发布后仍可能公开访问。</p><div class="site-actions"><input v-model="newRepoName" class="local-input" placeholder="仓库名称" aria-label="新仓库名称" /><label><input v-model="newRepoPrivate" type="checkbox" /> 私有仓库</label><button class="btn primary" type="button" :disabled="publishBusy || !newRepoName.trim()" @click="createRepository">确认创建</button><button class="btn secondary" type="button" :disabled="publishBusy" @click="createRepoOpen = false">取消</button></div></div>
            <p v-if="publishBusy">{{ publishStatus || '正在处理，请稍候…' }} <button v-if="preparingRelease" class="text-button" type="button" :disabled="cancellingRelease" @click="cancelReleaseBuild">{{ cancellingRelease ? '正在取消…' : '取消构建检查' }}</button></p>
            <p v-else-if="!filteredRepositories.length">没有找到已授权的仓库。请在 GitHub 创建仓库，或调整 FTCS GitHub App 的仓库授权后刷新。</p>
            <div v-if="filteredRepositories.length" class="repo-list"><button v-for="repo in filteredRepositories" :key="repo.id" type="button" class="repo-item" :class="{ selected: selectedRepository === repo.id }" :disabled="publishBusy" @click="chooseRepository(repo.id)"><span>{{ repo.fullName }} · {{ repo.private ? '私有' : '公开' }}</span><span>{{ repo.writeAccess === 'yes' ? '安装权限允许写入，令牌待验证' : repo.writeAccess === 'no' ? '无写入权限' : '写入权限待确认' }}</span></button></div>
            <div v-if="chosenRepository" class="inline-box"><strong>{{ chosenRepository.fullName }}</strong><p v-if="chosenRepository.writeAccess !== 'yes'">当前无法确认仓库可写。请检查 GitHub 用户权限以及 FTCS App 的 Contents 写入权限和仓库授权。</p><div v-if="branches.length" class="site-actions"><label for="site-branch">生产分支</label><select id="site-branch" v-model="selectedBranch" class="local-input" :disabled="publishBusy"><option value="" disabled>请选择分支</option><option v-for="branch in branches" :key="branch.name" :value="branch.name">{{ branch.name }}{{ branch.protected ? '（受保护）' : '' }}</option></select></div><p v-if="chosenBranch?.protected">该分支受保护，提交可能需要额外权限或通过 GitHub 审核。</p><p v-if="!branches.length && !publishBusy">没有可选分支时，请先在 GitHub 初始化仓库。</p><p><label><input v-model="acceptInitialReadme" type="checkbox" :disabled="publishBusy" /> 如果仓库只包含 README.md，同意用站点文件替换或删除该文件</label></p><p>开始发布后，将复制站点源码并使用 FTCS 的 Node 联网安装依赖、运行构建脚本；检查通过后自动推送到该仓库，Cloudflare 可能立即部署。</p><div class="site-actions"><button class="btn primary" type="button" :disabled="publishBusy || agentPublishing || !selectedBranch || chosenRepository.writeAccess !== 'yes' || !!release?.pending" @click="prepareRelease">开始发布</button></div></div>
          </section>
        </template>
        <section v-else class="task-card">
          <span class="task-icon"><Icon name="folder" /></span>
          <h2>{{ hasTarget ? '沿用当前发布目标' : '选择仓库和生产分支' }}</h2>
          <p>{{ hasTarget ? release?.target?.fullName + ' · ' + release?.target?.branch : '选择现有 GitHub 仓库或创建新仓库来保存站点源码。' }}</p>
          <button class="btn primary" :disabled="publishingBlocked" @click="publish()">{{ hasTarget ? '发布更新' : '选择仓库' }}</button>
          <button v-if="hasTarget" class="btn secondary" :disabled="publishingBlocked" @click="publish(true)">更换发布目标</button>
        </section>
      </template>
      <template v-else-if="displayedReleaseStep === 2">
        <section v-if="releaseRunning" class="task-card" aria-live="polite">
          <span class="spinner"></span><h2>{{ agentPublishing ? '智能体正在发布网站' : publishStatus }}</h2>
          <button v-if="preparingRelease" class="btn secondary" :disabled="cancellingRelease" @click="cancelReleaseBuild">取消构建检查</button>
        </section>
        <section v-if="pushOutcome && !releaseRunning && !release?.pending" class="task-card" role="status">
          <h2>{{ pushOutcome }}</h2><button class="btn secondary" @click="releaseSelection = 1">返回仓库与分支</button>
          <button class="btn secondary" @click="openLocal(2)">查看构建配置</button>
        </section>
        <section ref="records" class="section">
          <div class="section-header"><div><h2>发布记录</h2><p>查看网站发布和部署状态</p></div></div>
          <div v-if="!release?.commitSha && !release?.pending && !release?.history?.length" class="empty-record">暂无发布记录</div>
          <div v-else class="local-panel">
            <div v-if="release?.pending" class="inline-box"><strong>GitHub 提交结果待确认</strong><p>上次请求可能已完成，先检查远端状态，不要重复创建提交。</p><div class="site-actions"><button class="btn secondary" :disabled="publishBusy" @click="recoverRelease">检查提交状态</button></div></div>
            <template v-if="release?.commitSha && release.target">
              <div class="local-row" tabindex="-1" :data-repo="release.target.id" :data-branch="release.target.branch" :data-commit="release.commitSha"><div><strong>GitHub · 已推送</strong><p>{{ release.target.fullName }} · {{ release.target.branch }}</p><p>版本：{{ release.commitSha }}</p></div></div>
              <div v-if="release.lastOnline" class="inline-box"><strong>最近确认上线的版本</strong><p>{{ release.lastOnline.project }} · {{ release.lastOnline.commitSha.slice(0, 12) }} · {{ new Date(release.lastOnline.confirmedAt).toLocaleString() }}</p><p>地址：{{ release.lastOnline.url }}。当前线上版本以 Cloudflare 最新状态为准。</p></div>
              <p v-if="deployment?.state === 'success'">默认模板需要在 Cloudflare 构建环境中设置 SITE_URL 并重新部署，才能按正式地址生成 sitemap。</p>
            </template>
            <details v-if="release?.history?.length"><summary>查看 GitHub 推送记录</summary><p v-for="item in release.history" tabindex="-1" :data-repo="item.target.id" :data-branch="item.target.branch" :data-commit="item.commitSha" :key="`${item.target.fullName}-${item.target.branch}-${item.commitSha}`">{{ new Date(item.at).toLocaleString() }} · {{ item.target.fullName }} · {{ item.target.branch }} · {{ item.commitSha.slice(0, 12) }}</p></details>
          </div>
        </section>
        <button v-if="!pushOutcome && !releaseRunning && !release?.pending" class="btn secondary" @click="releaseSelection = hasTarget ? (release?.cloudflare ? 4 : 3) : null">继续发布流程</button>
      </template>
      <section v-else-if="!hasTarget || !release?.target" class="task-card"><h2>等待 GitHub 提交</h2><p>确认源码已推送后即可关联 Pages 并部署。</p><button class="btn primary" @click="releaseSelection = null">继续发布流程</button></section>
      <section v-else-if="!cfConnected || accountMismatch" class="task-card"><h2>连接项目所属账号</h2><button class="btn primary" @click="releaseSelection = 0">查看账号连接</button></section>
      <section v-else-if="displayedReleaseStep === 3" class="task-card">
        <span class="task-icon"><Icon name="share-2" /></span>
        <h2>{{ release.pendingPages ? '项目创建结果待确认' : release.cloudflare ? '已关联 Pages 项目' : '代码已推送，接下来关联 Pages' }}</h2>
        <p>{{ release.target.fullName }} · {{ release.target.branch }} · {{ release.commitSha?.slice(0, 12) }}</p>
        <p v-if="release.cloudflare">Cloudflare Pages · {{ release.cloudflare.project }}</p>
        <p v-if="deploymentError" role="alert">{{ deploymentError }}</p>
        <div class="site-actions">
          <button class="btn primary" :disabled="publishBusy || !!release.pendingPages" @click="createPageOpen = !createPageOpen; showPages = false">创建 Pages 项目</button>
          <button class="btn secondary" :disabled="publishBusy" @click="createPageOpen = false; loadPages()">选择已有项目</button>
          <button class="btn secondary" @click="openCloudflarePages">打开 Cloudflare</button>
          <button v-if="release.cloudflare" class="btn secondary" @click="releaseSelection = 4">查看生产部署</button>
        </div>
          <div v-if="release.pendingPages" class="inline-box"><strong>项目 {{ release.pendingPages.project }} 的创建结果待确认</strong><p>请先刷新项目列表或到 Cloudflare 查看。若项目存在，选择并确认关联；未确认结果前不会自动重复创建。</p><div class="site-actions"><button class="btn secondary" :disabled="publishBusy" @click="loadPages">检查项目列表</button><button class="text-button" :disabled="publishBusy" @click="confirmClearPage = true">我已检查，重新操作</button></div><div v-if="confirmClearPage"><p>请确认已在 Cloudflare 检查项目是否创建。清除后可以重新尝试，但不会删除任何云端项目。</p><button class="btn secondary" :disabled="publishBusy" @click="clearPendingPage">确认清除待检查状态</button></div></div>
          <div v-if="createPageOpen && !release.pendingPages" class="inline-box"><strong>创建 Cloudflare Pages 项目</strong><p>将创建 GitHub 集成项目，关联 {{ release.target.fullName }} · {{ release.target.branch }}；构建命令 npm run build，产物目录 {{ localRun?.outputDir }}。创建后可能立即公开部署。</p><p>Cloudflare 需要独立获准访问 GitHub 仓库；如创建失败，请先在官方页面完成授权。</p><div class="site-actions"><input v-model="pageName" class="local-input" placeholder="小写项目名，例如 my-site" aria-label="Pages 项目名称" /><label>Node <select v-model="pageNodeVersion"><option>22</option><option>24</option><option>26</option></select></label><button class="btn primary" :disabled="publishBusy || !pageName.trim()" @click="createPages">确认创建并关联</button><button class="btn secondary" :disabled="publishBusy" @click="createPageOpen = false">取消</button></div></div>
          <div v-if="showPages" class="inline-box"><strong>关联 Cloudflare Pages 项目</strong><p>请在 Cloudflare 授权 GitHub 仓库并创建 Git 集成项目；生产分支为 {{ release.target.branch }}，构建命令为 npm run build，产物目录为 {{ localRun?.outputDir }}。创建或关联时可能立即开始部署。</p><p>默认模板建议设置 NODE_VERSION 为 24。完成后返回并刷新项目。</p><div class="site-actions"><select v-model="selectedPage" class="local-input"><option value="" disabled>选择 Pages 项目</option><option v-for="project in pageProjects" :key="project.name" :value="project.name">{{ project.name }} · {{ project.owner }}/{{ project.repo }}</option></select><button class="btn secondary" :disabled="publishBusy" @click="loadPages">刷新项目</button><button class="btn primary" :disabled="publishBusy || !selectedPage" @click="bindPages">确认关联</button><button class="btn secondary" :disabled="publishBusy" @click="showPages = false; selectedPage = ''">取消</button></div></div>
      </section>
      <section v-else class="task-card">
        <span class="task-icon"><Icon name="globe" /></span>
        <h2>{{ release.cloudflare ? deploymentTitle : '待关联 Pages 项目' }}</h2>
        <template v-if="release.cloudflare">
          <p>{{ deployment?.message }}</p><p v-if="deploymentError" role="alert">{{ deploymentError }}</p>
          <dl class="facts"><dt>Pages 项目</dt><dd>{{ release.cloudflare.project }}</dd><dt>目标提交</dt><dd>{{ release.commitSha?.slice(0, 12) }} · {{ release.target.branch }}</dd>
            <template v-if="deployment?.deploymentId"><dt>部署 ID</dt><dd>{{ deployment.deploymentId }}</dd></template>
            <template v-if="currentOnline"><dt>正式网址</dt><dd>{{ deployment?.productionUrl }}</dd></template>
          </dl>
          <div class="site-actions">
            <button v-if="!release.pendingDeployment && deployment && ['waiting','failed','skipped'].includes(deployment.state)" class="btn primary" :disabled="publishBusy" @click="startDeployment">{{ deployment.state === 'waiting' ? '开始构建' : '重新构建' }}</button>
            <button v-if="currentOnline && deployment?.productionUrl" class="btn primary" @click="openOnlineSite(deployment.productionUrl)">打开网站</button>
            <button v-if="currentOnline && source?.state === 'changed'" class="btn primary" :disabled="publishingBlocked" @click="publish()">发布更新</button>
            <button class="btn secondary" @click="refreshDeployment">刷新部署状态</button>
            <button class="btn secondary" @click="openCloudflarePages">打开 Cloudflare</button>
          </div>
          <div v-if="release.pendingDeployment" class="inline-box"><strong>Cloudflare 构建请求待确认</strong><p>请先刷新状态或在 Cloudflare 检查部署记录，避免重复触发。{{ release.pendingDeployment.deploymentId ? `部署 ID：${release.pendingDeployment.deploymentId}` : '' }}</p><button class="text-button" :disabled="publishBusy" @click="confirmClearDeployment = true">我已检查，重新操作</button><div v-if="confirmClearDeployment"><p>请确认 Cloudflare 没有尚在处理的对应部署。清除后可以重新触发，不会删除云端部署。</p><div class="site-actions"><button class="btn secondary" :disabled="publishBusy" @click="clearPendingDeployment">确认清除待检查状态</button><button class="btn secondary" @click="confirmClearDeployment = false">取消</button></div></div></div>
        </template>
        <button v-else class="btn primary" @click="releaseSelection = 3">去关联 Pages</button>
      </section>
    </SiteSteps>

    <div v-show="tab === 'domains'">
      <SiteDomains v-if="site && release?.cloudflare && cfConnected && !accountMismatch" :key="site.workspaceRoot"
        :root="site.workspaceRoot" :account-id="cfAccountId" :project="release.cloudflare.project"
        :initial="initialDomains" :initial-error="domainsError" @initialized="initialDomains = null; domainsError = ''" />
      <section v-else class="task-card"><span class="task-icon"><Icon name="globe" /></span><h2>{{ release?.cloudflare ? '连接项目所属账号' : '关联 Pages 后即可添加域名' }}</h2>
        <p>默认 Pages 网址可独立使用，自有域名可随时添加。</p><button class="btn primary" @click="showPublishEntry">去发布管理</button>
      </section>
    </div>
    <SiteSearchConsole :active="tab === 'search'" v-if="site" v-show="tab === 'search'" :key="site.workspaceRoot" :root="site.workspaceRoot"
      :deployment-id="currentOnline ? deployment?.deploymentId : undefined" :publishing="publishingBlocked"
      :source-changed="source?.state === 'changed'" :agent-busy="agentBusy" @progress="searchProgress = $event" @publish="showPublishEntry" @edit="editWithAgent" @add-tag="addVerificationTag" />
  </div>
</template>

<style scoped>
.site-advice { margin-bottom: 16px; }
.site-advice textarea { display: block; box-sizing: border-box; width: 100%; resize: vertical; margin: 6px 0 10px; padding: 8px; color: var(--text); background: var(--bg-panel); border: 1px solid var(--border); border-radius: 6px; font: inherit; }
.site-page {
  container: site / inline-size;
  width: 100%; flex: 1; min-width: 0; min-height: 0; overflow-y: auto;
  max-width: 1240px; margin: 0 auto; padding: 24px clamp(16px, 2vw, 36px) 52px;
  color: var(--text); font-size: 13px;
}
.page-status { display: grid; place-items: center; text-align: center; }
.spinner { display: inline-block; width: 20px; height: 20px; border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
.page-header, .section-header, .local-row, .connection { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.page-header h1 { font-size: 27px; margin: 0; }
.site-tabs { display: flex; gap: clamp(8px,2vw,26px); overflow-x: auto; border-bottom: 1px solid var(--border); margin: 12px 0 24px; }
.site-tabs button, .text-button { display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; color: var(--text-secondary); cursor: pointer; }
.site-tabs button { flex: none; padding: 13px 3px; font: inherit; border-bottom: 2px solid transparent; }
.site-tabs button[aria-current] { color: var(--accent); border-color: var(--accent); font-weight: 650; }
.text-button { color: var(--accent); font-size: 12px; }
.task-card, .section, .publish-panel { border: 1px solid var(--border); border-radius: 12px; padding: clamp(16px, 2vw, 25px); background: var(--bg-panel); }
.task-card + .section, .section + button { margin-top: 12px; }
.task-icon { display: inline-grid; place-items: center; width: 38px; height: 38px; color: var(--accent); background: var(--accent-muted); border-radius: 9px; }
.task-card h2, .section h2, .publish-panel h2 { margin: 12px 0 8px; font-size: 21px; line-height: 1.45; }
.section-header h2 { margin-top: 0; }
.site-page p { margin: 7px 0 12px; color: var(--text-secondary); line-height: 1.6; overflow-wrap: anywhere; }
.section-header { align-items: flex-start; margin-bottom: 12px; }
.facts { display: grid; grid-template-columns: minmax(65px, auto) 1fr; gap: 12px 20px; border-block: 1px solid var(--border); margin: 16px 0; padding: 16px 0; }
.facts dt, .site-path, .context { color: var(--text-muted); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
.template-preview { padding: 14px 18px 20px; margin: 16px 0; max-width: 340px; border: 1px solid var(--border); border-radius: 8px; background: var(--accent-muted); }
.template-preview small { display: flex; align-items: center; gap: 7px; color: var(--text-secondary); }
.template-preview strong { display: block; margin-top: 15px; font-size: 17px; }
.site-path { font-family: var(--font-mono, monospace); font-size: 12px; }
.site-actions, .auth-actions, .connections { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; margin-top: 14px; }
.connections { display: grid; padding: 10px 0; }
.connection { justify-content: flex-start; flex-wrap: wrap; }
.context { font-size: 12px; }
.btn { display: inline-flex; justify-content: center; align-items: center; gap: 6px; padding: 8px 13px; border-radius: 7px; font: inherit; font-weight: 550; cursor: pointer; }
.task-card > .btn { margin: 6px 5px 0 0; }
.primary { color: white; border: 1px solid var(--accent); background: var(--accent); }
.secondary { color: var(--text); border: 1px solid var(--border); background: var(--bg-elevated); }
button:disabled { opacity: .55; cursor: not-allowed; }
.auth-panel, .inline-box, .recreate-confirm { margin-top: 14px; padding: 14px; background: var(--bg-hover); border-radius: 8px; }
.auth-actions code { font-size: 18px; letter-spacing: .1em; }
.site-page .notice { padding: 9px 12px; border-left: 3px solid var(--border); white-space: pre-wrap; }
.site-page [role="alert"] { color: var(--danger); }
.local-row { padding: 13px 0; border-bottom: 1px solid var(--border); }
.local-row .site-actions { margin: 0; }
.local-input, select { min-width: 0; max-width: 100%; background: var(--bg-elevated); color: var(--text); padding: 7px 10px; border-radius: 6px; border: 1px solid var(--border); }
.local-input { flex: 1 1 170px; }
.repo-list { display: grid; gap: 6px; max-height: 260px; overflow: auto; margin: 12px 0; }
.repo-item, .management button { display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; color: var(--text); background: var(--bg-panel); border: 1px solid var(--border); padding: 10px; border-radius: 6px; cursor: pointer; overflow-wrap: anywhere; }
.repo-item.selected { border-color: var(--accent); background: var(--accent-muted); }
.management { margin: 22px 0; }
.management h3 { font-size: 15px; margin-bottom: 8px; }
.management button { width: 100%; border-width: 0 0 1px; border-radius: 0; padding: 13px 4px; background: transparent; font: inherit; }
.management span { color: var(--text-secondary); text-align: right; margin-left: auto; }
.management svg { color: var(--text-muted); width: 14px; }
.empty-preview { display: grid; justify-items: start; gap: 8px; }
summary { margin-top: 14px; cursor: pointer; }
pre { overflow: auto; max-height: 240px; padding: 10px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--bg-hover); }
@container site (max-width: 720px) { .local-row, .section-header { flex-wrap: wrap; } }
</style>
