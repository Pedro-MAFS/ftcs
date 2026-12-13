import fs from 'node:fs'
import path from 'node:path'
import type { Attempt, CompanyHit, QueryResult, RunReview } from '../../shared/keyword-review'
import { loadExplorationRun } from './exploration-reader'
import { checkId, loadKeywords } from '../../../workspace/mcp-servers/lead-store/src/keyword-versions'
import { normalizeDomain } from '../../../workspace/mcp-servers/lead-store/src/lead-id'
import { eventPath, type Entry } from './query-journal'

type Hit = Extract<Entry, { event: 'company_hit' }>
type Lead = {
  id: string
  product_id: string
  query_id?: string
  run_id?: string
  company?: { name?: string; website?: string }
  source?: { url?: string }
  first_discovery?: boolean
  dedupe_key?: string
  kept_lead_id?: string
  tier?: string
}

function readLines<T>(file: string, consume: (entry: T) => void) {
  let damaged = false
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        consume(JSON.parse(line))
      } catch {
        damaged = true
      }
    }
  } catch {
    damaged = true
  }
  return damaged
}

function companyResults(
  root: string,
  pid: string,
  id: string,
  rounds: string[],
  hits: Hit[],
  rows: QueryResult[],
  warnings: Set<string>,
) {
  const dir = path.join(root, 'data', 'leads', pid)
  const byId = new Map<string, Lead>()
  const saved = new Set(hits.map((h) => h.lead_id))
  // Keep only this run's leads and linked updates. A write may have succeeded before /commit was received.
  for (const round of rounds.filter((r) => /^R[1234]$/.test(r))) {
    const file = path.join(dir, 'raw', round + '.jsonl')
    if (!fs.existsSync(file)) continue
    const broken = readLines<Lead>(file, (l) => {
      if (l.product_id !== pid || !l.id) return
      if (saved.has(l.id) || l.run_id === id) byId.set(l.id, l)
      if (l.run_id === id && l.query_id && !hits.some((h) => h.action === 'appended' && h.lead_id === l.id)) {
        hits.push({
          event: 'company_hit',
          action: 'appended',
          v: 1,
          at: '',
          seq: 0,
          call_id: '',
          query_id: l.query_id,
          lead_id: l.id,
          first: l.first_discovery,
        })
      }
    })
    if (broken) warnings.add('部分原始线索无法读取')
  }
  if (!hits.length) return
  const load = (file: string): { leads: Lead[]; updated_at?: string } => {
    const full = path.join(dir, file + '.json')
    if (fs.existsSync(full)) {
      try {
        const data = JSON.parse(fs.readFileSync(full, 'utf8'))
        if (data.product_id === pid && Array.isArray(data.leads)) return data
      } catch {
        /* report below */
      }
      warnings.add('评分记录无法读取')
    }
    return { leads: [] }
  }
  const scored = load('scored')
  const byScore = new Map(scored.leads.map((l) => [l.id, l]))
  const discarded = new Map(load('discarded').leads.map((l) => [l.id, l]))
  for (const row of rows) {
    const companies = new Map<string, CompanyHit>()
    for (const hit of hits.filter((h) => h.query_id === row.query_id)) {
      const leadId = hit.lead_id
      if (!leadId) {
        warnings.add('部分公司记录缺少编号')
        continue
      }
      const raw = byId.get(leadId)
      const merged = discarded.get(leadId)
      const score = byScore.get(merged?.kept_lead_id ?? leadId)
      const key =
        hit.dedupe_key ??
        (raw &&
          (normalizeDomain(raw.company?.website ?? raw.source?.url ?? '') ??
            raw.company?.name?.trim().toLowerCase())) ??
        merged?.dedupe_key ??
        score?.dedupe_key ??
        leadId
      const mismatch = score && score.dedupe_key !== key
      const first = hit.first ?? raw?.first_discovery
      const kind = !row.attempts.some((a) => a.role === 'primary' && a.ok)
        ? 'unknown'
        : hit.action !== 'appended' || first === false
          ? 'repeat'
          : first
            ? 'new'
            : 'unknown'
      if (kind === 'unknown') warnings.add('部分公司来源待核对')
      if (companies.get(key)?.kind === 'new') continue
      companies.set(key, {
        kind,
        action: hit.action,
        id: mismatch ? undefined : score?.id,
        name: score?.company?.name || raw?.company?.name || key,
        tier: mismatch || (merged && !score) || warnings.has('评分记录无法读取') ? 'unknown' : score?.tier,
      })
    }
    row.companies = [...companies.values()]
  }
  return scored.updated_at
}

