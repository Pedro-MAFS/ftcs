// From desktop: node_modules/.bin/electron tests/home-daily-suggestions.electron.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-home-daily-'))
app.setPath('userData', profile)
app.once('quit', () => fs.rmSync(profile, { recursive: true, force: true }))

async function componentBundle() {
  const { build } = await import('vite')
  const { default: vue } = await import('@vitejs/plugin-vue')
  const entry = path.join(root, 'daily-component-test.mjs')
  const [bundle] = await build({
    root, configFile: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [vue(), {
      name: 'daily-component-test',
      resolveId(id) { if (id === entry) return entry },
      load(id) {
        if (id === entry) return `
          import { createApp, h, KeepAlive } from 'vue'
          import { createMemoryHistory, createRouter, routerKey, RouterView } from 'vue-router'
          import Home from './src/components/workflow/HomeDailySuggestions.vue'
          import HomePage from './src/views/HomeView.vue'
          import Agent from './src/components/layout/AgentPanel.vue'
          import { useWorkspace } from './src/composables/useWorkspace'
          export function mountSchedules() {
            useWorkspace().agentTimeline.value = [{ id: 'chat', kind: 'user', title: '你', time: '09:00', body: '自由聊天消息' }]
            createApp({render: () => h('main', [h(HomePage), h(Agent)])})
              .provide(routerKey, { push: () => Promise.resolve() }).mount('#root')
          }
          import Review from './src/views/EmailView.vue'
          export async function mountReviewFlow() {
            const router = createRouter({ history: createMemoryHistory(), routes: [
              { path: '/', name: 'home', component: Home },
              { path: '/review', name: 'email', component: Review },
            ] })
            await router.push('/')
            window.navigate = name => router.push({ name })
            createApp({ render: () => h(RouterView, {}, {
              default: ({ Component }) => h(KeepAlive, {}, () => Component)
            }) }).use(router).mount('#root')
          }
          export function mount() {
            window.opened = []
            createApp(Home).provide(routerKey, { push: target => { window.opened.push(target); return Promise.resolve() } }).mount('#root')
          }
        `
      },
    }],
    build: { write: false, lib: { entry, formats: ['iife'], name: 'DailyHome' } },
  })
  return bundle.output.find(result => result.type === 'chunk').code
}

