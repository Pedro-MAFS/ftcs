export type KeywordRow = {
  id: string
  round: string
  query: string
  language: string
  dimension: string
  priority: string
  site_id?: string
  market?: string
  buyer_type?: string
  intent?: string
  origin?: string
  previous_query_id?: string
}

export interface KeywordExpansionDto {
  product_id: string
  generated_at: string
  version_id?: string
  parent_version_id?: string
  change_source?: string
  dimensions: Record<'product' | 'buyer' | 'geo' | 'competitor' | 'scenario', string[]>
  search_queries: KeywordRow[]
  review_queries?: (KeywordRow & { reason: string })[]
  stats: {
    total_queries: number
    by_round: Record<string, number>
    by_dimension?: Record<string, number>
  }
}
export interface KeywordsSaveInput {
  productId: string
  baseVersion: string
  pendingIds: string[]
  search_queries: (Omit<KeywordRow, 'id'> & { id?: string; keep?: boolean })[]
}
export interface VersionPage {
  versions: { id: string; at: string; source?: string; total: number }[]
  next?: string
  warning?: string
}
export type Attempt = {
  tool: string
  role: 'primary' | 'supplement' | 'unassigned'
  query?: string
  language?: string
  region?: string
  site_id?: string
  limit?: number
  include_domains?: string[]
  at: string
  finished?: string
  ok?: boolean
  cached?: boolean
  count?: number
  code?: string
  provider?: string
}
export type CompanyHit = {
  id?: string
  name: string
  kind: 'new' | 'repeat' | 'unknown'
  tier?: string
  action: string
}
export type QueryResult = {
  query_id: string
  word?: KeywordRow
  status: string
  reason?: string
  attempts: Attempt[]
  companies: CompanyHit[]
  count?: number
  cached?: boolean
  partial?: boolean
  excluded?: boolean
}
export type RunReview = {
  version?: string
  warning?: string
  rows: QueryResult[]
  unassigned: Attempt[]
  scoredAt?: string
}
