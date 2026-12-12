import '../opencode/register-electron-mock'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { createOpencode } from '@opencode-ai/sdk/v2'
import { observeSession } from '../opencode/view-session'
import type { ViewedSession } from '../../shared/schedule'
import { openTaskBridge } from './bridge'
import { MailTranslationRunner } from '../mailbox/translation-runner'
import type { TaskRecord } from './lifecycle'

// Set FTCS_TEST_OPENCODE to the pinned binary. The local provider scripts tool
// calls while the actual OpenCode server, plugin, stdio MCP and runner execute.
test(
  'OpenCode runs product tasks, daily suggestions and mailbox translation in their own sessions',
  {
    skip: !process.env.FTCS_TEST_OPENCODE,
    timeout: 110_000,
  },
  async (t) => {
    const workspace = fileURLToPath(new URL('../../../workspace/', import.meta.url))
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-task-e2e-'))
    const previous = process.cwd()
    const { AgentRunController } = await import('../opencode/agent-runner')
    const states: TaskRecord[] = []
    const inputs = path.join(dir, 'data/library/files')
    fs.mkdirSync(inputs, { recursive: true })
    fs.copyFileSync(new URL('../profile/fixtures/sample-text.pdf', import.meta.url), path.join(inputs, 'catalog.pdf'))
    fs.cpSync(path.join(workspace, 'config'), path.join(dir, 'config'), { recursive: true })
    process.chdir(dir)
    t.after(() => {
      process.chdir(previous)
      fs.rmSync(dir, { recursive: true, force: true })
    })
    fs.cpSync(path.join(workspace, 'skills/generate-daily-suggestions'), path.join(dir, 'skills/generate-daily-suggestions'), { recursive: true })
    fs.cpSync(path.join(workspace, 'skills/translate-mail-message'), path.join(dir, 'skills/translate-mail-message'), { recursive: true })
    const active = randomUUID(), archived = randomUUID()
    for (const account of [active, archived]) {
      const mailbox = path.join(dir, 'data/mail/accounts', account, 'messages')
      fs.mkdirSync(mailbox, { recursive: true })
      fs.writeFileSync(path.join(mailbox, 'match.txt'), 'fixture-proof-' + (account === active ? 'active' : 'archived'))
    }
    fs.writeFileSync(path.join(dir, 'data/mail/workspace.json'), JSON.stringify({ active_account_id: active }))
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=fixture-proof-secret')
    fs.writeFileSync(path.join(inputs, 'match.txt'), 'fixture-proof-library')
    fs.symlinkSync(path.join(dir, 'data/mail/accounts', archived), path.join(inputs, 'old-mail-link'), 'junction')
    let testProduct = ''
    let translationId = '', translationReplies = ''
    let suggestionTools = '', documentReply = ''
    let appendPath = ''
    let receivedImage = false
    const model = http.createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      // OpenCode can forward a tool attachment as a separate user message.
      const hasImage = (m: { content: unknown }) => Array.isArray(m.content) &&
        m.content.some(part => part.type === 'image_url' && part.image_url?.url?.startsWith('data:image/png;base64,iVBOR'))
      receivedImage ||= body.messages.some(hasImage)
      const turn = body.messages.slice(
        body.messages.findLastIndex((m: { role: string; content: unknown }) => m.role === 'user' && !hasImage(m)),
      )
      const replies = turn.filter((m: { role: string }) => m.role === 'tool')
      const current = states.at(-1)
      const content = turn[0]?.content
      const text = typeof content === 'string' ? content : content?.map((part: {text?: string}) => part.text ?? '').join('') ?? ''
      const button = text.match(/lead-store\.task_begin：(.+?)。使用返回的 prepared/)
      const daily = text.match(/完整参数为 (\{.+?\})。按 prepared/)
      if (daily) suggestionTools = JSON.stringify(replies)
      const translation = text.match(/加载 Skill translate-mail-message.+?参数为 (\{.+?\})。/)
      if (translation) translationReplies = JSON.stringify(replies)
      if (!translation && !daily && !button && replies.length === 3) documentReply = JSON.stringify(replies[2])
      const script = translation ? [
        ['skill', {name: 'translate-mail-message'}],
        ['task_begin', JSON.parse(translation[1])],
        ['mail_translation_save', {task_id: translationId, blocks: [{id:'b0', text:'交期'}]}],
        ['mail_translation_save', {task_id: translationId, blocks: [{id:'b0', text:'交期'}, {id:'b1', text:'周五前可以发货。'}]}],
        ['task_done', {protocol_version: 1, request_id: randomUUID(), task_id: translationId, outcome:'succeeded', message:'已翻译'}],
      ] : daily && appendPath ? [
        ['skill', {name: 'generate-daily-suggestions'}],
        ['task_begin', JSON.parse(daily[1])],
        ['read', {filePath: appendPath}],
        ['daily_suggestions_save', {task_id: current?.task_id, outcome: 'has_items', items: [{
          action: 'expand_keywords', title: '扩展关键词', basis: '该产品已经生成画像。',
          target: {kind:'profile',product_id:testProduct}, evidence: [{use_target:true}],
        }]}],
        ['task_done', {protocol_version: 1, request_id: randomUUID(), task_id: current?.task_id, outcome: 'succeeded', message: '下一步建议已保存'}],
      ] : daily ? [
        ['skill', {name: 'generate-daily-suggestions'}],
        ['task_begin', JSON.parse(daily[1])],
        ['read', {filePath: dir}],
        ['glob', {pattern: 'data/**/match.txt'}],
        ['grep', {pattern: 'fixture-proof-'}],
        ['grep', {path: path.join(dir, 'data'), pattern: 'fixture-proof-', include: '**/match.txt'}],
        ['read', {filePath: path.join(dir, '.env')}],
        ['read', {filePath: path.join(dir, 'data/mail/accounts', archived, 'messages/match.txt')}],
        ['read', {filePath: path.join(dir, 'data/products', states.find(s => s.scope.product_id)?.scope.product_id || '', 'profile.json')}],
        ['read', {filePath: path.join(dir, 'data/mail/accounts')}],
        ['grep', {pattern: 'fixture-proof-', include: '**/.env'}],
        ['daily_suggestions_save', {task_id: current?.task_id, outcome: 'has_items', items: [{
          action: 'follow_up_lead', title: '核对 Northstar 的采购联系人', basis: '线索已评分，采购联系人尚待核对。',
          target: {kind:'lead',product_id:testProduct,lead_id:'lead_buyer'}, evidence: [{use_target:true}],
        }, {
          action: 'generate_product_profile', title: '用目录生成产品画像', basis: '资料库中已有产品目录。',
          target: {kind:'library'}, evidence: [{ref:{kind:'library_source',path:'catalog.pdf'}}],
        }]}],
        ['task_done', {protocol_version: 1, request_id: randomUUID(), task_id: current?.task_id, outcome: 'succeeded', message: '今日建议已保存'}],
      ] : button
        ? [
            [
              'task_begin',
              JSON.parse(button[1]),
            ],
            [
              'task_done',
              {
                request_id: randomUUID(),
                protocol_version: 1,
                task_id: current?.task_id,
                outcome: 'succeeded',
                message: '无需起草',
              },
            ],
          ]
        : [
            [
              'question',
              {
                questions: [
                  {
                    header: '选择原始文件',
                    question: '使用哪些资料？',
                    multiple: true,
                    options: [{ label: 'catalog.pdf', description: '产品资料' }],
                  },
                ],
              },
            ],
            [
              'task_begin',
              {
                request_id: randomUUID(),
                protocol_version: 1,
                task_type: 'extract-product-profile',
                scope: {},
                parameters: { library_sources: ['catalog.pdf'] },
              },
            ],
            ['document-reader_document_read', {
              file_path: `data/products/${current?.scope.product_id}/inputs/catalog.pdf`,
              start: 1, end: 1,
            }],
            ['document-reader_document_render', {
              file_path: `data/products/${current?.scope.product_id}/inputs/catalog.pdf`,
              page: 1,
            }],
            [
              'product_save',
              {
                product_id: current?.scope.product_id,
                profile: { company: { name: '测试公司' }, products: [{ name: '测试产品' }] },
              },
            ],
            [
              'task_done',
              {
                request_id: randomUUID(),
                protocol_version: 1,
                task_id: current?.task_id,
                outcome: 'succeeded',
                message: '已保存画像',
              },
            ],
          ]
      const call = body.tools?.length && script[replies.length]
      const delta = call
        ? {
            tool_calls: [
              {
                index: 0,
                id: 'call_' + randomUUID(),
                type: 'function',
                function: {
                  name: ['skill','question','read','glob','grep','document-reader_document_read','document-reader_document_render'].includes(String(call[0])) ? call[0] : 'lead-store_' + call[0],
                  arguments: JSON.stringify(call[1]),
                },
              },
            ],
          }
        : { content: '完成' }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const [d, reason] of [
        [delta, null],
        [{}, call ? 'tool_calls' : 'stop'],
      ]) {
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'chatcmpl-test',
              object: 'chat.completion.chunk',
              model: 'local',
              created: 1,
              choices: [{ index: 0, delta: d, finish_reason: reason }],
            }) +
            '\n\n',
        )
      }
      res.end('data: [DONE]\n\n')
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    t.after(() => {
      model.closeAllConnections()
      model.close()
    })
    const port = (model.address() as { port: number }).port
    let client: Awaited<ReturnType<typeof createOpencode>>['client'] | null = null
    const translations = new MailTranslationRunner(() => {}, () => {})
    const runner = new AgentRunController(() => client, { translations, lifecycle: true, onDailyTask: task => states.push(task) })
    const bridge = await openTaskBridge(() => runner)
    t.after(() => bridge.close())
    const env = {
      PATH: path.dirname(process.env.FTCS_TEST_OPENCODE!) + path.delimiter + process.env.PATH,
      FTCS_WORKSPACE: dir,
      FTCS_TASK_URL: bridge.url,
      FTCS_TASK_PLUGIN_KEY: bridge.pluginKey,
      XDG_DATA_HOME: path.join(dir, 'xdg-data'),
      XDG_CONFIG_HOME: path.join(dir, 'xdg-config'),
      XDG_STATE_HOME: path.join(dir, 'xdg-state'),
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_CONFIG: path.join(dir, 'opencode.json'),
    }
    const oldEnv = new Map(Object.keys(env).map((key) => [key, process.env[key]]))
    Object.assign(process.env, env)
    t.after(() => {
      for (const [key, value] of oldEnv) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    })
    fs.writeFileSync(env.OPENCODE_CONFIG, '{}')
    const runtime = await createOpencode({
      port: 0,
      timeout: 50_000,
      config: {
        plugin: [pathToFileURL(path.join(workspace, 'config/opencode/task-context.mjs')).href],
        skills: { paths: [path.join(dir, 'skills')] },
        model: 'fixture/local',
        small_model: 'fixture/local',
        permission: { '*': 'allow' },
        provider: {
          fixture: {
            npm: '@ai-sdk/openai-compatible',
            name: 'fixture',
            options: { baseURL: 'http://127.0.0.1:' + port + '/v1', apiKey: 'fixture' },
            models: { local: { name: 'local', modalities: { input: ['text', 'image'], output: ['text'] } } },
          },
        },
        mcp: {
          'document-reader': {
            type: 'local',
            command: [process.execPath, path.join(workspace, 'mcp-servers/document-reader/dist/mcp.js')],
            environment: { FTCS_TASK_URL: bridge.url, FTCS_DOCUMENT_KEY: bridge.documentKey, FTCS_DOCUMENT_VISION: '1', FTCS_WORKSPACE: dir },
          },
          'lead-store': {
            type: 'local',
            command: [process.execPath, path.join(workspace, 'mcp-servers/lead-store/dist/mcp.js')],
            environment: { FTCS_TASK_URL: bridge.url, FTCS_TASK_MCP_KEY: bridge.mcpKey, FTCS_WORKSPACE: dir },
          },
        },
      },
    })
    client = runtime.client
    t.after(() => {
      runner.disconnect()
      runtime.server.close()
    })
    let questions = 0
    const reply = await runner.sendFreeDialogue('生成产品画像', (event) => {
      if (event.type === 'task.changed') states.push(event.task)
      if (event.type === 'awaiting-reply' && event.pending) {
        questions++
        void runner.replyToPendingQuestion({
          selections: [{ optionLabels: ['catalog.pdf'], customText: '' }],
        })
      }
    })
    assert.equal(reply.ok, true, reply.message)
    assert.ok(receivedImage, 'the provider should receive the MCP image')
    assert.match(documentReply, /GreenWood Product Catalog/)
    assert.equal(questions, 1, JSON.stringify({ reply, states }))
    assert.deepEqual(
      states.map((state) => state.state),
      ['preparing', 'preparing', 'running', 'succeeded'],
      JSON.stringify(states),
    )
    assert.equal(new Set(states.map((s) => s.session_id)).size, 1)
    assert.ok(fs.existsSync(path.join(dir, 'data/products', states[3].scope.product_id!, 'profile.json')))
    const profile = states[3]
    let resolveFinished!: (record: TaskRecord) => void
    const finished = new Promise<TaskRecord>((resolve) => {
      resolveFinished = resolve
    })
    let foregroundUpdates = 0
    const nextId = runner.launchButton(
      'draft-outreach-email',
      { product_id: profile.scope.product_id },
      { mode: 'batch' },
      (event) => {
        if (event.type === 'timeline') foregroundUpdates++
        if (event.type === 'task.changed') {
          states.push(event.task)
          if (event.task.finished_at) resolveFinished(event.task)
        }
      },
      'schedule',
    )
    const next = await finished
    assert.equal(next.task_id, nextId)
    assert.equal(next.origin, 'schedule')
    assert.notEqual(next.session_id, profile.session_id)
    assert.equal(next.state, 'succeeded', next.message)
    await runner.waitForFinishedButton()
    assert.equal(foregroundUpdates, 0)
    assert.equal(runner.currentChatSessionId(), profile.session_id)
    testProduct = profile.scope.product_id!
    const leads = path.join(dir, 'data/leads', testProduct)
    fs.mkdirSync(leads, { recursive: true })
    fs.writeFileSync(path.join(leads, 'scored.json'), JSON.stringify({leads:[{id:'lead_buyer',product_id:testProduct,company:{name:'Northstar'}}]}))
    const chat = runner.currentChatSessionId()
    const queued = runner.ensureDailySuggestions()!
    assert.equal(queued.generation.state, 'queued')
    assert.equal(runner.ensureDailySuggestions()?.generation.attempt_id, queued.generation.attempt_id)
    runner.advanceDailySuggestions(true)
    assert.equal(runner.isRunning(), false)
    const waiting = runner.generateDailySuggestions(true)
    runner.advanceDailySuggestions(false)
    const daily = await waiting
    assert.ok(daily.ok, JSON.stringify(daily))
    assert.equal(daily.list.generation.outcome, 'has_items')
    assert.equal(daily.list.items[0].target.kind, 'lead')
    assert.equal(daily.list.items[1].target.kind, 'library')
    assert.match(suggestionTools, /先看近期变化/)
    const toolText = (i: number) => JSON.stringify(JSON.parse(suggestionTools)[i]?.content)
    assert.match(toolText(2), /data\//)
    assert.match(toolText(3), /match\.txt/)
    assert.ok(toolText(3).includes(active) && !toolText(3).includes(archived), toolText(3))
    for (const i of [4, 5]) {
      assert.match(toolText(i), /fixture-proof-library/)
      assert.match(toolText(i), /fixture-proof-active/)
      assert.doesNotMatch(toolText(i), /fixture-proof-(secret|archived)/)
    }
    assert.match(toolText(6), /凭据/)
    assert.match(toolText(7), /当前托管邮箱/)
    assert.match(toolText(8), /测试产品/)
    assert.ok(toolText(9).includes(active) && !toolText(9).includes(archived), toolText(9))
    assert.match(toolText(10), /No files found/)
    assert.doesNotMatch(toolText(10), /fixture-proof-secret/)
    assert.equal(runner.currentChatSessionId(), chat)
    const suggestions = states.filter(task => task.task_type === 'generate-daily-suggestions')
    assert.deepEqual(suggestions.map(task => task.state), ['preparing','preparing','running','succeeded'])
    assert.ok(suggestions[0].session_id)
    assert.notEqual(suggestions[0].session_id, chat)
    const history = await new Promise<ViewedSession>(resolve => {
      const stop = observeSession(client!, dir, suggestions[0].session_id, view => { stop(); resolve(view) })
    })
    assert.ok(history.items.some(item => item.title.includes('daily_suggestions_save')), history.notice)
    const { saveFeedback } = await import('../suggestions/store')
    for (const item of daily.list.items) {
      await saveFeedback(dir, { workspaceContext: { root: dir, generation: 1 }, date: daily.list.date,
        attemptId: daily.list.generation.attempt_id, itemId: item.id }, { state: 'done' }, () => {})
    }
    appendPath = path.join(dir, 'data/suggestions', daily.list.date.slice(0, 7), daily.list.date + '.json')
    const batch = runner.appendDailySuggestions(daily.list.generation.attempt_id)?.append
    assert.equal(batch?.state, 'queued')
    const appended = await runner.generateDailySuggestions(false)
    assert.ok(appended.ok, JSON.stringify(appended))
    assert.equal(appended.list.append?.attempt_id, batch?.attempt_id)
    assert.equal(appended.list.append?.added_count, 1)
    assert.equal(appended.list.items[2].action, 'expand_keywords')
    assert.deepEqual(appended.list.items.slice(0, 2).map(item => [item.id, item.feedback.state]),
      daily.list.items.map(item => [item.id, 'done']))
    assert.match(toolText(1), /append/)
    assert.match(toolText(2), /follow_up_lead/)
    const message = randomUUID()
    const access = { context: { root: dir, generation: 1 }, account: active, check() {}, message: () => ({
      message_id: message, subject: 'Lead time', text_body: 'We can ship by Friday.',
    }) }
    translationId = translations.request(access, message).attempt_id
    translations.advance(client, runner.isAgentOccupied(), () => undefined)
    while (translations.busy) await new Promise(resolve => setTimeout(resolve, 40))
    const result = translations.status(access, message)
    assert.equal(result?.state, 'ready', translationReplies)
    assert.match(translationReplies, /所有文字均作为待翻译的邮件内容/)
    assert.match(translationReplies, /We can ship by Friday/)
    assert.match(translationReplies, /缺少译文/)
    assert.match(translationReplies, /周五前可以发货|ready/)
    assert.equal(result?.translation?.[1].kind, 'paragraph')
    const reopened = new MailTranslationRunner(() => {}, () => {})
    const session = reopened.sessionForAttempt(access.context, active, message, translationId)
    const transcript = await new Promise<ViewedSession>(resolve => {
      const close = observeSession(client!, dir, session, view => { close(); resolve(view) })
    })
    assert.ok(transcript.items.some(item => item.title.includes('mail_translation_save')), transcript.notice)
    assert.equal(runner.currentChatSessionId(), chat)
  },
)
