import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatTaskDoneNotifyBody } from '../notify/task-done-notify-body'
import {
  formatExpandKeywordsDoneMessage,
  formatExpandKeywordsTargets,
} from './expand-keywords-targets'
import { DEFAULT_EXPLORE_R2_SITES } from '../exploration/r2-sites'

describe('formatExpandKeywordsTargets', () => {
  const sites = DEFAULT_EXPLORE_R2_SITES.map((site) => ({ ...site, enabled: site.default_enabled }))

  it('按档位下发各渠道目标和启用的站点', () => {
    for (const [intensity, label, r1, perSite] of [
      ['low', '低', 20, 10],
      ['medium', '中', 40, 20],
      ['high', '高', 60, 40],
    ] as const) {
      assert.deepEqual(formatExpandKeywordsTargets(intensity, sites).split('\n'), [
        `探索强度：${label}`,
        `R1 目标：${r1} 条`,
        `R2 目标：每个启用站点 ${perSite} 条`,
        '- linkedin_company（LinkedIn 公司页）',
        '- facebook_page（Facebook 公共主页）',
        `R3 目标：${perSite} 条`,
      ])
    }
  })

  it('全部关闭时仅提供 R1 和 R3 数量', () => {
    const disabled = sites.map((site) => ({ ...site, enabled: false }))
    assert.equal(formatExpandKeywordsTargets('medium', disabled),
      '探索强度：中\nR1 目标：40 条\nR2：无启用站点\nR3 目标：20 条')
  })
})

describe('formatExpandKeywordsDoneMessage', () => {
  it('摘要带档位目标，通知仍按实际条数解析', () => {
    const message = formatExpandKeywordsDoneMessage('prod_1', 12, 'medium', 40)
    assert.equal(message, '关键词已扩展：prod_1 · 12 条搜索词 · 按中档 R1 目标 40')
    assert.equal(
      formatTaskDoneNotifyBody({
        skill: 'expand-keywords',
        ok: true,
        message,
      }),
      '关键词扩展已完成（12 条搜索词）',
    )
  })
})
