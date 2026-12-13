import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { SuggestionAttempt, claimDay, readList, recoverList, saveFeedback } from './store'
import { periods } from '../search-console/performance'
import { resolveDestination } from './validation'
import { localDay } from '../../shared/daily-suggestions'
import { checkSuggestionRead } from './files'
import { DailySuggestionRunner } from './runner'
import { TaskLifecycle, type Begin, type TaskRecord } from '../tasks/lifecycle'
import type { OpencodeClient } from '@opencode-ai/sdk/v2'

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-dw02-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (relative: string, value: unknown) => {
    const dest = path.join(root, relative)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, JSON.stringify(value) + '\n')
  }
  const account = randomUUID(),
    contact = randomUUID(),
    message = randomUUID()
  write('data/mail/workspace.json', { active_account_id: account })
  const folder = 'data/mail/accounts/' + account + '/messages/'
  const row = {
    message_id: message,
    direction: 'incoming',
    conversation_contact_ids: [contact],
    ingested_at: new Date().toISOString(),
  }
  write(folder + '2026-10.jsonl', row)
  const item = {
    action: 'reply_to_mail',
    title: '回复交期',
    basis: '客户询问交期',
    evidence: [{ use_target: true }],
    target: { kind: 'mail_message', account_id: account, contact_id: contact, message_id: message },
  }
  return { root, write, item, folder, account, row }
}

test('save checks references, preserves feedback on retry, and advances only a successful window', async (t) => {
  const { root, write, item, account } = fixture(t)
  const attempt = new SuggestionAttempt(root, '2026-11-28')
  const ctx = attempt.begin()
  assert.equal(ctx.coverage_from, null)
  const task_id = randomUUID()
  const submit = (items: unknown[]) => attempt.submit({ task_id, outcome: 'has_items', items }, () => {})
  await assert.rejects(submit([{ ...item, target: { ...item.target, contact_id: randomUUID() } }]), /会话/)
  assert.equal(attempt.current().generation.state, 'running')
  assert.equal((await submit([item, item])).item_count, 1)
  const list = attempt.current()
  list.items[0].feedback = { state: 'not_applicable', reason: '明天再提醒' }
  write('data/suggestions/2026-11/2026-11-28.json', list)
  assert.equal((await submit([])).already_saved, true)
  assert.deepEqual(attempt.finish('cancelled', '迟到取消'), list)
  const next = new SuggestionAttempt(root, '2026-11-29')
  assert.equal(next.begin().coverage_from, ctx.coverage_through)
  write('data/mail/workspace.json', { active_account_id: randomUUID() })
  await assert.rejects(
    next.submit({ task_id, outcome: 'has_items', items: [item] }, () => {}),
    /托管邮箱/,
  )
  write('data/mail/workspace.json', { active_account_id: account })
  assert.equal(recoverList(root, next.day)?.generation.state, 'failed')
  const retry = new SuggestionAttempt(root, next.day)
  assert.equal(retry.begin().coverage_from, ctx.coverage_through)
  await assert.rejects(
    next.submit({ task_id, outcome: 'nothing_due', items: [] }, () => {}),
    /替换/,
  )
  assert.equal((await retry.submit({ task_id, outcome: 'has_items', items: [item] }, () => {})).item_count, 1)
  assert.equal(readList(root, retry.day)?.items[0].feedback.state, 'pending')
  assert.equal(readList(root, attempt.day)?.items[0].feedback.reason, '明天再提醒')
  const completed = retry.current()
  completed.items[0].feedback = { state: 'done' }
  write('data/suggestions/2026-11/2026-11-29.json', completed)
  const later = new SuggestionAttempt(root, '2026-11-30')
  later.begin()
  await assert.rejects(later.submit({ task_id, outcome: 'has_items', items: [item] }, () => {}), /已完成/)
})

