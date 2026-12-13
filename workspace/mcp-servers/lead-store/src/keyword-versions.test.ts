import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createPlan,
  keywordHistory,
  loadKeywords,
  pinKeywords,
  plannedQueries,
  prepareExpansion,
  saveKeywords,
  saveManual,
} from './keyword-versions.js'

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-version-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

const q = {
  query: 'Holzhandel München',
  round: 'R3',
  dimension: 'buyer',
  language: 'de',
  priority: 'high',
  market: '德国',
  buyer_type: '木材经销商',
  intent: '找经营户外木材的渠道商',
} as const
const dimensions = { buyer: ['Holzhandel'], product: [], scenario: [], geo: [], competitor: [] }

test('legacy bytes are preserved, IDs are version-local, stale editors cannot overwrite a new expansion', (t) => {
  const root = fixture(t)
  const file = path.join(root, 'data/keywords/p/expansion.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const original =
    JSON.stringify({ product_id: 'p', search_queries: [{ id: 'q_001', query: 'original', round: 'R3' }] }) +
    '\n'
  fs.writeFileSync(file, original)
  const a = pinKeywords(root, 'p')!
  assert.equal(
    fs.readFileSync(path.join(path.dirname(file), 'history', a.version_id + '.json'), 'utf8'),
    original,
  )
  assert.equal(a.search_queries[0].language, '')
  const plan = createPlan(a, 'R3', 1, [])
  const b = saveManual(root, 'p', {
    baseVersion: a.version_id!,
    search_queries: [{ ...q, id: 'q_001' }],
    pendingIds: [],
  })
  assert.equal(b.search_queries[0].origin, 'manual_edited')
  assert.equal(plannedQueries(root, 'p', plan).rows[0].query, 'original')
  assert.equal(loadKeywords(root, 'p')?.search_queries[0].query, q.query)
  assert.equal(loadKeywords(root, 'other', b.version_id), null)
  assert.throws(() => loadKeywords(root, 'p', '../../other'))
  assert.throws(
    () => saveManual(root, 'p', { baseVersion: a.version_id!, search_queries: [q], pendingIds: [] }),
    /已更新/,
  )
  assert.equal(
    saveManual(root, 'p', { baseVersion: b.version_id!, search_queries: b.search_queries, pendingIds: [] })
      .version_id,
    b.version_id,
  )
  assert.equal(keywordHistory(root, 'p').versions.length, 2)
})

test('manual priority, duplicate, inactive site, pending and deletion survive repeat expansions', (t) => {
  const root = fixture(t)
  const a = saveKeywords(root, 'p', { dimensions, search_queries: [q] })
  const b = saveManual(root, 'p', {
    baseVersion: a.version_id!,
    pendingIds: [],
    search_queries: [
      { ...a.search_queries[0], priority: 'low' },
      { ...q, round: 'R2', site_id: 'linkedin_company' },
    ],
  })
  const { base } = prepareExpansion(root, 'p', 'request')
  const prefs = path.join(root, 'data/prefs')
  fs.mkdirSync(prefs, { recursive: true })
  fs.writeFileSync(
    path.join(prefs, 'explore-r2.json'),
    JSON.stringify({ enabled: { linkedin_company: false } }),
  )
  const input = { dimensions, search_queries: [{ ...q, query: ' HOLZHANDEL  München ' }] }
  assert.throws(() => saveKeywords(root, 'p', input, base), /已更新/)
  assert.equal(loadKeywords(root, 'p')?.version_id, b.version_id)
  const retry = prepareExpansion(root, 'p', 'retry').base
  const c = saveKeywords(root, 'p', input, retry)
  assert.equal(saveKeywords(root, 'p', input, retry).version_id, c.version_id)
  assert.equal(c.stats.total_queries, 1)
  assert.equal(c.search_queries[0].priority, 'low')
  assert.equal(c.review_queries?.[0].origin, 'manual_added')
  assert.equal(createPlan(c, 'R2', 1, []).planned_query_ids.length, 0)
  const d = saveKeywords(root, 'p', { dimensions, search_queries: [] })
  assert.equal(d.review_queries?.length, 1)
  assert.throws(() =>
    saveKeywords(root, 'p', {
      dimensions,
      search_queries: [],
      manual_review: [{ query_id: 'q_001', reason: '冲突' }],
    }),
  )
  assert.equal(loadKeywords(root, 'p')?.version_id, d.version_id)
  const e = saveManual(root, 'p', {
    baseVersion: d.version_id!,
    search_queries: [{ ...q, query: 'Hamburg' }],
    pendingIds: [],
  })
  assert.deepEqual(e.review_queries, [])
  assert.equal(e.search_queries[0].origin, 'manual_added')
  assert.equal(saveKeywords(root, 'p', { dimensions, search_queries: [q] }).search_queries.length, 2)
})

test('profile exclusions move manual words to review and broken snapshots never replace current', (t) => {
  const root = fixture(t)
  const a = saveKeywords(root, 'p', { dimensions, search_queries: [q] })
  const b = saveManual(root, 'p', { baseVersion: a.version_id!, search_queries: [q], pendingIds: [] })
  fs.mkdirSync(path.join(root, 'data/products/p'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'data/products/p/profile.json'),
    JSON.stringify({ target_markets: { excluded_regions: ['德国'] } }),
  )
  const c = saveKeywords(root, 'p', {
    dimensions,
    search_queries: [{ ...q, market: '法国', query: 'Bordeaux', language: 'fr' }],
  })
  assert.match(c.review_queries![0].reason, /市场/)
  assert.equal(c.parent_version_id, b.version_id)
  fs.writeFileSync(path.join(root, 'data/keywords/p/history', c.version_id + '.json'), '{}')
  assert.throws(() => saveKeywords(root, 'p', { dimensions, search_queries: [q] }), /快照/)
  assert.equal(loadKeywords(root, 'p')?.version_id, c.version_id)
})
