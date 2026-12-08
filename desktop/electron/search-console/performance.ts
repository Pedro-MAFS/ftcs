import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import type { SearchBinding } from '../../shared/search-console'
import type { ComparedRow, PerformanceIndex, PerformancePage, PerformanceReport, SavedPerformance, SearchMetrics } from '../../shared/search-performance'
import { atomic, read } from '../mailbox/storage'
import { GoogleApiError, type SearchGoogleApi } from './google'

type Period = { startDate: string; endDate: string }
export type AnalyticsRow = SearchMetrics & { keys?: string[] }
export interface AnalyticsRequest extends Period {
  type: 'web'
  dataState: 'final'
  aggregationType: 'byPage'
  dimensions: string[]
  dimensionFilterGroups: { filters: { dimension: 'page'; operator: 'equals' | 'includingRegex'; expression: string }[] }[]
  rowLimit: number
}

export function periods(now: Date): Period[] {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const offset = (n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
  return [{ startDate: offset(-30), endDate: offset(-3) }, { startDate: offset(-58), endDate: offset(-31) }]
}
function metrics({ clicks, impressions, ctr, position }: AnalyticsRow): SearchMetrics {
  return { clicks, impressions, ctr, position }
}
function compare(current: AnalyticsRow[], previous: AnalyticsRow[], prefix: string): ComparedRow[] {
  const rows = new Map<string, ComparedRow>()
  for (const [side, list] of [['current', current], ['previous', previous]] as const) {
    for (const item of list) {
      const key = item.keys![0]
      const row = rows.get(key) ?? { key, id: prefix + '-' + rows.size, current: null, previous: null }
      row[side] = metrics(item)
      rows.set(key, row)
    }
  }
  const exposure = (row: ComparedRow) => Math.max(row.current?.impressions ?? 0, row.previous?.impressions ?? 0)
  return [...rows.values()].sort((a, b) => exposure(b) - exposure(a))
}
export async function fetchPerformance(binding: SearchBinding, api: Pick<SearchGoogleApi, 'analytics'>, now = new Date()): Promise<PerformanceReport> {
  const ranges = periods(now)
  const url = new URL(binding.productionUrl)
  const prefix = url.href.endsWith('/') ? url.href : url.href + '/'
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const queryScope = { type: 'web', dataState: 'final', aggregationType: 'byPage', pageFilter: '^' + escaped,
    pageLimit: 2500, detailPages: 10, queryLimit: 500 } as const
  const query = async (range: Period, dimensions: string[], rowLimit: number, page?: string) => {
    const rows = await api.analytics(binding.siteUrl, { ...range, dimensions, rowLimit, dataState: 'final', type: 'web', aggregationType: 'byPage',
      dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: page ? 'equals' : 'includingRegex', expression: page ?? queryScope.pageFilter }] }] })
    for (const row of rows) {
      if (!Object.values(metrics(row)).every(Number.isFinite) || dimensions.length && (typeof row.keys?.[0] !== 'string' || !row.keys[0])) throw new Error('Google 搜索表现数据格式异常。')
      if (dimensions[0] === 'page' && !row.keys![0].startsWith(prefix)) throw new Error('Google 返回了其他站点的页面。')
    }
    return rows
  }
  const results = await Promise.all(ranges.map(async range => {
    const [total, days, pages] = await Promise.all([query(range, [], 1), query(range, ['date'], 28), query(range, ['page'], queryScope.pageLimit)])
    return { total: total[0] ? metrics(total[0]) : null, days, pages }
  }))
  const pages: PerformancePage[] = compare(results[0].pages, results[1].pages, 'p')
  for (const page of pages.slice(0, queryScope.detailPages)) {
    try {
      const [current, previous] = await Promise.all(ranges.map(range => query(range, ['query'], queryScope.queryLimit, page.key)))
      page.queries = compare(current, previous, page.id + '-q')
      if (current.length === queryScope.queryLimit || previous.length === queryScope.queryLimit) page.queryNotice = '每期最多显示 500 条搜索词。'
    } catch (error) {
      if (error instanceof GoogleApiError && [401, 403, 429].includes(error.status) ||
          error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) throw error
      page.queryNotice = error instanceof Error ? error.message : '搜索词查询失败。'
      break
    }
  }
  const days = results.flatMap(result => result.days.map(row => ({ date: row.keys![0], ...metrics(row) }))).sort((a, b) => a.date.localeCompare(b.date))
  return { version: 1, id: randomUUID(), bindingId: binding.id, property: binding.siteUrl, productionUrl: binding.productionUrl,
    queryScope, syncedAt: new Date().toISOString(), timeZone: 'America/Los_Angeles', latestDataDay: days.at(-1)?.date ?? null,
    periods: ranges.map((range, index) => ({ ...range, total: results[index].total })), days, pages,
    pageLimitReached: results.some(result => result.pages.length === queryScope.pageLimit) }
}

