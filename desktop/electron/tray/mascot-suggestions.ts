import { BrowserWindow, screen } from 'electron'
import path from 'node:path'
import { allowCreatedWebContentsDuring } from '../browser-runtime/builtin-browser-window'
import type { DailyHomeList, DailyItemRef } from '../../shared/daily-suggestions'
import { suggestionPanelBounds } from './mascot-position'

export interface MascotSuggestions {
  read(): DailyHomeList | null
  open(ref: DailyItemRef): void
}

function panelContent(list: DailyHomeList | null) {
  const generation = list?.generation
  const items = list?.generation.state === 'ready'
    ? list.items.filter(i => i.feedback.state === 'pending').map(({ id, title, basis }) => ({ id, title, basis }))
    : []
  let message = ''
  if (!generation) message = '今日推荐尚未生成'
  else if (generation.state === 'queued') message = '今日推荐已排队'
  else if (generation.state === 'running') message = '正在生成今日推荐…'
  else if (generation.state !== 'ready') message = '今日推荐生成中断，可在首页重试'
  else if (generation.outcome === 'insufficient_data') message = '工作区资料还不足以生成推荐'
  else if (!items.length) message = '今天暂无待处理的推荐'
  const key = list ? JSON.stringify([list.workspaceContext.generation, list.date, list.generation.attempt_id]) : ''
  return { key, items, message }
}

export class MascotSuggestionsPanel {
  private win?: BrowserWindow
  private active = false
  private ready = false
  private showTimer?: ReturnType<typeof setTimeout>
  private hideTimer?: ReturnType<typeof setTimeout>
  private refreshTimer?: ReturnType<typeof setTimeout>
  private lastContent = ''

  constructor(private icon: BrowserWindow, private dir: string, private actions: MascotSuggestions) {}

  owns(win: BrowserWindow) { return this.win === win }

  enter() {
    clearTimeout(this.hideTimer)
    clearTimeout(this.showTimer)
    if (this.active) return
    this.showTimer = setTimeout(() => {
      this.active = true
      try {
        if (!this.win) this.create()
        this.refresh()
      } catch (error) { this.failed(error) }
    }, 280)
  }

  leave() {
    clearTimeout(this.showTimer)
    clearTimeout(this.hideTimer)
    this.hideTimer = setTimeout(() => {
      // Crossing the seam sends leave and enter from separate renderer processes.
      if (this.win?.isVisible()) {
        const cursor = screen.getCursorScreenPoint()
        const over = [this.icon.getBounds(), this.win.getBounds()].some(r => cursor.x >= r.x && cursor.y >= r.y &&
          cursor.x < r.x + r.width && cursor.y < r.y + r.height)
        if (over) return
      }
      this.hide()
    }, 220)
  }

  hide() {
    clearTimeout(this.showTimer)
    clearTimeout(this.hideTimer)
    clearTimeout(this.refreshTimer)
    this.active = false
    this.lastContent = ''
    this.win?.hide()
  }

  destroy() {
    this.hide()
    this.win?.destroy()
  }

  private failed(error: unknown) {
    console.warn('[mascot] 无法展示今日推荐', error)
    this.destroy()
  }

  private bounds(height: number) {
    const icon = this.icon.getBounds()
    return suggestionPanelBounds(icon, screen.getDisplayMatching(icon).workArea, height)
  }

  refresh() {
    if (!this.active || !this.ready || !this.win) return
    let data: ReturnType<typeof panelContent>
    try { data = panelContent(this.actions.read()) }
    catch { data = { key: '', items: [], message: '暂时无法读取今日推荐' } }
    const content = JSON.stringify(data)
    if (content !== this.lastContent) {
      this.lastContent = content
      this.win.webContents.send('mascot:suggestions', data)
    }
    clearTimeout(this.refreshTimer)
    const midnight = new Date()
    midnight.setHours(24, 0, 0, 0)
    this.refreshTimer = setTimeout(() => this.refresh(), Math.min(30_000, midnight.getTime() - Date.now()))
  }

  private create() {
    const win = allowCreatedWebContentsDuring(() => new BrowserWindow({
      ...this.bounds(88), show: false, frame: false, resizable: false,
      maximizable: false, minimizable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, autoHideMenuBar: true,
      webPreferences: { preload: path.join(this.dir, 'suggestions.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    }))
    this.win = win
    win.once('closed', () => { this.win = undefined; this.ready = false; this.hide() })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.once('render-process-gone', (_event, reason) => this.failed(reason))
    win.webContents.once('preload-error', (_event, _path, error) => this.failed(error))
    win.webContents.ipc.on('mascot:panel', (event, action, value, id) => {
      if (this.win !== win || event.senderFrame !== win.webContents.mainFrame) return
      if (action === 'ready') { this.ready = true; this.refresh(); return }
      if (!this.active) return
      if (action === 'enter') this.enter()
      if (action === 'leave') this.leave()
      if (action === 'hide') this.hide()
      if (action === 'size' && Number.isFinite(value)) {
        win.setBounds(this.bounds(value))
        if (!win.isVisible()) win.showInactive()
      }
      if (action === 'open' && typeof id === 'string') {
        try {
          const list = this.actions.read()
          const current = panelContent(list)
          if (list && current.key === value && current.items.some(i => i.id === id)) {
            this.actions.open({ workspaceContext: list.workspaceContext, date: list.date,
              attemptId: list.generation.attempt_id, itemId: id })
            return
          }
        } catch { /* refresh shows a read error in the panel */ }
        this.refresh()
      }
    })
    void win.loadFile(path.join(this.dir, 'suggestions.html')).catch(error => {
      if (this.win === win) this.failed(error)
    })
  }
}
