import type {
  SuggestionInput,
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

export function localDay(now = new Date()) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}