test('new workspace recommendations can advance from uploading materials to generating a profile', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftcs-daily-onboarding-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const library = { kind: 'library' } as const
  const submit = (attempt: SuggestionAttempt, action: string, evidence: unknown[]) =>
    attempt.submit({ task_id: attempt.id, outcome: 'has_items', items: [
      { action, title: '下一步', basis: '已核对资料库', target: library, evidence },
    ] }, () => {})
  const first = new SuggestionAttempt(root, '2026-12-01')
  first.begin()
  assert.equal((await submit(first, 'upload_product_materials', [{ use_target: true }])).item_count, 1)
  assert.deepEqual(await resolveDestination(root, first.current().items[0]), library)

  const next = new SuggestionAttempt(root, '2026-12-02')
  next.begin()
  const generate = (file: string) => submit(next, 'generate_product_profile', [{ ref: { kind: 'library_source', path: file } }])
  await assert.rejects(submit(next, 'generate_product_profile', [{ use_target: true }]), /引用/)
  await assert.rejects(generate('../products/_example/profile.json'), /相对文件路径/)
  await assert.rejects(generate('目录/产品介绍.pdf'))
  const dir = path.join(root, 'data/library/files/目录')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, '旧报价.XLS'), 'fixture')
  await assert.rejects(generate('目录/旧报价.XLS'), /请选择可用于生成画像/)
  fs.writeFileSync(path.join(dir, '产品介绍.pdf'), 'fixture')
  assert.equal((await generate('目录/产品介绍.pdf')).item_count, 1)
  assert.deepEqual(await resolveDestination(root, next.current().items[0]), library)
})

test('new exploration evidence can justify re-expansion after a completed suggestion without changing keywords', async t => {
  const { root, write } = fixture(t)
  const target = { kind: 'profile', product_id: 'P' }
  write('data/products/P/profile.json', { id: 'P', status: 'ready' })
  const submit = (attempt: SuggestionAttempt, evidence: unknown[]) => attempt.submit({
    task_id: attempt.id, outcome: 'has_items',
    items: [{ action: 'expand_keywords', title: '扩展德国渠道词', basis: '补充施工商方向', target, evidence }],
  }, () => {})
  const first = new SuggestionAttempt(root, '2026-12-05')
  first.begin()
  await submit(first, [{ use_target: true }])
  const list = first.current()
  list.items[0].feedback = { state: 'done' }
  write('data/suggestions/2026-12/2026-12-05.json', list)

  const file = 'data/keywords/P/expansion.json'
  write(file, { product_id: 'P', version_id: 'A' })
  const evidence = ['R1a', 'R1b'].map(id => {
    write('data/exploration/P/runs/' + id + '.json', {
      id, product_id: 'P', rounds: ['R1'], status: 'completed', keyword_version_id: 'A',
    })
    return { ref: { kind: 'exploration_run', product_id: 'P', run_id: id } }
  })
  const next = new SuggestionAttempt(root, '2026-12-13')
  next.begin()
  await assert.rejects(submit(next, [{ use_target: true }]), /已完成/)
  assert.equal((await submit(next, evidence)).item_count, 1)
  assert.deepEqual(await resolveDestination(root, next.current().items[0]), target)
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')).version_id, 'A')
})

test('only an explicit retry replaces a saved insufficient-data result', async t => {
  const { root } = fixture(t)
  const attempt = new SuggestionAttempt(root, localDay())
  attempt.begin()
  await attempt.submit({ task_id: attempt.id, outcome: 'insufficient_data', items: [] }, () => {})
  const runner = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  assert.equal(runner.request(false)?.generation.attempt_id, attempt.id)
  assert.notEqual(runner.request(true)?.generation.attempt_id, attempt.id)
  await runner.stop('测试结束')
})

