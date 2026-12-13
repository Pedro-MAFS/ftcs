import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import type { Begin } from '../tasks/lifecycle'
import { ImportIndex, type MessageRow } from './conversations'
import { MailTranslationRunner } from './translation-runner'
import { append, newFolder } from './storage'
import { prepareDraftTranslation } from './draft-translation'

const self = 'sales@example.test'
const email = 'alice@example.test'
const other = 'bob@example.test'
const idle = () => {}
const edit = { mode: 'new' as const, text_body: '报价\n\n  第二行  ' }

async function setup(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-draft-translation-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const index = await ImportIndex.load(dir, idle)
  const store = index.composer
  const runner = new MailTranslationRunner(() => assert.fail('不应发送气泡事件'), idle)
  const access = { context: { root: dir, generation: 1 }, account: randomUUID(), check: idle }
  const view = () => store.view(email, self)
  const start = () => store.translate(email, self, view().draft, runner, access, idle)
  return { dir, index, store, runner, view, start }
}

// Only OpenCode's transport is simulated. Exercise the real begin, save, cancellation and draft writes.
async function execute(runner: MailTranslationRunner, taskID: string) {
  const sessionID = randomUUID()
  let receive!: (request: Begin) => void
  const request = new Promise<Begin>(resolve => { receive = resolve })
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const client = { session: {
    create: async () => ({ data: { id: sessionID } }),
    prompt: async (input: { parts: { text: string }[] }) => {
      receive(JSON.parse(input.parts[0].text.match(/参数为 (.+?)。按 Skill/)![1]))
      await pending
      return { data: { info: {} } }
    },
    abort: async () => finish(),
  } } as unknown as OpencodeClient
  runner.advance(client, false, () => undefined)
  const result = await runner.begin(sessionID, await request)
  assert.equal(result.task_id, taskID)
  const ctx = { sessionID, taskID, callID: 'save', tool: 'lead-store_mail_translation_save' }
  return {
    prepared: 'prepared' in result ? result.prepared : undefined,
    submit: (...texts: string[]) => runner.submit(ctx, {
      task_id: taskID, blocks: texts.map((text, n) => ({ id: 'b' + n, text })).reverse(),
    }),
    done: () => {
      runner.done(sessionID, { task_id: taskID, outcome: 'succeeded', message: '已保存' })
      finish()
    },
  }
}

test('语言偏好独立于草稿、联系人和账号，临时联系人不会进入最近往来', async t => {
  const { dir, store, view, index } = await setup(t)
  assert.equal(view().translationLanguage, 'en')
  store.setLanguage(email, 'es')
  store.setLanguage(other, 'de')
  assert.throws(() => store.setLanguage(email, 'constructor' as 'en'), /目标语言/)
  assert.deepEqual(index.conversations(newFolder('inbox', 'INBOX')), [])
  const reopened = (await ImportIndex.load(dir, idle)).composer
  assert.equal(reopened.view('alice@EXAMPLE.TEST', self).translationLanguage, 'es')
  assert.equal(reopened.view(other, self).translationLanguage, 'de')
  assert.equal((await setup(t)).view().translationLanguage, 'en')
})

test('排队和执行都锁定当前草稿，取消后立即可写，旧提交失效', async t => {
  const { store, runner, view, start } = await setup(t)
  const draft = store.write(email, self, view().draft, edit).draft
  const queued = start().translation!
  assert.equal(queued.state, 'queued')
  assert.throws(() => store.write(email, self, draft, edit), /翻译中/)
  assert.throws(() => store.setLanguage(email, 'es'), /翻译中/)
  assert.throws(start, /翻译中/)
  store.write(other, self, store.view(other, self).draft, edit)
  store.cancelTranslation(email, draft, queued.attempt_id, runner)
  const next = start().translation!
  assert.throws(() => store.cancelTranslation(email, draft, queued.attempt_id, runner), /失效/)
  const run = await execute(runner, next.attempt_id)
  assert.equal(view().translation?.state, 'running')
  await assert.rejects(store.send(email, self, {
    kind: 'send', request: randomUUID(), version: draft, to: [email], cc: [],
  }, async () => assert.fail('不能发信'), idle, idle), /翻译中/)
  store.cancelTranslation(email, draft, next.attempt_id, runner)
  store.write(email, self, draft, { ...edit, text_body: '新输入' })
  assert.throws(() => run.submit('Quote', 'Line two'), /失效/)
  assert.equal(view().draft.text_body, '新输入')
  assert.equal(view().translation, undefined)
})

test('MCP 按目标语言提交，缺块不写盘，首行主题跟随译文，重启后可恢复', async t => {
  const { dir, store, runner, view, start } = await setup(t)
  store.setLanguage(email, 'es')
  const draft = store.write(email, self, view().draft, edit).draft
  const run = await execute(runner, start().translation!.attempt_id)
  assert.deepEqual(run.prepared, { target_language: 'es', sections: [
    { kind: 'paragraph', id: 'b0', text: '报价' }, { kind: 'paragraph', id: 'b1', text: '第二行' },
  ] })
  assert.throws(() => run.submit('Precio'), /缺少译文/)
  assert.throws(() => run.submit('Precio\nx', 'Dos'), /单行/)
  assert.equal(view().draft.rev, draft.rev)
  run.submit('Precio', 'Dos')
  run.submit('No', 'No')
  run.done()
  assert.equal(view().draft.text_body, 'Precio\n\n  Dos  ')
  assert.equal(view().draft.subject, 'Precio')
  assert.equal(view().draft.rev, draft.rev + 1)
  assert.equal(view().translation, undefined)
  assert.equal(fs.existsSync(path.join(dir, 'sends')), false)
  const writer = (await ImportIndex.load(dir, idle)).composer
  assert.equal(writer.view(email, self).canRestoreOriginal, true)
  assert.throws(() => writer.restoreOriginal(email, self, draft), /版本/)
  const restored = writer.restoreOriginal(email, self, view().draft)
  assert.equal(restored.canRestoreOriginal, false)
  assert.equal(restored.draft.text_body, edit.text_body)
  assert.equal(restored.draft.subject, '报价')
})

