import type { ComposerAction, ComposerView, QuoteSource, SendResult } from './compose-types'
import type { ReviewSlot, ReviewSend, OutreachResult } from './outreach-types'
export type FolderRole = 'inbox' | 'sent'
export type Mode = 'last_30_days' | 'from_connection'
export interface Endpoint {
  host: string
  port: number
  username: string
  security: 'tls' | 'starttls'
}
export interface AccountSettings {
  email: string
  imap: Endpoint
  smtp: Endpoint
}
export interface Connection extends AccountSettings {
  password: string
  mode: Mode
}
export interface Context {
  root: string
  generation: number
}
export interface Account extends AccountSettings {
  authMethod?: 'google'
  v: 1
  account_id: string
  address_key: string
  first_connected_at: string
  last_connected_at: string
  sync_from: string
  new_mail_notifications?: boolean
  initial_sync_mode: Mode
}
export interface Folder {
  v: 1
  role: FolderRole
  folder_id: string | null
  remote_path: string | null
  binding: 'pending' | 'standard' | 'manual' | 'detected'
  phase: 'pending' | 'backfill' | 'incremental'
  uid_validity: number | null
  last_scanned_uid: number
  initial_upper_uid: number | null
  flags_modseq?: string
  flags_after_uid?: number
  last_synced_at?: string
}
export interface MailTarget {
  context: Context
  account: string
  contact: string
  message: string
}
export interface AccountSummary extends AccountSettings {
  authMethod?: 'google'
  notifications?: boolean
  id: string
}
export interface Snapshot {
  context: Context
  active: string | null
  accounts: AccountSummary[]
  folders: { role: FolderRole; phase: Folder['phase']; path: string | null; error?: string; lastSyncedAt?:string }[]
  candidates: string[]
  imported: number
  contacts: string[]
  running: boolean
}
export type MailAction =
  | { kind: 'connect'; form: Connection }
  | { kind: 'connect-gmail'; mode: Mode; expectedEmail?: string }
  | { kind: 'cancel-gmail' }
  | { kind: 'bind'; path: string }
  | { kind: 'retry' }
  | { kind: 'pin'; account: string; contact: string; pinned: boolean }
  | { kind: 'remark'; account: string; contact: string; remark: string }
  | { kind: 'notifications'; account: string; enabled: boolean }
  | { kind: 'disconnect' }
  | { kind: 'delete'; id: string }
export interface MailContactProfile {
  name?: string
  company?: string
  title?: string
}
export interface Conversation extends MailContactProfile {
  remark?: string
  pinned: boolean
  revision?: number
  id: string
  email: string
  preview: string
  draftPreview?: string
  lastAt?: string
  lastId?: string
  unread: number
  count: number
}
export interface MailAddress {
  email: string
  name?: string
}
export const MAX_CONTACT_REMARK_LENGTH = 120
export interface TimelineCursor {
  at: string
  id: string
}
export interface ReplyTarget {
  id: string
  contact: string
  subject: string
}
export interface MessageView extends TimelineCursor {
  source?: import('./outreach-types').OutreachSource
  unread?: boolean
  outgoing: boolean
  subject: string
  quoteSource?: QuoteSource
  delivery?: SendResult
  body: string
  replyTo?: ReplyTarget
  quote?: string
  html?: { fragment: string; remoteImages: boolean }
  from?: MailAddress
  to: MailAddress[]
  cc: MailAddress[]
  bcc: MailAddress[]
  attachments: { filename: string; size_bytes: number; available: boolean; previewable: boolean }[]
}
export interface TimelinePage {
  messages: MessageView[]
  before: TimelineCursor | null
}
export type AttachmentAction = 'open' | 'save'
export interface MailboxAPI {
  translations(ctx: Context, account: string, ids: string[]): Promise<Record<string, import('../../shared/mail-translation').MailTranslation | null>>
  openTranslationSession(ctx: Context, account: string, id: string, attempt: string, token: string): Promise<void>
  translate(ctx: Context, account: string, id: string, retryAttempt?: string): Promise<import('../../shared/mail-translation').MailTranslation>
  cancelTranslation(ctx: Context, account: string, id: string, attempt: string): Promise<void>
  translationChanged(callback: (ctx: Context, account: string, id: string) => void): () => void
  reviewResult(ctx: Context, account: string, slot: ReviewSlot, request: string): Promise<OutreachResult | undefined>
  sendReview(ctx: Context, account: string, input: ReviewSend): Promise<OutreachResult>
  markRead(ctx: Context, account: string, contact: string, ids: string[]): Promise<void>
  onOpen(callback: (target: MailTarget) => void): () => void
  composer(ctx: Context, account: string, email: string, action: ComposerAction): Promise<ComposerView>
  temporaryDrafts(ctx: Context, account: string): Promise<string[]>
  attachment(ctx: Context, account: string, messageId: string, ordinal: number, action: AttachmentAction): Promise<'opened' | 'saved' | 'canceled'>
  unreadCount(): Promise<number>
  conversations(ctx: Context, account: string): Promise<Conversation[]>
  timeline(ctx: Context, account: string, contact: string, before?: TimelineCursor, aroundId?: string): Promise<TimelinePage>
  snapshot(): Promise<Snapshot>
  act(ctx: Context, action: MailAction): Promise<Snapshot>
  changed(callback: () => void): () => void
}
export function key(email: string) {
  const [local, domain] = email.trim().split('@')
  return local + '@' + (domain ?? '').toLowerCase()
}
export function validate(f: Connection) {
  if (
    !/^\S+@[^@\s]+$/.test(f.email) ||
    f.email.split('@').length !== 2 ||
    !f.password ||
    !['last_30_days', 'from_connection'].includes(f.mode)
  )
    throw new Error('请填写有效邮箱、授权码或邮箱密码，以及同步范围。')
  for (const e of [f.imap, f.smtp]) {
    if (
      !e ||
      !/^[A-Za-z0-9.-]+$/.test(e.host) ||
      !e.username?.trim() ||
      !Number.isInteger(e.port) ||
      e.port < 1 ||
      e.port > 65535 ||
      !['tls', 'starttls'].includes(e.security)
    )
      throw new Error('请检查服务器、端口、登录名及加密方式。')
  }
}
