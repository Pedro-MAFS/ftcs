import http from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Begin, Done } from './lifecycle'
import type { SuggestionReadScope } from '../suggestions/files'

export interface ToolIdentity {
  sessionID: string
  callID: string
  tool: string
  taskID?: string
}
type DocumentGrant = { file: string; stamp: string; temporary: boolean; officeCli?: string }
const searchTools = new Set(['search-api_search_web','places-api_places_text_search','places-api_place_details'])
export interface TaskReceiver {
  keywordContext?(identity: ToolIdentity): unknown
  searchEvent?(identity: ToolIdentity, stage: 'search_begin' | 'search_finish', data: Record<string, unknown>): void
  documentGrant?(context: ToolIdentity, file: unknown): DocumentGrant
  documentRead?(context: ToolIdentity, file: string): void
  disconnect(): void
  begin(session: string, request: Begin): Promise<unknown>
  done(session: string, request: Done): unknown
  recordWrite(context: ToolIdentity, result: Record<string, string>): void
  authorize(context: ToolIdentity, args: Record<string, unknown>): string | undefined
  noteShellCall?(context: ToolIdentity, args: Record<string, unknown>): void
  noteReadCall?(context: ToolIdentity, args: Record<string, unknown>): void
  guardSuggestionTool?(context: ToolIdentity, args: Record<string, unknown>, restricted: boolean): { restricted: boolean; scope?: SuggestionReadScope }
  saveTranslation?(context: ToolIdentity, args: Record<string, unknown>): unknown
  saveSuggestions?(context: ToolIdentity, args: Record<string, unknown>): Promise<unknown>
  siteTool?(context: ToolIdentity, name: string, args: Record<string, unknown>): Promise<unknown>
}

