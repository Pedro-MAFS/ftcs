import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { coversProduction, readableProperty, type SearchAction, type SearchBinding, type SearchProperty, type SearchSetup, type SearchSnapshot, type SearchState } from '../../shared/search-console'
import { atomic } from '../mailbox/storage'
import type { SearchCredentials } from './credentials'
import { GoogleApiError, type SearchGoogleApi } from './google'
import { checkSitemap, containsTag, mapsFromRobots, prepareHome, readPublicSite, siteUrl, verificationToken } from './site-content'
import type { PreparedSeo } from '../../shared/search-performance'
import { fetchPerformance, periods, savedPerformance, saveFailure, saveReport } from './performance'

type Api = Pick<SearchGoogleApi, 'properties' | 'property' | 'add' | 'tag' | 'verify' | 'maps' | 'submit' | 'analytics'>
type CredentialAccess = Pick<SearchCredentials, 'authorize' | 'save' | 'clear'> & {
  api(root: string, account: Account, signal: AbortSignal): Promise<Api>
}
type Addresses = Pick<SearchSnapshot, 'addresses' | 'addressNotice'>
type Account = NonNullable<SearchState['account']>
const now = () => new Date().toISOString()
const blank = (): SearchState => ({ version: 1, revision: 0 })
function stateFile(root: string) {
  const dir = path.join(root, '.ftcs')
  const file = path.join(dir, 'search-console.json')
  const folder = fs.lstatSync(dir, { throwIfNoEntry: false })
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (folder && !folder.isDirectory() || stat && !stat.isFile()) throw new Error('工作区 Search Console 配置路径无效。')
  return file
}
function read(root: string): SearchState {
  const file = stateFile(root)
  if (!fs.existsSync(file)) return blank()
  const record: SearchState = JSON.parse(fs.readFileSync(file, 'utf8'))
  const setup = record.setup
  if (record.version !== 1 || !Number.isSafeInteger(record.revision) ||
      setup && (!coversProduction(setup.property, setup.productionUrl) ||
        (setup.mode === 'new' && setup.property !== setup.productionUrl) ||
        (setup.token !== undefined && !/^[A-Za-z0-9_=-]{1,512}$/.test(setup.token))) ||
      record.binding && (record.binding.sub !== record.account?.sub || record.binding.siteUrl !== setup?.property ||
        record.binding.productionUrl !== setup.productionUrl)) throw new Error('Search Console 接入记录格式无效。')
  return record
}

export function localSearchBinding(root: string) {
  const state = read(root)
  return state.account && !state.reauth ? state.binding : undefined
}

async function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let stop!: () => void
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try { return await Promise.race([work, interrupted]) }
  finally { signal.removeEventListener('abort', stop) }
}

export class SearchConsoleService {
  private readonly syncs = new Map<string, { binding: string; result: Promise<SearchSnapshot> }>()

  private readonly running = new Map<string, { kind: string; controller: AbortController }>()
  private readonly candidates = new Map<string, Addresses>()
  private readonly retryAfter = new Map<string, number>()

  constructor(private readonly credentials: CredentialAccess,
    private readonly official: (root: string) => Promise<Addresses>,
    private readonly ensureRoot: (root: string) => void,
    private readonly probe = readPublicSite) {}

  snapshot(root: string): SearchSnapshot {
    this.ensureRoot(root)
    return { ...read(root), ...this.candidates.get(root), addresses: this.candidates.get(root)?.addresses ?? [], busy: this.running.get(root)?.kind }
  }

  private async addresses(root: string) {
    const addresses = await this.official(root)
    this.ensureRoot(root)
    this.candidates.set(root, addresses)
    return addresses
  }

  async withActiveBinding<T>(root: string, operation: (binding: SearchBinding, google: Api) => Promise<T>,
    signal = AbortSignal.timeout(30000)): Promise<T> {
    this.ensureRoot(root)
    const { account, binding, reauth } = read(root)
    if (!account || reauth) throw new Error('请先连接 Google 账号。')
    if (!binding || binding.sub !== account.sub) throw new Error('尚未绑定 Search Console 资源。')
    const { addresses, addressNotice } = await bounded(this.addresses(root), signal)
    if (!addresses.includes(binding.productionUrl)) throw new Error(addressNotice || '正式网址已变化，请重新绑定。')
    const guard = () => {
      this.ensureRoot(root)
      signal.throwIfAborted()
      const live = read(root)
      if (live.binding?.id !== binding.id || live.account?.id !== account.id || live.reauth) throw new Error('站点连接已变化。')
    }
    guard()
    const google = await this.credentials.api(root, account, signal)
    guard()
    const result = await operation(binding, google)
    guard()
    return result
  }

