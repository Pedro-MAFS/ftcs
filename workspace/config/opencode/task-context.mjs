// The host supplies sessionID/callID. Never take identity from model arguments.
import { searchSuggestionFiles } from './suggestion-search.mjs'
import { lstat } from 'node:fs/promises'
import path from 'node:path'

const documents = new Set(['document-reader_document_info', 'document-reader_document_search', 'document-reader_document_read', 'document-reader_document_render'])
const saveSuggestions = 'lead-store_daily_suggestions_save'
const lifecycle = new Set(['lead-store_task_begin', 'lead-store_task_done'])
const siteTools = new Set(['lead-store_site_refresh', 'lead-store_site_status', 'lead-store_site_preview', 'lead-store_site_open_preview', 'lead-store_site_stop_preview', 'lead-store_site_build', 'lead-store_site_publish', 'lead-store_site_domains_list', 'lead-store_site_domain_check', 'lead-store_site_domain_add', 'lead-store_site_domain_delete'])
const writes = new Set([
  'product_save',
  'inputs_ensure_dir',
  'keywords_save',
  'lead_append_raw',
  'lead_set_company_intelligence',
  'exploration_start',
  'exploration_update',
  'exploration_finish',
  'leads_score_and_dedupe',
  'leads_patch_scored',
  'email_draft_plan',
  'email_draft_plan_slot',
  'email_draft_save',
  'email_draft_save_zh',
])
const metered = new Set([
  'search-api_search_web',
  'places-api_places_text_search',
  'places-api_place_details',
  'hunter-api_domain_search',
  'hunter-api_email_verifier',
])
// The desktop fixes a session's purpose before its first prompt.
const guardedSessions = new Map()
async function checkSuggestionTool(sessionID, callID, tool, args) {
  if (!process.env.FTCS_TASK_URL || guardedSessions.get(sessionID) === false) return
  const response = await fetch(`${process.env.FTCS_TASK_URL}/guard`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.FTCS_TASK_PLUGIN_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionID, callID, tool, scopeVersion: 2, restricted: guardedSessions.get(sessionID) === true,
      args: { name: args.name, path: args.path, filePath: args.filePath,
        pattern: tool === 'glob' ? args.pattern : undefined, include: args.include },
    }),
    signal: AbortSignal.timeout(5000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || '建议会话工具不可用')
  if (guardedSessions.size >= 1024 && !guardedSessions.has(sessionID)) {
    for (const [id, restricted] of guardedSessions) {
      if (!restricted) { guardedSessions.delete(id); break }
    }
  }
  guardedSessions.set(sessionID, result.restricted)
  return result.scope
}

const suggestionReads = new WeakMap()
export const TaskContext = async () => ({
  'tool.execute.before': async ({ sessionID, callID, tool }, { args }) => {
    const scope = await checkSuggestionTool(sessionID, callID, tool, args)
    if (scope) {
      suggestionReads.set(args, { scope, original: { ...args } })
      if (tool === 'read') args.filePath = scope.path
      else {
        // Native glob/grep accept a single glob. Let OpenCode handle its own
        // permissions and rg setup, but give it no files to scan unfiltered.
        args.path = scope.path
        args[tool === 'glob' ? 'pattern' : 'include'] = '!**'
      }
    }
    if (tool === 'bash' || tool === 'shell' || tool === 'read') {
      // Give the desktop the exact call before OpenCode asks about an external
      // workdir. Failure must not prevent the normal per-command permission.
      try {
        await fetch(`${process.env.FTCS_TASK_URL}/before`, {
          method: 'POST',
          headers: { authorization: `Bearer ${process.env.FTCS_TASK_PLUGIN_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ sessionID, callID, tool, args: tool === 'read' ? { filePath: args.filePath } : { command: args.command, workdir: args.workdir } }),
          signal: AbortSignal.timeout(2000),
        })
      } catch { /* permission event remains authoritative */ }
      return
    }
    if (
      tool !== 'lead-store_mail_translation_save' && tool !== saveSuggestions &&
      tool !== 'lead-store_keywords_get' && !documents.has(tool) && !metered.has(tool) &&
      !siteTools.has(tool) &&
      !lifecycle.has(tool) &&
      !(tool.startsWith('lead-store_') && writes.has(tool.slice(11)))
    )
      return
    const { lead_id, recipient_key, rounds, round } = args
    const run_id = args.run_id ?? args.lead?.run_id
    const product_id = args.product_id ?? args.draft?.product_id
    const response = await fetch(`${process.env.FTCS_TASK_URL}/before`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.FTCS_TASK_PLUGIN_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sessionID,
        callID,
        tool,
        args: documents.has(tool) ? { file_path: args.file_path } : { task_id: args.task_id, query_id: args.lead?.query_id ?? args.query_progress?.query_id ?? args.query_id, product_id, lead_id, recipient_key, run_id, rounds, round, ...(siteTools.has(tool) ? { domain_name: args.domain_name, domain_kind: args.domain_kind } : {}) },
      }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.message || '桌面任务校验失败')
    if (result.ticket) args._ticket = result.ticket
    else delete args._ticket
  },
  'tool.execute.after': async ({ sessionID, callID, tool, args }, output) => {
    const viewed = suggestionReads.get(args)
    if (!viewed) return
    suggestionReads.delete(args)
    const { original, scope } = viewed
    const filteredDirectory = [scope.accounts, scope.seo].find(group => group?.directory === '')
    if (tool !== 'read') {
      delete args.include
      delete args.path
      Object.assign(args, original)
      Object.assign(output, await searchSuggestionFiles(tool, original, scope))
    } else if (filteredDirectory && output.metadata?.display?.type === 'directory') {
      // Only the active mailbox is visible, including in the saved tool preview.
      const display = output.metadata.display
      const active = filteredDirectory.active
      const folder = active && await lstat(path.join(scope.path, active)).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      const visible = folder && folder.isDirectory() ? [active + '/'] : []
      const offset = Math.max(1, original.offset ?? 1)
      const entries = visible.slice(offset - 1, offset - 1 + (original.limit ?? 2000))
      output.output = [scope.path, ...entries].join('\n')
      output.metadata = { ...output.metadata, preview: entries.join('\n'), truncated: false,
        display: { ...display, entries, totalEntries: visible.length, truncated: false } }
    }
    if (tool === 'read') {
      // Native read can append instructions from an ancestor of the requested file.
      for (const filePath of output.metadata?.loaded ?? []) {
        await checkSuggestionTool(sessionID, callID, 'read', { filePath })
      }
    }
    // Account and workspace selection may change while a large query is running.
    const current = await checkSuggestionTool(sessionID, callID, tool, original)
    if (!current || current.path !== scope.path || current.accounts?.active !== scope.accounts?.active || current.seo?.active !== scope.seo?.active)
      throw new Error('工作区、邮箱或站点绑定已变更，请重新读取')
  },
})
