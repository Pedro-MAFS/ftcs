import { authorizeGoogle, refreshGoogle, type GoogleDesktopClient, type GoogleTokens } from '../auth/google-desktop'
import type { AccountSettings } from './types'

const clientId = '661611135239-v37p7n0dcuvi5tembv0rhqqa6uv50u2l.apps.googleusercontent.com'
const mailScope = 'https://mail.google.com/'
declare const __FTCS_GMAIL_CLIENT_SECRET__: string
export type GmailTokens = GoogleTokens
function gmailClient(): GoogleDesktopClient {
  return { clientId, secret: process.env.FTCS_GMAIL_CLIENT_SECRET ||
    (typeof __FTCS_GMAIL_CLIENT_SECRET__ === 'string' ? __FTCS_GMAIL_CLIENT_SECRET__ : ''),
    label: 'Gmail', scopes: [mailScope], reauthCode: 'GMAIL_REAUTH', configKey: 'FTCS_GMAIL_CLIENT_SECRET' }
}

export function gmailSettings(email: string): AccountSettings {
  return {
    email,
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls', username: email },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls', username: email },
  }
}

export function refreshGmail(tokens: GmailTokens, signal: AbortSignal) {
  return refreshGoogle(gmailClient(), tokens, signal)
}

export async function authorizeGmail(open: (url: string) => Promise<void>, signal: AbortSignal, hint?: string) {
  const { email, tokens } = await authorizeGoogle(gmailClient(), open, signal, hint)
  return { settings: gmailSettings(email), tokens }
}
