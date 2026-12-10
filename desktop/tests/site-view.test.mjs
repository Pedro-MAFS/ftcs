// Mount the production Vue view against the preload contract, without contacting remote accounts.
import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'

const root = fileURLToPath(new URL('../', import.meta.url))
let bundle
before(async () => {
  const entry = path.join(root, 'site-view-test-entry.js')
  const [result] = await build({
    root, configFile: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [vue(), { name: 'site-view-test',
      resolveId(id) { if (id === entry) return id },
      load(id) {
        if (id === entry) return `
          import { createApp } from 'vue'
          import Site from './src/views/SiteView.vue'
          import { pendingSiteSuggestion } from './src/components/workflow/daily-navigation'
          import { useWorkspace } from './src/composables/useWorkspace'
          window.testDraft = useWorkspace().agentPrompt
          window.showSiteSuggestion = ctx => { pendingSiteSuggestion.value = ctx }
          createApp(Site).mount('#app')
        `
      },
    }],
    build: { write: false, lib: { entry, formats: ['iife'], name: 'SiteTest' } },
  })
  bundle = result.output.find(item => item.type === 'chunk').code
})

const ok = value => ({ ok: true, value })
const tick = () => new Promise(resolve => setImmediate(resolve))
async function mount(t, options = {}) {
  const dom = new JSDOM('<main id="app"></main>', { runScripts: 'outside-only', url: 'http://localhost' })
  t.after(() => dom.window.close())
  const workspaceRoot = '/workspace'
  const run = { id: '', state: 'idle', message: '', log: '' }
  const api = {
    getSite: () => ({ status: 'ready', workspaceRoot, projectPath: '/workspace/website' }),
    getSiteRuntime: () => ({ workspaceRoot, sequence: 1, outputDir: 'dist', preview: run, build: run, install: run }),
    getSiteSource: () => ({ workspaceRoot, sequence: 1, watching: true, state: 'clean', message: '本地与上次推送一致。' }),
    getSiteRelease: async () => ok({ version: 1, createdRepositories: [] }),
    getGithubState: () => ({ connected: true }), getCloudflareState: () => ({ connected: true, accountId: 'account' }),
    getAgentSiteRelease: () => false, onSearchConsoleChanged: () => () => {}, onSiteDomainsChanged: () => () => {},
    getSearchConsole: async () => ok({ version: 1, revision: 1, addresses: [] }),
    ...options,
  }
  dom.window.ftcs = api
  dom.window.eval(bundle)
  await tick()
  const document = dom.window.document
  const visible = el => !el.closest('[style*="display: none"]')
  function button(label) {
    const el = [...document.querySelectorAll('button')].find(b => visible(b) && b.textContent.trim() === label)
    assert.ok(el, 'expected visible button: ' + label)
    return el
  }
  return { dom, api, button, click: async label => { button(label).click(); await tick() },
    heading: () => [...document.querySelectorAll('h2')].filter(visible).map(h => h.textContent).join(' ') }
}

test('only the page creation request disables the local create button; a discovered project can be adopted', async t => {
  let status = 'not_created', finish
  const screen = await mount(t, {
    getSite: () => ({ status, workspaceRoot: '/workspace', projectPath: '/workspace/website' }),
    createSite: () => new Promise(resolve => { finish = resolve }),
  })
  await screen.click('创建站点')
  assert.equal(screen.button('正在创建…').disabled, true)
  assert.match(screen.heading(), /正在创建站点/)
  status = 'ready'; finish(ok({})); await tick()
  assert.match(screen.heading(), /本地站点已就绪/)
  status = 'existing'; await screen.click('刷新')
  assert.equal(screen.button('使用此站点').disabled, false)
})

