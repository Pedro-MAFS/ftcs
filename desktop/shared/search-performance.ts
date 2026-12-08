export interface SearchMetrics {
  clicks: number
  impressions: number
  ctr: number
  position: number
}
export interface ComparedRow {
  id: string
  key: string
  current: SearchMetrics | null
  previous: SearchMetrics | null
}
export interface PerformancePage extends ComparedRow {
  queries?: ComparedRow[]
  queryNotice?: string
}
export interface PerformanceReport {
  version: 1
  id: string
  bindingId: string
  property: string
  productionUrl: string
  syncedAt: string
  timeZone: 'America/Los_Angeles'
  queryScope: { type: 'web'; dataState: 'final'; aggregationType: 'byPage'; pageFilter: string; pageLimit: number; detailPages: number; queryLimit: number }
  latestDataDay: string | null
  periods: { startDate: string; endDate: string; total: SearchMetrics | null }[]
  days: ({ date: string } & SearchMetrics)[]
  pages: PerformancePage[]
  pageLimitReached: boolean
}
export interface PerformanceIndex {
  version: 1
  property: string
  productionUrl: string
  latestDataDay?: string | null
  attemptedAt: string
  snapshotId?: string
  lastSuccessAt?: string
  status: 'ready' | 'empty' | 'partial' | 'failed'
  error?: string
}
export interface SavedPerformance {
  latest: PerformanceIndex | null
  report: PerformanceReport | null
}

export type PreparedSeo =
  | { status: 'unavailable' | 'unbound'; reason?: string }
  | { status: 'ready' | 'partial' | 'empty'; binding_id: string; snapshot_id: string; snapshot_path: string;
      periods: PerformanceReport['periods']; pages: PerformancePage[] }