async function exercise() {
  const check = (condition, label) => { if (!condition) throw new Error(label) }
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  const text = () => document.querySelector('#root').innerText
  const day = '2026-11-29'
  const NativeDate = Date
  let now = new NativeDate(2026, 10, 29, 23, 59).valueOf()
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  function item(id, state, kind, reason) {
    return { id, title: '跟进 ' + id, basis: '业务依据 ' + id, target: { kind }, feedback: { state, reason } }
  }
  const list = {
    workspaceContext: { root: '/workspace', generation: 1 },
    date: day, generation: { attempt_id: 'A', state: 'ready', outcome: 'has_items' },
    items: [
      item('公司A', 'pending', 'mail_message'), item('公司B', 'done', 'website'),
      item('公司C', 'not_applicable', 'explore', '同事已跟进'), item('公司D', 'pending', 'outreach_draft'),
    ],
  }
  let snapshot = list, notify, readError = false, reads = 0, retries = 0
  const read = async () => {
    if (readError) throw new Error('清单损坏')
    return structuredClone(await snapshot)
  }
  window.ftcs = {
    onDailySuggestionsChanged(fn) { notify = fn; return () => {} },
    ensureDailySuggestions: read,
    getDailySuggestions() { reads++; return read() },
    retryDailySuggestions() { retries++; return read() },
    appendDailySuggestions(ref) {
      const request = structuredClone(ref)
      check(request.workspaceContext.root === '/workspace' && request.attemptId === 'B' && request.date === day, 'append context')
      snapshot = { ...snapshot, append: { attempt_id: 'append-B', state: 'queued' } }
      return read()
    },
    resolveDailySuggestionTarget: async ref => {
      if (ref.workspaceContext.root !== '/workspace' || ref.attemptId !== snapshot.generation.attempt_id || ref.date !== day)
        throw new Error('清单已更新')
      const item = snapshot.items.find(i => i.id === ref.itemId)
      if (item.target.kind === 'library') return item.target
      if (item.id === '公司A') throw new Error('当前托管邮箱已改变')
      return { kind: 'outreach_draft', product_id: 'B', lead_id: 'buyer', recipient_key: 'owner', draft_id: 'D' }
    },
    setDailySuggestionFeedback: async (ref, choice) => {
      if (choice.reason === '重试') throw new Error('暂时无法保存')
      const item = snapshot.items.find(i => i.id === ref.itemId)
      item.feedback = choice
      return { list: structuredClone(snapshot), conflict: false }
    },
  }
  document.body.innerHTML = '<main class="home-view" style="width:720px"><div id="root"></div></main>'
  DailyHome.mount()
  await flush()
  check(text().includes('已完成 1/3') && text().includes('待处理 2 项'), 'mixed progress')
  check(!text().includes('获取下一步建议'), 'pending work must be handled before appending')
  const date = document.querySelector('time')
  check(date.dateTime === day && date.textContent.includes('29') && date.textContent.includes('周日'), 'local calendar date')
  const titles = [...document.querySelector('.daily-rows').querySelectorAll('strong')].map(el => el.textContent)
  check(titles.join(',') === '跟进 公司A,跟进 公司D', 'pending order')
  check(text().includes('业务依据 公司D') && text().includes('邮件审核'), 'basis and destination')
  const groups = document.querySelectorAll('details')
  check(groups.length === 2 && !groups[0].open && !groups[1].open, 'collapsed by default')
  groups[1].querySelector('summary').click()
  snapshot = structuredClone(list)
  notify(); await flush()
  check(groups[1] === document.querySelectorAll('details')[1] && groups[1].open && text().includes('同事已跟进'), 'same attempt preserves disclosure')

  let release
  snapshot = new Promise(resolve => { release = resolve })
  notify()
  const fresh = structuredClone(list)
  fresh.generation.attempt_id = 'B'
  fresh.items = [item('新工作区', 'not_applicable', 'lead', '已联系')]
  snapshot = fresh
  notify(); await flush()
  release(list); await flush()
  check(!document.querySelector('details').open && !text().includes('公司A'), 'workspace change discards stale result and collapses history')
  check(text().includes('今日建议均已标记为不适用') && !text().includes('/0'), 'no applicable items')
  fresh.items[0].feedback = { state: 'done' }
  notify(); await flush()
  check(text().includes('已完成 1/1'), 'all done')
  const appendButton = () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '获取下一步建议')
  appendButton().click(); await flush()
  check(text().includes('下一步建议已排队') && !appendButton() && document.querySelector('details'), 'queued append retains history')
  snapshot.append = { ...snapshot.append, state: 'ready', added_count: 0 }
  notify(); await flush()
  check(text().includes('暂时没有新的建议') && appendButton(), 'empty batch keeps history and allows another request')
  snapshot.items = [...fresh.items, item('扩展关键词', 'pending', 'profile')]
  snapshot.append.added_count = 1
  notify(); await flush()
  check(text().includes('扩展关键词') && text().includes('已完成 1/2') && !appendButton(), 'new pending item and original feedback coexist')
  for (const [outcome, label] of [['nothing_due', '今天暂无需要跟进的事项'], ['insufficient_data', '工作区资料还不足']]) {
    snapshot = { ...fresh, items: [], generation: { ...fresh.generation, outcome, note: '具体说明' } }
    notify(); await flush()
    check(text().includes(label) && text().includes('具体说明') && !document.querySelector('details'), outcome)
  }
  snapshot = { ...fresh, items: [item('上传产品资料', 'pending', 'library')] }
  notify(); await flush()
  const libraryButton = [...document.querySelectorAll('button')].find(b => b.textContent === '去资料库')
  libraryButton.click(); await flush()
  check(window.opened.at(-1)?.name === 'input', 'new workspace recommendation opens the library')
  window.opened.pop()
  for (const [state, label] of [['queued', '已排队'], ['running', '正在生成'], ['failed', '生成失败'], ['cancelled', '已取消']]) {
    snapshot = { ...fresh, items: [], generation: { state, error: '测试原因' } }
    notify(); await flush()
    check(text().includes(label) && !text().includes('1/1'), state)
  }
  document.querySelector('button').click(); await flush()
  check(retries === 1 && text().includes('测试原因'), 'generation retry')
  readError = true
  notify(); await flush()
  check(text().includes('清单损坏') && text().includes('重新读取'), 'read error')
  readError = false; snapshot = list
  document.querySelector('button').click(); await flush()
  check(reads === 1 && retries === 1 && text().includes('1/3'), 'reread never retries generation')

  document.querySelector('main').style.width = '300px'
  list.items[0].title = 'A'.repeat(150)
  notify(); await flush()
  const row = document.querySelector('.daily-row')
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme
    check(row.scrollWidth === row.clientWidth, 'long text fits ' + theme)
    const title = row.querySelector('strong').getBoundingClientRect()
    check(row.querySelector('.daily-row__page').getBoundingClientRect().top >= title.bottom, 'narrow page label')
    check(getComputedStyle(document.querySelector('section')).color !== getComputedStyle(document.querySelector('section')).backgroundColor, 'theme contrast')
  }
  snapshot = structuredClone(list)
  const action = (row, name) => [...document.querySelector('.daily-rows').children[row].querySelectorAll('button')]
    .find(button => button.textContent === name).click()
  const modalButton = name => [...document.querySelector('[role="dialog"]').querySelectorAll('button')]
    .find(button => button.textContent.trim() === name).click()
  action(0, '去邮箱'); await flush()
  check(text().includes('当前托管邮箱已改变') && !window.opened.length, 'invalid destination stays pending')
  action(1, '去邮件审核'); await flush()
  const opened = window.opened.at(-1)
  check(opened?.name === 'email' && opened.query.productId === 'B' && opened.query.recipientKey === 'owner' &&
    opened.query.draftId === 'D' && text().includes('待处理 2 项'), 'exact draft navigation preserves feedback: ' + text())
  action(0, '不适用'); await flush(); modalButton('取消'); await flush()
  check(text().includes('待处理 2 项'), 'cancel does not write feedback')
  action(0, '不适用'); await flush()
  const input = document.querySelector('textarea')
  input.value = '重试'; input.dispatchEvent(new Event('input'))
  modalButton('确认不适用'); await flush()
  check(document.querySelector('[role="dialog"]').textContent.includes('暂时无法保存') && input.value === '重试', 'save failure keeps reason')
  input.value = ''; input.dispatchEvent(new Event('input'))
  modalButton('确认不适用'); await flush()
  check(!document.querySelector('[role="dialog"]') && text().includes('已完成 1/2'), 'optional feedback reason')
  action(0, '标记完成'); await flush()
  check(text().includes('已完成 2/2') && text().includes('今日适用事项已完成'), 'manual completion')
  snapshot = structuredClone(list)
  notify(); await flush()
  action(0, '不适用'); await flush()
  now += 120_000
  notify(); await flush()
  check(!document.querySelector('[role="dialog"]'), 'midnight closes stale feedback dialog')
  check(date.dateTime === '2026-11-30' && !text().includes('业务依据 公司D'), 'previous day removed')
  snapshot = { ...list, date: '2026-11-30' }
  notify(); await flush()
  check(text().includes('业务依据 公司D'), 'new day loaded')
}