test('the MCP refresh event rediscovers projects like the toolbar refresh and ignores other workspaces', async t => {
  let requestRefresh, delayRead, reads = 0, status = 'not_created'
  const screen = await mount(t, {
    getSite: async () => {
      reads++
      const snapshot = { status, workspaceRoot: '/workspace', projectPath: '/workspace/website' }
      await delayRead
      return snapshot
    },
    onSiteRefreshRequested: callback => { requestRefresh = callback; return () => {} },
  })
  const initialReads = reads
  status = 'existing'
  requestRefresh({ root: '/another-workspace' }); await tick()
  assert.equal(reads, initialReads)
  requestRefresh({ root: '/workspace' }); await tick()
  assert.equal(reads, initialReads + 1)
  screen.button('使用此站点')
  let finishRead
  delayRead = new Promise(resolve => { finishRead = resolve })
  await screen.click('刷新')
  status = 'ready'
  requestRefresh({ root: '/workspace' })
  requestRefresh({ root: '/workspace' })
  assert.equal(reads, initialReads + 2)
  finishRead(); await tick()
  assert.equal(reads, initialReads + 3)
  assert.match(screen.heading(), /本地站点已就绪/)
})

test('runtime events update the preview step and identify changes since the last local build', async t => {
  let notify
  const run = { id: '', state: 'idle', message: '', log: '' }
  const snapshot = { workspaceRoot: '/workspace', sequence: 1, outputDir: 'dist', dependencies: 'unknown',
    preview: run, install: run, build: { ...run, state: 'succeeded', sourceHash: 'built' } }
  const screen = await mount(t, {
    getSiteRuntime: () => snapshot, onSiteRuntime: callback => { notify = callback; return () => {} },
    getSiteSource: () => ({ workspaceRoot: '/workspace', sequence: 1, watching: true, state: 'changed', hash: 'edited' }),
  })
  await screen.click('本地预览')
  assert.match(screen.heading(), /预览尚未启动/)
  notify({ ...snapshot, sequence: 2, preview: { ...run, state: 'address_pending' } })
  await tick()
  assert.match(screen.heading(), /预览地址待确认/)
  screen.button('检查地址')
  notify({ ...snapshot, sequence: 3, preview: { ...run, state: 'running', url: 'http://127.0.0.1:5173/' } })
  await tick()
  screen.button('打开预览')
  await screen.click('3构建检查')
  assert.match(screen.heading(), /构建后源码已修改/)
})

const target = { id: 1, fullName: 'example/store', branch: 'main' }
const linked = { target, commitSha: 'version-B', cloudflare: { project: 'store', accountId: 'account' },
  lastOnline: { project: 'store', commitSha: 'version-A', url: 'https://store.pages.dev/', confirmedAt: '2026-12-01' } }
const remote = {
  getSiteRelease: async () => ok(linked),
  listSiteDomains: async () => ok({ accountId: 'account', project: 'store', domains: [], subdomain: 'store.pages.dev' }),
}
test('matches the production version and preserves a historical version when a newer deployment fails', async t => {
  let status = { state: 'failed', message: '云端构建失败' }
  const screen = await mount(t, { ...remote, getSitePagesStatus: async () => ok(status) })
  assert.match(screen.heading(), /生产部署失败/)
  assert.match(screen.dom.window.document.querySelector('.facts').textContent, /最近确认上线version-A/)
  await screen.click('查看发布进度')
  screen.button('重新构建')
  status = { state: 'success', productionCurrent: false }
  await screen.click('刷新部署状态')
  assert.match(screen.heading(), /生产指向另一版本/)
  status = { state: 'success', productionCurrent: true, productionUrl: 'https://store.pages.dev/' }
  await screen.click('刷新部署状态')
  screen.button('打开网站')
})
test('pending deployment and failed remote lookup do not offer another build', async t => {
  const screen = await mount(t, { ...remote, getSiteRelease: async () => ok({ ...linked, pendingDeployment: { project: 'store' } }),
    getSitePagesStatus: async () => ({ ok: false, message: '网络超时' }) })
  await screen.click('发布管理')
  assert.match(screen.heading(), /部署请求结果待确认/)
  assert.throws(() => screen.button('开始构建'))
})
test('Google SEO opens Search Console in a built-in user tab before authorization', async t => {
  const destinations = []
  const screen = await mount(t, {
    openBuiltinBrowserTab: async () => ({ key: 'console-tab' }),
    navigateBuiltinBrowser: async (key, url) => { destinations.push({ key, url }); return true },
  })
  await screen.click('Google SEO')
  await screen.click('打开 Google Search Console')
  assert.deepEqual(destinations, [{ key: 'console-tab', url: 'https://search.google.com/search-console' }])
})

