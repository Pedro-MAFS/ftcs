export interface SearchProperty {
  siteUrl: string
  permissionLevel: string
}

export interface SearchBinding extends SearchProperty {
  id: string
  productionUrl: string
  sub: string
  confirmedAt: string
}

export interface SearchSetup {
  productionUrl: string
  property: string
  mode: 'existing' | 'new'
  token?: string
  localTag?: 'ready' | 'manual'
  onlineCheckedAt?: string
  onlineTag?: boolean
  verifiedAt?: string
  mapUrl?: string
  submittedAt?: string
  mapCheckedAt?: string
  mapListed?: boolean
  maps?: string[]
}

export interface SearchState {
  version: 1
  revision: number
  account?: { id: string; sub: string; email: string }
  reauth?: boolean
  properties?: SearchProperty[]
  setup?: SearchSetup
  binding?: SearchBinding
  error?: string
}

export interface SearchSnapshot extends SearchState {
  addresses: string[]
  addressNotice?: string
  busy?: string
}

export type SearchAction =
  | { kind: 'performance'; bindingId: string }
  | { kind: 'connect' | 'cancel' | 'disconnect' | 'refresh' | 'check' | 'verify' | 'maps' }
  | { kind: 'bind'; productionUrl: string; property: string }
  | { kind: 'prepare'; productionUrl: string }
  | { kind: 'submit'; url: string }

export function coversProduction(property: string, production: string): boolean {
  try {
    const url = new URL(production)
    if (property.startsWith('sc-domain:')) {
      const domain = property.slice(10).toLowerCase()
      return url.hostname === domain || url.hostname.endsWith('.' + domain)
    }
    const prefix = new URL(property)
    return prefix.origin === url.origin && (prefix.pathname === url.pathname ||
      url.pathname.startsWith(prefix.pathname.replace(/\/$/, '') + '/'))
  } catch { return false }
}

export function readableProperty(property: SearchProperty) {
  return ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(property.permissionLevel)
}