test('append preserves feedback and item IDs, deduplicates submissions, and keeps the last successful scan on failure', async t => {
  const { root, item } = fixture(t)
  const day = localDay()
  const submit = (attempt: SuggestionAttempt, items: unknown[]) => attempt.submit({
    task_id: attempt.id, outcome: items.length ? 'has_items' : 'nothing_due', items,
  }, () => {})
  const first = new SuggestionAttempt(root, day)
  first.begin()
  const upload = { ...item, action: 'upload_product_materials', target: { kind: 'library' } }
  await submit(first, [upload, item])
  assert.throws(() => new SuggestionAttempt(root, day, 'append'), /先处理/)
  const ref = { date: day, attemptId: first.id, workspaceContext: { root, generation: 1 } }
  const [a, b] = first.current().items
  await saveFeedback(root, { ...ref, itemId: a.id }, { state: 'done' }, () => {})
  await saveFeedback(root, { ...ref, itemId: b.id }, { state: 'not_applicable', reason: '已电话回复' }, () => {})
  const original = first.current()
  const next = new SuggestionAttempt(root, day, 'append')
  const prepared = next.begin()
  assert.equal(prepared.mode, 'append')
  assert.equal(prepared.coverage_from, original.generation.coverage_through)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, prepared.list_path), 'utf8')).items, original.items)
  const nextItem = { ...item, action: 'manage_website', target: { kind: 'website' } }
  const receipt = await submit(next, [upload, item, nextItem, nextItem])
  assert.deepEqual([receipt.added_count, receipt.item_count], [1, 3])
  assert.equal((await submit(next, [])).already_saved, true)
  const updated = readList(root, day)!
  assert.equal(updated.generation.attempt_id, first.id)
  assert.deepEqual(updated.items.slice(0, 2), original.items)
  assert.equal(updated.items[2].feedback.state, 'pending')
  await saveFeedback(root, { ...ref, itemId: updated.items[2].id }, { state: 'done' }, () => {})
  const none = new SuggestionAttempt(root, day, 'append')
  none.begin()
  assert.equal((await submit(none, [upload])).added_count, 0)
  assert.equal(none.current().append?.outcome, 'nothing_due')
  const before = readList(root, day)!
  const interrupted = new SuggestionAttempt(root, day, 'append')
  interrupted.begin()
  const recovered = recoverList(root, day)!
  assert.equal(recovered.append?.state, 'failed')
  assert.deepEqual(recovered.generation, before.generation)
  assert.deepEqual(recovered.items, before.items)
  await assert.rejects(submit(interrupted, []), /已结束/)
  const retry = new SuggestionAttempt(root, day, 'append')
  retry.begin()
  assert.equal((await submit(retry, [])).added_count, 0)
})

test('only a manual request for the displayed, fully processed batch can queue the next batch', async t => {
  const { root, item } = fixture(t)
  const first = new SuggestionAttempt(root, localDay())
  first.begin()
  await first.submit({ task_id: first.id, outcome: 'has_items', items: [item] }, () => {})
  const runner = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  const other = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  assert.equal(runner.request(true, first.id)?.append, undefined)
  await saveFeedback(root, { workspaceContext: { root, generation: 1 }, date: first.day, attemptId: first.id,
    itemId: first.current().items[0].id }, { state: 'done' }, () => {})
  assert.equal(runner.request(false)?.append, undefined)
  const queued = runner.request(true, first.id)!.append!
  assert.equal(queued.state, 'queued')
  assert.equal(other.request(true, first.id)?.append?.attempt_id, queued.attempt_id)
  runner.withdrawAutomatic()
  assert.equal(runner.request(true, first.id)?.append?.attempt_id, queued.attempt_id)
  await runner.stop('取消')
  assert.equal(runner.request(true, first.id)?.append?.state, 'cancelled')
  assert.equal(runner.request(false)?.append?.attempt_id, queued.attempt_id)
  assert.notEqual(other.request(true, queued.attempt_id)?.append?.attempt_id, queued.attempt_id)
  await other.stop('结束')
})