test('Google SEO warns on the selected Pages domain and uses the bound domain for sitemap submission', async t => {
  const url = 'https://store.pages.dev/'
  const custom = 'https://store.pages.dev.example.com/'
  const state = { version: 1, revision: 1, account: { email: 'site@example.com' }, addresses: [url, custom],
    binding: { id: 'current', productionUrl: url, siteUrl: url },
    setup: { productionUrl: url, mode: 'existing', mapUrl: url + 'sitemap.xml' } }
  const screen = await mount(t, { getSearchConsole: async () => ok(state), searchConsoleAction: async () => ok(state) })
  await screen.click('Google SEO')
  const { document, Event } = screen.dom.window
  const steps = document.querySelectorAll('nav[aria-label="接入进度"] button')
  const notice = () => document.querySelector('.domain-notice')
  steps[1].click()
  await tick()
  assert.match(notice().textContent, /Cloudflare 免费域名/)
  assert.equal(screen.button('新增站点').disabled, false)
  const choice = document.querySelector('.console select')
  choice.value = custom
  choice.dispatchEvent(new Event('change'))
  await tick()
  assert.equal(notice(), null)
  steps[4].click()
  await tick()
  assert.match(notice().textContent, /站点地图/)
  assert.equal(screen.button('提交地图').disabled, false)
})

test('can return to the same Search Console verification step after visiting publishing', async t => {
  const url = 'https://store.pages.dev/'
  const state = { version: 1, revision: 1, account: { email: 'site@example.com' }, addresses: [url],
    setup: { productionUrl: url, mode: 'new', localTag: 'ready', token: 'test', maps: [] } }
  const screen = await mount(t, { getSearchConsole: async () => ok(state), searchConsoleAction: async () => ok(state) })
  await screen.click('Google SEO')
  screen.button('检查线上标签')
  await screen.click('去发布')
  assert.match(screen.heading(), /选择仓库和生产分支/)
  await screen.click('Google SEO')
  screen.button('检查线上标签')
})

test('first publish resumes at Pages binding, and starts a deployment only on explicit request', async t => {
  let release = { version: 1, createdRepositories: [] }
  let status = { state: 'waiting', message: '尚无匹配部署' }, deployRequests = 0
  const repo = { ...target, defaultBranch: 'main', writeAccess: 'yes' }
  const screen = await mount(t, {
    ...remote,
    getSiteRelease: async () => ok(release),
    listGithubRepositories: async () => ({ ok: true, repositories: [repo] }),
    listGithubBranches: async () => ({ ok: true, branches: [{ name: 'main' }] }),
    prepareSiteRelease: async () => ok({ id: 'prepared', noChanges: false }),
    commitSiteRelease: async () => ok(release = { ...release, target, commitSha: 'version-B' }),
    createSitePages: async () => ok(release = { ...release, cloudflare: linked.cloudflare }),
    getSitePagesStatus: async () => ok(status),
    startSiteDeployment: async () => {
      deployRequests++
      status = { state: 'building', message: '正在部署' }
      return ok(release)
    },
  })
  await screen.click('发布网站')
  screen.dom.window.document.querySelector('.repo-item').click()
  await tick()
  await screen.click('开始发布')
  assert.match(screen.heading(), /接下来关联 Pages/)
  await screen.click('创建 Pages 项目')
  const input = screen.dom.window.document.querySelector('input[placeholder*="项目名"]')
  input.value = 'store'; input.dispatchEvent(new screen.dom.window.Event('input'))
  await tick()
  assert.equal(screen.button('确认创建并关联').disabled, false)
  await screen.click('确认创建并关联')
  assert.match(screen.heading(), /尚无本版本的生产部署/)
  assert.equal(deployRequests, 0)
  await screen.click('开始构建')
  assert.equal(deployRequests, 1)
  assert.match(screen.heading(), /正在构建或部署/)
})

test('domain lookup errors remain actionable without reporting an empty list', async t => {
  let first = true
  const screen = await mount(t, { ...remote,
    getSitePagesStatus: async () => ok({ state: 'waiting' }),
    listSiteDomains: async () => first ? { ok: false, message: '查询超时' } : remote.listSiteDomains(),
  })
  await screen.click('自有域名')
  const panel = screen.dom.window.document.querySelector('.domain-card')
  assert.match(panel.textContent, /查询超时/)
  assert.doesNotMatch(panel.textContent, /尚未添加自有域名/)
  first = false
  await screen.click('刷新列表')
  assert.match(panel.textContent, /尚未添加自有域名/)
})

