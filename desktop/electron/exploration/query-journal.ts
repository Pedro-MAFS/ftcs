import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { ToolIdentity } from '../tasks/bridge'
import type { KeywordRow, Attempt } from '../../shared/keyword-review'
import { checkId, type SearchPlan } from '../../../workspace/mcp-servers/lead-store/src/keyword-versions'

type Progress = { query_id: string; state: 'complete' | 'partial'; reason?: string }
export type WriteSummary = {
  lead_id?: string
  query_id?: string
  query_progress?: Progress
  matched_lead_id?: string
  skipped?: boolean
  domain?: string
  first_discovery?: boolean
  dedupe_key?: string
}
type Event =
  | ({ event: 'search_begin'; query_id?: string } & Omit<Attempt, 'at'>)
  | {
      event: 'search_finish'
      ok: boolean
      cached?: boolean
      count?: number
      provider?: string
      code?: string
    }
  | ({ event: 'query_progress' } & Progress)
  | {
      event: 'company_hit'
      action: 'skipped' | 'updated' | 'appended'
      query_id?: string
      lead_id?: string
      dedupe_key?: string
      first?: boolean
    }
  | { event: 'run_closed'; reason: string; incomplete: boolean }
export type Entry = Event & { v: 1; seq: number; call_id: string; at: string }

export function eventPath(root: string, product: string, run: string) {
  return path.join(root, 'data', 'exploration', checkId(product), 'query-events', checkId(run) + '.jsonl')
}

function domains(input: unknown): string[] {
  return Array.isArray(input)
    ? [...new Set(input.map((d) => String(d).trim().toLowerCase().replace(/\/+$/, '')))].sort()
    : []
}
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined)
const token = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) ? v : undefined)

export function identifySearch(
  tool: string,
  args: Record<string, unknown>,
  words: KeywordRow[],
  plan: SearchPlan,
): Event {
  const id = text(args.query_id)
  const query = text(args.query)
  const language = text(args.language)
  const scope = domains(args.include_domains)
  const supplemental =
    args.purpose === 'supplement' ||
    tool === 'place_details' ||
    (words[0]?.round === 'R3' && tool === 'search_web') ||
    (words[0]?.round === 'R2' && !scope.length)
  const parent = words.find((q) => q.id === id)
  if (supplemental && args.purpose !== 'primary') {
    return { event: 'search_begin', tool, role: parent ? 'supplement' : 'unassigned', query_id: parent?.id }
  }
  const matches = words.filter(
    (q) =>
      (!id || q.id === id) &&
      q.query.trim() === query &&
      q.language === language &&
      (q.round === 'R3'
        ? tool === 'places_text_search'
        : tool === 'search_web' &&
          (q.round === 'R1'
            ? !scope.length
            : !!q.site_id &&
              scope.length &&
              JSON.stringify(domains(plan.r2_domains[q.site_id])) === JSON.stringify(scope))),
  )
  const word = matches.length === 1 ? matches[0] : undefined
  return {
    event: 'search_begin',
    tool,
    query_id: word?.id,
    role: word ? 'primary' : 'unassigned',
    query,
    language,
    site_id: word?.site_id,
    include_domains: scope,
    region: text(args.region),
    limit: typeof args.limit === 'number' ? args.limit : undefined,
  }
}

export class QueryJournal {
  private file: string
  private seen = new Set<string>()
  private incomplete = false
  private seq = 0
  constructor(
    root: string,
    product: string,
    run: string,
    readonly task: string,
    private words: KeywordRow[],
    private plan: SearchPlan,
  ) {
    this.file = eventPath(root, product, run)
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, '', { flag: 'wx' })
    } catch {
      this.incomplete = true
    }
  }

  private add(context: ToolIdentity | null, event: Event) {
    const call_id = context
      ? createHash('sha256')
          .update(JSON.stringify([context.sessionID, context.callID]))
          .digest('hex')
      : 'closed'
    const key = event.event + ':' + call_id
    if (this.seen.has(key)) return
    this.seen.add(key)
    const entry: Entry = { v: 1, seq: ++this.seq, at: new Date().toISOString(), call_id, ...event }
    try {
      fs.appendFileSync(this.file, JSON.stringify(entry) + '\n')
    } catch {
      this.incomplete = true
      console.warn('[ftcs] 无法记录探索明细')
    }
  }

  search(context: ToolIdentity, stage: 'search_begin' | 'search_finish', data: Record<string, unknown>) {
    if (context.taskID !== this.task) return
    if (stage === 'search_begin') {
      this.add(
        context,
        identifySearch(context.tool.split('_').slice(1).join('_'), data, this.words, this.plan),
      )
    } else {
      const http = Number(data.http_status)
      const code = http === 402 || http === 429 ? 'QUOTA_' + http : token(data.code)
      this.add(context, {
        event: stage,
        ok: data.ok === true,
        code,
        provider: token(data.provider),
        cached: typeof data.cached === 'boolean' ? data.cached : undefined,
        count: typeof data.count === 'number' && data.count >= 0 ? data.count : undefined,
      })
    }
  }

  write(context: ToolIdentity, summary: WriteSummary) {
    if (context.taskID !== this.task) return
    if (context.tool === 'lead-store_exploration_update' && summary.query_progress) {
      const { query_id, state, reason } = summary.query_progress
      this.add(context, { event: 'query_progress', query_id, state, reason: reason?.slice(0, 300) })
    } else if (
      ['lead-store_lead_append_raw', 'lead-store_lead_set_company_intelligence'].includes(context.tool)
    ) {
      this.add(context, {
        event: 'company_hit',
        query_id: summary.query_id,
        lead_id: summary.matched_lead_id ?? summary.lead_id,
        action: summary.skipped ? 'skipped' : context.tool.endsWith('append_raw') ? 'appended' : 'updated',
        first: summary.first_discovery,
        dedupe_key: summary.dedupe_key ?? summary.domain,
      })
    }
  }

  close(reason: string) {
    this.add(null, { event: 'run_closed', reason, incomplete: this.incomplete })
  }
}