export function reviewRun(root: string, pid: string, id: string): RunReview {
  const run = loadExplorationRun(checkId(pid), checkId(id), root)
  if (!run || run.product_id !== pid || run.id !== id) throw new Error('找不到本产品的探索记录')
  const version = run.keyword_version_id
  const review: RunReview = { version, rows: [], unassigned: [] }
  const warnings = new Set<string>()
  let snapshot
  try {
    if (version) snapshot = loadKeywords(root, pid, version)
  } catch {
    /* keep actual attempts */
  }
  if (!version) warnings.add('未记录当时的词表')
  else if (!snapshot) warnings.add('词表快照缺失，以下仅展示可核实的记录')
  const words = new Map(snapshot?.search_queries.map((q) => [q.id, q]))
  const rows = new Map<string, QueryResult>()
  for (const query_id of run.planned_query_ids ?? []) {
    const word = words.get(query_id)
    rows.set(query_id, { query_id, word, status: '未知', attempts: [], companies: [] })
  }
  const calls = new Map<string, Attempt>()
  const progress = new Map<string, Extract<Entry, { event: 'query_progress' }>>()
  const hits: Hit[] = []
  let closed = ''
  let seq = 0
  let incomplete = false
  const tracked = run.query_tracking_version === 1
  if (!tracked) warnings.add('没有逐词执行记录')
  else {
    const broken = readLines<Entry>(eventPath(root, pid, id), (e) => {
      if (e.v !== 1 || e.seq !== ++seq) incomplete = true
      if (e.event === 'search_begin') {
        if (calls.has(e.call_id)) return
        const attempt: Attempt = { ...e }
        calls.set(e.call_id, attempt)
        const row = e.query_id ? rows.get(e.query_id) : undefined
        if (row) row.attempts.push(attempt)
        else review.unassigned.push(attempt)
      } else if (e.event === 'search_finish') {
        const attempt = calls.get(e.call_id)
        if (!attempt) incomplete = true
        else if (!attempt.finished)
          Object.assign(attempt, {
            ok: e.ok,
            count: e.count,
            code: e.code,
            provider: e.provider,
            cached: e.cached,
            finished: e.at,
          })
      } else if (e.event === 'company_hit') {
        if (e.query_id && rows.has(e.query_id)) hits.push(e)
        else warnings.add('存在未关联的公司操作')
      } else if (e.event === 'query_progress') progress.set(e.query_id, e)
      else if (e.event === 'run_closed') {
        closed = e.reason
        incomplete ||= e.incomplete
      } else incomplete = true
    })
    if (broken || incomplete || (!closed && run.status !== 'running')) warnings.add('明细不完整')
  }
  const running = run.status === 'running' && !closed
  for (const row of rows.values()) {
    const main = row.attempts.filter((a) => a.role === 'primary')
    const ok = main.filter((a) => a.ok)
    const last = ok.at(-1)
    const done = progress.get(row.query_id)
    const inFlight = main.some((a) => a.ok == null)
    if (!tracked) row.status = '未记录'
    else if (!main.length) {
      if (warnings.has('明细不完整') || review.unassigned.length || done) row.status = '待核对'
      else {
        row.status = running ? '待执行' : '未执行'
        row.reason = running ? undefined : closed === 'cancelled' ? '任务取消' : '提前结束'
      }
    } else if (!last) {
      row.status = inFlight ? (running ? '搜索中' : '已中断') : '失败'
      row.reason = inFlight ? undefined : main.at(-1)?.code
    } else {
      row.count = last.count
      row.cached = last.cached
      const hasCandidates = ok.some((a) => (a.count ?? 0) > 0)
      const pending = hasCandidates && (!done || done.at < (last.finished ?? ''))
      row.partial = done?.state === 'partial' || (pending && !running) || (inFlight && !running)
      row.reason = done?.reason
      row.status = row.partial
        ? '部分完成'
        : inFlight
          ? '搜索中'
          : pending
            ? '核实中'
            : !hasCandidates
              ? '零候选'
              : '筛选完成'
      if (main.at(-1) !== last) row.reason ||= '后续尝试未成功，显示上一次成功结果'
      if (hasCandidates && !last.count) row.reason ||= '较早的尝试曾返回候选'
    }
  }
  review.rows = [...rows.values()]
  if (tracked) review.scoredAt = companyResults(root, pid, id, run.rounds, hits, review.rows, warnings)
  for (const item of run.excluded_queries ?? [])
    review.rows.push({
      query_id: item.query_id,
      word: words.get(item.query_id),
      status: '未纳入',
      excluded: true,
      reason: item.reason === 'max_queries' ? '数量上限' : '站点不可用',
      attempts: [],
      companies: [],
    })
  review.warning = [...warnings].join(' · ') || undefined
  return review
}
