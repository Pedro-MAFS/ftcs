import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type Ref } from 'vue'
import type { Context, MailboxAPI, MessageView } from '../../../electron/mailbox/types'
import type { MailTranslation } from '../../../shared/mail-translation'
import { showToast } from '../../composables/useToast'

export function useMailTranslations(
  api: MailboxAPI, context: () => Context, account: () => string, contact: Ref<string>, messages: Ref<MessageView[]>,
) {
  const records = ref<Record<string, MailTranslation | null>>({})
  const collapsed = ref(new Set<string>())
  // Only messages opened in this visit receive updates. Tokens discard late IPC replies.
  const opened = new Map<string, number>()
  let sequence = 0
  let unsubscribe: (() => void) | undefined

  async function update(id: string, action: 'read' | 'translate' | 'retry') {
    const ctx = { ...context() }, owner = account()
    const token = ++sequence
    opened.set(id, token)
    try {
      const record = action === 'read'
        ? (await api.translations(ctx, owner, [id]))[id]
        : await api.translate(ctx, owner, id, action === 'retry' ? records.value[id]?.attempt_id : undefined)
      if (opened.get(id) === token) records.value[id] = record ?? null
    } catch (e) {
      if (opened.get(id) === token) showToast(String(e))
    }
  }
  function translate(id: string) {
    collapsed.value.delete(id)
    return update(id, 'translate')
  }
  function retry(id: string) {
    return update(id, 'retry')
  }
  function reset() {
    opened.clear()
    records.value = {}
    collapsed.value.clear()
  }
  watch([() => context().root, () => context().generation, account, contact], reset, { flush: 'sync' })
  watch(messages, (current, previous) => {
    for (const id of opened.keys()) {
      const row = current.find(m => m.id === id)
      if (!row) {
        opened.delete(id)
        delete records.value[id]
        collapsed.value.delete(id)
        continue
      }
      const old = previous.find(m => m.id === id)
      if (old?.subject !== row.subject || old?.body !== row.body || old?.html?.fragment !== row.html?.fragment)
        void update(id, 'read')
    }
  })
  function start() {
    unsubscribe ??= api.translationChanged((ctx, owner, id) => {
      if (opened.has(id) && owner === account() && ctx.root === context().root && ctx.generation === context().generation)
        void update(id, 'read')
    })
  }
  function stop() {
    unsubscribe?.()
    unsubscribe = undefined
    reset()
  }
  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onBeforeUnmount(stop)
  async function cancel(id: string) {
    const attempt = records.value[id]?.attempt_id
    if (!attempt) return
    try { await api.cancelTranslation({ ...context() }, account(), id, attempt) }
    catch (e) { showToast(String(e)) }
  }
  function toggle(id: string) {
    if (collapsed.value.has(id)) collapsed.value.delete(id)
    else collapsed.value.add(id)
  }
  return { records, collapsed, translate, retry, cancel, toggle }
}
