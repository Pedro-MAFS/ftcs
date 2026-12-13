import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { getKeywordsPath, getProfilePath } from './paths.js'
import { listExploreR2Sites } from './explore-r2-sites.js'
import {
  KeywordExpansionInputSchema,
  KeywordExpansionSchema,
  KeywordExpansionWriteSchema,
  SearchQueryWriteSchema,
  type KeywordExpansion,
  type KeywordExpansionInput,
  type SearchQuery,
} from './keyword-types.js'

type Review = SearchQuery & { reason: string }
export type KeywordBase = { version: string | null; revision: string; request?: string }
export type ManualChange = {
  baseVersion: string
  search_queries: (Partial<SearchQuery> & { keep?: boolean })[]
  pendingIds: string[]
}
export type SearchPlan = {
  keyword_version_id: string
  planned_query_ids: string[]
  excluded_queries: { query_id: string; reason: string }[]
  r2_domains: Record<string, string[]>
}
export type KeywordContext = { base?: KeywordBase; plan?: SearchPlan }

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const normalized = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
const key = (q: SearchQuery) =>
  JSON.stringify([q.round, q.site_id, normalized(q.language), normalized(q.query)])
export const isManual = (q: SearchQuery) => q.origin === 'manual_added' || q.origin === 'manual_edited'
const versionPattern = /^(?:legacy_[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/

export function checkId(value: string) {
  if (typeof value !== 'string' || !/^[\w+-][\w.+-]{0,159}$/.test(value))
    throw new Error('无效的产品或任务编号')
  return value
}
function files(root: string, pid: string, version?: string) {
  const file = getKeywordsPath(root, checkId(pid))
  if (version === undefined) return file
  if (!versionPattern.test(version)) throw new Error('无效的词表版本')
  return path.join(path.dirname(file), 'history', version + '.json')
}

function parse(bytes: Buffer, pid: string, version?: string) {
  const raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  if (!raw.version_id && Array.isArray(raw.search_queries)) {
    raw.generated_at ??= ''
    raw.dimensions ??= { product: [], scenario: [], buyer: [], geo: [], competitor: [] }
    raw.stats ??= { total_queries: raw.search_queries.length, by_round: {} }
    raw.search_queries = raw.search_queries.map((q: Partial<SearchQuery>, i: number) => ({
      id: 'q_' + (i + 1),
      dimension: 'product',
      priority: 'medium',
      round: 'R1',
      ...q,
    }))
  }
  const saved = KeywordExpansionSchema.parse(raw)
  if (!saved.version_id) {
    saved.version_id = 'legacy_' + hash(bytes)
    saved.change_source = 'legacy'
    for (const q of saved.search_queries) q.origin = 'legacy'
  }
  if (
    saved.product_id !== pid ||
    !versionPattern.test(saved.version_id) ||
    (version && saved.version_id !== version)
  )
    throw new Error('词表版本与产品不匹配')
  const rows = [...saved.search_queries, ...(saved.review_queries ?? [])]
  if (new Set(rows.map((q) => q.id)).size !== rows.length || rows.some((q) => !q.id))
    throw new Error('词表中有重复或缺失的查询编号')
  return saved
}

export function loadKeywords(root: string, pid: string, version?: string) {
  const file = files(root, pid, version)
  if (!fs.existsSync(file)) return null
  return parse(fs.readFileSync(file), pid, version)
}

function atomicWrite(file: string, bytes: Buffer) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx' })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

function archive(root: string, pid: string, version: string, bytes: Buffer) {
  const file = files(root, pid, version)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (!fs.existsSync(file)) atomicWrite(file, bytes)
  else if (!fs.readFileSync(file).equals(bytes)) throw new Error('该词表版本的内容已发生变化，请检查历史快照')
}

// Desktop editing and the lead-store subprocess share this short file lock.
function locked<T>(root: string, pid: string, fn: (current: KeywordExpansion | null) => T) {
  const file = files(root, pid)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lock = file + '.lock'
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const owner = Number(fs.readFileSync(lock, 'utf8'))
    let stale = !owner && Date.now() - fs.statSync(lock).mtimeMs > 60000
    if (owner) {
      try {
        process.kill(owner, 0)
      } catch (e) {
        stale = (e as NodeJS.ErrnoException).code === 'ESRCH'
      }
    }
    if (!stale) throw new Error('词表正在保存，请稍后重试')
    fs.unlinkSync(lock)
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' })
  }
  try {
    if (!fs.existsSync(file)) return fn(null)
    const bytes = fs.readFileSync(file)
    const current = parse(bytes, pid)
    archive(root, pid, current.version_id!, bytes)
    return fn(current)
  } finally {
    fs.unlinkSync(lock)
  }
}

export function pinKeywords(root: string, pid: string) {
  return locked(root, pid, (current) => current)
}

function settings(root: string, pid: string) {
  const profile = getProfilePath(root, checkId(pid))
  const raw = fs.existsSync(profile) ? fs.readFileSync(profile, 'utf8') : '{}'
  const excluded = JSON.parse(raw).target_markets?.excluded_regions ?? []
  const sites = listExploreR2Sites(root)
  return {
    revision: hash(JSON.stringify([raw, sites])),
    enabled: new Set(sites.filter((s) => s.enabled && s.include_domains.length).map((s) => s.id)),
    excluded: new Set<string>(Array.isArray(excluded) ? excluded.map((s) => normalized(String(s))) : []),
  }
}

export function prepareExpansion(root: string, pid: string, request: string) {
  const current = pinKeywords(root, pid)
  return {
    base: { version: current?.version_id ?? null, revision: settings(root, pid).revision, request },
    manual: current?.search_queries.filter(isManual).length ?? 0,
    pending: current?.review_queries?.length ?? 0,
  }
}

function conflict(q: SearchQuery, config: ReturnType<typeof settings>, sameSite = false) {
  if (!sameSite && q.round === 'R2' && !config.enabled.has(q.site_id || '')) return '此社媒站点未启用或不存在'
  if (q.market && config.excluded.has(normalized(q.market))) return '该市场已被产品画像排除'
  return ''
}

function commit(
  root: string,
  pid: string,
  current: KeywordExpansion | null,
  source: 'manual' | 'expansion',
  rows: SearchQuery[],
  review: Review[],
  dimensions: KeywordExpansion['dimensions'],
  request?: string,
) {
  if (!rows.length) throw new Error('至少保留一条有效搜索词')
  let index = 0
  const numberRow = <T extends SearchQuery>(row: T) => ({
    ...row,
    id: 'q_' + String(++index).padStart(3, '0'),
  })
  const stats = {
    total_queries: rows.length,
    by_round: {} as Record<string, number>,
    by_dimension: {} as Record<string, number>,
  }
  for (const q of rows) {
    stats.by_round[q.round] = (stats.by_round[q.round] ?? 0) + 1
    stats.by_dimension[q.dimension] = (stats.by_dimension[q.dimension] ?? 0) + 1
  }
  const saved = KeywordExpansionSchema.parse({
    product_id: pid,
    version_id: randomUUID(),
    generated_at: new Date().toISOString(),
    ...(current && { parent_version_id: current.version_id }),
    change_source: source,
    ...(request && { save_request_id: request }),
    dimensions,
    stats,
    search_queries: rows.map(numberRow),
    review_queries: review.map(numberRow),
  })
  const bytes = Buffer.from(JSON.stringify(saved, null, 2) + '\n')
  archive(root, pid, saved.version_id!, bytes)
  atomicWrite(files(root, pid), bytes)
  return saved
}

export function saveKeywords(root: string, pid: string, input: KeywordExpansionInput, base?: KeywordBase) {
  const generated = (
    input.search_queries?.length === 0 ? KeywordExpansionInputSchema : KeywordExpansionWriteSchema
  ).parse(input)
  return locked(root, pid, (current) => {
    if (current && base?.request && current.save_request_id === base.request) return current
    const config = settings(root, pid)
    if (base && (base.version !== (current?.version_id ?? null) || base.revision !== config.revision))
      throw new Error('词表、画像或站点已更新，请重新发起扩展')
    const rows: SearchQuery[] = []
    const review = (current?.review_queries ?? []).map((q) => ({ ...q, previous_query_id: q.id }))
    const reasons = new Map(generated.manual_review?.map((r) => [r.query_id, r.reason]))
    for (const q of current?.search_queries.filter(isManual) ?? []) {
      const reason = conflict(q, config) || reasons.get(q.id)
      const kept = { ...q, previous_query_id: q.id }
      if (reason) review.push({ ...kept, reason })
      else rows.push(kept)
      reasons.delete(q.id)
    }
    if (reasons.size) throw new Error('复核列表只能引用当前生效的手工词')
    const seen = new Set([...rows, ...review].map(key))
    for (const [i, item] of generated.search_queries.entries()) {
      const q: SearchQuery = { ...item, id: '', origin: 'ai' }
      if (seen.has(key(q))) continue
      const invalid = conflict(q, config)
      if (invalid) throw new Error('第 ' + (i + 1) + ' 条：' + invalid + ' ' + (q.site_id ?? q.market))
      seen.add(key(q))
      rows.push(q)
    }
    return commit(root, pid, current, 'expansion', rows, review, generated.dimensions, base?.request)
  })
}

const values = (row: Partial<SearchQuery>) =>
  [
    row.query,
    row.round,
    row.dimension,
    row.site_id,
    row.priority,
    row.language,
    row.market,
    row.buyer_type,
    row.intent,
  ].map((v) => v?.trim() || '')

export function saveManual(root: string, pid: string, change: ManualChange) {
  return locked(root, pid, (current) => {
    if (!current || current.version_id !== change.baseVersion)
      throw new Error('词表已更新，请对照最新词表后再保存')
    const config = settings(root, pid)
    const originals = new Map(
      [...current.search_queries, ...(current.review_queries ?? [])].map((q) => [q.id, q]),
    )
    const review = (current.review_queries ?? [])
      .filter((q) => change.pendingIds.includes(q.id))
      .map((q) => ({ ...q, previous_query_id: q.id }))
    if (review.length !== change.pendingIds.length) throw new Error('待确认词已变更')
    const used = new Set(change.pendingIds)
    const seen = new Set(review.map(key))
    let changed =
      review.length !== (current.review_queries?.length ?? 0) ||
      change.search_queries.length !== current.search_queries.length
    const rows = change.search_queries.map((input, i): SearchQuery => {
      const old = input.id ? originals.get(input.id) : undefined
      if (input.id && (!old || used.has(input.id))) throw new Error('原行编号不存在或重复')
      if (input.id) used.add(input.id)
      const same = old && !('reason' in old) && isDeepStrictEqual(values(old), values(input)) && !input.keep
      if (!same || old?.id !== current.search_queries[i]?.id) changed = true
      if (same) {
        if (seen.has(key(old))) throw new Error('第 ' + (i + 1) + ' 条与其他查询重复')
        seen.add(key(old))
        return { ...old, previous_query_id: old.id }
      }
      const checked = SearchQueryWriteSchema.safeParse(input)
      if (!checked.success) throw new Error('第 ' + (i + 1) + ' 条：' + checked.error.issues[0].message)
      const q: SearchQuery = {
        ...checked.data,
        id: '',
        ...(old && { previous_query_id: old.id }),
        origin: !old || old.origin === 'manual_added' ? 'manual_added' : 'manual_edited',
      }
      const invalid = conflict(
        q,
        config,
        !!old && !('reason' in old) && !!q.site_id && q.site_id === old.site_id,
      )
      if (invalid) throw new Error('第 ' + (i + 1) + ' 条：' + invalid)
      if (seen.has(key(q))) throw new Error('第 ' + (i + 1) + ' 条与其他查询重复，请合并或修改')
      seen.add(key(q))
      return q
    })
    if (!changed) return current
    return commit(root, pid, current, 'manual', rows, review, current.dimensions)
  })
}

export function keywordHistory(root: string, pid: string, before?: string) {
  const versions = []
  const seen = new Set<string>()
  let next: string | undefined
  try {
    let row = before ? loadKeywords(root, pid, before) : loadKeywords(root, pid)
    if (!row) throw new Error('找不到词表')
    while (row) {
      const id = row.version_id!
      if (seen.has(id)) throw new Error('词表版本引用异常')
      seen.add(id)
      versions.push({ id, at: row.generated_at, source: row.change_source, total: row.search_queries.length })
      next = row.parent_version_id
      if (!next || versions.length >= 20) break
      row = loadKeywords(root, pid, next)
      if (!row) throw new Error('部分历史快照缺失')
    }
    return { versions, next }
  } catch {
    return { versions, warning: '部分历史快照缺失或无法读取' }
  }
}

export function createPlan(
  current: KeywordExpansion,
  round: string,
  max: number | undefined,
  sites: { id: string; include_domains: string[] }[],
): SearchPlan {
  const plan: SearchPlan = {
    keyword_version_id: current.version_id!,
    planned_query_ids: [],
    excluded_queries: [],
    r2_domains: {},
  }
  const rank = { high: 0, medium: 1, low: 2 }
  const rows = current.search_queries
    .filter((q) => q.round === round)
    .sort((a, b) => rank[a.priority] - rank[b.priority])
  for (const q of rows) {
    const site = sites.find((s) => s.id === q.site_id)
    const invalid = round === 'R2' ? !site?.include_domains.length : !!q.site_id
    if (invalid || plan.planned_query_ids.length >= (max ?? Infinity)) {
      plan.excluded_queries.push({ query_id: q.id, reason: invalid ? 'invalid_site' : 'max_queries' })
    } else {
      if (site) plan.r2_domains[site.id] = site.include_domains
      plan.planned_query_ids.push(q.id)
    }
  }
  return plan
}

export function plannedQueries(root: string, pid: string, plan: SearchPlan) {
  const expansion = loadKeywords(root, pid, plan.keyword_version_id)
  if (!expansion) throw new Error('找不到本次探索的词表快照')
  const byId = new Map(expansion.search_queries.map((q) => [q.id, q]))
  const rows = plan.planned_query_ids.map((id) => {
    const q = byId.get(id)
    if (!q) throw new Error('探索计划与历史词表不符')
    return q
  })
  return { expansion, rows }
}