test('manual feedback survives concurrent writes, retries, conflicts and expired actions', async (t) => {
  const { root, item } = fixture(t)
  const day = localDay()
  const attempt = new SuggestionAttempt(root, day)
  attempt.begin()
  await attempt.submit({ task_id: randomUUID(), outcome: 'has_items', items: [
    item, { ...item, action: 'follow_up_commitment' },
  ] }, () => {})
  const list = attempt.current()
  const ref = { date: day, attemptId: attempt.id, itemId: list.items[0].id, workspaceContext: { root, generation: 1 } }
  const second = { ...ref, itemId: list.items[1].id }
  const release = claimDay(root, day)!
  const guard = () => {}
  const saves = Promise.all([
    saveFeedback(root, ref, { state: 'not_applicable', reason: '  同事跟进  ' }, guard),
    saveFeedback(root, second, { state: 'done' }, guard),
  ])
  release()
  await saves
  const saved = readList(root, day)!
  assert.deepEqual(saved.generation, list.generation)
  assert.deepEqual(saved.items.map(i => i.id), list.items.map(i => i.id))
  assert.deepEqual(saved.items.map(i => i.feedback.state), ['not_applicable', 'done'])
  assert.equal(saved.items[0].feedback.reason, '同事跟进')
  assert.ok(saved.items[0].feedback.updated_at)
  assert.equal((await saveFeedback(root, second, { state: 'done' }, guard)).conflict, false)
  assert.equal((await saveFeedback(root, ref, { state: 'done' }, guard)).conflict, true)
  await assert.rejects(saveFeedback(root, { ...ref, attemptId: 'stale' }, { state: 'done' }, guard), /更新/)
  await assert.rejects(saveFeedback(root, { ...ref, date: '2000-01-01' }, { state: 'done' }, guard), /日期/)
  const held = claimDay(root, day)!
  let switched = false
  const waiting = saveFeedback(root, ref, { state: 'done' }, () => { if (switched) throw new Error('工作区已改变') })
  switched = true
  held()
  await assert.rejects(waiting, /工作区/)
  assert.deepEqual(readList(root, day), saved)
})

test('navigation resolves current object identity without reapplying generation eligibility', async (t) => {
  const { root, write, item, account } = fixture(t)
  type Item = Parameters<typeof resolveDestination>[1]
  const resolve = (action: Item['action'], target: Item['target'], evidence: Item['evidence'] = [{ use_target: true }]) =>
    resolveDestination(root, { ...item, action, target, evidence })
  const mail = { ...item.target, kind: 'mail_message' as const }
  for (const action of ['reply_to_mail', 'follow_up_commitment'] as const)
    assert.deepEqual(await resolve(action, mail), mail)
  write('data/mail/workspace.json', { active_account_id: randomUUID() })
  await assert.rejects(resolve('reply_to_mail', mail), /邮箱已改变/)
  write('data/mail/workspace.json', { active_account_id: account })
  write('data/products/P/profile.json', { id: 'P' })
  write('data/exploration/P/runs/R.json', { status: 'running', rounds: ['R1'] })
  write('data/leads/P/scored.json', { leads: [{ id: 'L', product_id: 'P' }] })
  const explore = { kind: 'explore' as const, product_id: 'P' }
  assert.deepEqual(await resolve('run_web_search', explore), explore)
  const lead = { kind: 'lead' as const, product_id: 'P', lead_id: 'L' }
  assert.deepEqual(await resolve('follow_up_lead', lead), lead)
  const draft = { ...lead, kind: 'outreach_draft' as const, recipient_key: 'company', draft_id: 'D' }
  write('data/emails/L/draft.json', { product_id: 'P', lead_id: 'L', id: 'D', status: 'approved', subject: '交期', body: '下周发货' })
  assert.deepEqual(await resolve('review_outreach_draft', draft), draft)
  await assert.rejects(resolve('review_outreach_draft', { ...draft, draft_id: 'old' }), /替换/)
  write('data/products/P/profile.json', { id: 'P', status: 'archived' })
  await assert.rejects(resolve('follow_up_lead', lead), /归档/)
  const commit = { kind: 'site_commit' as const, repo_id: 81, branch: 'main', commit_sha: 'a'.repeat(40) }
  const target = { id: 81, branch: 'main' }
  write('.ftcs/site-release.json', { version: 1, createdRepositories: [], target,
    commitSha: 'b'.repeat(40), history: [{ target, commitSha: commit.commit_sha }] })
  const maintenance = await resolve('manage_website', { kind: 'website' }, [{ use_target: true }, { ref: commit }])
  assert.ok(maintenance.kind === 'website')
  assert.equal(maintenance.title, item.title)
  assert.equal(maintenance.basis, item.basis)
  assert.ok(maintenance.prompt.includes(item.basis))
  assert.deepEqual(await resolve('check_site_release', { kind: 'website' }, [{ ref: commit }]), commit)
  await assert.rejects(resolve('check_site_release', { kind: 'website' }, [{ ref: { ...commit, branch: 'other' } }]), /提交/)
})