function reportFile(root: string, bindingId: string, snapshotId?: string) {
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
  if (!uuid.test(bindingId) || snapshotId !== undefined && !uuid.test(snapshotId)) throw new Error('搜索表现记录标识无效。')
  let dir = root
  for (const part of ['data', 'seo', bindingId, ...(snapshotId ? ['snapshots'] : [])]) {
    dir = path.join(dir, part)
    const entry = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (entry && !entry.isDirectory()) throw new Error('搜索表现目录无效。')
  }
  const file = path.join(dir, snapshotId ? snapshotId + '.json' : 'latest.json')
  const entry = fs.lstatSync(file, { throwIfNoEntry: false })
  if (entry && !entry.isFile()) throw new Error('搜索表现文件无效。')
  return file
}
function latestIndex(root: string, id: string) {
  const file = reportFile(root, id)
  return fs.existsSync(file) ? read<PerformanceIndex>(file) : null
}
export function readSnapshot(root: string, binding: SearchBinding, snapshotId: string): PerformanceReport {
  const report = read<PerformanceReport>(reportFile(root, binding.id, snapshotId))
  if (report.id !== snapshotId || report.bindingId !== binding.id || report.productionUrl !== binding.productionUrl || report.property !== binding.siteUrl)
    throw new Error('搜索表现数据与当前绑定不符。')
  if (report.version !== 1 || !Array.isArray(report.periods) || report.periods.length !== 2 || !Array.isArray(report.days) || !Array.isArray(report.pages)) throw new Error('搜索表现快照格式无效，请重新同步。')
  return report
}
export function savedPerformance(root: string, binding: SearchBinding): SavedPerformance {
  const latest = latestIndex(root, binding.id)
  const report = latest?.snapshotId ? readSnapshot(root, binding, latest.snapshotId) : null
  return { latest, report }
}
export function saveReport(root: string, report: PerformanceReport) {
  atomic(reportFile(root, report.bindingId, report.id), JSON.stringify(report, null, 2))
  const latest: PerformanceIndex = { version: 1, property: report.property, productionUrl: report.productionUrl, latestDataDay: report.latestDataDay, attemptedAt: report.syncedAt, snapshotId: report.id, lastSuccessAt: report.syncedAt,
    status: report.pages.some(page => page.queryNotice && !page.queries) ? 'partial' : report.days.length || report.pages.length || report.periods.some(p => p.total) ? 'ready' : 'empty' }
  atomic(reportFile(root, report.bindingId), JSON.stringify(latest))
}
export function saveFailure(root: string, binding: SearchBinding, error: string) {
  const latest: PerformanceIndex = { ...latestIndex(root, binding.id), version: 1, property: binding.siteUrl, productionUrl: binding.productionUrl, status: 'failed', attemptedAt: new Date().toISOString(), error }
  atomic(reportFile(root, binding.id), JSON.stringify(latest))
}