async function reviewFlow() {
  const check = (value, msg) => { if (!value) throw new Error(msg) }
  const flush = () => new Promise(resolve => setTimeout(resolve, 20))
  const date = new Date()
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  const items = ['P', 'Q'].map(product => ({
    id: product, title: product, basis: '客户草稿', feedback: { state: 'pending' },
    target: { kind: 'outreach_draft', product_id: product, lead_id: 'L', recipient_key: 'buyer', draft_id: product + '-D' },
  }))
  const list = { date: day, workspaceContext: { root: '/fixture', generation: 1 }, items,
    generation: { attempt_id: 'today', state: 'ready', outcome: 'has_items' } }
  let replace = false
  window.ftcs = {
    ensureDailySuggestions: async () => structuredClone(list),
    resolveDailySuggestionTarget: async ref => items.find(i => i.id === ref.itemId).target,
    listEmailDrafts: async productId => ({ productId, drafts: [{ leadId: 'L', companyName: '采购商' }],
      stats: { total: 1, pendingReview: 1, pendingHigh: 0 }, pendingHighLeadIds: [] }),
    getEmailRecipientPool: async () => ({ ok: true, defaultRecipientKey: 'company',
      pool: [{ recipientKey: 'company', kind: 'company', emails: [] }, { recipientKey: 'buyer', kind: 'person', email: 'buyer@example.org' }] }),
    getEmailDraftSlot: async input => ({ ...input, ok: true, exists: true, version: 'v1', email: 'buyer@example.org',
      name: 'Buyer', recipientAliases: [], personalizationEvidence: [], status: 'pending_review', language: 'en',
      subject: input.recipientKey, body: input.productId + ' 正文', draftId: replace ? 'replacement' : input.productId + '-D' }),
  }
  document.body.innerHTML = '<div id="root"></div>'
  await DailyHome.mountReviewFlow()
  await flush()
  const open = async index => {
    document.querySelectorAll('.daily-row__actions .btn-secondary')[index].click()
    await flush()
  }
  await open(0)
  const field = () => document.querySelector('textarea.email-preview__textarea')
  check(field()?.value === 'P 正文' && document.querySelector('.email-preview [aria-selected="true"]')?.textContent.includes('buyer'), 'review opens the intended slot')
  field().value = '未保存的修改'
  field().dispatchEvent(new Event('input'))
  await window.navigate('home'); await flush()
  await open(1)
  const modalButton = name => [...document.querySelector('[role="dialog"]').querySelectorAll('button')].find(b => b.textContent.trim() === name)
  check(modalButton('取消'), 'dirty cross-product confirmation')
  modalButton('取消').click(); await flush()
  await open(0)
  check(field()?.value === '未保存的修改', 'cancel preserves unsaved edits')
  await window.navigate('home'); await flush()
  await open(1)
  replace = true
  modalButton('放弃修改并前往').click(); await flush()
  check(document.body.innerText.includes('原草稿已删除或被替换') && !field(), 'replacement after lookup is never shown as the original')
}

