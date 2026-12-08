import type { SearchProperty } from '../../shared/search-console'

import type { AnalyticsRequest, AnalyticsRow } from './performance'

export class GoogleApiError extends Error {
  constructor(readonly status: number, readonly reason: string, message: string) { super(message) }
  get denied() { return this.status === 404 || this.status === 403 && ['forbidden', 'insufficientPermissions'].includes(this.reason) }
}

const sites = 'https://www.googleapis.com/webmasters/v3/sites'
const verification = 'https://www.googleapis.com/siteVerification/v1'

export class SearchGoogleApi {
  constructor(private readonly access: string, private readonly signal: AbortSignal) {}

  private async request<T>(url: string, method = 'GET', body?: object): Promise<T> {
    const response = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.any([this.signal, AbortSignal.timeout(20000)]),
      headers: { Authorization: 'Bearer ' + this.access, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      const reason = String(data?.error?.errors?.[0]?.reason || '')
      const info = String(data?.error?.message || '').slice(0, 300)
      const limit = response.status === 429 || /limit|quota/i.test(reason)
      throw new GoogleApiError(response.status, reason, limit ? 'Google 请求已达限额，请稍后重试。' :
        'Google 请求失败（' + response.status + '）' + (info ? '：' + info : '。'))
    }
    const text = await response.text()
    if (text) return JSON.parse(text)
    if (method === 'PUT') return undefined as T
    throw new Error('Google 返回了空响应，请重新检查。')
  }

  async analytics(site: string, body: AnalyticsRequest): Promise<AnalyticsRow[]> {
    const response = await this.request<{ rows?: AnalyticsRow[] }>(sites + '/' + encodeURIComponent(site) + '/searchAnalytics/query', 'POST', body)
    return response.rows ?? []
  }
  async properties() { return (await this.request<{ siteEntry?: SearchProperty[] }>(sites)).siteEntry ?? [] }
  property(site: string) { return this.request<SearchProperty>(sites + '/' + encodeURIComponent(site)) }
  add(site: string) { return this.request<void>(sites + '/' + encodeURIComponent(site), 'PUT') }
  async tag(identifier: string) {
    return (await this.request<{ token: string }>(verification + '/token', 'POST',
      { site: { type: 'SITE', identifier }, verificationMethod: 'META' })).token
  }
  verify(identifier: string) {
    return this.request(verification + '/webResource?verificationMethod=META', 'POST', { site: { type: 'SITE', identifier } })
  }
  private mapsUrl(site: string) { return sites + '/' + encodeURIComponent(site) + '/sitemaps' }
  async maps(site: string) {
    const result = await this.request<{ sitemap?: { path: string; lastSubmitted?: string }[] }>(this.mapsUrl(site))
    return result.sitemap ?? []
  }
  submit(site: string, url: string) { return this.request<void>(this.mapsUrl(site) + '/' + encodeURIComponent(url), 'PUT') }
}
