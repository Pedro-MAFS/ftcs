import { app, safeStorage, shell } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { authorizeGoogle, refreshGoogle, type GoogleDesktopClient, type GoogleTokens } from '../auth/google-desktop'
import { atomic } from '../mailbox/storage'
import { SearchGoogleApi } from './google'
import type { SearchState } from '../../shared/search-console'

declare const __FTCS_SEARCH_CONSOLE_CLIENT_ID__: string
declare const __FTCS_SEARCH_CONSOLE_CLIENT_SECRET__: string
const client = (): GoogleDesktopClient => ({
  clientId: process.env.FTCS_SEARCH_CONSOLE_CLIENT_ID || (typeof __FTCS_SEARCH_CONSOLE_CLIENT_ID__ === 'string' ? __FTCS_SEARCH_CONSOLE_CLIENT_ID__ : ''),
  secret: process.env.FTCS_SEARCH_CONSOLE_CLIENT_SECRET || (typeof __FTCS_SEARCH_CONSOLE_CLIENT_SECRET__ === 'string' ? __FTCS_SEARCH_CONSOLE_CLIENT_SECRET__ : ''),
  scopes: ['https://www.googleapis.com/auth/webmasters', 'https://www.googleapis.com/auth/siteverification.verify_only'],
  label: 'Search Console', reauthCode: 'SEARCH_REAUTH', configKey: 'FTCS_SEARCH_CONSOLE_CLIENT_ID / CLIENT_SECRET',
})

type Account = NonNullable<SearchState['account']>
export class SearchCredentials {
  private readonly cached = new Map<string, GoogleTokens>()

  private file(root: string, id: string) {
    const key = createHash('sha256').update(root + '\0' + id).digest('hex')
    return path.join(app.getPath('userData'), 'search-console', key + '.bin')
  }

  authorize(signal: AbortSignal) {
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'))
      throw new Error('系统凭据加密不可用，无法保存 Search Console 授权。')
    return authorizeGoogle(client(), url => shell.openExternal(url), signal)
  }

  save(root: string, account: Account, tokens: GoogleTokens) {
    const file = this.file(root, account.id)
    atomic(file, safeStorage.encryptString(JSON.stringify({ sub: account.sub, refreshToken: tokens.refreshToken })))
    this.cached.set(file, tokens)
  }

  clear(root: string, id: string) {
    const file = this.file(root, id)
    this.cached.delete(file)
    fs.rmSync(file, { force: true })
  }

  async api(root: string, account: Account, signal: AbortSignal) {
    const file = this.file(root, account.id)
    let tokens = this.cached.get(file)
    if (!tokens || tokens.expiresAt <= Date.now() + 60000) {
      let refreshToken: string
      try {
        const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)))
        if (saved.sub !== account.sub || !saved.refreshToken) throw new Error()
        refreshToken = saved.refreshToken
      } catch { throw Object.assign(new Error('本机 Google 授权不可用，请重新连接。'), { code: 'SEARCH_REAUTH' }) }
      tokens = await refreshGoogle(client(), { accessToken: '', expiresAt: 0, refreshToken }, signal)
      signal.throwIfAborted()
      if (!fs.existsSync(file)) throw new Error('Google 连接已断开。')
      if (refreshToken !== tokens.refreshToken) this.save(root, account, tokens)
      else this.cached.set(file, tokens)
    }
    return new SearchGoogleApi(tokens.accessToken, signal)
  }
}
