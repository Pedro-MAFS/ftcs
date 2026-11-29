import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import {
  type SuggestionInput,
  type SuggestionReference,
} from '../../../workspace/mcp-servers/lead-store/src/daily-suggestions'
import {
  needsMigration,
  buildMigratedDraft,
} from '../../../workspace/mcp-servers/lead-store/src/email-draft-migrate'
import { reviewDeliveryState } from '../../../workspace/mcp-servers/lead-store/src/outreach-binding'
import { readRelease } from '../site/site-publish'
import type { MessageRow } from '../mailbox/conversations'
import { activeMailAccount, workspacePath } from './files'
import type { DailyDestination, DailyList } from '../../shared/daily-suggestions'

export const suggestionsOutcomeValid = (outcome: string, count: number) =>
  outcome === 'has_items' ? count > 0 : ['nothing_due', 'insufficient_data'].includes(outcome) && count === 0

const targetKinds = {
  reply_to_mail: 'mail_message',
  follow_up_commitment: 'mail_message',
  review_outreach_draft: 'outreach_draft',
  follow_up_lead: 'lead',
  run_web_search: 'explore',
  check_site_release: 'website',
} as const

export class InvalidReference extends Error {
  readonly code = 'INVALID_REFERENCE'
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message)
  }
}

function json(root: string, ...parts: string[]) {
  return JSON.parse(fs.readFileSync(workspacePath(root, ...parts), 'utf8'))
}

function refs(item: SuggestionInput) {
  return item.evidence.map((e) => ('ref' in e ? e.ref : item.target))
}

type MailRef = Extract<SuggestionReference, { kind: 'mail_message' }>
async function findMessages(root: string, wanted: MailRef[], through?: string) {
  const rows = new Map<string, MessageRow>()
  const recentReplies = new Set<string>()
  if (!wanted.length) return { rows, recentReplies }
  const account = activeMailAccount(root)
  if (!account || wanted.some((ref) => ref.account_id !== account))
    throw new InvalidReference('items', '当前托管邮箱已改变')
  const dir = workspacePath(root, 'data/mail/accounts', account, 'messages')
  const ids = new Set(wanted.map((ref) => ref.message_id))
  for (const file of fs
    .readdirSync(dir)
    .filter((name) => /^\d{4}-\d\d\.jsonl$/.test(name))
    .sort()
    .reverse()) {
    const stream = fs.createReadStream(workspacePath(root, path.join(dir, file)), { encoding: 'utf8' })
    const lines = createInterface({ input: stream, crlfDelay: Infinity })
    try {
      // A replacement for the same local message can occur later in the same shard.
      const shard = new Map<string, MessageRow>()
      for await (const line of lines) {
        if (!line.trim()) continue
        const row: MessageRow = JSON.parse(line)
        if (ids.has(row.message_id)) shard.set(row.message_id, row)
        if (through && row.direction === 'outgoing' && row.ingested_at > through) {
          if (row.quoted_message_id) recentReplies.add(row.quoted_message_id)
          for (const id of [row.in_reply_to ?? []].flat()) recentReplies.add(id)
        }
      }
      for (const [id, row] of shard) if (!rows.has(id)) rows.set(id, row)
    } finally {
      lines.close()
      stream.destroy()
    }
    if (rows.size === ids.size) break
  }
  return { rows, recentReplies }
}