test('workspace reads include the root and new directories, limit mailbox and credential access, and reject link targets', (t) => {
  const { root, write, folder, account } = fixture(t)
  write('new-business/inquiry.txt', '询盘')
  write('website/.env.production', 'hidden')
  for (const filePath of [root, '.', 'new-business/inquiry.txt', folder]) checkSuggestionRead(root, 'read', { filePath })
  assert.equal(checkSuggestionRead(root, 'glob', { pattern: 'data/**/*.json' }).accounts?.active, account)
  assert.equal(checkSuggestionRead(root, 'grep', { path: root, pattern: '询盘' }).path, fs.realpathSync.native(root))
  for (const filePath of ['../outside', '.env', 'website/.env.production', 'data/mail/accounts/' + randomUUID() + '/messages']) {
    assert.throws(() => checkSuggestionRead(root, 'read', { filePath }))
    assert.throws(() => checkSuggestionRead(root, 'grep', { path: filePath }))
  }
  assert.throws(() => checkSuggestionRead(root, 'glob', { pattern: '../**' }))
  fs.symlinkSync(path.join(root, 'website'), path.join(root, 'alias'), 'junction')
  checkSuggestionRead(root, 'glob', { path: root, pattern: '**/*' })
  assert.throws(() => checkSuggestionRead(root, 'read', { filePath: 'alias/.env.production' }), /符号链接/)
  write('data/mail/workspace.json', { active_account_id: null })
  assert.throws(() => checkSuggestionRead(root, 'read', { filePath: folder }), /当前托管邮箱/)
  write('data/mail/workspace.json', { active_account_id: 'invalid' })
  checkSuggestionRead(root, 'read', { filePath: root })
  assert.equal(checkSuggestionRead(root, 'grep', {}).accounts?.active, null)
})

