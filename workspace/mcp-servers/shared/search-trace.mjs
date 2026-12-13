// Bundled into both local search servers. Never replay a provider call to repair telemetry.
export async function tracedSearch(tool, input, execute) {
  const {
    _ticket,
    query,
    textQuery,
    language,
    languageCode,
    include_domains,
    regionCode,
    pageSize,
    num_results,
    purpose,
    query_id,
  } = input
  const key = process.env.FTCS_SEARCH_KEY
  const url = process.env.FTCS_TASK_URL
  if (!url || !key) return execute()
  if (!_ticket) throw new Error('搜索需要有效的任务凭据')
  async function post(route, data) {
    const response = await fetch(url + '/' + route, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ tool, ...data }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error('搜索任务已结束或凭据失效')
    return response.json()
  }
  const { receipt } = await post('search_begin', {
    _ticket,
    query: query ?? textQuery,
    language: language ?? languageCode,
    include_domains,
    region: regionCode,
    limit: pageSize ?? num_results,
    purpose,
    query_id,
  })
  let summary = { ok: false, code: 'SEARCH_INTERRUPTED' }
  try {
    const output = await execute()
    try {
      const value = JSON.parse(output.content[0].text)
      const list = value.results ?? value.places
      const ok =
        !output.isError && !value.error && (Array.isArray(list) || tool === 'places-api_place_details')
      summary = {
        ok,
        count: ok ? list?.length : undefined,
        cached: value.cached,
        provider: value.provider,
        code: ok ? undefined : value.code || 'INVALID_RESULT',
        http_status: value.http_status,
      }
    } catch {
      summary = { ok: false, code: 'INVALID_RESULT' }
    }
    return output
  } finally {
    try {
      await post('search_finish', { _ticket: receipt, ...summary })
    } catch {
      console.error('[ftcs] 搜索回执未确认，保留原始搜索结果')
    }
  }
}
