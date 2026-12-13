import '../opencode/register-electron-mock'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { ChatReferenceRegistry } from '../opencode/chat-references'
import { documentAccess } from '../opencode/document-access'
import { openTaskBridge } from './bridge'

test('only exact chat selections, library originals and in-scope snapshots are readable', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-document-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const lib = 'data/library/files/'
  const snapshot = 'data/products/one/inputs/test.pdf'
  for (const name of ['outside.pdf', 'other.pdf', lib + 'a.pdf', lib + 'old.XLS', snapshot]) {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, name)
  }
  const registry = new ChatReferenceRegistry()
  const file = path.join(root, 'outside.pdf')
  const ref = registry.addFile(1, root, file, 'local')
  const refs = registry.resolve(1, root, [ref.id])
  assert.ok(documentAccess(root, file, undefined, refs).temporary)
  assert.throws(() => documentAccess(root, file, undefined, []))
  assert.throws(() => documentAccess(root, path.join(root, 'other.pdf'), undefined, refs))
  assert.throws(() => documentAccess(root, 'data/library/files/../../../other.pdf', undefined, []))
  assert.equal(documentAccess(root, lib + 'a.pdf', undefined, []).temporary, false)
  assert.throws(() => documentAccess(root, lib + 'old.XLS', undefined, []), /另存为 \.xlsx/)
  if (process.platform !== 'win32') {
    fs.symlinkSync(file, path.join(root, lib, 'link.pdf'))
    assert.throws(() => documentAccess(root, lib + 'link.pdf', undefined, refs))
  }
  const task = { state: 'running', task_type: 'extract-product-profile', scope: { product_id: 'one' } } as const
  const record = { ...task, task_id: 'task', session_id: 's', origin: 'button' as const, revision: 1, started_at: '', message: '' }
  assert.ok(documentAccess(root, snapshot, record, []))
  for (const name of [file, lib + 'a.pdf', lib + 'old.XLS', snapshot.replace('one', 'other')])
    assert.throws(() => documentAccess(root, name, record, refs))
  assert.throws(() => documentAccess(root, snapshot, { ...record, task_type: 'expand-keywords' }, []))
})

test('document tickets bind the exact file and tool, recheck the original and cannot be replayed', async t => {
  let stamp = 'a'
  const bridge = await openTaskBridge(() => ({
    disconnect() {}, async begin() {}, done() {}, recordWrite() {},
    authorize() { return undefined },
    documentGrant() { return { file: 'a.pdf', temporary: false, stamp } },
  }))
  t.after(() => bridge.close())
  const post = async (route: string, body: object, key = bridge.documentKey) => {
    const response = await fetch(bridge.url + route, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(body) })
    return { status: response.status, data: await response.json() as Record<string, string> }
  }
  const ticket = async () => (await post('/before', {
    sessionID: 's', callID: randomUUID(), tool: 'document-reader_document_read', args: { file_path: 'a.pdf' },
  }, bridge.pluginKey)).data.ticket
  const args = { name: 'document_read', file_path: 'a.pdf' }
  assert.equal((await post('/document_open', { ...args, _ticket: await ticket() }, bridge.mcpKey)).status, 403)
  assert.equal((await post('/document_open', { ...args, _ticket: await ticket(), file_path: 'b.pdf' })).status, 400)
  assert.equal((await post('/document_open', { ...args, _ticket: await ticket(), name: 'document_search' })).status, 400)
  const first = { ...args, _ticket: await ticket() }
  const opened = await post('/document_open', first)
  assert.equal(opened.status, 200)
  assert.equal((await post('/document_open', first)).status, 400)
  stamp = 'b'
  assert.equal((await post('/document_finish', { ...args, _ticket: opened.data.receipt })).status, 400)
})

test('profile task uses originals, requires document evidence for document-only creation and preserves partial sources', async t => {
  const { AgentRunController } = await import('../opencode/agent-runner')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-profile-doc-'))
  const prior = process.env.FTCS_WORKSPACE
  process.env.FTCS_WORKSPACE = root
  const file = 'data/library/files/test.pdf'
  fs.mkdirSync(path.join(root, 'data/products'), { recursive: true })
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), 'test')
  let ready!: () => void, idle!: () => void
  const submitted = new Promise<void>(resolve => { ready = resolve })
  const pending = new Promise<void>(resolve => { idle = resolve })
  const client = {
    session: { create: async () => ({ data: { id: 's' } }), promptAsync: async () => ready() },
    event: { subscribe: async () => ({ stream: (async function* () { await pending })() }) },
    v2: { session: { wait: async () => { await pending; return { response: { status: 204 } } } } },
  } as unknown as OpencodeClient
  const runner = new AgentRunController(() => client, { lifecycle: true })
  const dialogue = runner.sendFreeDialogue('执行', () => {})
  t.after(async () => {
    idle()
    await dialogue
    runner.disconnect()
    if (prior === undefined) delete process.env.FTCS_WORKSPACE
    else process.env.FTCS_WORKSPACE = prior
    fs.rmSync(root, { recursive: true, force: true })
  })
  await submitted
  const read = { sessionID: 's', callID: 'c', tool: 'document-reader_document_read' }
  assert.ok(runner.documentGrant(read, file))
  assert.throws(() => runner.documentGrant({ ...read, sessionID: 'other' }, file))
  const task = await runner.begin('s', {
    protocol_version: 1, request_id: randomUUID(), task_type: 'extract-product-profile',
    scope: { product_id: null }, parameters: { library_sources: ['test.pdf'] },
  })
  const pid = task.scope.product_id!
  const snapshot = 'data/products/' + pid + '/inputs/test.pdf'
  assert.ok('prepared' in task && task.prepared)
  assert.deepEqual(task.prepared.input_files, [snapshot])
  assert.throws(() => runner.documentGrant(read, file))
  const save = { ...read, taskID: task.task_id, tool: 'lead-store_product_save' }
  assert.throws(() => runner.authorize(save, { product_id: pid }), /读到有效/)
  runner.documentRead({ ...read, taskID: task.task_id }, runner.documentGrant(read, snapshot).file)
  assert.equal(runner.authorize(save, { product_id: pid }), task.task_id)
  const profile = path.join(root, 'data/products', pid, 'profile.json')
  fs.writeFileSync(profile, JSON.stringify({ id: pid, products: [{ name: 'SF-3' }] }))
  runner.recordWrite(save, {})
  const done = await runner.done('s', { task_id: task.task_id, outcome: 'partial', message: '部分可读' })
  assert.equal(done.state, 'partial')
  const source = JSON.parse(fs.readFileSync(profile, 'utf8')).source_inputs[0]
  assert.equal(source.path, snapshot)
  assert.match(source.note, /已读取/)
})