test('drafts, R1 exploration and site commits use their actual product, slot, round and release', async (t) => {
  const { root, write } = fixture(t)
  const a = new SuggestionAttempt(root, '2026-11-29')
  a.begin()
  const submit = (action: string, target: object, evidence: object[]) =>
    a.submit(
      {
        task_id: randomUUID(),
        outcome: 'has_items',
        items: [{ action, target, evidence, title: '今天处理', basis: '已核实记录' }],
      },
      () => {},
    )
  write('data/products/P/profile.json', { id: 'P', status: 'ready' })
  write('data/leads/P/scored.json', { leads: [{ id: 'L', product_id: 'P' }] })
  const draft = { id: 'D', lead_id: 'L', product_id: 'P', status: 'approved', subject: 's', body: 'b' }
  write('data/emails/L/company2/draft.json', draft)
  const target = {
    kind: 'outreach_draft',
    product_id: 'P',
    lead_id: 'L',
    recipient_key: 'company2',
    draft_id: 'D',
  }
  await assert.rejects(submit('review_outreach_draft', target, [{ use_target: true }]), /已处理/)
  write('data/exploration/P/runs/R.json', { id: 'R', product_id: 'P', rounds: ['R2'], status: 'completed' })
  await assert.rejects(
    submit('run_web_search', { kind: 'explore', product_id: 'P' }, [
      { ref: { kind: 'exploration_run', product_id: 'P', run_id: 'R' } },
    ]),
    /渠道/,
  )
  const sha = 'b'.repeat(40)
  write('.ftcs/site-release.json', {
    version: 1,
    createdRepositories: [],
    target: { id: 12, branch: 'main' },
    commitSha: sha,
    lastOnline: { target: { id: 12, branch: 'main' }, commitSha: sha },
  })
  await assert.rejects(
    submit('check_site_release', { kind: 'website' }, [
      { ref: { kind: 'site_commit', repo_id: 12, branch: 'main', commit_sha: sha } },
    ]),
    /上线/,
  )
  write('data/emails/L/company2/draft.json', { ...draft, status: 'pending_review' })
  assert.equal((await submit('review_outreach_draft', target, [{ use_target: true }])).item_count, 1)
})

test('a workspace run requires begin, the owner session, and a save before done', async (t) => {
  const { root, item } = fixture(t)
  const records: TaskRecord[] = []
  const runner = new DailySuggestionRunner(() => root, new TaskLifecycle((r) => records.push(r)), undefined, undefined,
    async () => { throw new Error('Google 超时') })
  let unlock!: () => void
  let entered!: (value: Begin) => void
  const started = new Promise<Begin>((ok) => {
    entered = ok
  })
  const wait = new Promise<void>((ok) => {
    unlock = ok
  })
  const client = {
    session: {
      create: async () => ({ data: { id: 'daily' } }),
      prompt: async ({ parts }: { parts: Array<{ text: string }> }) => {
        entered(JSON.parse(parts[0].text.match(/完整参数为 (.+?)。按 prepared/)![1]))
        await wait
        return { data: { info: {} } }
      },
      abort: async () => {
        unlock()
      },
    },
  } as unknown as OpencodeClient
  const job = runner.generate(client, false)
  const request = await started
  assert.equal(runner.generate(client, true), job)
  assert.throws(() => runner.guard('daily', 'edit', {}))
  assert.throws(() => runner.guard('daily', 'read', { filePath: 'data/mail/workspace.json' }))
  const task = await runner.begin('daily', request)
  assert.ok('prepared' in task && task.prepared)
  assert.deepEqual(Object.keys(task.prepared).sort(), ['coverage_from', 'coverage_through', 'date', 'list_path', 'mode', 'timezone'])
  const done = { task_id: task.task_id, outcome: 'succeeded' as const, message: '完成' }
  assert.throws(() => runner.done('daily', done), /先保存/)
  const ctx = {
    sessionID: 'daily',
    callID: 'save',
    taskID: task.task_id,
    tool: 'lead-store_daily_suggestions_save',
  }
  const unsupportedSeo = { action: 'optimize_site_seo', target: { kind: 'website_seo', binding_id: randomUUID(), page_url: 'https://example.com/' },
    evidence: [{ use_target: true }], title: '调整首页', basis: '搜索表现不可用' }
  const input = { task_id: task.task_id, outcome: 'has_items', items: [unsupportedSeo, item] }
  await assert.rejects(runner.save({ ...ctx, sessionID: 'chat' }, input))
  await assert.rejects(runner.save(ctx, { ...input, task_id: randomUUID() }))
  await runner.save(ctx, input)
  const ready = runner.today()!
  assert.deepEqual(ready.items.map(i => i.action), ['reply_to_mail'])
  const ref = { workspaceContext: { root, generation: 1 }, date: ready.date, attemptId: ready.generation.attempt_id, itemId: ready.items[0].id }
  await saveFeedback(root, ref, { state: 'done' }, () => {})
  await runner.save(ctx, input)
  await runner.cancel()
  assert.equal(runner.today()!.items[0].feedback.state, 'done')
  assert.ok((await job).ok)
  assert.equal(records.at(-1)?.state, 'succeeded')
  assert.equal((await runner.generate(null, true)).ok, true)
})

