import { z } from 'zod'

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_+-][a-zA-Z0-9_.+-]*$/)
const mail = z
  .object({
    kind: z.literal('mail_message'),
    account_id: z.string().uuid(),
    contact_id: z.string().uuid(),
    message_id: z.string().uuid(),
  })
  .strict()
const draft = z
  .object({ kind: z.literal('outreach_draft'), product_id: id, lead_id: id, recipient_key: id, draft_id: id })
  .strict()
const lead = z.object({ kind: z.literal('lead'), product_id: id, lead_id: id }).strict()
const explore = z.object({ kind: z.literal('explore'), product_id: id }).strict()
const site = z.object({ kind: z.literal('website') }).strict()
const run = z.object({ kind: z.literal('exploration_run'), product_id: id, run_id: id }).strict()
const commit = z
  .object({
    kind: z.literal('site_commit'),
    repo_id: z.number().int().positive(),
    branch: z.string().min(1).max(255),
    commit_sha: z.string().regex(/^[0-9a-f]{40}$/i),
  })
  .strict()
const bindingId = z.string().uuid().describe('当前工作区 .ftcs/search-console.json 中的 binding.id')
const seo = z.object({
  kind: z.literal('website_seo'),
  binding_id: bindingId,
  page_url: z.string().url().max(4096).describe('当前搜索表现快照中目标页面的完整 URL，取自 pages[].key'),
}).strict()
const performance = z.object({
  kind: z.literal('search_performance'),
  binding_id: bindingId,
  snapshot_id: z.string().uuid().describe('当前绑定目录 latest.json 的 snapshotId'),
  row_id: id.describe('目标页面的 id，或该页面下某条 queries 记录的 id'),
}).strict()
const library = z.object({ kind: z.literal('library') }).strict()
const profile = z.object({ kind: z.literal('profile'), product_id: id }).strict()
const leads = z.object({ kind: z.literal('leads'), product_id: id }).strict()
const mailbox = z.object({ kind: z.literal('mailbox') }).strict()
const source = z.object({
  kind: z.literal('library_source'),
  path: z.string().min(1).max(1024).describe('文件或网站书签相对于 data/library/files/ 的路径，使用 / 分隔'),
}).strict()
const pages = [mail, draft, lead, explore, site, seo, library, profile, leads, mailbox] as const
const target = z.discriminatedUnion('kind', [...pages])
const ref = z.discriminatedUnion('kind', [...pages, run, commit, source, performance])
export type SuggestionReference = z.infer<typeof ref>
const time = z.string().datetime({ offset: true }).optional()

export const suggestionItem = z
  .object({
    action: z.enum([
      'upload_product_materials',
      'generate_product_profile',
      'complete_product_profile',
      'expand_keywords',
      'run_social_search',
      'run_map_search',
      'score_leads',
      'enrich_contacts',
      'draft_outreach',
      'connect_mailbox',
      'manage_website',
      'optimize_site_seo',
      'reply_to_mail',
      'follow_up_commitment',
      'review_outreach_draft',
      'run_web_search',
      'follow_up_lead',
      'check_site_release',
    ]).describe('建议的业务动作。根据 Google 搜索表现修改页面时使用 optimize_site_seo，target.kind 为 website_seo。'),
    title: z.string().trim().min(1).max(200),
    basis: z.string().trim().min(1).max(1000),
    target,
    evidence: z
      .array(
        z.union([
          z.object({ use_target: z.literal(true), occurred_at: time }).strict(),
          z.object({ ref, occurred_at: time }).strict(),
        ]),
      )
      .min(1)
      .max(24)
      .describe('optimize_site_seo 至少引用一条 ref.kind 为 search_performance 的证据，属于目标页面和同一站点绑定。可另附 profile 或 library_source。'),
  })
  .strict()

export const saveSuggestionsShape = {
  task_id: z.string().uuid(),
  outcome: z.enum(['has_items', 'nothing_due', 'insufficient_data']),
  items: z.array(suggestionItem).max(32),
  note: z.string().trim().min(1).max(500).optional(),
} as const
export const saveSuggestionsInput = z.object(saveSuggestionsShape).strict()
export type SuggestionInput = z.infer<typeof suggestionItem>
export type SuggestionsSubmission = z.infer<typeof saveSuggestionsInput>
