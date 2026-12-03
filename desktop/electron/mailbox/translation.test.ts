import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import { MailTranslationRunner } from './translation-runner'
import { translationSource, translatedSections } from './translation-source'
import type { Begin } from '../tasks/lifecycle'
import type { TranslationText } from '../../shared/mail-translation'

test('translates full body, keeps cell positions and uses the same verified HTML quote boundary as the reader', () => {
  const long = 'shipment '.repeat(150)
  const mail = { subject: 'Terms', html_body: '<p>' + long + '</p><ul><li>FOB Ningbo</li></ul>' +
    '<table><tr><td colspan="2">USD 12.50/kg</td></tr><tr><td>A</td><td></td></tr></table>' +
    '<div class="gmail_quote"><blockquote>earlier text</blockquote></div>' }
  const { sections, hash } = translationSource(mail)
  assert.deepEqual(sections.map(s => s.kind), ['subject', 'paragraph', 'item', 'table'])
  assert.equal(translationSource({ ...mail, html_body: mail.html_body.replace('earlier text','other quotation') }).hash, hash)
  assert.ok(JSON.stringify(sections).includes(long.trim()))
  const blocks = sections
    .flatMap<TranslationText>(section => section.kind === 'table' ? section.rows.flat() : [section])
    .map(({ id, text }) => ({ id, text }))
  assert.throws(() => translatedSections(sections, blocks.slice(1)), /缺少译文/)
  assert.throws(() => translatedSections(sections, [...blocks, blocks[0]]), /重复/)
  assert.throws(() => translatedSections(sections, blocks.map(b => ({ ...b, text: b.text.replace('USD 12.50/kg','12元') }))), /保留原值/)
  assert.deepEqual(translatedSections(sections, blocks.reverse()), sections)
  const plain = translationSource({ text_body: 'Reply\n\nOn Sunday A wrote:\n> quote' })
  assert.deepEqual(plain.sections, [{kind:'paragraph',id:'b0',text:'Reply'}])
})

function setup(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'ftcs-translation-'))
  t.after(() => fs.rmSync(root, { recursive:true, force:true }))
  const message = randomUUID()
  const source = { subject:'Terms', text_body:'ship tomorrow' }
  const access = { context:{root,generation:1}, account:randomUUID(), check() {}, message: () => source }
  const runner = new MailTranslationRunner(() => {}, () => {})
  return { runner, message, source, access }
}

test('new process recovers interrupted work on demand, isolates accounts and reuses only matching source', t => {
  const { runner, message, access, source } = setup(t)
  const old = runner.request(access, message)
  assert.equal(runner.request(access, message).attempt_id, old.attempt_id)
  assert.equal(runner.status({...access, account:randomUUID()},message), null)
  const reopened = new MailTranslationRunner(() => {}, () => {})
  assert.equal(reopened.status(access,message)?.state, 'interrupted')
  assert.equal(reopened.request(access, message).state, 'interrupted')
  const fresh = reopened.request(access,message,old.attempt_id)
  assert.notEqual(fresh.attempt_id, old.attempt_id)
  reopened.cancel(access,message,old.attempt_id)
  assert.equal(reopened.status(access,message)?.state,'queued')
  reopened.cancel(access,message,fresh.attempt_id)
  assert.equal(reopened.status(access,message)?.state,'cancelled')
  assert.equal(reopened.request(access, message, old.attempt_id).state, 'cancelled')
  const again = reopened.request(access,message,fresh.attempt_id)
  assert.notEqual(again.attempt_id,fresh.attempt_id)
  source.subject = 'Revised price'
  assert.equal(reopened.status(access,message),null)
  assert.notEqual(reopened.request(access,message).source_hash, again.source_hash)
  reopened.stop('切换工作区')
  assert.equal(reopened.status(access,message)?.state,'interrupted')
})

test('cancel invalidates active MCP tickets; save survives late failures and process restarts', async t => {
  const { runner, message, access, source } = setup(t)
  let begin!: Begin
  let end!: () => void
  let notified!: () => void
  let prompt = new Promise<void>(resolve => { notified = resolve })
  let session = randomUUID()
  const client = { session: {
    create: async () => ({data:{id:session}}),
    prompt: async (input: {parts: {text:string}[]}) => {
      begin = JSON.parse(input.parts[0].text.match(/参数为 (.+?)。按 Skill/)![1])
      notified()
      await new Promise<void>(resolve => { end = resolve })
      return {error:'late error'}
    },
    abort: async () => { end() },
  } } as unknown as OpencodeClient
  const start = async (retryAttempt?: string) => {
    const attempt = runner.request(access,message,retryAttempt).attempt_id
    assert.equal(runner.status(access, message)?.session_id, undefined)
    runner.advance(client,true,() => undefined)
    assert.equal(runner.status(access,message)?.state,'queued')
    runner.advance(client,false,() => undefined)
    await prompt
    assert.equal(runner.sessionForAttempt(access.context, access.account, message, attempt), session)
    await runner.begin(session,begin)
    assert.equal(runner.status(access,message)?.state,'running')
    return { sessionID: session, tool:'lead-store_mail_translation_save', callID:'save', taskID:attempt }
  }
  const idle = async () => { while (runner.busy) await new Promise(resolve => setImmediate(resolve)) }
  const first = await start()
  runner.cancel(access,message,first.taskID)
  assert.throws(() => runner.submit(first, {task_id:first.taskID,blocks:[]}), /失效/)
  await idle()
  session = randomUUID()
  prompt = new Promise(resolve => { notified = resolve })
  assert.equal(runner.sessionForAttempt(access.context, access.account, message, first.taskID), first.sessionID)
  const second = await start(first.taskID)
  assert.throws(() => runner.sessionForAttempt(access.context, access.account, message, first.taskID), /已重新翻译/)
  assert.throws(() => runner.sessionForAttempt(access.context, randomUUID(), message, second.taskID), /没有可查看的会话/)
  assert.throws(() => runner.submit(first,{task_id:first.taskID,blocks:[]}), /失效/)
  const args = {task_id:second.taskID,blocks:[{id:'b0',text:'条款'},{id:'b1',text:'明日发货'}]}
  assert.equal(runner.submit(second,args).state,'ready')
  assert.deepEqual(runner.submit(second,args),runner.submit(second,args))
  end()
  await idle()
  const reopened = new MailTranslationRunner(() => {}, () => {})
  assert.equal(reopened.sessionForAttempt(access.context, access.account, message, second.taskID), second.sessionID)
  assert.equal(reopened.request(access,message).attempt_id,second.taskID)
  assert.equal(reopened.status(access,message)?.state,'ready')
  source.text_body = 'ship next week'
  assert.equal(reopened.request(access,message).state,'queued')
})