test('a second generator cannot interrupt the live day; a recovered orphan can retry', async (t) => {
  const { root } = fixture(t)
  const day = '2026-11-29'
  const release = claimDay(root, day)!
  const attempt = new SuggestionAttempt(root, day)
  attempt.begin()
  assert.equal(claimDay(root, day), undefined)
  assert.equal(recoverList(root, day)?.generation.state, 'running')
  release()
  assert.equal(recoverList(root, day)?.generation.state, 'failed')
})

test('a reply synchronized while generating invalidates its quoted target; cancellation before save writes no items', async (t) => {
  const { root, item, folder, row, write } = fixture(t)
  const attempt = new SuggestionAttempt(root, '2026-11-29')
  attempt.begin()
  write(folder + '2026-11.jsonl', {
    ...row,
    message_id: randomUUID(),
    direction: 'outgoing',
    ingested_at: '2028-01-01T00:00:00Z',
    quoted_message_id: item.target.message_id,
  })
  const input = { task_id: randomUUID(), outcome: 'has_items', items: [item] }
  await assert.rejects(
    attempt.submit(input, () => {}),
    /后续往来/,
  )
  attempt.finish('cancelled', '用户取消')
  await assert.rejects(
    attempt.submit(input, () => {}),
    /已结束/,
  )
  assert.deepEqual(attempt.current().items, [])
})

test('home, timer and retry share the queued day and retain terminal results', async t => {
  const { root } = fixture(t)
  const runner = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  const id = () => runner.today()?.generation.attempt_id
  const initial = runner.request(false)!
  const attempt = initial.generation.attempt_id
  const wait = runner.generate(null, true)
  assert.equal(runner.busy, false)
  runner.advance(null, false)
  assert.equal(runner.request(false)?.generation.state, 'queued')
  assert.equal(id(), attempt)
  const other = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  assert.equal(other.request(false)?.generation.attempt_id, attempt)
  runner.advance(null, false, () => '智能体启动失败')
  assert.deepEqual(await wait, { ok: false, message: '智能体启动失败' })
  assert.equal(runner.request(false)?.generation.state, 'failed')
  assert.equal(id(), attempt)
  const retry = runner.request(true)
  assert.notEqual(id(), attempt)
  assert.equal(runner.request(true)?.generation.attempt_id, retry?.generation.attempt_id)
  await runner.stop('退出 FTCS')
  assert.equal(runner.request(false)?.generation.state, 'cancelled')
})

test('a waiting day expires at midnight and workspace changes release the original lock', async t => {
  const { root } = fixture(t)
  const second = fixture(t).root
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 29, 23, 59) })
  let active = root
  const runner = new DailySuggestionRunner(() => active, new TaskLifecycle(() => {}))
  const first = runner.request(false)!
  t.mock.timers.tick(120_000)
  runner.advance(null, true)
  assert.equal(readList(root, first.date)?.generation.state, 'cancelled')
  const next = runner.request(false)!
  assert.notEqual(first.date, next.date)
  active = second
  const switched = runner.request(false)!
  assert.notEqual(switched.generation.attempt_id, next.generation.attempt_id)
  assert.equal(readList(root, next.date)?.generation.state, 'cancelled')
  await runner.stop('测试结束')
})

