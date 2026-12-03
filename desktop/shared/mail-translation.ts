export interface TranslationText { id: string; text: string }
export interface TranslationCell extends TranslationText { colSpan: number; rowSpan: number }
export type TranslationSection =
  | ({ kind: 'subject' | 'paragraph' | 'item' } & TranslationText)
  | { kind: 'table'; rows: TranslationCell[][] }

export type TranslationState = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled' | 'interrupted'
export interface MailTranslation {
  v: 1
  target_language: 'zh-CN'
  source_hash: string
  attempt_id: string
  session_id?: string
  app_run_id: string
  state: TranslationState
  updated_at: string
  translation?: TranslationSection[]
  translated_at?: string
  error?: string
}
