import { gatewayModelSupportsImage } from '../config/model-vision'
import {
  listModels,
  type GatewayClientError,
  type ListModelsSuccess,
} from './gateway-client'
import { getTokenGatewayBaseUrl } from './gateway-config'
import {
  getOfficialModelsCache,
  readPersistedOfficialModelsCache,
  setOfficialModelsCache,
  writePersistedOfficialModelsCache,
  type OfficialModelOption,
} from './official-models-cache'

const GATEWAY_KEY_ENV = 'FTCS_GATEWAY_API_KEY'
const CHANNEL_MODE_ENV = 'FTCS_CHANNEL_MODE'
const DEFAULT_STARTUP_TIMEOUT_MS = 4000

export function toOfficialOption(source: {
  id: string
  ownedBy?: string
  inputTypes?: string[]
  outputTypes?: string[]
  label?: string
}): OfficialModelOption {
  const rawId = source.id.includes('/') ? source.id.split('/').slice(1).join('/') : source.id
  const providerFromId = source.id.includes('/') ? source.id.split('/')[0] : undefined
  const ownedBy = (source.ownedBy || providerFromId || 'deepseek').trim().toLowerCase()
  const id = source.id.includes('/') ? source.id : `${ownedBy}/${rawId}`
  const inputTypes = source.inputTypes && source.inputTypes.length > 0 ? source.inputTypes : ['txt']
  const outputTypes =
    source.outputTypes && source.outputTypes.length > 0 ? source.outputTypes : ['txt']
  const visionSuffix = gatewayModelSupportsImage(inputTypes) ? ' · 读图' : ''
  return {
    id,
    rawId,
    ownedBy,
    inputTypes,
    outputTypes,
    label: source.label?.trim() || `${rawId}${visionSuffix}`,
  }
}

export type StartupModelsPrimeResult = {
  source: 'skipped' | 'memory' | 'gateway' | 'disk-cache' | 'fallback'
  count: number
  warning?: string
}

/**
 * 冷启动 OpenCode 前预热官方模型元数据（含 inputTypes / outputTypes）：
 * 1. 若内存已有当前网关的 gateway 缓存，直接复用；
 * 2. 否则先从工作区磁盘缓存回填，避免离线时丢失视觉能力声明；
 * 3. 再以有界超时向网关拉取最新 /models，成功则刷新内存与磁盘缓存；
 *    失败则保留已回填的磁盘缓存，不改写用户 .env 中已选模型。
 */
export async function ensureOfficialModelsCacheForStartup(input: {
  workspaceRoot: string
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  timeoutMs?: number
  fetchModels?: typeof listModels
}): Promise<StartupModelsPrimeResult> {
  const env = input.env ?? process.env
  const channelMode = (env[CHANNEL_MODE_ENV] || 'official').trim()
  const apiKey = (env[GATEWAY_KEY_ENV] || '').trim()
  if (channelMode !== 'official' || !apiKey) {
    return { source: 'skipped', count: 0 }
  }

  const baseUrl = getTokenGatewayBaseUrl(env)
  const existing = getOfficialModelsCache()
  if (
    existing &&
    existing.source === 'gateway' &&
    existing.options.length > 0 &&
    (!existing.baseUrl || existing.baseUrl === baseUrl)
  ) {
    return { source: 'memory', count: existing.options.length }
  }

  const persisted = readPersistedOfficialModelsCache(input.workspaceRoot, baseUrl)
  if (persisted && persisted.length > 0) {
    setOfficialModelsCache(persisted, 'gateway', undefined, baseUrl)
  }

  const fetcher = input.fetchModels ?? listModels
  let listed: ListModelsSuccess | GatewayClientError
  try {
    listed = await fetcher({
      apiKey,
      baseUrl,
      timeoutMs: input.timeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
    })
  } catch (err) {
    listed = {
      ok: false,
      code: 'network',
      message: err instanceof Error ? err.message : String(err),
    }
  }

  if (listed.ok) {
    const options = listed.models.map((model) =>
      toOfficialOption({
        id: model.id,
        ownedBy: model.ownedBy,
        inputTypes: model.inputTypes,
        outputTypes: model.outputTypes,
      }),
    )
    setOfficialModelsCache(options, 'gateway', undefined, baseUrl)
    writePersistedOfficialModelsCache(input.workspaceRoot, baseUrl, options)
    return { source: 'gateway', count: options.length }
  }

  if (persisted && persisted.length > 0) {
    return {
      source: 'disk-cache',
      count: persisted.length,
      warning: listed.message,
    }
  }

  return {
    source: 'fallback',
    count: 0,
    warning: listed.message,
  }
}
