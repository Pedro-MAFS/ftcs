import '../opencode/register-electron-mock'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPlan, saveKeywords } from '../../../workspace/mcp-servers/lead-store/src/keyword-versions'
import {
  appendRawLead,
  createExplorationRun,
  scoreAndDedupeLeads,
} from '../../../workspace/mcp-servers/lead-store/src/lead-storage'
import { saveProfile } from '../../../workspace/mcp-servers/lead-store/src/storage'
import { identifySearch, QueryJournal, eventPath } from './query-journal'
const { markExplorationRunFailed } = await import('./exploration-writer')
const { reviewRun } = await import('./query-review')
const { listExploreTasks } = await import('./explore-tasks')

const dimensions = { product: [], buyer: [], geo: [], scenario: [], competitor: [] }
const word = {
  round: 'R3',
  priority: 'high',
  dimension: 'buyer',
  language: 'de',
  query: 'Holzhandel München',
} as const
const pid = 'prod_test'
const identity = (tool: string, callID: string) => ({ tool, callID, taskID: 't', sessionID: 's' })

test('R3 retries, cache, skipped domains, later dedupe winner, partial and cancelled words remain distinct', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-explore-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'config'))
  fs.writeFileSync(path.join(root, 'config/scoring-rules.yaml'), 'profile_readiness_threshold: 60\n')
  saveProfile(root, { company: { name: 'Deck' }, products: [{ name: '地板', name_en: 'WPC Deck' }] }, pid)
  const a = saveKeywords(root, pid, {
    dimensions,
    search_queries: Array.from({ length: 8 }, (_, i) => ({ ...word, query: word.query + i })),
  })
  const plan = createPlan(a, 'R3', 7, [])
  const { id } = createExplorationRun(root, pid, ['R3'], plan)
  const journal = new QueryJournal(root, pid, id, 't', a.search_queries.slice(0, 7), plan)
  function attempt(i: number, count?: number, code?: string) {
    const q = a.search_queries[i]
    const ctx = identity('places-api_places_text_search', 'main' + i + (code ?? ''))
    journal.search(ctx, 'search_begin', { query_id: q.id, query: q.query, language: q.language })
    journal.search(ctx, 'search_finish', { ok: !code, count, code, cached: i === 1 })
    journal.search(ctx, 'search_finish', { ok: !code, count, code, cached: i === 1 })
  }
  const done = (i: number, partial = false) =>
    journal.write(identity('lead-store_exploration_update', 'done' + i), {
      query_progress: { query_id: a.search_queries[i].id, state: partial ? 'partial' : 'complete' },
    })
  function hit(i: number, name: string, raw_score: number) {
    const q = a.search_queries[i]
    const url = 'https://' + name + '.example'
    const lead = appendRawLead(root, pid, 'R3', {
      round: 'R3',
      product_id: pid,
      query_id: q.id,
      run_id: id,
      company: { name, website: url, country: 'DE' },
      source: { url, type: 'manual' },
      contacts: [],
      match_reason: 'match',
      raw_score,
    })
    journal.write(identity('lead-store_lead_append_raw', lead.id), {
      query_id: q.id,
      lead_id: lead.id,
      first_discovery: lead.first_discovery,
    })
    return lead
  }
  attempt(0, 6)
  assert.equal(hit(0, 'a', 10).first_discovery, true)
  hit(0, 'b', 30)
  done(0)
  attempt(1, 0)
  attempt(2, undefined, 'TIMEOUT')
  attempt(2, 4)
  const kept = hit(2, 'a', 90)
  assert.equal(kept.first_discovery, false)
  journal.write(identity('lead-store_lead_append_raw', 'skip'), {
    query_id: 'q_003',
    skipped: true,
    matched_lead_id: 'existing',
    domain: 'c.example',
  })
  done(2)
  attempt(3, 3)
  done(3)
  attempt(4, 5)
  const aux = identity('search-api_search_web', 'extra')
  journal.search(aux, 'search_begin', { query_id: 'q_005', query: 'supplement', purpose: 'supplement' })
  journal.search(aux, 'search_finish', { ok: true, count: 7 })
  done(4, true)
  attempt(5, undefined, 'QUOTA_402')
  journal.close('cancelled')
  markExplorationRunFailed(pid, id, '取消', root)
  saveKeywords(root, pid, { dimensions, search_queries: [{ ...word, query: 'Hamburg' }] })
  const report = reviewRun(root, pid, id)
  assert.equal(report.warning, undefined)
  assert.equal(report.version, a.version_id)
  const rows = report.rows
  assert.equal(rows[0].word?.query, word.query + '0')
  assert.deepEqual(
    rows.map((r) => r.status),
    ['筛选完成', '零候选', '筛选完成', '筛选完成', '部分完成', '失败', '未执行', '未纳入'],
  )
  assert.equal(rows[0].companies.filter((c) => c.kind === 'new' && !c.tier).length, 2)
  assert.equal(rows[2].companies.filter((c) => c.kind === 'repeat').length, 2)
  assert.equal(rows[2].attempts.length, 2)
  assert.equal(rows[1].cached, true)
  assert.equal(rows[4].count, 5)
  assert.equal(rows[6].reason, '任务取消')
  const scored = scoreAndDedupeLeads(root, pid)
  assert.equal(scored.deduped_total, 2)
  const assigned = reviewRun(root, pid, id).rows[0].companies.find((c) => c.id === kept.id)
  assert.equal(assigned?.kind, 'new')
  assert.equal(assigned?.tier, scored.scored.leads.find((l) => l.id === kept.id)?.tier)
  const task = listExploreTasks(pid, { workspaceRoot: root }).tasks.find((r) => r.id === id)!
  assert.equal(task.totalQueries, 7)
  assert.equal(task.sampleQueries[0], word.query + '0')
  fs.appendFileSync(eventPath(root, pid, id), '{"v":')
  assert.equal(reviewRun(root, pid, id).rows[6].status, '待核对')
  assert.throws(() => reviewRun(root, 'other', id))
  const old = createExplorationRun(root, pid, ['R1'])
  assert.match(reviewRun(root, pid, old.id).warning!, /未记录当时/)
})

test('R2 matches exact site scope and language, supplements and ambiguous calls stay separate', () => {
  const words = ['linkedin_company', 'facebook_page'].map((site_id, i) => ({
    ...word,
    id: 'q' + i,
    round: 'R2',
    site_id,
  }))
  const plan = {
    keyword_version_id: 'A',
    planned_query_ids: ['q0', 'q1'],
    excluded_queries: [],
    r2_domains: { linkedin_company: ['linkedin.com/company'], facebook_page: ['facebook.com'] },
  }
  const args = { query: word.query, language: 'de', include_domains: ['facebook.com'] }
  function match(extra: object) {
    const result = identifySearch('search_web', { ...args, ...extra }, words, plan)
    assert.equal(result.event, 'search_begin')
    return result
  }
  assert.equal(match({}).query_id, 'q1')
  assert.equal(match({ query_id: 'q0' }).role, 'unassigned')
  assert.equal(match({ language: 'en' }).role, 'unassigned')
  assert.equal(match({ query_id: 'q1', purpose: 'supplement', include_domains: [] }).role, 'supplement')
  assert.equal(match({ include_domains: ['linkedin.com'] }).role, 'unassigned')
})
