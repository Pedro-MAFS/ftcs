import fs from 'node:fs'
import path from 'node:path'

export type OfficialModelsSource = 'gateway' | 'fallback' | 'none'

export interface OfficialModelOption {
  id: string
  label: string
  rawId: string
  ownedBy?: string
  inputTypes: string[]
  outputTypes: string[]
}

export function findOfficialModelOption(rawId: string): OfficialModelOption | undefined {
  const target = rawId.trim()
  if (!target || !modelsCache) return undefined
  return (
    modelsCache.options.find((option) => option.rawId === target) ??
    modelsCache.options.find((option) => option.id === target)
  )
}

export interface ModelsCache {
  options: OfficialModelOption[]
  source: OfficialModelsSource
  error?: string
  baseUrl?: string
  fetchedAt: number
}

interface PersistedOfficialModelsCache {
  version: 1
  baseUrl: string
  fetchedAt: number
  options: OfficialModelOption[]
}

let modelsCache: ModelsCache | null = null

export function getOfficialModelsCache(): ModelsCache | null {
  return modelsCache
}

export function clearOfficialModelsCache(): void {
  modelsCache = null
}

export function setOfficialModelsCache(
  options: OfficialModelOption[],
  source: OfficialModelsSource,
  error?: string,
  baseUrl?: string,
): void {
  modelsCache = {
    options,
    source,
    error,
    baseUrl: baseUrl ? normalizeGatewayBaseUrl(baseUrl) : undefined,
    fetchedAt: Date.now(),
  }
}

export function getOfficialModelsCachePath(workspaceRoot: string): string {
  return path.join(workspaceRoot, 'data', 'cache', 'official-models.json')
}

function normalizeGatewayBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

function isValidStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0)
}

function isValidOfficialModelOption(value: unknown): value is OfficialModelOption {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === 'string' &&
    item.id.trim().length > 0 &&
    typeof item.rawId === 'string' &&
    item.rawId.trim().length > 0 &&
    typeof item.label === 'string' &&
    item.label.trim().length > 0 &&
    isValidStringArray(item.inputTypes) &&
    isValidStringArray(item.outputTypes) &&
    (item.ownedBy === undefined || typeof item.ownedBy === 'string')
  )
}

export function readPersistedOfficialModelsCache(
  workspaceRoot: string,
  baseUrl: string,
): OfficialModelOption[] | null {
  const filePath = getOfficialModelsCachePath(workspaceRoot)
  if (!fs.existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedOfficialModelsCache>
    if (parsed.version !== 1 || !Array.isArray(parsed.options)) return null
    const expectedBase = normalizeGatewayBaseUrl(baseUrl)
    const cachedBase = typeof parsed.baseUrl === 'string' ? normalizeGatewayBaseUrl(parsed.baseUrl) : ''
    if (expectedBase && cachedBase && expectedBase !== cachedBase) return null
    const options = parsed.options.filter(isValidOfficialModelOption)
    return options.length > 0 ? options : null
  } catch {
    return null
  }
}

export function writePersistedOfficialModelsCache(
  workspaceRoot: string,
  baseUrl: string,
  options: OfficialModelOption[],
): void {
  if (options.length === 0) return
  const filePath = getOfficialModelsCachePath(workspaceRoot)
  const payload: PersistedOfficialModelsCache = {
    version: 1,
    baseUrl: normalizeGatewayBaseUrl(baseUrl),
    fetchedAt: Date.now(),
    options,
  }
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch (err) {
    console.warn('[ftcs:gateway] persist official models cache failed:', err)
  }
}