test('Google SEO opens the saved report and only requests new search data on explicit sync', async t => {
  const url = 'https://store.pages.dev/'
  let state = { version: 1, revision: 1, account: { email: 'site@example.com' }, addresses: [url],
    binding: { id: 'current', productionUrl: url, siteUrl: url },
    setup: { productionUrl: url, mode: 'existing', submittedAt: '2026-12-01' } }
  const metrics = { clicks: 3, impressions: 30, ctr: 0.1, position: 4.5 }
  const row = { id: 'p0', key: url + 'catalog', current: metrics, previous: null,
    queries: [{ id: 'q0', key: 'trade catalog', current: metrics, previous: null }] }
  let syncs = 0
  const screen = await mount(t, {
    getSearchConsole: async () => ok(state),
    searchConsoleAction: async (_, revision, action) => {
      if (action.kind === 'performance') { assert.equal(action.bindingId, 'current'); syncs++ }
      state = { ...state, revision: revision + 1 }
      return ok(state)
    },
    getSearchPerformance: async () => ok(syncs ? { latest: { status: 'empty' }, report: {
      id: 'sample', periods: [{ startDate: '2026-11-01', endDate: '2026-11-28' }, { startDate: '2026-10-04', endDate: '2026-10-31' }],
      days: [], pages: syncs > 1 ? [row] : [], syncedAt: '2026-12-01',
    } } : { latest: null, report: null }),
  })
  await screen.click('Google SEO')
  assert.equal(syncs, 0)
  await screen.click('同步搜索数据')
  assert.equal(syncs, 1)
  assert.match(screen.dom.window.document.querySelector('.performance').textContent, /暂未返回已定稿/)
  await screen.click('接入设置')
  screen.button('提交地图')
  await screen.click('搜索表现')
  assert.equal(syncs, 1)
  await screen.click('同步搜索数据')
  await screen.click(row.key)
  assert.match(screen.dom.window.document.querySelector('.performance table').textContent, /trade catalog/)
  await screen.click('返回着陆页')
  screen.button(row.key)
})

for (const target of [
  { kind: 'website', title: '补齐双语页面的 canonical 和 hreflang', basis: '已上线的页面缺少语言标记', prompt: '请补齐双语页面的标记' },
  { kind: 'website_seo', binding_id: 'binding', page_url: 'https://shop.example/catalog/',
    title: '完善目录规格', basis: '买家搜索规格', prompt: '请完善目录规格' },
]) test(target.kind + ' shows the suggestion and sends the edited request only on confirmation', async t => {
  const root = '/workspace'
  const preview = { id: 'run-id', state: 'running', url: 'http://127.0.0.1:5173/', message: '', log: '' }
  const idle = { id: '', state: 'idle', message: '', log: '' }
  const sent = [], opened = []
  const screen = await mount(t, {
    getSiteRuntime: () => ({ workspaceRoot: root, sequence: 1, preview, build: idle, install: idle }),
    resolveDailySuggestionTarget: async () => target,
    sendAgentMessage: async text => { sent.push(text); return { ok: true, accepted: true } },
    openSitePreview: async (...args) => { opened.push(args); return { ok: true } },
  })
  screen.dom.window.showSiteSuggestion({ ref: { workspaceContext: { root } }, target })
  await tick()
  const field = screen.dom.window.document.querySelector('.site-advice textarea')
  assert.equal(field.value, target.prompt)
  screen.dom.window.testDraft.value = '未发送的草稿'
  field.value += '，补充尺寸'
  field.dispatchEvent(new screen.dom.window.Event('input', { bubbles: true }))
  assert.deepEqual(sent, [])
  await screen.click('开始修改')
  assert.deepEqual(sent, [field.value])
  assert.equal(screen.dom.window.testDraft.value, '未发送的草稿')
  await screen.click('打开预览')
  assert.deepEqual(opened, [[root, preview.id, target.page_url]])
})