test('changing the schedule withdraws only an automatic request still waiting to start', async t => {
  const { root } = fixture(t)
  const runner = new DailySuggestionRunner(() => root, new TaskLifecycle(() => {}))
  const first = runner.request(false)!
  runner.advance(null, true)
  runner.withdrawAutomatic()
  assert.equal(runner.today(), undefined)
  const second = runner.request(false)!
  assert.notEqual(second.generation.attempt_id, first.generation.attempt_id)
  const manual = runner.generate(null, true)
  runner.withdrawAutomatic()
  assert.equal(runner.today()?.generation.attempt_id, second.generation.attempt_id)
  await runner.stop('取消')
  assert.equal((await manual).ok, false)
})

test('SEO 建议只接受本轮快照内目标页面的证据，旧清单按原始快照打开', async t => {
  const { root, write, item: mailItem } = fixture(t)
  const site = 'https://shop.example/', page = site + 'catalog/'
  const binding = randomUUID(), snapshot = randomUUID()
  const state = { version: 1, revision: 1, account: { id: 'a', sub: 'a' }, setup: { productionUrl: site, property: site },
    binding: { id: binding, productionUrl: site, siteUrl: site, sub: 'a' } }
  write('data/seo/' + binding + '/latest.json', { version: 1, status: 'ready', snapshotId: snapshot })
  write('.ftcs/search-console.json', state)
  write('data/seo/' + binding + '/snapshots/' + snapshot + '.json', { version: 1, id: snapshot, bindingId: binding,
    productionUrl: site, property: site, periods: periods(new Date()), days: [], pages: [{ id: 'p1', key: page, queries: [
      { id: 'p1-q0', key: 'trade catalog', current: { clicks: 1, impressions: 10, ctr: 0.1, position: 3 }, previous: null }] }] })
  const target = { kind: 'website_seo' as const, binding_id: binding, page_url: page }
  const evidence = { kind: 'search_performance' as const, binding_id: binding, snapshot_id: snapshot, row_id: 'p1-q0' }
  const item = { action: 'optimize_site_seo' as const, title: '补充规格', basis: '客户搜索规格', target, evidence: [{ ref: evidence }] }
  const attempt = new SuggestionAttempt(root, localDay())
  attempt.begin()
  const submit = (row: typeof item) => attempt.submit({ task_id: attempt.id, outcome: 'has_items', items: [row] }, () => {})
  await assert.rejects(submit({ ...item, evidence: [{ ref: { ...evidence, snapshot_id: randomUUID() } }] }), /latest.json/)
  await assert.rejects(submit({ ...item, target: { ...target, page_url: site + 'other' } }), /目标页面/)
  await assert.rejects(submit({ ...item, evidence: [] }))
  await submit(item)
  const destination = await resolveDestination(root, attempt.current().items[0])
  assert.ok(destination.kind === 'website_seo' && destination.prompt.includes('trade catalog') && destination.prompt.includes(page))
  assert.throws(() => checkSuggestionRead(root, 'read', { filePath: 'data/seo/' + randomUUID() }))
  assert.deepEqual(checkSuggestionRead(root, 'glob', { path: '.' }).seo, { active: binding, directory: 'data/seo' })
  const indexPath = 'data/seo/' + binding + '/latest.json'
  write(indexPath, { version: 1, status: 'failed', snapshotId: snapshot, error: 'Google 离线' })
  const next = new SuggestionAttempt(root, localDay(new Date(Date.now() + 86400000)))
  next.begin()
  await next.submit({ task_id: next.id, outcome: 'has_items', items: [item, mailItem] }, () => {})
  assert.deepEqual(next.current().items.map(i => i.action), ['reply_to_mail'])
  write('.ftcs/search-console.json', { ...state, reauth: true })
  assert.equal(checkSuggestionRead(root, 'read', { filePath: indexPath }).path, fs.realpathSync(path.join(root, indexPath)))
  assert.throws(() => checkSuggestionRead(root, 'read', { filePath: 'data/seo/' + binding + '/snapshots/' + snapshot + '.json' }))
  await assert.rejects(resolveDestination(root, item), /绑定已变化/)
})
