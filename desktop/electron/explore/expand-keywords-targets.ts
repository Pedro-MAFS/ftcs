import type { ExploreR2SiteDto } from '../exploration/r2-sites'
import { getExploreIntensityLimitsFor, type ExploreIntensity } from './explore-intensity-logic'

const SHORT_LABEL: Record<ExploreIntensity, string> = {
  low: '低',
  medium: '中',
  high: '高',
}

export function exploreIntensityShortLabel(intensity: ExploreIntensity): string {
  return SHORT_LABEL[intensity]
}

export function formatExpandKeywordsTargets(
  intensity: ExploreIntensity,
  sites: ExploreR2SiteDto[],
): string {
  const { keywordTargetR1, keywordTargetPerRound } = getExploreIntensityLimitsFor(intensity)
  const enabled = sites.filter((site) => site.enabled)
  return [
    `探索强度：${exploreIntensityShortLabel(intensity)}`,
    `R1 目标：${keywordTargetR1} 条`,
    enabled.length ? `R2 目标：每个启用站点 ${keywordTargetPerRound} 条` : 'R2：无启用站点',
    ...enabled.map((site) => `- ${site.id}（${site.label}）`),
    `R3 目标：${keywordTargetPerRound} 条`,
  ].join('\n')
}

export function formatExpandKeywordsDoneMessage(
  productId: string,
  total: number,
  intensity: ExploreIntensity,
  r1Target: number,
): string {
  const label = exploreIntensityShortLabel(intensity)
  return `关键词已扩展：${productId} · ${total} 条搜索词 · 按${label}档 R1 目标 ${r1Target}`
}
