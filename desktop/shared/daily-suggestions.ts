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
  append?: DailyList['generation'] & { added_count?: number }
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
export type DailyAppendRef = Omit<DailyItemRef, 'itemId'>

export function latestGeneration(list: DailyList) {
  return list.append ?? list.generation
}

export function canAppendDailySuggestions(list: DailyList) {
  return list.generation.state === 'ready' && list.generation.outcome === 'has_items' &&
    !list.items.some(item => item.feedback.state === 'pending') &&
    list.append?.state !== 'queued' && list.append?.state !== 'running'
}

export type FeedbackChoice = { state: 'done' } | { state: 'not_applicable'; reason?: string }
export type SiteSuggestionDestination = Extract<SuggestionInput['target'], { kind: 'website' | 'website_seo' }> & {
  title: string; basis: string; prompt: string
}
export type DailyDestination = Exclude<SuggestionInput['target'], { kind: 'website' | 'website_seo' }> | SiteSuggestionDestination |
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