/** Only the OpenCode host hook can mint a ticket. MCP consumes it exactly once. */
export async function openTaskBridge(receiver: () => TaskReceiver) {
  const pluginKey = randomBytes(32).toString('hex')
  const mcpKey = randomBytes(32).toString('hex')
  const searchKey = randomBytes(32).toString('hex')
  const documentKey = randomBytes(32).toString('hex')
  const tickets = new Map<
    string,
    { identity: ToolIdentity; args: Record<string, unknown>; expires: number; document?: DocumentGrant; opened?: boolean }
  >()
  const receipts = new Map<string, ToolIdentity>()
  const server = http.createServer(async (req, res) => {
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const searchRoute = req.url === '/search_begin' || req.url === '/search_finish'
    const documentRoute = req.url === '/document_open' || req.url === '/document_finish'
    const lifecycle = req.url === '/task_begin' || req.url === '/task_done'
    if (req.method !== 'POST' || (!lifecycle && !documentRoute && !searchRoute && !['/keywords_get', '/before', '/guard', '/execute', '/commit', '/site_execute', '/mail_translation_save', '/daily_suggestions_save'].includes(req.url ?? '')))
      return reply(404, {})
    if (req.headers.authorization !== `Bearer ${(req.url === '/before' || req.url === '/guard') ? pluginKey : searchRoute ? searchKey : documentRoute ? documentKey : mcpKey}`)
      return reply(403, {})
    try {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 256 * 1024) throw new Error('请求过大')
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (req.url === '/commit') {
        const identity = receipts.get(body.receipt)
        if (!identity) throw new Error('无效保存凭据')
        receipts.delete(body.receipt)
        if (body.summary) receiver().recordWrite(identity, body.summary)
        return reply(200, { ok: true })
      }
      if (req.url === '/before' || req.url === '/guard') {
        const { sessionID, callID, tool } = body
        if (![sessionID, callID, tool].every((v) => typeof v === 'string' && v.length > 0 && v.length < 256))
          throw new Error('无效调用上下文')
        const identity: ToolIdentity = { sessionID, callID, tool }
        if (req.url === '/guard') {
          const guard = receiver().guardSuggestionTool?.(identity, body.args ?? {}, body.restricted === true)
          if (guard?.scope && body.scopeVersion !== 2) throw new Error('请重启 FTCS 以同步工作区读取规则')
          return reply(200, guard ?? { restricted: false })
        }
        if (tool === 'bash' || tool === 'shell') {
          receiver().noteShellCall?.(identity, body.args ?? {})
          return reply(200, { ok: true })
        }
        if (tool === 'read') {
          receiver().noteReadCall?.(identity, body.args ?? {})
          return reply(200, { ok: true })
        }
        identity.taskID = receiver().authorize(identity, body.args ?? {})
        const document = tool.startsWith('document-reader_') ? receiver().documentGrant?.(identity, body.args?.file_path) : undefined
        if (tool === 'lead-store_keywords_get' && !identity.taskID) return reply(200, {ok: true})
        if (!document && !searchTools.has(tool) && !tool.startsWith('lead-store_')) return reply(200, { ok: true })
        for (const [key, value] of tickets) if (value.expires < Date.now()) tickets.delete(key)
        const ticket = randomUUID()
        tickets.set(ticket, { identity, document, args: body.args ?? {}, expires: Date.now() + 60_000 })
        return reply(200, { ticket })
      }
      const { _ticket, ...request } = body
      const ticket = tickets.get(_ticket)
      tickets.delete(_ticket)
      if (searchRoute) {
        if (!ticket || ticket.expires < Date.now() || !searchTools.has(ticket.identity.tool) ||
            ticket.identity.tool !== request.tool || !!ticket.opened !== (req.url === '/search_finish'))
          throw new Error('无效搜索凭据')
        const handler = receiver()
        if (!ticket.opened) {
          if (!ticket.identity.taskID || handler.authorize(ticket.identity, ticket.args) !== ticket.identity.taskID)
            throw new Error('探索任务已结束')
          handler.searchEvent?.(ticket.identity, 'search_begin', request)
          const receipt = randomUUID()
          tickets.set(receipt, {...ticket, opened: true, expires: Date.now() + 10 * 60_000})
          return reply(200, {receipt})
        }
        handler.searchEvent?.(ticket.identity, 'search_finish', request)
        return reply(200, {ok: true})
      }
      if (documentRoute) {
        const handler = receiver()
        if (!ticket?.document || ticket.expires < Date.now() || ticket.identity.tool !== `document-reader_${request.name}` ||
            ticket.args.file_path !== request.file_path || !!ticket.opened !== (req.url === '/document_finish'))
          throw new Error('文档调用凭据无效，请重新发起读取。')
        const { identity, args, document } = ticket
        const taskID = handler.authorize(identity, args)
        const current = handler.documentGrant?.(identity, args.file_path)
        if (!current || taskID !== identity.taskID || current.file !== document.file || current.stamp !== document.stamp)
          throw new Error('会话或文档已变化，请重新读取。')
        if (!ticket.opened) {
          const receipt = randomUUID()
          tickets.set(receipt, { ...ticket, opened: true, expires: Date.now() + 90_000 })
          return reply(200, { ...current, receipt, session: identity.sessionID })
        }
        if (request.name !== 'document_info' &&
            (request.hasText === true || (request.name === 'document_render' && request.hasImage === true)))
          handler.documentRead?.(identity, current.file)
        return reply(200, { ok: true })
      }
      if (
        !ticket ||
        ticket.expires < Date.now() ||
        ticket.identity.tool !== `lead-store_${req.url === '/execute' || req.url === '/site_execute' ? request.name : req.url!.slice(1)}`
      )
        throw new Error('无效会话凭据')
      if (req.url === '/keywords_get') {
        const handler = receiver()
        if (ticket.args.product_id !== request.product_id || !ticket.identity.taskID ||
            handler.authorize(ticket.identity, ticket.args) !== ticket.identity.taskID)
          throw new Error('读取词表与当前任务不一致')
        return reply(200, handler.keywordContext?.(ticket.identity) ?? {})
      }
      if (req.url === '/mail_translation_save') {
        const handler = receiver()
        if (!handler.saveTranslation || !ticket.identity.taskID || request.task_id !== ticket.identity.taskID)
          throw new Error('翻译任务与保存凭据不匹配')
        return reply(200, await handler.saveTranslation(ticket.identity, request))
      }
      if (req.url === '/daily_suggestions_save') {
        const handler = receiver()
        if (!handler.saveSuggestions || !ticket.identity.taskID || request.task_id !== ticket.identity.taskID)
          throw new Error('任务与保存凭据不匹配')
        return reply(200, await handler.saveSuggestions(ticket.identity, request))
      }
      if (req.url === '/site_execute') {
        if (!['site_refresh', 'site_status', 'site_preview', 'site_open_preview', 'site_stop_preview', 'site_build', 'site_publish', 'site_domains_list', 'site_domain_check', 'site_domain_add', 'site_domain_delete'].includes(request.name) || !receiver().siteTool) throw new Error('未知站点操作')
        if (request.domain_name !== ticket.args.domain_name || request.domain_kind !== ticket.args.domain_kind) throw new Error('站点工具参数与会话授权不匹配')
        receiver().authorize(ticket.identity, ticket.args)
        const value = await receiver().siteTool!(ticket.identity, request.name, ticket.args)
        return reply(200, { ok: true, value })
      }
      if (req.url === '/execute') {
        const current = receiver().authorize(ticket.identity, ticket.args)
        if (!current || current !== ticket.identity.taskID) throw new Error('任务已结束')
        if (
          request.name === 'exploration_start' &&
          [...receipts.values()].some((call) => call.taskID === current && call.tool === ticket.identity.tool)
        )
          throw new Error('正在创建探索记录')
        const receipt = randomUUID()
        receipts.set(receipt, ticket.identity)
        const keywordContext = ['keywords_save', 'exploration_start'].includes(request.name)
          ? receiver().keywordContext?.(ticket.identity) : undefined
        return reply(200, { ok: true, receipt, keywordContext })
      }
      if (
        req.url === '/task_done' &&
        [...receipts.values()].some((value) => value.taskID === request.task_id)
      )
        throw new Error('业务工具仍在执行，请稍后重试')
      const result =
        req.url === '/task_begin'
          ? await receiver().begin(ticket.identity.sessionID, request)
          : await receiver().done(ticket.identity.sessionID, request)
      reply(200, { ok: true, ...(result as object) })
    } catch (error) {
      const message = error instanceof Error ? error.message : '请求失败'
      const code = /^[A-Z_]+$/.test(message) ? message : 'TASK_REJECTED'
      if (error instanceof Error && 'code' in error && error.code === 'INVALID_REFERENCE' && 'field' in error)
        return reply(400, { ok: false, code: error.code, field: error.field, message })
      reply(400, { ok: false, code, message })
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    pluginKey,
    searchKey,
    documentKey,
    mcpKey,
    close() {
      receiver().disconnect()
      tickets.clear()
      receipts.clear()
      server.close()
      server.closeAllConnections()
    },
  }
}
