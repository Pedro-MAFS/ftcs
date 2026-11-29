// From desktop: node_modules/.bin/electron tests/mascot-suggestions.electron.cjs
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { build } = require('esbuild')

const desktop = path.resolve(__dirname, '..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-mascot-panel-'))
app.setPath('userData', temp)
process.env.FTCS_REPO_ROOT = path.dirname(desktop)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(probe) {
  for (let n = 0; n < 100; n++) {
    const result = await probe()
    if (result) return result
    await wait(50)
  }
  const windows = BrowserWindow.getAllWindows().map(w => ({ url: w.webContents.getURL(), visible: w.isVisible() }))
  throw new Error('Timed out waiting for ' + probe + ' ' + JSON.stringify(windows))
}
const visible = name => BrowserWindow.getAllWindows().find(w => w.isVisible() && w.webContents.getURL().includes('/mascot/' + name))

app.whenReady().then(async () => {
  const output = path.join(temp, 'mascot.cjs')
  await build({ entryPoints: [path.join(desktop, 'electron/tray/mascot-window.ts')], outfile: output,
    platform: 'node', format: 'cjs', bundle: true, external: ['electron'], define: { 'import.meta.url': JSON.stringify(pathToFileURL(output).href) } })
  const { MascotWindow } = require(output)
  const main = new BrowserWindow({ show: false })
  const list = { date: '2026-11-29', generation: { state: 'ready', attempt_id: 'day' }, workspaceContext: { root: temp, generation: 1 },
    items: ['pending', 'done', 'not_applicable'].map((state, i) => ({
      id: String(i), title: '建议' + i, basis: '业务依据', feedback: { state },
    })) }
  let selected, plainOpens = 0
  const mascot = new MascotWindow({ open: () => { plainOpens++ }, hide() {}, quit() {},
    suggestions: { read: () => list, open: ref => { selected = ref; mascot.dismiss() } } })
  try {
    mascot.show(main)
    const icon = await until(() => visible('index.html'))
    const bounds = icon.getBounds()
    const hover = () => icon.webContents.executeJavaScript("document.querySelector('button').dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}))")
    await hover()
    const panel = await until(() => visible('suggestions.html'))
    assert.deepEqual(icon.getBounds(), bounds)
    assert.equal(plainOpens, 0)
    const html = js => panel.webContents.executeJavaScript(js)
    assert.deepEqual(await html("[...document.querySelectorAll('li')].map(li=>li.textContent)"), ['建议0去完成业务依据'])
    assert.deepEqual(await html("[...document.querySelectorAll('button')].map(b=>b.textContent)"), ['去完成'])
    await icon.webContents.executeJavaScript("document.querySelector('button').dispatchEvent(new PointerEvent('pointerleave'))")
    await html("document.documentElement.dispatchEvent(new PointerEvent('pointerenter'))")
    await wait(350)
    assert.ok(panel.isVisible())
    list.items[0].feedback.state = 'done'
    await html("document.querySelector('button').click()")
    await until(() => html("document.querySelector('#status').textContent.includes('暂无待处理')"))
    assert.equal(selected, undefined)
    list.items[1].feedback.state = 'pending'
    mascot.refreshSuggestions()
    await until(() => html("document.querySelector('strong')?.textContent === '建议1'"))
    await html("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
    await until(() => !panel.isVisible())
    await icon.webContents.executeJavaScript("document.querySelector('button').click()")
    await until(() => plainOpens === 1)
    await hover()
    await until(() => panel.isVisible())
    await html("document.querySelector('button').click()").catch(() => {})
    await until(() => selected)
    assert.deepEqual(selected, { workspaceContext: list.workspaceContext, date: list.date, attemptId: 'day', itemId: '1' })
    assert.equal(list.items[1].feedback.state, 'pending')
    assert.equal(panel.isDestroyed(), true)
    console.log('Mascot hover, panel transitions, live updates and go-to action passed')
  } finally { mascot.dismiss(); main.destroy() }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
app.once('quit', () => fs.rmSync(temp, { recursive: true, force: true }))
