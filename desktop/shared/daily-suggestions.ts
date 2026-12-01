import type {
  SuggestionInput,
  SuggestionReference,
  SuggestionsSubmission,
} from '../../workspace/mcp-servers/lead-store/src/daily-suggestions'

type State = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled'
type Feedback = { state: 'pending' | 'done' | 'not_applicable'; updated_at?: string; reason?: string }
export interface DailyList {
  v: 1
  date: string
  timezone: string
  generation: {
    attempt_id: string
    state: State
    requested_at: string
    started_at?: string
    finished_at?: string
    coverage_from?: string | null
    coverage_through?: string
    outcome?: SuggestionsSubmission['outcome']
    note?: string
    error?: string
  }
  items: Array<SuggestionInput & { id: string; feedback: Feedback }>
}

export type SuggestionResult = { ok: true; list: DailyList } | { ok: false; message: string; busy?: boolean }

export type DailyHomeList = DailyList & { workspaceContext: { root: string; generation: number } }
export interface DailyItemRef {
  workspaceContext: DailyHomeList['workspaceContext']
  date: string
  attemptId: string
  itemId: string
}
export type FeedbackChoice = { state: 'done' } | { state: 'not_applicable'; reason?: string }
export type DailyDestination = SuggestionInput['target'] |
  Extract<SuggestionReference, { kind: 'site_commit' }>

export function canRetryDailyGeneration(generation?: DailyList['generation']) {
  return generation?.state === 'failed' || generation?.state === 'cancelled' ||
    (generation?.state === 'ready' && generation.outcome === 'insufficient_data')
}

export function localDay(now = new Date()) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}