  getActiveBinding(root: string) {
    return this.withActiveBinding(root, async (binding, google) => {
      const current = await google.property(binding.siteUrl)
      if (current.siteUrl !== binding.siteUrl || !readableProperty(current)) throw new Error('该账号已无权读取绑定资源。')
      return { ...binding, permissionLevel: current.permissionLevel }
    })
  }

  async confirmSuggestionSite(root: string, id: string, signal = AbortSignal.timeout(30000)) {
    this.ensureRoot(root)
    const { addresses } = await bounded(this.addresses(root), signal)
    const binding = localSearchBinding(root)
    if (binding?.id !== id || !addresses.includes(binding.productionUrl)) throw new Error('站点绑定或正式网址已变化。')
  }

  async prepareSuggestions(root: string, signal: AbortSignal): Promise<PreparedSeo> {
    this.ensureRoot(root)
    const state = read(root)
    if (!state.binding || !state.account) return { status: 'unbound' }
    if (state.reauth) return { status: 'unavailable', reason: 'Google 需要重新授权。' }
    const binding = state.binding
    const cutoff = periods(new Date())[0].endDate
    const reusable = (data: ReturnType<typeof savedPerformance>) =>
      data.latest && data.latest.status !== 'failed' && data.report?.periods[0].endDate === cutoff
    signal.throwIfAborted()
    let cached
    try { cached = savedPerformance(root, binding) } catch { /* replace an unreadable snapshot from Google */ }
    if (!this.syncs.has(root) && cached && reusable(cached)) {
      await this.confirmSuggestionSite(root, binding.id, signal)
    } else {
      const result = await bounded(this.run(root, state.revision, { kind: 'performance', bindingId: binding.id }, 30000), signal)
      if (result.error) throw new Error(result.error)
    }
    const data = this.performance(root, binding.id)
    if (!reusable(data) || !data.report || !data.latest || data.latest.status === 'failed') throw new Error('本轮搜索表现不可用。')
    const report = data.report
    return { status: data.latest.status, binding_id: binding.id, snapshot_id: report.id,
      snapshot_path: 'data/seo/' + binding.id + '/snapshots/' + report.id + '.json', periods: report.periods,
      pages: report.pages.slice(0, 10).map(page => ({ ...page, queries: page.queries?.slice(0, 3) })) }
  }

  async run(root: string, revision: number, action: SearchAction, budget = 120000): Promise<SearchSnapshot> {
    if (action?.kind !== 'performance') return this.execute(root, revision, action, budget)
    const active = this.syncs.get(root)
    if (active) {
      if (active.binding !== action.bindingId) throw new Error('站点绑定已变化。')
      return active.result
    }
    const result = this.execute(root, revision, action, budget)
    this.syncs.set(root, { binding: action.bindingId, result })
    try { return await result } finally { this.syncs.delete(root) }
  }

