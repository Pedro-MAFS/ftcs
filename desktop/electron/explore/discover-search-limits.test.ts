import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  formatDiscoverPlacesLimits,
  formatDiscoverSearchLimits,
} from './discover-search-limits'
import { getExploreIntensityLimitsFor } from './explore-intensity-logic'

describe('formatDiscoverSearchLimits', () => {
  it('三档 search_num_results 为 3 / 5 / 10，并写明补官网与官网打开', () => {
    const expected = { low: 3, medium: 5, high: 10 } as const
    for (const intensity of ['low', 'medium', 'high'] as const) {
      const searchNumResults = getExploreIntensityLimitsFor(intensity).searchNumResults
      assert.equal(searchNumResults, expected[intensity])
      const text = formatDiscoverSearchLimits(searchNumResults, intensity)
      assert.match(text, new RegExp(`探索强度：${intensity}`))
      assert.match(text, new RegExp(`search_num_results：${searchNumResults}`))
      assert.match(text, /所有 search_web/)
      assert.match(text, /floor\(本次主结果实际返回条数 × 0\.75\)/)
      assert.match(text, /已有官网的条目不消耗次数/)
      assert.match(text, /不要再用「每词 2 \/ 每轮 20」/)
      assert.match(text, /不设每词打开次数，也不设每轮打开次数/)
      assert.doesNotMatch(text, /每词最多 2、每轮最多 15/)
      assert.doesNotMatch(text, /pageSize/)
      assert.doesNotMatch(text, /place_details/)
    }
  })
})

describe('formatDiscoverPlacesLimits', () => {
  it('三档 places_result_limit 为 10 / 20 / 40，直接用搜索结果 websiteUri 且不再调用 place_details', () => {
    const expected = { low: 10, medium: 20, high: 40 } as const
    for (const intensity of ['low', 'medium', 'high'] as const) {
      const placesResultLimit = getExploreIntensityLimitsFor(intensity).placesResultLimit
      assert.equal(placesResultLimit, expected[intensity])
      const text = formatDiscoverPlacesLimits(placesResultLimit, intensity)
      assert.match(text, new RegExp(`探索强度：${intensity}`))
      assert.match(text, new RegExp(`places_result_limit：${placesResultLimit}`))
      assert.match(text, /pageSize/)
      assert.match(text, /不要自己翻页或使用 nextPageToken/)
      assert.match(text, /websiteUri/)
      assert.match(text, /不要为了官网调用 place_details/)
      assert.match(text, /Tavily search_web 补官网/)
      assert.match(text, /不设每词、每轮次数上限/)
      assert.doesNotMatch(text, /Place Details 上限/)
      assert.doesNotMatch(text, /不要写死 15/)
      assert.doesNotMatch(text, /每词最多 2/)
    }
  })

  it('R3 任务指令与 Skill 都不再为了官网调用 place_details', () => {
    const runner = readFileSync(
      new URL('../opencode/agent-runner.ts', import.meta.url),
      'utf8',
    )
    const r3Start = runner.indexOf('function buildDiscoverLeadsR3Prompt(')
    const r3End = runner.indexOf('function buildDiscoverLeadsR2Prompt(')
    const r3Prompt = runner.slice(r3Start, r3End)
    assert.match(r3Prompt, /websiteUri/)
    assert.match(r3Prompt, /不要为了官网调用 place_details/)
    assert.doesNotMatch(r3Prompt, /过滤后 place_details 不超过/)

    const skill = readFileSync(
      new URL('../../../workspace/skills/discover-leads-r3/SKILL.md', import.meta.url),
      'utf8',
    )
    assert.match(skill, /不再为了官网调用 `place_details`/)
    assert.doesNotMatch(skill, /places-api\.place_details\(/)
  })
})
