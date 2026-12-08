import { localSearchBinding } from '../search-console/service'
import { periods, readSnapshot, savedPerformance } from '../search-console/performance'
import type { PerformanceReport } from '../../shared/search-performance'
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
import { classifyInputFile } from '../profile/profile-inputs'
import { readRelease } from '../site/site-publish'
import type { MessageRow } from '../mailbox/conversations'
import { activeMailAccount, checkSuggestionRead, workspacePath } from './files'
import type { DailyDestination, DailyList } from '../../shared/daily-suggestions'

export const suggestionsOutcomeValid = (outcome: string, count: number) =>
  outcome === 'has_items' ? count > 0 : ['nothing_due', 'insufficient_data'].includes(outcome) && count === 0

const targetKinds = {
  upload_product_materials: 'library',
  generate_product_profile: 'library',
  complete_product_profile: 'profile',
  expand_keywords: 'profile',
  run_social_search: 'explore',
  run_map_search: 'explore',
  score_leads: 'leads',
  enrich_contacts: 'lead',
  draft_outreach: 'lead',
  connect_mailbox: 'mailbox',
  manage_website: 'website',
  optimize_site_seo: 'website_seo',
  reply_to_mail: 'mail_message',
  follow_up_commitment: 'mail_message',
  review_outreach_draft: 'outreach_draft',
  follow_up_lead: 'lead',
  run_web_search: 'explore',
  check_site_release: 'website',
} as const satisfies Record<SuggestionInput['action'], SuggestionInput['target']['kind']>

const searchRounds: Partial<Record<SuggestionInput['action'], string>> = {
  run_web_search: 'R1', run_social_search: 'R2', run_map_search: 'R3',
}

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

function repeatsEvidence(item: SuggestionInput, previous: SuggestionInput) {
  const oldRefs = new Set(refs(previous).map(ref => JSON.stringify(ref)))
  return refs(item).every(ref => oldRefs.has(JSON.stringify(ref)))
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
  const round = action && searchRounds[action]
  if ('product_id' in ref) {
    const profile = json(root, 'data/products', ref.product_id, 'profile.json')
    if (profile.id !== ref.product_id || ['deleted', 'archived'].includes(profile.status))
      throw new Error('产品已删除、已归档或归属无效')
  }
  switch (ref.kind) {
    case 'library_source': {
      const parts = ref.path.split('/')
      if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00]/.test(part)))
        throw new Error('请引用资料库中的相对文件路径')
      const file = checkSuggestionRead(root, 'read', { filePath: ['data/library/files', ...parts].join('/') }).path
      if (!fs.statSync(file).isFile()) throw new Error('请引用具体资料文件或网站书签')
      if (action === 'generate_product_profile' && ['special', 'unknown'].includes(classifyInputFile(file)))
        throw new Error('请选择可用于生成画像的文件或网站书签')
      return
    }
    case 'mailbox':
      if (action === 'connect_mailbox' && activeMailAccount(root)) throw new Error('工作区已连接邮箱')
      return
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
        (round && !r.rounds?.includes(round))
      )
        throw new Error('探索记录或实际执行渠道不匹配')
      return
    }
    case 'explore': {
      if (!round) return
      const dir = workspacePath(root, 'data/exploration', ref.product_id, 'runs')
      if (
        fs.existsSync(dir) &&
        fs
          .readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .some((name) => {
            const r = json(root, dir, name)
            return r.status === 'running' && r.rounds?.includes(round)
          })
      )
        throw new Error('该产品正在运行对应渠道的探索')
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
      if (ref.kind === 'website' && (!action || action === 'manage_website')) return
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

function seoDestination(root: string, item: SuggestionInput, cache: Map<string, PerformanceReport>) {
  const target = item.target
  const binding = localSearchBinding(root)
  if (target.kind !== 'website_seo' || !binding || binding.id !== target.binding_id)
    throw new Error('站点绑定已变化，请重新生成建议')
  const url = new URL(target.page_url)
  if (url.origin !== new URL(binding.productionUrl).origin || !url.href.startsWith(binding.productionUrl) || url.username || url.password)
    throw new Error('目标页面不属于当前正式站点')
  const evidence = refs(item).filter(ref => ref.kind === 'search_performance')
  if (!evidence.length) throw new Error('请引用目标页面的搜索表现记录')
  const lines = evidence.map(ref => {
    if (binding.id !== ref.binding_id) throw new Error('搜索证据属于其他站点')
    let report = cache.get(ref.snapshot_id)
    if (!report) {
      report = readSnapshot(root, binding, ref.snapshot_id)
      cache.set(ref.snapshot_id, report)
    }
    const page = report.pages.find(row => row.key === target.page_url)
    const row = page?.id === ref.row_id ? page : page?.queries?.find(q => q.id === ref.row_id)
    if (!row) throw new Error('快照中的证据行与目标页面不匹配')
    const metrics = (m: typeof row.current) => m ? m.impressions + ' 次展示、' + m.clicks + ' 次点击、点击率 ' +
      (m.ctr * 100).toFixed(2) + '%、平均排名 ' + m.position.toFixed(1) : '无返回数据'
    return row.key + ' · ' + report.periods.map((period, i) =>
      period.startDate + ' 至 ' + period.endDate + '：' + metrics(i ? row.previous : row.current)).join('；')
  })
  const materials = refs(item).filter(ref => ref.kind === 'library_source' || ref.kind === 'profile').map(ref =>
    ref.kind === 'library_source' ? 'data/library/files/' + ref.path : 'data/products/' + ref.product_id + '/profile.json')
  const prompt = ['请使用 build-website 修改当前工作区的独立站。', '目标页面：' + target.page_url,
    '修改要求：' + item.title, '建议依据：' + item.basis, ...lines, ...materials,
    '请核对业务资料后修改本地源码，保留现有页面路径。发布由我确认。'].join('\n')
  return { ...target, title: item.title, basis: item.basis, prompt }
}

export async function resolveDestination(root: string, item: SuggestionInput): Promise<DailyDestination> {
  if (targetKinds[item.action] !== item.target.kind) throw new Error('建议目标与动作不匹配')
  if (item.target.kind === 'website_seo') return seoDestination(root, item, new Map())
  const target = item.action === 'check_site_release'
    ? refs(item).find((ref): ref is Extract<SuggestionReference, { kind: 'site_commit' }> => ref.kind === 'site_commit')
    : item.target
  if (!target) throw new Error('缺少对应的站点发布记录')
  try {
    const mail = await findMessages(root, target.kind === 'mail_message' ? [target] : [])
    verify(root, target, mail)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const messages = {
        library: '资料库已不可用', mailbox: '邮箱已不可用', website: '站点已不可用',
        profile: '原产品已不存在', leads: '原产品已不存在', mail_message: '原邮件已不存在', outreach_draft: '原产品、线索或草稿已不存在',
        explore: '原产品已不存在', lead: '原产品或线索已不存在', site_commit: '原发布记录已不存在',
      }
      throw new Error(messages[target.kind])
    }
    throw error
  }
  if (target.kind === 'website') {
    const prompt = ['请使用 build-website 检查当前工作区的独立站并实施以下建议。', item.title,
      item.basis, '请先在本地完成修改并预览，发布由我确认。'].join('\n')
    return { ...target, title: item.title, basis: item.basis, prompt }
  }
  return target
}