  private async execute(root: string, revision: number, action: SearchAction, budget: number): Promise<SearchSnapshot> {
    this.ensureRoot(root)
    if (!action || !['cancel', 'connect', 'disconnect', 'refresh', 'prepare', 'bind', 'check', 'verify', 'maps', 'submit', 'performance'].includes(action.kind))
      throw new Error('未知的接入操作。')
    const active = this.running.get(root)
    if (action.kind === 'cancel') {
      if (active?.kind === 'connect') active.controller.abort()
      return this.snapshot(root)
    }
    if (active?.kind === action.kind) return this.snapshot(root)
    if (active) throw new Error('接入操作正在执行，请稍候。')
    const state = read(root)
    if (state.revision !== revision) throw new Error('接入状态已更新，请刷新后重试。')
    if (action.kind === 'performance' && (!state.binding || state.binding.id !== action.bindingId)) throw new Error('站点绑定已变化，请刷新。')
    const controller = new AbortController()
    const signal = controller.signal
    const apiSignal = action.kind === 'performance' ? AbortSignal.any([signal, AbortSignal.timeout(budget)]) : signal
    this.running.set(root, { kind: action.kind, controller })
    const guard = () => {
      this.ensureRoot(root)
      signal.throwIfAborted()
      if (read(root).revision !== state.revision) throw new Error('接入记录已变化，请刷新。')
    }
    const save = () => {
      guard()
      const next = { ...state, revision: state.revision + 1 }
      atomic(stateFile(root), JSON.stringify(next, null, 2))
      state.revision = next.revision
    }
    let checkingSavedGrant = false
    try {
      delete state.error
      if (action.kind === 'disconnect') {
        if (state.account) this.credentials.clear(root, state.account.id)
        for (const key of ['account', 'binding', 'setup', 'properties', 'reauth'] as const) delete state[key]
        save()
      } else {
        if (action.kind === 'connect') {
          const grant = await this.credentials.authorize(signal)
          guard()
          if (!grant.sub) throw new Error('Google 未返回账号标识，请重新授权。')
          const previous = state.account
          const account = { id: randomUUID(), sub: grant.sub, email: grant.email }
          this.credentials.save(root, account, grant.tokens)
          if (previous?.sub !== grant.sub) {
            delete state.binding
            delete state.setup
            delete state.properties
          }
          state.account = account
          state.reauth = false
          try { save() } catch (error) { this.credentials.clear(root, account.id); throw error }
          if (previous) this.credentials.clear(root, previous.id)
        }
        if (!state.account || state.reauth) {
          if (action.kind !== 'refresh') throw new Error('请先连接 Google。')
        } else {
          const available = await bounded(this.addresses(root), apiSignal)
          guard()
          if (action.kind === 'bind' || action.kind === 'prepare') {
            if (!available.addresses.includes(action.productionUrl)) throw new Error(available.addressNotice || '请选择当前工作区已上线的正式网址。')
          } else if (action.kind !== 'refresh' && action.kind !== 'connect' && state.setup && !available.addresses.includes(state.setup.productionUrl)) {
            throw new Error(available.addressNotice || '当前正式网址已变化，请重新选择站点。')
          }
          if ((this.retryAfter.get(root) ?? 0) > Date.now()) throw new Error('Google 请求已达限额，请稍后重试。')
          checkingSavedGrant = true
          const api = await bounded(this.credentials.api(root, state.account, apiSignal), apiSignal)
          guard()
          if (action.kind === 'performance' && state.binding) {
            const property = await bounded(api.property(state.binding.siteUrl), apiSignal)
            if (property.siteUrl !== state.binding.siteUrl || !readableProperty(property)) throw new Error('账号已无权读取该站点。')
            const report = await bounded(fetchPerformance(state.binding, api), apiSignal)
            apiSignal.throwIfAborted()
            guard()
            saveReport(root, report)
          } else await this.apply(root, state, state.account, action, api, signal, guard, save)
          save()
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        guard()
        if (checkingSavedGrant && ((error as { code?: string }).code === 'SEARCH_REAUTH' || error instanceof GoogleApiError && error.status === 401)) state.reauth = true
        if (error instanceof GoogleApiError && (error.status === 429 || /limit|quota/i.test(error.reason))) this.retryAfter.set(root, Date.now() + 60000)
        state.error = error instanceof Error ? error.message : 'Search Console 操作失败，请重试。'
        if (action.kind === 'performance' && state.binding) saveFailure(root, state.binding, state.error)
        save()
      }
    } finally { this.running.delete(root) }
    return this.snapshot(root)
  }

  performance(root: string, id: string) {
    const state = this.snapshot(root)
    if (!state.binding || state.binding.id !== id || state.reauth || !state.addresses.includes(state.binding.productionUrl)) throw new Error('当前站点绑定不可用。')
    return savedPerformance(root, state.binding)
  }

  private async apply(root: string, state: SearchState, account: Account, action: SearchAction, api: Api,
    signal: AbortSignal, guard: () => void, save: () => void) {
    const bind = (entry: SearchProperty, setup: SearchSetup) => {
      if (entry.siteUrl !== setup.property || !readableProperty(entry) || !coversProduction(entry.siteUrl, setup.productionUrl))
        throw new Error('该账号没有可用的本站资源权限。')
      state.binding = { ...entry, id: state.binding?.id ?? randomUUID(), sub: account.sub, productionUrl: setup.productionUrl, confirmedAt: now() }
    }
    if (action.kind === 'connect' || action.kind === 'refresh') {
      const properties = await api.properties()
      guard()
      state.properties = properties.filter(p => this.candidates.get(root)?.addresses.some(url => coversProduction(p.siteUrl, url)))
      if (state.setup && !this.candidates.get(root)?.addresses.includes(state.setup.productionUrl))
        throw new Error(this.candidates.get(root)?.addressNotice || '正式网址已变化，请在第二步重新选择站点。')
      if (state.binding) {
        const current = properties.find(p => p.siteUrl === state.binding?.siteUrl)
        if (!current || !readableProperty(current)) {
          delete state.binding
          if (state.setup) delete state.setup.verifiedAt
          throw new Error('当前账号已失去该站点的访问权限，请重新选择或验证。')
        }
        state.binding.permissionLevel = current.permissionLevel
      }
    }
    if (action.kind === 'bind' || action.kind === 'prepare') {
      const property = action.kind === 'bind' ? action.property : action.productionUrl
      const mode = action.kind === 'bind' ? 'existing' : 'new'
      if (!coversProduction(property, action.productionUrl)) throw new Error('资源未覆盖正式网址。')
      if (state.setup?.productionUrl !== action.productionUrl || state.setup.property !== property || state.setup.mode !== mode) {
        state.setup = { productionUrl: action.productionUrl, property, mode }
        delete state.binding
        save()
      }
      if (action.kind === 'bind') {
        bind(await api.property(property), state.setup)
        save()
      } else {
        const setup = state.setup
        if (!setup.token) {
          setup.token = verificationToken(await api.tag(property))
          save()
        }
        guard()
        setup.localTag = prepareHome(root, setup.token)
        save()
      }
    }
    const setup = state.setup
    if (!setup) {
      if (action.kind !== 'connect' && action.kind !== 'refresh') throw new Error('请先选择或新增站点。')
      return
    }
    const isRefresh = action.kind === 'refresh' || action.kind === 'connect'
    if (action.kind === 'check' || action.kind === 'prepare' || (isRefresh && setup.token && !state.binding)) {
      if (!setup.token) throw new Error('请先准备 Google 验证标签。')
      setup.onlineTag = false
      const html = await this.probe(setup.productionUrl, setup.productionUrl, signal)
      guard()
      setup.onlineTag = containsTag(html, setup.token)
      setup.onlineCheckedAt = now()
      save()
    }
    if (action.kind === 'verify') {
      if (!setup.token || setup.mode !== 'new') throw new Error('请先准备 Google 验证标签。')
      let property: SearchProperty | undefined
      try { property = await api.property(setup.property) }
      catch (error) { if (!(error instanceof GoogleApiError && error.denied)) throw error }
      guard()
      if (property?.permissionLevel !== 'siteOwner') {
        if (!setup.verifiedAt) {
          await api.verify(setup.productionUrl)
          setup.verifiedAt = now()
          save()
        }
        await api.add(setup.property)
        guard()
        property = await api.property(setup.property)
      }
      setup.verifiedAt ??= now()
      bind(property, setup)
      save()
    }
    if (!state.binding) {
      if (action.kind === 'submit' || action.kind === 'maps') throw new Error('请先验证并绑定资源。')
      return
    }
    if (isRefresh || ['bind', 'verify', 'maps', 'submit'].includes(action.kind)) {
      if (action.kind === 'submit') {
        const url = siteUrl(action.url, setup.productionUrl).href
        if (setup.mapUrl !== url) { setup.mapUrl = url; delete setup.submittedAt }
        save()
      }
      const remote = await api.maps(setup.property)
      guard()
      const relevant = remote.filter(entry => {
        try { return !!siteUrl(entry.path, setup.productionUrl) } catch { return false }
      })
      let robots: string[] = []
      if (action.kind !== 'submit') {
        try {
          const txt = await this.probe(new URL('/robots.txt', setup.productionUrl).href, setup.productionUrl, signal, 512 * 1024)
          robots = mapsFromRobots(txt, setup.productionUrl)
        } catch { signal.throwIfAborted() /* robots.txt is optional */ }
      }
      setup.maps = [...new Set([...relevant.map(entry => entry.path), ...robots, ...(setup.maps ?? []), new URL('sitemap.xml', setup.productionUrl).href])]
      setup.mapUrl ??= setup.maps[0]
      const found = relevant.find(entry => entry.path === setup.mapUrl)
      setup.mapCheckedAt = now()
      setup.mapListed = !!found
      if (found) setup.submittedAt = found.lastSubmitted || setup.submittedAt || now()
      else if (action.kind === 'submit') {
        const xml = await this.probe(setup.mapUrl, setup.productionUrl, signal, 16 * 1024 * 1024)
        checkSitemap(xml, setup.productionUrl)
        guard()
        await api.submit(setup.property, setup.mapUrl)
        setup.submittedAt = now()
        delete setup.mapListed
      }
    }
  }
}