function verify(
  root: string,
  ref: SuggestionReference,
  mail: Awaited<ReturnType<typeof findMessages>>,
  action?: SuggestionInput['action'],
) {
  if ('product_id' in ref) {
    const profile = json(root, 'data/products', ref.product_id, 'profile.json')
    if (profile.id !== ref.product_id || ['deleted', 'archived'].includes(profile.status))
      throw new Error('产品已删除、已归档或归属无效')
  }
  switch (ref.kind) {
    case 'mail_message': {
      const row = mail.rows.get(ref.message_id)
      if (
        !row?.conversation_contact_ids.includes(ref.contact_id) ||
        activeMailAccount(root) !== ref.account_id
      )
        throw new Error('该联系人会话中没有这封邮件')
      if (
        action === 'reply_to_mail' &&
        (row.direction !== 'incoming' ||
          mail.recentReplies.has(row.message_id) ||
          mail.recentReplies.has(row.internet_message_id ?? ''))
      )
        throw new Error('来信状态已变化，请重新核实后续往来')
      return
    }
    case 'exploration_run': {
      const r = json(root, 'data/exploration', ref.product_id, 'runs', ref.run_id + '.json')
      if (
        r.id !== ref.run_id ||
        r.product_id !== ref.product_id ||
        (action === 'run_web_search' && !r.rounds?.includes('R1'))
      )
        throw new Error('探索记录或实际执行渠道不匹配')
      return
    }
    case 'explore': {
      if (action !== 'run_web_search') return
      const dir = workspacePath(root, 'data/exploration', ref.product_id, 'runs')
      if (
        fs.existsSync(dir) &&
        fs
          .readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .some((name) => {
            const r = json(root, dir, name)
            return r.status === 'running' && r.rounds?.includes('R1')
          })
      )
        throw new Error('该产品正在运行全网搜索')
      return
    }
    case 'lead':
    case 'outreach_draft': {
      const scored = json(root, 'data/leads', ref.product_id, 'scored.json')
      if (
        !scored.leads?.some(
          (l: { id: string; product_id?: string }) =>
            l.id === ref.lead_id && (!l.product_id || l.product_id === ref.product_id),
        )
      )
        throw new Error('产品中缺少对应线索')
      if (ref.kind === 'lead') return
      const raw = json(
        root,
        'data/emails',
        ref.lead_id,
        ref.recipient_key === 'company' ? '.' : ref.recipient_key,
        'draft.json',
      )
      const draft = needsMigration(raw)
        ? buildMigratedDraft(raw, ref.recipient_key === 'company' ? 'company' : 'person')
        : raw
      if (draft.id !== ref.draft_id || draft.product_id !== ref.product_id || draft.lead_id !== ref.lead_id)
        throw new Error('原草稿已删除、被替换或不属于该线索')
      if (action === 'review_outreach_draft') {
        if (draft.status !== 'pending_review') throw new Error('该草稿已处理')
        if (draft.outreach) {
          const b = draft.outreach
          if (b.account_id !== activeMailAccount(root)) throw new Error('需先核对原账号的投递状态')
          workspacePath(
            root,
            'data/mail/accounts',
            b.account_id,
            'sends',
            b.created_at.slice(0, 7) + '.jsonl',
          )
          if (reviewDeliveryState(root, b) !== 'failed') throw new Error('请先核实已有投递记录')
        }
      }
      return
    }
    case 'website':
    case 'site_commit': {
      workspacePath(root, '.ftcs/site-release.json')
      const release = readRelease(root)
      if (ref.kind === 'website') {
        if (!release.target) throw new Error('未找到站点发布目标')
        return
      }
      const matches = (entry?: { target?: { id: number; branch: string }; commitSha: string }) =>
        entry?.target?.id === ref.repo_id &&
        entry.target.branch === ref.branch &&
        entry.commitSha === ref.commit_sha
      if (
        !matches({ target: release.target, commitSha: release.commitSha ?? '' }) &&
        !release.history?.some(matches)
      )
        throw new Error('未找到对应站点提交')
      if (
        action === 'check_site_release' &&
        (matches(release.lastOnline) ||
          !matches({ target: release.target, commitSha: release.commitSha ?? '' }))
      )
        throw new Error('该提交已上线或已被更新的版本取代')
    }
  }
}

export async function resolveDestination(root: string, item: SuggestionInput): Promise<DailyDestination> {
  if (targetKinds[item.action] !== item.target.kind) throw new Error('建议目标与动作不匹配')
  const target = item.target.kind === 'website'
    ? refs(item).find(ref => ref.kind === 'site_commit')
    : item.target
  if (!target) throw new Error('缺少对应的站点发布记录')
  try {
    const mail = await findMessages(root, target.kind === 'mail_message' ? [target] : [])
    verify(root, target, mail)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const messages = {
        mail_message: '原邮件已不存在', outreach_draft: '原产品、线索或草稿已不存在',
        explore: '原产品已不存在', lead: '原产品或线索已不存在', site_commit: '原发布记录已不存在',
      }
      throw new Error(messages[target.kind])
    }
    throw error
  }
  return target
}

export async function validateSuggestions(
  root: string,
  items: SuggestionInput[],
  history: Iterable<DailyList>,
  through: string,
) {
  const allRefs = items.flatMap((item) => [item.target, ...refs(item)])
  const mail = await findMessages(
    root,
    allRefs.filter((r): r is MailRef => r.kind === 'mail_message'),
    through,
  )
  const unique = new Map<string, SuggestionInput>()
  for (const [index, item] of items.entries()) {
    const base = 'items[' + index + ']'
    if (targetKinds[item.action] !== item.target.kind)
      throw new InvalidReference(base + '.target', '业务动作与页面目标不匹配')
    if (item.action === 'check_site_release' && !refs(item).some((ref) => ref.kind === 'site_commit'))
      throw new InvalidReference(base + '.evidence', '请引用对应的站点提交')
    const check = (ref: SuggestionReference, field: string) => {
      try {
        if ('product_id' in item.target && 'product_id' in ref && ref.product_id !== item.target.product_id)
          throw new Error('证据属于其他产品')
        verify(root, ref, mail, item.action)
      } catch (e) {
        throw new InvalidReference(field, e instanceof Error ? e.message : '业务记录不可用')
      }
    }
    check(item.target, base + '.target')
    for (const [i, evidence] of item.evidence.entries())
      if ('ref' in evidence) check(evidence.ref, base + '.evidence[' + i + ']')
    const key = JSON.stringify([item.action, item.target])
    if (!unique.has(key)) unique.set(key, item)
  }
  if (unique.size)
    for (const list of history) {
      for (const old of list.items) {
        if (old.feedback.state === 'pending') continue
        const item = unique.get(JSON.stringify([old.action, old.target]))
        if (!item) continue
        const oldEvidence = new Set(refs(old).map((ref) => JSON.stringify(ref)))
        if (refs(item).every((ref) => oldEvidence.has(JSON.stringify(ref))))
          throw new InvalidReference('items', '用户已完成或反馈不适用，请核对新事实或移除该项')
      }
    }
  return [...unique.values()]
}