async function scheduleFlow() {
  const check = (value, hint) => { if (!value) throw new Error(hint) }
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  const context = { root: '/schedule-test', generation: 1 }
  let daily = { enabled: true, timeLocal: '07:00' }
  let state
  const listeners = new Set()
  let ensures = 0, reads = 0, finishRead
  const task = { task_id: 'daily-run', state: 'running', session_id: 'daily-session',
    task_type: 'generate-daily-suggestions', started_at: new Date().toISOString(), message: '正在生成' }
  const older = { ...task, task_id: 'prior', session_id: 'prior-session', state: 'partial' }
  let stream, watched, stopped, copied
  Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { copied = text } } })
  window.ftcs = {
    ensureDailySuggestions: async () => { ensures++; return null },
    getDailySuggestions: () => {
      reads++
      return new Promise(resolve => { finishRead = resolve })
    },
    listWorkflowPlans: async () => ({ ok: true, plans: [] }),
    listWorkflowSchedules: async () => ({ ok: true, context, daily, schedules: [], dailyState: state }),
    saveWorkflowSchedule() { throw new Error('意外写入获客计划') },
    saveDailySchedule: async (ctx, patch) => {
      const [savedContext, settings] = structuredClone([ctx, patch])
      check(savedContext.root === context.root && savedContext.generation === context.generation, 'workspace context')
      daily = settings
    },
    onDailySuggestionsChanged(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getScheduleHistory: async (ctx, id) => {
      check(ctx.root === context.root && id === task.task_type, 'opened the intended task')
      return [task, older]
    },
    onScheduleSession(fn) { stream = fn; return () => {} },
    async openScheduleSession(ctx, id, taskId, token) {
      check(ctx.root === context.root && id === task.task_type, 'session belongs to this schedule')
      watched = token
      if (taskId === task.task_id) stream({ token, items: [{ id: 'part', kind: 'assistant', title: '模型回复', time: '10:00',
        body: '检查今日工作区变化' }] })
    },
    async closeScheduleSession(token) { stopped = token },
  }
  document.body.innerHTML = '<div id="root"></div>'
  DailyHome.mountSchedules()
  await flush()
  const button = (root, name) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === name)
  const panel = document.querySelector('.schedule-panel')
  const row = panel.querySelector('.schedule-item')
  check(row.innerText.includes('生成今日工作建议') && row.innerText.includes('07:00'), 'built-in row without any products')
  row.querySelector('[role=switch]').click(); await flush()
  check(!daily.enabled && row.innerText.includes('已停用'), 'toggle persisted')
  row.querySelector('[aria-label=更多操作]').click(); await flush()
  button(row, '编辑').click(); await flush()
  const editor = panel.querySelector('.schedule-editor')
  check(!editor.querySelector('select'), 'daily schedule does not require a product or plan')
  const input = editor.querySelector('[type=time]')
  input.value = '16:25'; input.dispatchEvent(new Event('input'))
  button(editor, '保存').click(); await flush()
  check(daily.timeLocal === '16:25' && !daily.enabled, 'updated time survives while disabled')
  state = 'running'; listeners.forEach(fn => fn()); await flush()
  check(row.innerText.includes('运行中'), 'running status is shown')
  const refresh = document.querySelector('button[aria-label="刷新首页"]')
  check(refresh && !refresh.disabled, 'can refresh while a task is running')
  const priorEnsures = ensures
  daily = { enabled: true, timeLocal: '17:30' }
  refresh.click(); refresh.click(); await flush()
  check(refresh.disabled && reads === 1 && row.innerText.includes('17:30'), 'one refresh reloads schedules')
  const today = new Date()
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  finishRead({ date: day, workspaceContext: context, generation: { attempt_id: 'daily-run', state: 'running' }, items: [] })
  await flush()
  check(!refresh.disabled && ensures === priorEnsures && document.querySelector('.daily-status').innerText.includes('正在生成今日建议'),
    'refresh reads the daily list without requesting generation')
  const agent = document.querySelector('.agent-panel')
  const draft = agent.querySelector('textarea')
  draft.value = '未发送的聊天草稿'; draft.dispatchEvent(new Event('input'))
  button(row, '查看').click(); await flush()
  check(agent.innerText.includes('检查今日工作区变化') && !draft.getClientRects().length, 'read-only sidebar history: ' + agent.innerText)
  check(agent.querySelector('.tl-item--assistant')?.innerText.includes('检查今日工作区变化'), 'shared chat timeline')
  const copy = () => button(agent, '复制会话')
  copy().click(); await flush()
  check(copied.includes('检查今日工作区变化') && copied.includes('会话：daily-session') &&
    copied.includes('运行状态：运行中') && !copied.includes('自由聊天消息'), 'copy currently viewed task')
  const prior = agent.querySelector('[aria-label=选择执行会话]')
  const previousToken = watched
  prior.value = older.task_id
  prior.dispatchEvent(new Event('change')); await flush()
  stream({ token: previousToken, items: [{ id: 'stale', kind: 'assistant', body: '上一条执行' }] }); await flush()
  check(copy().disabled, 'copy disabled while opening another session')
  stream({ token: watched, items: [] }); await flush()
  check(copy().disabled, 'copy disabled for an empty session')
  stream({ token: watched, items: [{ id: 'older', kind: 'assistant', title: '模型回复', time: '09:00', body: '上一次建议会话' }] }); await flush()
  check(agent.innerText.includes('上一次建议会话') && stopped === previousToken, 'switch ignores late events')
  copy().click(); await flush()
  check(copied.includes('上一次建议会话') && copied.includes('会话：prior-session') &&
    copied.includes('运行状态：部分完成') && !copied.includes('检查今日工作区变化'), 'copy selected historical step')
  button(agent, '返回聊天').click(); await flush()
  check(draft.value === '未发送的聊天草稿' && draft.getClientRects().length, 'return preserves the current chat draft')
  copy().click(); await flush()
  check(copied.includes('自由聊天消息') && !copied.includes('上一次建议会话'), 'copy restored chat')
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  try {
    await win.loadURL('about:blank')
    win.webContents.debugger.attach()
    await win.webContents.debugger.sendCommand('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' })
    await win.webContents.insertCSS(fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8'))
    const bundle = await componentBundle()
    const error = await win.webContents.executeJavaScript(
      '(async () => { try {' + bundle + '\n;await (' + exercise.toString() +
        ')() } catch (error) { return String(error.stack || error) } })()',
    )
    if (error) throw new Error(error)
    await win.webContents.executeJavaScript("document.querySelector('summary').focus()")
    for (const type of ['keyDown', 'keyUp']) {
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
        type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : '',
      })
    }
    if (!await win.webContents.executeJavaScript("document.querySelector('details').open"))
      throw new Error('Enter should open the focused feedback group')
    await win.loadURL('about:blank')
    const reviewError = await win.webContents.executeJavaScript(
      '(async () => { try {' + bundle + '\n;await (' + reviewFlow.toString() +
        ')() } catch (error) { return String(error.stack || error) } })()',
    )
    if (reviewError) throw new Error(reviewError)
    await win.loadURL('about:blank')
    const scheduleError = await win.webContents.executeJavaScript(
      '(async () => { try {' + bundle + '\n;await (' + scheduleFlow.toString() +
        ')() } catch (error) { return String(error.stack || error) } })()',
    )
    if (scheduleError) throw new Error(scheduleError)
    console.log('Daily home, navigation, schedules and agent history checks passed')
    process.exitCode = 0
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    win.destroy()
    app.exit(process.exitCode)
  }
})
