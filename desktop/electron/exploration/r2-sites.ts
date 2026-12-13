import { isEligibleR2Query } from './r2-query'
import { loadExploreR2Registry, type ExploreR2SiteRecord } from '../../../workspace/mcp-servers/lead-store/src/explore-r2-sites'

// Desktop preferences and keywords_save must use the same registry and enabled overrides.
export * from '../../../workspace/mcp-servers/lead-store/src/explore-r2-sites'

// 站点开关控制下次扩展。探索现有词表时只核对站点登记和可用域名。
export function planR2Search(
  workspaceRoot: string,
  queries: ReadonlyArray<{ round: string; site_id?: string }>,
) {
  const registry = loadExploreR2Registry(workspaceRoot)
  const registered = new Set(registry.filter((site) => site.include_domains.length).map((site) => site.id))
  const eligible = queries.filter((q) => isEligibleR2Query(q) && registered.has(q.site_id ?? ''))
  const used = new Set(eligible.map((q) => q.site_id))
  return { count: eligible.length, sites: registry.filter((site) => used.has(site.id)) }
}

export function formatR2IncludeDomainsForPrompt(sites: ExploreR2SiteRecord[]): string {
  if (!sites.length) {
    return '本次没有可用的 R2 站点。'
  }
  const lines = sites.map(
    (site) => `- ${site.id}（${site.label}）：${site.include_domains.join(', ')}`,
  )
  return `R2 站点对照表（search_web 的 include_domains 必须用下列原串，不要写 site:）：\n${lines.join('\n')}`
}
