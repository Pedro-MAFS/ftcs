import type { OpencodeClient } from '@opencode-ai/sdk/v2'
import type { Event, Message, Part } from '@opencode-ai/sdk/v2/types'
import type { ViewedSession } from '../../shared/schedule'
import { sessionTimeline } from './timeline-items'

/** This observer has no reference to the agent controller or its active chat. */
export function observeSession(client: OpencodeClient, directory: string, sessionID: string,
  publish: (view: ViewedSession) => void): () => void {
  const controller = new AbortController()
  const { signal } = controller
  const messages = new Map<string, Message>()
  const parts = new Map<string, Map<string, Part>>()
  const earlyText = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let buffering: Event[] | undefined
  let notice = ''
  let streamClosed = false
  let reloadPending = false

  function emit() {
    if (signal.aborted || timer) return
    timer = setTimeout(() => {
      timer = undefined
      if (signal.aborted) return
      const rows = Array.from(messages.values(), info => ({
        info, parts: Array.from(parts.get(info.id)?.values() ?? []),
      }))
      publish({ items: sessionTimeline(rows), notice: notice || (streamClosed ? '会话实时连接已断开' : '') })
    }, 60)
  }

  function apply(event: Event) {
    switch (event.type) {
      case 'message.updated':
        messages.set(event.properties.info.id, event.properties.info)
        break
      case 'message.removed':
        messages.delete(event.properties.messageID)
        for (const id of parts.get(event.properties.messageID)?.keys() ?? []) earlyText.delete(id)
        parts.delete(event.properties.messageID)
        break
      case 'message.part.updated': {
        const { part } = event.properties
        const pending = earlyText.get(part.id)
        earlyText.delete(part.id)
        if (pending && (part.type === 'text' || part.type === 'reasoning') && !part.text && !part.time?.end)
          part.text = pending
        if (!parts.has(part.messageID)) parts.set(part.messageID, new Map())
        parts.get(part.messageID)!.set(part.id, part)
        break
      }
      case 'message.part.removed':
        earlyText.delete(event.properties.partID)
        parts.get(event.properties.messageID)?.delete(event.properties.partID)
        break
      case 'message.part.delta': {
        const { messageID, partID, field, delta } = event.properties
        const part = parts.get(messageID)?.get(partID)
        if (field !== 'text') return
        if (!part) {
          earlyText.set(partID, (earlyText.get(partID) ?? '') + delta)
          return
        }
        if ((part.type === 'text' || part.type === 'reasoning') && !part.time?.end) part.text += delta
        break
      }
      default: return
    }
    emit()
  }

  async function reload() {
    if (buffering) { reloadPending = true; return }
    const buffered: Event[] = []
    buffering = buffered
    try {
      const reply = await client.session.messages({ sessionID, directory }, { signal })
      if (signal.aborted) return
      if (!reply.data || reply.error) throw new Error()
      messages.clear()
      parts.clear()
      for (const row of reply.data) {
        messages.set(row.info.id, row.info)
        parts.set(row.info.id, new Map(row.parts.map(part => [part.id, part])))
      }
      notice = ''
    } catch {
      if (signal.aborted) return
      notice = '暂时无法读取该 OpenCode 会话'
    } finally {
      buffering = undefined
      if (!signal.aborted) {
        for (const event of buffered) apply(event)
        emit()
        if (reloadPending) { reloadPending = false; void reload() }
      }
    }
  }

  async function listen() {
    try {
      const sub = await client.event.subscribe({ directory }, { signal })
      for await (const event of sub.stream) {
        if (signal.aborted) return
        // Read again after connecting/reconnecting to cover events missed during setup.
        if (event.type === 'server.connected') { void reload(); continue }
        if (!('sessionID' in event.properties) || event.properties.sessionID !== sessionID) continue
        if (event.type === 'session.idle') { void reload(); continue }
        if (!event.type.startsWith('message.')) continue
        if (buffering) buffering.push(event)
        else apply(event)
      }
    } catch {
      // The SDK retries transient disconnects. A closed stream can be reopened by the viewer.
    } finally {
      if (!signal.aborted) { streamClosed = true; emit() }
    }
  }
  void listen()
  void reload()
  return () => { controller.abort(); clearTimeout(timer) }
}
