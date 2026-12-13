import '../opencode/register-electron-mock'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { openTaskBridge } from './bridge'
import { saveProfile } from '../../../workspace/mcp-servers/lead-store/src/storage'
import { loadKeywords, saveManual } from '../../../workspace/mcp-servers/lead-store/src/keyword-versions'
import { writeCache } from '../../../workspace/mcp-servers/search-api/src/cache'
import { writeSearchCache } from '../../../workspace/mcp-servers/places-api/src/cache'

const workspace = fileURLToPath(new URL('../../../workspace/', import.meta.url))
const names = ['lead-store', 'search-api', 'places-api']
const binary = (n: string) => path.join(workspace, 'mcp-servers', n, 'dist/mcp.js')
const skip = names.every((n) => fs.existsSync(binary(n)))
  ? false
  : 'Build lead-store, search-api and places-api first'

test(
  'built servers and desktop track first and skipped hits across keyword versions and re-expansion',
  { skip, timeout: 20000 },
  async (t) => {
    const { AgentRunController } = await import('../opencode/agent-runner')
    const { reviewRun } = await import('../exploration/query-review')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-kw-bridge-'))
    const env = { ...process.env }
    t.after(() => {
      for (const key of ['FTCS_WORKSPACE', 'FTCS_TASK_URL', 'FTCS_TASK_PLUGIN_KEY']) {
        if (env[key] === undefined) delete process.env[key]
        else process.env[key] = env[key]
      }
      fs.rmSync(root, { recursive: true, force: true })
    })
    process.env.FTCS_WORKSPACE = root
    fs.cpSync(path.join(workspace, 'config'), path.join(root, 'config'), { recursive: true })
    fs.writeFileSync(path.join(root, '.env'), 'FTCS_CHANNEL_MODE=custom\nGOOGLE_PLACES_API_KEY=fixture\n')
    const { profile } = saveProfile(
      root,
      {
        company: { name: 'Wood', website: 'https://example.org' },
        products: [{ name: 'Deck', name_en: 'Deck', use_cases: ['outdoor'] }],
        target_markets: { regions: ['德国'] },
        buyer_personas: [{ company_types: ['distributor'] }],
      },
      'p',
    )
    fs.writeFileSync(
      path.join(root, 'data/products/p/profile.json'),
      JSON.stringify({ ...profile, status: 'ready' }),
    )
    function deferred() {
      let resolve!: () => void
      const promise = new Promise<void>((finish) => {
        resolve = finish
      })
      return { promise, resolve }
    }
    const ready = deferred()
    const idle = deferred()
    const client = {
      session: { create: async () => ({ data: { id: 's' } }), promptAsync: async () => ready.resolve() },
      event: {
        subscribe: async () => ({
          stream: (async function* () {
            await idle.promise
          })(),
        }),
      },
      v2: {
        session: {
          wait: async () => {
            await idle.promise
            return { response: { status: 204 } }
          },
        },
      },
    } as unknown as OpencodeClient
    const runner = new AgentRunController(() => client, { lifecycle: true })
    const dialogue = runner.sendFreeDialogue('test', () => {})
    const bridge = await openTaskBridge(() => runner)
    process.env.FTCS_TASK_URL = bridge.url
    process.env.FTCS_TASK_PLUGIN_KEY = bridge.pluginKey
    const plugin = await import(pathToFileURL(path.join(root, 'config/opencode/task-context.mjs')).href)
    const hook = (await plugin.TaskContext())['tool.execute.before']
    t.after(async () => {
      idle.resolve()
      await dialogue
      bridge.close()
    })
    await ready.promise
    async function start(name: string) {
      const child = spawn(process.execPath, [binary(name)], {
        cwd: root,
        env: {
          FTCS_WORKSPACE: root,
          FTCS_TASK_URL: bridge.url,
          GOOGLE_PLACES_API_KEY: 'fixture',
          ...(name === 'lead-store'
            ? { FTCS_TASK_MCP_KEY: bridge.mcpKey }
            : { FTCS_SEARCH_KEY: bridge.searchKey }),
        },
      })
      t.after(() => {
        child.kill()
      })
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
      let id = 0
      async function request(method: string, params: unknown) {
        child.stdin.write(JSON.stringify({ id: ++id, jsonrpc: '2.0', method, params }) + '\n')
        const reply = await lines.next()
        assert.ok(reply.value, 'MCP exited: ' + name)
        const msg = JSON.parse(reply.value)
        assert.equal(msg.error, undefined, JSON.stringify(msg.error))
        return msg.result
      }
      await request('initialize', {
        protocolVersion: '2024-11-05',
        clientInfo: { name: 'fixture', version: '1' },
        capabilities: {},
      })
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
      return async (tool: string, args: Record<string, unknown>) => {
        await hook({ sessionID: 's', callID: randomUUID(), tool: name + '_' + tool }, { args })
        const result = await request('tools/call', { name: tool, arguments: args })
        assert.ok(!result.isError, result.content[0].text)
        return JSON.parse(result.content[0].text)
      }
    }
    const store = await start('lead-store')
    const web = await start('search-api')
    const places = await start('places-api')
    const begin = (task_type: string) =>
      store('task_begin', {
        protocol_version: 1,
        request_id: randomUUID(),
        task_type,
        scope: { product_id: 'p' },
        parameters: {},
      })
    const done = (task_id: string, run_id?: string) =>
      store('task_done', {
        protocol_version: 1,
        request_id: randomUUID(),
        task_id,
        message: 'ok',
        outcome: 'succeeded',
        ...(run_id && { result: { run_id } }),
      })
    const expansion = await begin('expand-keywords')
    const query = 'Holzhandel München'
    const word = {
      query,
      language: 'de',
      buyer_type: '经销商',
      market: '德国',
      intent: '寻找场景客户',
      round: 'R3',
      dimension: 'buyer',
      priority: 'high',
    }
    const dimensions = { buyer: [], product: [], geo: [], scenario: [], competitor: [] }
    const saved = await store('keywords_save', {
      product_id: 'p',
      expansion: { dimensions, search_queries: [word] },
    })
    await done(expansion.task_id)
    const discover = await begin('discover-leads-r3')
    const current = loadKeywords(root, 'p')!
    const edited = saveManual(root, 'p', {
      baseVersion: current.version_id!,
      pendingIds: [],
      search_queries: [{ ...current.search_queries[0], query: 'Holzfachhandel München' }],
    })
    const plan = await store('keywords_get', { product_id: 'p' })
    assert.equal(plan.search_queries[0].query, query)
    const { run_id } = await store('exploration_start', { product_id: 'p', rounds: ['R3'] })
    const query_id = 'q_001'
    async function search(textQuery: string) {
      writeSearchCache(root, textQuery, 'de', 'DE', 10, 'custom', [
        { placeId: 'munich', displayName: 'Holz', formattedAddress: 'München', types: ['store'] },
      ])
      await places('places_text_search', { textQuery, query_id, languageCode: 'de', regionCode: 'DE', pageSize: 10 })
    }
    await search(query)
    writeCache(root, 'supplement', 'de', 5, 'tavily', [])
    await web('search_web', {
      query: 'supplement',
      query_id,
      purpose: 'supplement',
      language: 'de',
      num_results: 5,
    })
    const lead = {
      run_id,
      query_id,
      company: { name: 'Holz', website: 'https://holz.example', country: 'DE' },
      source: { url: 'https://holz.example' },
      match_reason: '木材经销商',
      contacts: [],
      companyIntelligence: {
        businessModel: 'distributor',
        productsBrands: 'wood',
        targetMarket: 'Germany',
        supplyChain: 'local',
        industryPosition: 'store',
        collabOpportunity: 'decking',
        icebreak: 'Munich',
      },
    }
    await assert.rejects(
      store('lead_append_raw', { product_id: 'p', round: 'R3', lead: { ...lead, query_id: 'q_999' } }),
      /不在本次探索计划/,
    )
    const receipt = await store('lead_append_raw', { product_id: 'p', round: 'R3', lead })
    assert.equal(receipt.first_discovery, true)
    async function finishRun(task: string, run_id: string, leads_found: number) {
      await store('exploration_update', {
        product_id: 'p', run_id, queries_executed: 1, leads_found,
        query_progress: { query_id, state: 'complete' },
      })
      const result = await store('exploration_finish', { product_id: 'p', run_id, status: 'completed' })
      assert.equal(result.run.leads_found, leads_found)
      await done(task, run_id)
    }
    await finishRun(discover.task_id, run_id, 1)
    const review = reviewRun(root, 'p', run_id)
    assert.equal(review.warning, undefined)
    assert.equal(review.version, saved.version_id)
    assert.equal(review.rows[0].word?.query, query)
    assert.deepEqual(
      review.rows[0].attempts.map((a) => [a.role, a.cached, a.count]),
      [
        ['primary', true, 1],
        ['supplement', true, 0],
      ],
    )
    assert.equal(review.rows[0].status, '筛选完成')
    assert.equal(review.rows[0].companies[0].kind, 'new')
    assert.equal(review.rows[0].companies[0].name, 'Holz')

    const scoring = await begin('score-and-dedupe')
    await store('leads_score_and_dedupe', { product_id: 'p' })
    await done(scoring.task_id)

    // Same query ID in the edited version, same company. Only the journal records this hit.
    const second = await begin('discover-leads-r3')
    const [editedWord] = (await store('keywords_get', { product_id: 'p' })).search_queries
    assert.equal(editedWord.id, query_id)
    const next = await store('exploration_start', { product_id: 'p', rounds: ['R3'] })
    await search(editedWord.query)
    const skip = await store('lead_append_raw', {
      product_id: 'p', round: 'R3', lead: { ...lead, run_id: next.run_id },
    })
    assert.equal(skip.skipped, true)
    assert.equal(skip.matched_lead_id, receipt.lead_id)
    await finishRun(second.task_id, next.run_id, 0)

    const reexpand = await begin('expand-keywords')
    const nextWord = { ...word, query: 'Terrassenbau München', buyer_type: '施工商' }
    const updated = await store('keywords_save', {
      product_id: 'p', expansion: { dimensions, search_queries: [nextWord] },
    })
    await done(reexpand.task_id)
    assert.equal(updated.retained_manual, 1)
    assert.deepEqual(loadKeywords(root, 'p')!.search_queries.map(q => q.query), [editedWord.query, nextWord.query])
    const original = reviewRun(root, 'p', run_id).rows[0]
    assert.equal(original.word?.query, query)
    assert.equal(original.companies[0].kind, 'new')
    const repeat = reviewRun(root, 'p', next.run_id)
    assert.equal(repeat.version, edited.version_id)
    assert.equal(repeat.rows[0].word?.query, 'Holzfachhandel München')
    assert.deepEqual(repeat.rows[0].companies.map(c => [c.action, c.kind, c.id]), [
      ['skipped', 'repeat', receipt.lead_id],
    ])
  },
)
