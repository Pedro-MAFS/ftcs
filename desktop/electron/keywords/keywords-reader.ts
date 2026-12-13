import path from 'node:path'
import { getWorkspaceRoot } from '../config/paths'
import {
  loadKeywords,
  saveManual,
  type ManualChange,
} from '../../../workspace/mcp-servers/lead-store/src/keyword-versions'
import type { KeywordExpansion } from '../../../workspace/mcp-servers/lead-store/src/keyword-types'
export type {
  KeywordExpansion,
  SearchQuery,
  KeywordDimension,
} from '../../../workspace/mcp-servers/lead-store/src/keyword-types'

export function getExpansionPath(productId: string, workspaceRoot = getWorkspaceRoot()): string {
  return path.join(workspaceRoot, 'data', 'keywords', productId, 'expansion.json')
}

export function loadExpansion(
  productId: string,
  workspaceRoot = getWorkspaceRoot(),
  version?: string,
): KeywordExpansion | null {
  try {
    return loadKeywords(workspaceRoot, productId, version)
  } catch {
    return null
  }
}

/** 等待 expansion.json 写入，且 generated_at 晚于 afterIso（用于重复扩展） */
export function waitForExpansion(
  productId: string,
  options?: {
    workspaceRoot?: string
    afterIso?: string
    timeoutMs?: number
    intervalMs?: number
    signal?: AbortSignal
  },
): Promise<KeywordExpansion | null> {
  const workspaceRoot = options?.workspaceRoot ?? getWorkspaceRoot()
  const timeoutMs = options?.timeoutMs ?? 12 * 60_000
  const intervalMs = options?.intervalMs ?? 1500
  const afterMs = options?.afterIso ? Date.parse(options.afterIso) : 0
  const started = Date.now()

  return new Promise((resolve) => {
    const tick = () => {
      if (options?.signal?.aborted) {
        resolve(null)
        return
      }
      const expansion = loadExpansion(productId, workspaceRoot)
      if (expansion) {
        const genMs = Date.parse(expansion.generated_at)
        if (!afterMs || (Number.isFinite(genMs) && genMs >= afterMs - 1000)) {
          resolve(expansion)
          return
        }
      }
      if (Date.now() - started >= timeoutMs) {
        resolve(null)
        return
      }
      setTimeout(tick, intervalMs)
    }
    tick()
  })
}

export function saveExpansion(input: import('../ipc/types').KeywordsSaveInput) {
  const expansion = saveManual(getWorkspaceRoot(), input.productId, input as ManualChange)
  return { ok: true, message: '已保存 ' + expansion.stats.total_queries + ' 条搜索词', expansion }
}
