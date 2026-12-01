import type { ToolPart, SessionMessagesResponse2 } from '@opencode-ai/sdk/v2/types'
import type { AgentTimelineItem } from '../../shared/agent-timeline'
import { formatQuestionToolCard } from './awaiting-reply'
import { emptySubagent, readTaskIdentity, taskResultBody } from './subagent-timeline'

export function nowTime(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false })
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export const COLLAPSE_BODY_CHARS = 400
/** 完整序列化工具出入参，不做长度截断；折叠由 UI 的 collapsed 处理 */
function formatJsonFull(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2)
      } catch {
        return value
      }
    }
    return value
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return ''
  }
}

/** 助手消息上的供应商错误（欠费、鉴权失败等）→ 可读文案 */
export function formatMessageError(err: unknown): string {
  const rec = asRecord(err)
  if (!rec) return asString(err) || '未知错误'
  const name = asString(rec.name) || 'Error'
  const data = asRecord(rec.data)
  const message = asString(data?.message) || formatJsonFull(rec.data) || '模型调用失败'
  const lines = [`${name}：${message}`]
  if (data && data.statusCode != null) lines.push(`HTTP ${String(data.statusCode)}`)
  const body = asString(data?.responseBody).trim()
  if (body && !message.includes(body.slice(0, 40))) {
    lines.push(body.length > 600 ? `${body.slice(0, 600)}…` : body)
  }
  return lines.join('\n')
}

export function toolPartToTimelineItem(part: ToolPart): AgentTimelineItem {
  if (part.tool === 'task') return taskToolTimelineItem(part)
  const { state } = part
  let status: 'running' | 'done' | 'error' = 'running'
  if (state.status === 'completed') status = 'done'
  else if (state.status === 'error') status = 'error'
  const title =
    status === 'done'
      ? `工具 · ${part.tool} · 完成`
      : status === 'error'
        ? `工具 · ${part.tool} · 失败`
        : `工具 · ${part.tool}`
  const detailParts: string[] = []
  if (state.status === 'running' || state.status === 'completed') {
    if (state.title) detailParts.push(state.title)
  }
  const { _ticket, ...displayInput } = state.input ?? {}
  const input = formatJsonFull(displayInput)
  if (input) detailParts.push(`输入:\n${input}`)
  if (state.status === 'completed') {
    const out = formatJsonFull(state.output)
    if (out) detailParts.push(`输出:\n${out}`)
    const meta = formatJsonFull(state.metadata)
    if (meta && meta !== out) detailParts.push(`其它:\n${meta}`)
  }
  if (state.status === 'error') {
    detailParts.push(`错误:\n${state.error || '调用失败'}`)
  }
  const questionCard = formatQuestionToolCard(
    part.tool,
    status,
    state.input,
    state.status === 'completed' ? state.output : undefined,
  )
  if (questionCard) {
    return {
      id: `tool-${part.id}`,
      kind: 'tool',
      time: nowTime(),
      title: questionCard.title,
      body: questionCard.body,
      status,
      collapsed: true,
    }
  }
  const body = detailParts.join('\n\n') || '执行中…'
  return {
    id: `tool-${part.id}`,
    kind: 'tool',
    time: nowTime(),
    title,
    body,
    status,
    collapsed: body.length > COLLAPSE_BODY_CHARS,
  }
}

export function taskToolTimelineItem(part: ToolPart): AgentTimelineItem {
  const { state } = part
  const status: 'running' | 'done' | 'error' =
    state.status === 'completed' ? 'done' : state.status === 'error' ? 'error' : 'running'
  const identity = readTaskIdentity(state) ?? {
    sessionId: '',
    agent: 'general',
    description:
      (state.status === 'running' || state.status === 'completed' ? state.title : '') || '子代理',
  }
  return {
    id: `tool-${part.id}`,
    kind: 'tool',
    time: nowTime(),
    title: identity.description,
    body: taskResultBody(state),
    status,
    collapsed: true,
    subagent: {
      ...emptySubagent(identity, status === 'running', Date.now()),
      ...(status === 'done' ? { finishedAt: Date.now() } : {}),
    },
  }
}

/** Render all visible turns in the order returned by OpenCode. */
export function sessionTimeline(messages: SessionMessagesResponse2): AgentTimelineItem[] {
  const items: AgentTimelineItem[] = []
  for (const { info, parts } of messages) {
    const timeAt = (ms = info.time.created) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
    for (const part of parts) {
      if (part.type === 'tool') {
        const item = toolPartToTimelineItem(part)
        item.time = timeAt('time' in part.state ? part.state.time.start : undefined)
        items.push(item)
        continue
      }
      let kind: AgentTimelineItem['kind'] = 'system'
      let title: string
      let body: string
      switch (part.type) {
        case 'text':
          if (part.ignored || !part.text) continue
          kind = info.role
          title = kind === 'user' ? '用户消息' : '模型回复'
          body = part.text
          break
        case 'reasoning':
          if (!part.text) continue
          kind = 'reasoning'
          title = '思考'
          body = part.text
          break
        case 'file':
          kind = info.role
          title = '附件'
          body = part.filename || part.mime
          break
        case 'subtask': title = part.description; body = part.prompt; break
        case 'patch': title = '文件变更'; body = part.files.join('\n'); break
        case 'retry': kind = 'error'; title = '重试'; body = formatMessageError(part.error); break
        case 'compaction': title = '会话上下文已压缩'; body = ''; break
        case 'agent': title = '智能体'; body = part.name; break
        default: continue
      }
      items.push({ id: kind + '-' + part.id, kind, title, body, time: timeAt(),
        collapsed: (kind === 'user' || kind === 'reasoning') && body.length > COLLAPSE_BODY_CHARS })
    }
    if (info.role === 'assistant' && info.error)
      items.push({ id: 'error-' + info.id, kind: 'error', time: timeAt(), title: '模型错误', body: formatMessageError(info.error) })
  }
  return items
}
