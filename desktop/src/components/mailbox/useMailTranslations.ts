import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type Ref } from 'vue'
import type { Context, MailboxAPI, MessageView } from '../../../electron/mailbox/types'
import type { MailTranslation } from '../../../shared/mail-translation'
import { showToast } from '../../composables/useToast'

export function useMailTranslations(api: MailboxAPI, context: () => Context, account: () => string, messages: Ref<MessageView[]>) {
  const records = ref<Record<string, MailTranslation | null>>({})
  const collapsed = ref(new Set<string>())
  let unsubscribe: (() => void) | undefined
  let sequence = 0
  const latest = new Map<string, number>()

  async function reload(ids: string[]) {
    const ctx = { ...context() }, owner = account()
    const token = ++sequence
    ids.forEach(id => latest.set(id, token))
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100)
      try {
        const snapshot = await api.translations(ctx, owner, batch)
        if (!unsubscribe || owner !== account() || ctx.root !== context().root || ctx.generation !== context().generation) return
        for (const id of batch) if (latest.get(id) === token) records.value[id] = snapshot[id] ?? null
      } catch (e) {
        if (unsubscribe && batch.some(id => latest.get(id) === token)) showToast(String(e))
      }
    }
  }
  function refresh() {
    if (!unsubscribe) return
    const ids = messages.value.map(m => m.id)
    const visible = new Set(ids)
    for (const id of latest.keys()) if (!visible.has(id)) {
      latest.delete(id)
      delete records.value[id]
      collapsed.value.delete(id)
    }
    void reload(ids)
  }
  function start() {
    if (unsubscribe) return
    unsubscribe = api.translationChanged((ctx, owner, id) => {
      if (owner === account() && ctx.root === context().root && ctx.generation === context().generation &&
          messages.value.some(m => m.id === id)) void reload([id])
    })
    refresh()
  }
  function stop() {
    unsubscribe?.()
    unsubscribe = undefined
    latest.clear()
  }
  watch(messages, refresh)
  watch(() => [context().root, context().generation, account()], () => {
    records.value = {}
    latest.clear()
    collapsed.value.clear()
    refresh()
  })
  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onBeforeUnmount(stop)
  async function translate(id: string) {
    collapsed.value.delete(id)
    const ctx = { ...context() }, owner = account()
    try {
      await api.translate(ctx, owner, id)
      if (unsubscribe && owner === account() && ctx.root === context().root && ctx.generation === context().generation &&
          messages.value.some(message => message.id === id)) await reload([id])
    }
    catch (e) { showToast(String(e)) }
  }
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
  return { records, collapsed, translate, cancel, toggle }
}