test('翻译手填主题、格式和表格，保留图片及附件，纯文本回写，不把备份带入发送记录', async t => {
  const { dir, store, runner, view, start } = await setup(t)
  const image = '<img src="data:image/png;base64,AAAA" />'
  const d = store.write(email, self, view().draft, {
    ...edit, template_applied: true, new_subject_override: '报价单',
    html_body: '<p><strong>你好</strong><br>单价</p><p>' + image + '</p>' +
      '<table><tbody><tr><td><p>商品</p></td><td><p>USD 20</p></td></tr></tbody></table>',
  }).draft
  const file = path.join(dir, 'offer.txt')
  fs.writeFileSync(file, '附件', 'utf8')
  const original = (await store.addFile(email, self, d, file, idle)).draft
  const run = await execute(runner, start().translation!.attempt_id)
  assert.doesNotMatch(JSON.stringify(run.prepared), /image|AAAA|offer\.txt|example.test/)
  run.submit('Offer', '<Hello>', 'Price', 'Item', 'USD 20')
  run.done()
  const current = view().draft
  assert.equal(current.text_body, '<Hello>\nPrice\n[图片]\nItem\tUSD 20')
  assert.equal(current.subject, 'Offer')
  assert.equal(current.template_applied, true)
  assert.deepEqual(current.attachments, original.attachments)
  assert.match(current.html_body!, /<strong>&lt;Hello&gt;<\/strong>/)
  assert.match(current.html_body!, /data:image\/png;base64,AAAA/)
  assert.match(current.html_body!, /<td><p>Item<\/p><\/td>/)
  const removed = store.remove(email, self, current, current.attachments[0].attachment_id)
  assert.equal(removed.canRestoreOriginal, true)
  await store.send(email, self, {
    kind: 'send', request: randomUUID(), version: removed.draft, to: [email], cc: [],
  }, async a => {
    assert.equal('translation_original' in a.snapshot, false)
    return { state: 'accepted' }
  }, idle, idle)
  assert.equal(view().canRestoreOriginal, false)
  assert.equal(view().draft.rev, 0)
})

test('回复继承主题、引用与收件范围不变，继续输入后不再恢复原文', async t => {
  const { dir, index, store, runner, view, start } = await setup(t)
  const row: MessageRow = {
    message_id: randomUUID(), direction: 'incoming', occurred_at: '2026-12-13', ingested_at: '2026-12-13',
    subject: '询价', text_body: '引用内容', from: { email }, to: [{ email: self }], cc: [{ email: other }],
    references: [], internet_message_id: '<old>', conversation_contact_ids: [index.ensureContact({ email })],
  }
  index.message(row, append(path.join(dir, 'messages', '2026-12.jsonl'), row))
  const original = store.write(email, self, view().draft, {
    ...edit, mode: 'reply_all', quoted_message_id: row.message_id, new_subject_override: '未使用',
  }).draft
  const run = await execute(runner, start().translation!.attempt_id)
  assert.doesNotMatch(JSON.stringify(run.prepared), /询价|引用内容|未使用/)
  run.submit('Quote', 'Second line')
  run.done()
  const d = view().draft
  assert.equal(d.subject, 'Re: 询价')
  assert.equal(d.quoted_message_id, row.message_id)
  assert.deepEqual(d.cc, original.cc)
  assert.deepEqual(d.to, original.to)
  const changed = store.write(email, self, d, { ...d, text_body: 'Edit' })
  assert.equal(changed.canRestoreOriginal, false)
  assert.throws(() => store.restoreOriginal(email, self, changed.draft), /没有可恢复/)
})

test('服务不可用、关停和重启均不丢原稿或残留锁，只有图片的草稿无法翻译', async t => {
  const { dir, store, runner, view, start } = await setup(t)
  const draft = store.write(email, self, view().draft, edit).draft
  start()
  runner.advance(null, false, () => '服务未启动')
  assert.equal(view().translation?.state, 'failed')
  assert.equal(view().translation?.error, '服务未启动')
  start()
  const reopened = (await ImportIndex.load(dir, idle)).composer.view(email, self)
  assert.equal(reopened.translation, undefined)
  assert.equal(reopened.draft.text_body, edit.text_body)
  runner.stop('切换账号')
  assert.equal(view().translation?.state, 'interrupted')
  assert.throws(() => prepareDraftTranslation({ ...draft, html_body: '<p><img src="data:image/png;base64,AAAA"></p>' }), /文字/)
  store.write(email, self, draft, edit)
  assert.equal(view().translation, undefined)
})