export async function validateSuggestions(
  root: string,
  items: SuggestionInput[],
  history: Iterable<DailyList>,
  through: string,
  existing: SuggestionInput[] = [],
) {
  const candidates = Array.from(items.entries()).filter(([, item]) => !existing.some(old =>
    old.action === item.action && JSON.stringify(old.target) === JSON.stringify(item.target) && repeatsEvidence(item, old)))
  const unique = new Map<string, SuggestionInput>()
  const snapshots = new Map<string, PerformanceReport>()
  let currentReport: PerformanceReport | undefined
  if (candidates.some(([, item]) => item.action === 'optimize_site_seo')) {
    try {
      const binding = localSearchBinding(root)
      const saved = binding && savedPerformance(root, binding)
      if (saved?.report && ['ready', 'partial'].includes(saved.latest?.status ?? '') &&
          saved.report.periods[0].endDate === periods(new Date(through))[0].endDate) {
        currentReport = saved.report
        snapshots.set(currentReport.id, currentReport)
      }
    } catch { /* unreadable search data must not block other suggestions */ }
  }
  const eligible = candidates.filter(([, item]) => item.action !== 'optimize_site_seo' || currentReport)
  const allRefs = eligible.flatMap(([, item]) => [item.target, ...refs(item)])
  const mail = await findMessages(
    root,
    allRefs.filter((r): r is MailRef => r.kind === 'mail_message'),
    through,
  )
  for (const [index, item] of eligible) {
    const base = 'items[' + index + ']'
    if (targetKinds[item.action] !== item.target.kind)
      throw new InvalidReference(base + '.target', '业务动作与页面目标不匹配')
    if (item.action === 'generate_product_profile' && !refs(item).some(ref => ref.kind === 'library_source'))
      throw new InvalidReference(base + '.evidence', '请引用要生成画像的资料库文件或网站书签')
    if (item.action === 'check_site_release' && !refs(item).some((ref) => ref.kind === 'site_commit'))
      throw new InvalidReference(base + '.evidence', '请引用对应的站点提交')
    const searchRefs = refs(item).filter(ref => ref.kind === 'search_performance')
    if (item.target.kind === 'website_seo' || searchRefs.length) {
      if (item.action !== 'optimize_site_seo' || !currentReport ||
          searchRefs.some(ref => ref.binding_id !== currentReport.bindingId || ref.snapshot_id !== currentReport.id))
        throw new InvalidReference(base + '.evidence', '请重新读取当前站点 latest.json 所指向的快照')
      try { seoDestination(root, item, snapshots) }
      catch (error) { throw new InvalidReference(base + '.evidence', error instanceof Error ? error.message : '搜索表现不可用') }
    }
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
        if (old.feedback.state !== 'done') continue
        const item = unique.get(JSON.stringify([old.action, old.target]))
        if (!item) continue
        if (repeatsEvidence(item, old))
          throw new InvalidReference('items', '用户已完成该事项，请核对新事实或移除该项')
      }
    }
  return { items: [...unique.values()], skippedSeo: candidates.length - eligible.length }
}
