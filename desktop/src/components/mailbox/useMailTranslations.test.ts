import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRenderer, nextTick, ref } from 'vue'
import type { MailboxAPI, MessageView } from '../../../electron/mailbox/types'
import type { MailTranslation } from '../../../shared/mail-translation'
import { useMailTranslations } from './useMailTranslations'

test('timeline only reads explicitly opened translations and discards late results on contact change', async t => {
  const ctx = { root: '/workspace', generation: 1 }
  const contact = ref('first')
  const row = { id: 'message', subject: 'Quote', body: 'Price' } as MessageView
  const messages = ref([row])
  const ready = { state: 'ready' } as MailTranslation
  const reads: string[] = []
  const requests: string[] = []
  let changed!: Parameters<MailboxAPI['translationChanged']>[0]
  let finish!: (value: Record<string, MailTranslation>) => void
  const api = {
    translationChanged(callback) { changed = callback; return () => {} },
    async translate(_ctx, _account, id) { requests.push(id); return ready },
    translations(_ctx, _account, ids) {
      reads.push(...ids)
      return new Promise(resolve => { finish = resolve })
    },
  } satisfies Pick<MailboxAPI, 'translate' | 'translations' | 'translationChanged'>
  const renderer = createRenderer({
    patchProp() {}, insert() {}, remove() {}, setText() {}, setElementText() {},
    parentNode: () => null, nextSibling: () => null,
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  })
  let ui!: ReturnType<typeof useMailTranslations>
  const app = renderer.createApp({ setup() {
    ui = useMailTranslations(api as MailboxAPI, () => ctx, () => 'account', contact, messages)
    return () => null
  } })
  app.mount({})
  t.after(() => app.unmount())
  messages.value = [{ ...row, id: 'older' }, row]
  await nextTick()
  changed(ctx, 'account', 'message')
  assert.deepEqual(reads, [])
  assert.deepEqual(requests, [])
  await ui.translate(row.id)
  assert.equal(ui.records.value.message?.state, 'ready')
  assert.deepEqual(requests, ['message'])
  changed(ctx, 'account', 'older')
  changed(ctx, 'account', 'message')
  assert.deepEqual(reads, ['message'])
  contact.value = 'second'
  finish({ message: ready })
  await nextTick()
  contact.value = 'first'
  changed(ctx, 'account', 'message')
  assert.deepEqual(ui.records.value, {})
  assert.deepEqual(reads, ['message'])
})
