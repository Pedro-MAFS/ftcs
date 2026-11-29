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
          import { createApp } from 'vue'
          import Home from './src/components/workflow/HomeDailySuggestions.vue'
          export function mount() { createApp(Home).mount('#root') }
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
  }
  document.body.innerHTML = '<main class="home-view" style="width:720px"><div id="root"></div></main>'
  DailyHome.mount()
  await flush()
  check(text().includes('已完成 1/3') && text().includes('待处理 2 项'), 'mixed progress')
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
  for (const [outcome, label] of [['nothing_due', '今天暂无需要跟进的事项'], ['insufficient_data', '工作区资料还不足']]) {
    snapshot = { ...fresh, items: [], generation: { ...fresh.generation, outcome, note: '具体说明' } }
    notify(); await flush()
    check(text().includes(label) && text().includes('具体说明') && !document.querySelector('details'), outcome)
  }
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
  now += 120_000
  notify(); await flush()
  check(date.dateTime === '2026-11-30' && !text().includes('业务依据 公司D'), 'previous day removed')
  snapshot = { ...list, date: '2026-11-30' }
  notify(); await flush()
  check(text().includes('业务依据 公司D'), 'new day loaded')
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
    console.log('US-DW-01 home component checks passed')
    process.exitCode = 0
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    win.destroy()
    app.exit(process.exitCode)
  }
})
