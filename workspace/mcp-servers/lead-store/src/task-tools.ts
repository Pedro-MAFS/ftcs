import type { KeywordContext } from './keyword-versions.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { saveSuggestionsShape } from './daily-suggestions.js'

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_.+-]+$/)
  .refine((v) => v !== '.' && v !== '..')
const common = {
  protocol_version: z.literal(1),
  request_id: z.string().uuid(),
  _ticket: z.string().optional().describe('Desktop runtime only; omit.'),
}
async function call(name: string, data: unknown) {
  const url = process.env.FTCS_TASK_URL
  const key = process.env.FTCS_TASK_MCP_KEY
  try {
    if (!url || !key) throw new Error('桌面任务通道未连接')
    const response = await fetch(`${url}/${name}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    return { isError: !response.ok, content: [{ type: 'text' as const, text: await response.text() }] }
  } catch (e) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: e instanceof Error ? e.message : '任务通道不可用' }],
    }
  }
}
export async function keywordReadContext(_ticket: string | undefined, product_id: string): Promise<KeywordContext> {
  if (!_ticket) return {}
  const reply = await call('keywords_get', { _ticket, product_id })
  if (reply.isError) throw new Error(reply.content[0].text)
  return JSON.parse(reply.content[0].text)
}

export function registerTaskTools(server: McpServer) {
  server.tool('mail_translation_save', 'Submit the complete translation for the current mailbox task using the original block IDs.', {
    task_id: z.string().uuid(),
    blocks: z.array(z.object({ id: z.string().min(1), text: z.string() }).strict()),
    _ticket: common._ticket,
  }, data => call('mail_translation_save', data))
  server.tool('daily_suggestions_save', 'Save the suggestions for this task. In prepared.mode=append, submit only new suggestions. A successful receipt confirms the file was saved.', { ...saveSuggestionsShape, _ticket: common._ticket }, data => call('daily_suggestions_save', data))
  for (const [name, description] of [
    ['site_refresh', 'Request a refresh of the current FTCS workspace’s Website tab after saving site changes, or when the user asks to refresh the tab. Takes no arguments.'],
    ['site_status', 'Read the current FTCS website preview and build status.'],
    ['site_preview', 'Start the FTCS-managed website preview service, or return its current state.'],
    ['site_open_preview', 'Open the verified running FTCS website preview in the built-in browser.'],
    ['site_stop_preview', 'Stop the FTCS-managed website preview service, or return its current state if already stopped.'],
    ['site_build', 'Start an FTCS-managed website build check, or return its current state.'],
    ['site_publish', 'When explicitly requested by the user, build and publish the website to the previously confirmed GitHub repository and branch.'],
  ] as const) {
    server.tool(name, description, { _ticket: common._ticket }, (data) => call('site_execute', { ...data, name }))
  }
  server.tool('site_domains_list', 'List custom domains and their Cloudflare status for the current website.', { _ticket: common._ticket }, (data) => call('site_execute', { ...data, name: 'site_domains_list' }))
  server.tool('site_domain_check', 'Check a custom domain on the current website.', { domain_name: z.string().min(1).max(253), _ticket: common._ticket }, (data) => call('site_execute', { ...data, name: 'site_domain_check' }))
  server.tool('site_domain_add', 'When explicitly requested by the user, add a root domain or subdomain to the current Cloudflare Pages project. This does not change DNS.', { domain_name: z.string().min(1).max(253), domain_kind: z.enum(['root', 'subdomain']), _ticket: common._ticket }, (data) => call('site_execute', { ...data, name: 'site_domain_add' }))
  server.tool('site_domain_delete', 'When explicitly requested by the user, remove the specified custom domain from the current Cloudflare Pages project. This does not delete DNS records.', { domain_name: z.string().min(1).max(253), _ticket: common._ticket }, (data) => call('site_execute', { ...data, name: 'site_domain_delete' }))
  server.tool(
    'task_begin',
    'Start a desktop task after required inputs are selected. Reuse request_id when retrying. Use returned task_id and prepared inputs.',
    {
      ...common,
      task_type: z.enum([
        'translate-mail-message',
        'generate-daily-suggestions',
        'extract-product-profile',
        'expand-keywords',
        'discover-leads',
        'discover-leads-r2',
        'discover-leads-r3',
        'score-and-dedupe',
        'enrich-lead-contacts',
        'draft-outreach-email',
        'translate-outreach-email',
      ]),
      scope: z
        .object({
          product_id: id.nullable().optional(),
          lead_id: id.optional(),
          recipient_key: id.optional(),
        })
        .strict(),
      parameters: z
        .object({
          library_sources: z.array(z.string().min(1).max(1000)).min(1).max(500).optional(),
          mode: z.enum(['batch', 'slot']).optional(),
          lead_ids: z.array(id).max(1000).optional(),
          verify_emails: z.boolean().optional(),
          max_queries: z.number().int().positive().optional(),
          email: z.string().email().optional(),
        })
        .strict(),
    },
    (data) => call('task_begin', data),
  )
  server.tool(
    'task_done',
    'Finish this specific desktop task after business tools finish. Report partial or failed when appropriate.',
    {
      ...common,
      task_id: z.string().uuid(),
      outcome: z.enum(['succeeded', 'partial', 'failed', 'cancelled']),
      message: z.string().max(500),
      result: z
        .object({
          run_id: id.optional(),
          completed_count: z.number().int().nonnegative().optional(),
          skipped_count: z.number().int().nonnegative().optional(),
        })
        .strict()
        .optional(),
    },
    (data) => call('task_done', data),
  )
}

// Confirm storage results inside MCP, before OpenCode can truncate a long tool
// response. Only identifiers from the result cross the desktop boundary.
export function businessTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  description: string,
  shape: Shape,
  execute: (
    args: z.output<z.ZodObject<Shape>>,
    context: KeywordContext,
  ) => Promise<import('@modelcontextprotocol/sdk/types.js').CallToolResult>,
) {
  const schema = z.object(shape).extend({ _ticket: common._ticket })
  server.registerTool(name, { description, inputSchema: schema }, async (input) => {
    const { _ticket, ...args } = input
    const check = await call('execute', { _ticket, name })
    if (check.isError) return check
    const { receipt, keywordContext } = JSON.parse(check.content[0].text)
    let summary: Record<string, unknown> | null = null
    try {
      const output = await execute(args as z.output<z.ZodObject<Shape>>, keywordContext ?? {})
      const first = output.content[0]
      if (!output.isError && first?.type === 'text') {
        const saved = JSON.parse(first.text)
        if (!saved.error && saved.success !== false) {
          const slots =
            saved.plans?.flatMap((plan: { lead_id: string; slots: { recipient_key: string }[] }) =>
              plan.slots.map((slot) => [plan.lead_id, slot.recipient_key]),
            ) ?? (saved.slot ? [[saved.lead_id, saved.slot.recipient_key]] : undefined)
          const params = args as Record<string, any>
          summary = {
            query_id: params.lead?.query_id ?? params.query_id,
            query_progress: params.query_progress,
            matched_lead_id: saved.matched_lead_id,
            skipped: saved.skipped,
            domain: saved.domain,
            first_discovery: saved.first_discovery,
            dedupe_key: saved.dedupe_key,
            run_id: saved.run_id,
            lead_id: saved.lead_id,
            recipient_key: saved.recipient_key,
            slots,
          }
        }
      }
      return output
    } finally {
      const ack = await call('commit', { receipt, summary })
      if (ack.isError) throw new Error('桌面未能确认工具执行结果')
    }
  })
}
