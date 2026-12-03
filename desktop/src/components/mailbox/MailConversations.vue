<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import {
  key,
  MAX_CONTACT_REMARK_LENGTH,
  type AttachmentAction,
  type Conversation,
  type MailAddress,
  type MessageView,
  type ReplyTarget,
  type Snapshot,
  type TimelineCursor,
} from '../../../electron/mailbox/types'
import { showToast } from '../../composables/useToast'
import { openExecutionHistory } from '../../composables/useExecutionHistory'
import { useMailTranslations } from './useMailTranslations'
import MailTranslationBody from './MailTranslationBody.vue'
import MailComposer from './MailComposer.vue'
import HtmlMailBody from './HtmlMailBody.vue'
import { useVisibleMail } from './useVisibleMail'
import { pendingMailTarget } from './mail-navigation'
import { useMainViewTabs } from '../../composables/useMainViewTabs'
import { useWorkspace } from '../../composables/useWorkspace'
import type { OutreachSource } from '../../../electron/mailbox/outreach-types'
import Icon from '../shared/Icon.vue'
const props = defineProps<{ snapshot: Snapshot; account: string; busy: boolean; covered?: boolean }>()
const emit=defineEmits<{ settings: []; sync: []; navigate: [] }>()
const { openPageTab } = useMainViewTabs()
const { products, selectProduct } = useWorkspace()
async function viewReview(source: OutreachSource) {
  try {
    const product = products.value.find(p => p.id === source.product_id)
    if (!product) throw new Error('来源产品已移除。')
    if (!window.ftcs) return
    const slot = await window.ftcs.getEmailDraftSlot({productId: source.product_id, leadId: source.lead_id, recipientKey: source.recipient_key})
    if (!slot.exists || !slot.ok) throw new Error('原开发信草稿已移除。')
    if (slot.outreach?.review_id !== source.review_id) showToast('当前草稿已有更新，已发送的原文保存在这条消息中。')
    await leaveEditor(() => {
      selectProduct(product.id)
      void openPageTab('email', {leadId: source.lead_id, recipientKey: source.recipient_key})
    })
  } catch (e) { showToast((e as Error).message) }
}
const accountEmail = computed(() => props.snapshot.accounts.find((a) => a.id === props.account)?.email || '')
const syncLabel = computed(() => {
  const folders = props.snapshot.folders
  if (folders.some((f) => f.error)) return '同步需要处理'
  if (props.snapshot.running) return '正在同步…'
  if (folders.some((f) => !f.path)) return '待选择已发送文件夹'
  const last = folders
    .map((f) => f.lastSyncedAt || '')
    .sort()
    .at(-1)
  return last ? '已同步 · ' + clock(last) : '等待同步'
})
function initials(name: string) {
  const parts = name.split(/[@._+\s-]+/).filter(Boolean)
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase()
}
function avatarTone(email: string) {
  const tones = ['#405873', '#665148', '#425f57', '#5d4d68', '#405962']
  return tones[Array.from(email).reduce((n, c) => n + c.charCodeAt(0), 0) % tones.length]
}
function formattedDay(at: string) {
  const date = new Date(at)
  const label = date.toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' as const } : {}),
  })
  return day(at) === day(new Date().toISOString()) ? '今天 · ' + label : label
}
const api = window.ftcs!.mailbox
const contacts = ref<Conversation[]>([]),
  selected = ref(''),
  temporary = ref('')
const current = computed(() => contacts.value.find((c) => c.id === selected.value))
function contactName(c: Conversation) {
  return c.remark || c.name || c.email
}
const contactSubtitle = computed(() => {
  const c = current.value
  return c ? [c.company, c.title, c.remark && c.name !== c.remark && c.name, (c.name || c.remark) && c.email].filter(Boolean).join(' · ') : ''
})
const remarksByAddress = computed(() => new Map(contacts.value.filter(c => c.remark).map(c => [key(c.email), c.remark])))
function addressName(a: MailAddress) {
  return remarksByAddress.value.get(key(a.email)) || a.name || a.email
}
const remarkDialog = ref<HTMLDialogElement>()
const remarkInput = ref<HTMLInputElement>()
const remarkTarget = ref<Conversation>()
const remarkDraft = ref('')
const savingRemark = ref(false)
const remarkError = ref('')
function editRemark(contact: Conversation) {
  remarkTarget.value = contact
  remarkDraft.value = contact.remark ?? ''
  remarkError.value = ''
  remarkDialog.value?.showModal()
  void nextTick(() => remarkInput.value?.select())
}
async function saveRemark() {
  const target = remarkTarget.value
  if (!target || savingRemark.value) return
  savingRemark.value = true
  remarkError.value = ''
  try {
    await api.act({ ...props.snapshot.context }, {
      kind: 'remark', account: props.account, contact: target.id, remark: remarkDraft.value,
    })
    await refresh()
    if (remarkTarget.value === target) remarkDialog.value?.close()
  } catch (e) {
    if (remarkTarget.value === target)
      remarkError.value = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': Error: /, '')
  } finally {
    savingRemark.value = false
  }
}
watch(selected, () => remarkDialog.value?.close(), { flush: 'sync' })
const editor=ref<InstanceType<typeof MailComposer>>()
async function leaveEditor(next:()=>void) {
  try {await editor.value?.flush()} catch {return}
  next()
}
const temporaryDrafts=ref<string[]>([])
const composerEmail=computed(()=>current.value?.email || temporary.value)
const contactSearch = ref('')
const visibleContacts = computed(() => {
  const query = contactSearch.value.trim().toLowerCase()
  if (!query) return contacts.value
  return contacts.value.filter(c => [c.remark, c.name, c.email].some(value => value?.toLowerCase().includes(query)))
})
const pendingPins = ref(new Set<string>())
async function togglePin(contact: Conversation) {
  if (pendingPins.value.has(contact.id)) return
  pendingPins.value.add(contact.id)
  try {
    await api.act({ ...props.snapshot.context }, {
      kind: 'pin', account: props.account, contact: contact.id, pinned: !contact.pinned,
    })
    await refresh()
  } catch (e) {
    showToast(String(e).replace(/^Error invoking remote method '[^']+': Error: /, ''), { tone: 'error' })
  } finally {
    pendingPins.value.delete(contact.id)
  }
}
const pendingAttachments = ref(new Set<string>())
async function handleAttachment(messageId: string, index: number, action: AttachmentAction) {
  const key = messageId + ':' + index
  if (pendingAttachments.value.has(key)) return
  pendingAttachments.value.add(key)
  try {
    const result = await api.attachment({ ...props.snapshot.context }, props.account, messageId, index, action)
    if (result === 'saved') showToast('附件已保存', { tone: 'success' })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    showToast(message.replace(/^Error invoking remote method '[^']+': Error: /, ''), { tone: 'error' })
  } finally {
    pendingAttachments.value.delete(key)
  }
}
const messages = ref<MessageView[]>([]),
  before = ref<TimelineCursor | null>(null)
const listing = ref(true),
  reading = ref(false),
  listError = ref(''),
  readError = ref('')
const compose = ref(false),
  address = ref(''),
  scroller = ref<HTMLElement>(),
  newMail = ref(false)
useVisibleMail(
  scroller,
  () => !!props.covered || !!editor.value?.expanded || !!remarkTarget.value,
  () => selected.value,
  () => messages.value,
  async (ids) => {
    await api.markRead({ ...props.snapshot.context }, props.account, selected.value, ids)
  },
  (e) => showToast(String(e), { tone: 'error' }),
)
const originalPage = ref(false)
const highlighted = ref('')
const bodyPreviewLength = 900
const expandedBodies = ref(new Set<string>())
const followingLatest = ref(true)
const historyContent = ref<HTMLElement>()
let lastScrollTop = 0
function focusOriginal(id: string) {
  const row = scroller.value?.querySelector<HTMLElement>(`[data-message="${CSS.escape(id)}"]`)
  if (!row) return false
  followingLatest.value = false
  highlighted.value = id
  row.focus({ preventScroll: true })
  row.scrollIntoView({ block: 'center' })
  return true
}
function jumpToOriginal(target: ReplyTarget) {
  if (selected.value === target.contact && focusOriginal(target.id)) return
  if (selected.value !== target.contact) {
    contactSearch.value = ''
    select(target.contact, target.id)
  } else void load('original', target.id)
}
let listRequest = 0,
  pageRequest = 0
const clock = (date: string) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = (date: string) => new Date(date).toLocaleDateString()
function bottom() {
  const el = scroller.value
  followingLatest.value = true
  if (el) {
    el.scrollTop = el.scrollHeight
    lastScrollTop = el.scrollTop
  }
  newMail.value = false
}
function trackScroll() {
  const el = scroller.value
  if (!el || !el.clientHeight || el.scrollTop === lastScrollTop) return
  updateScrollPosition(el)
}
function updateScrollPosition(el: HTMLElement) {
  lastScrollTop = el.scrollTop
  followingLatest.value = !originalPage.value && el.scrollHeight - el.clientHeight - el.scrollTop <= 2
  if (followingLatest.value) newMail.value = false
}
async function toggleBody(id: string, event: MouseEvent) {
  const el = scroller.value
  const button = event.currentTarget as HTMLButtonElement
  if (!el) return
  const expanding = !expandedBodies.value.has(id)
  const top = el.scrollTop
  const buttonTop = button.getBoundingClientRect().top
  followingLatest.value = false
  if (expanding) expandedBodies.value.add(id)
  else expandedBodies.value.delete(id)
  await nextTick()
  if (!el.contains(button)) return
  // Keep the reading position on expand and the clicked control in view on collapse.
  if (expanding) el.scrollTop = top
  else el.scrollTop += button.getBoundingClientRect().top - buttonTop
  updateScrollPosition(el)
}
let historyResize: ResizeObserver | undefined
onMounted(() => {
  historyResize = new ResizeObserver(() => {
    if (!scroller.value?.clientHeight) return
    trackScroll()
    if (followingLatest.value) bottom()
  })
  historyResize.observe(scroller.value!)
  historyResize.observe(historyContent.value!)
})
onBeforeUnmount(() => historyResize?.disconnect())
function visibleAnchor() {
  const el = scroller.value
  if (!el) return
  const top = el.getBoundingClientRect().top
  for (const row of el.querySelectorAll<HTMLElement>('[data-message]')) {
    if (row.getBoundingClientRect().bottom >= top)
      return { row: row.dataset.message, offset: row.getBoundingClientRect().top - top }
  }
}
async function load(mode: 'open' | 'older' | 'update' | 'original', aroundId?: string, exact = false) {
  const contact = selected.value
  if (!contact) return
  const request = ++pageRequest
  const ctx = { ...props.snapshot.context },
    account = props.account
  const earliest = messages.value[0]
  const newest = messages.value.at(-1)?.id
  let cursor = mode === 'older' && before.value ? { ...before.value } : undefined
  reading.value = true
  readError.value = ''
  try {
    let items: MessageView[] = []
    let more: TimelineCursor | null
    do {
      const page = await api.timeline(ctx, account, contact, cursor, cursor ? undefined : aroundId)
      if (request !== pageRequest) return
      items = page.messages.concat(items)
      more = page.before
      cursor = more ?? undefined
    } while (
      mode === 'update' &&
      earliest &&
      more &&
      (more.at > earliest.at || (more.at === earliest.at && more.id > earliest.id))
    )
    const el = scroller.value
    trackScroll()
    const follow = mode === 'open' || (mode === 'update' && !aroundId && followingLatest.value)
    followingLatest.value = follow
    const anchor = visibleAnchor()
    if (mode === 'older') items = items.concat(messages.value)
    if (mode === 'update' && !aroundId && !follow && newest && newest !== items.at(-1)?.id) newMail.value = true
    if (mode === 'original' || mode === 'open') {
      originalPage.value = mode === 'original'
      highlighted.value = ''
      newMail.value = false
    }
    messages.value = items
    before.value = more
    await nextTick()
    if (request !== pageRequest) return
    if (mode === 'original' && aroundId) {
      if (!focusOriginal(aroundId) && exact) readError.value = '原邮件已不存在'
    }
    else if (follow) bottom()
    else if (anchor && el) {
      const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message]')).find(
        (n) => n.dataset.message === anchor.row,
      )
      if (row)
        el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
    }
  } catch (e) {
    if (!exact && request === pageRequest && mode === 'original' && String(e).includes('找不到原邮件')) {
      void load('open')
    } else if (request === pageRequest) readError.value = String(e)
  } finally {
    if (request === pageRequest) reading.value = false
  }
}
function select(id: string, aroundId?: string, exact = false) {
  expandedBodies.value.clear()
  followingLatest.value = !aroundId
  originalPage.value = false
  highlighted.value = ''
  pageRequest++
  selected.value = id
  temporary.value = ''
  compose.value = false
  messages.value = []
  before.value = null
  newMail.value = false
  readError.value = ''
  reading.value = false
  if (id) void load(aroundId ? 'original' : 'open', aroundId, exact)
}
function openAddress() {
  const email = address.value.trim()
  if (!email) return
  const existing = contacts.value.find((c) => key(c.email) === key(email))
  select(existing?.id ?? '')
  if (!existing) temporary.value = email
  address.value = ''
}
async function refresh() {
  const request = ++listRequest
  listError.value = ''
  try {
    const ctx={...props.snapshot.context}
    const [rows, drafts] = await Promise.all([api.conversations(ctx,props.account),api.temporaryDrafts(ctx,props.account)])
    if(request === listRequest) temporaryDrafts.value=drafts
    if (request !== listRequest) return
    const previous = current.value
    contacts.value = rows
    if (temporary.value) {
      const matched = rows.find((r) => key(r.email) === key(temporary.value))
      if (matched) select(matched.id)
    } else if (!current.value) {
      // A requested message is selected by the navigation watcher once contacts load.
      if (!pendingMailTarget.value?.suggestion) select(rows[0]?.id ?? '')
    }
    else if (originalPage.value && highlighted.value && current.value.revision !== previous?.revision)
      void load('update', highlighted.value)
    else if (!originalPage.value && (current.value.unread !== previous?.unread || current.value.count !== previous?.count || current.value.lastId !== previous?.lastId || current.value.revision !== previous?.revision))
      void load('update')
  } catch (e) {
    if (request === listRequest) listError.value = String(e)
  } finally {
    if (request === listRequest) listing.value = false
  }
}
const { records: translations, collapsed: collapsedTranslations, translate, retry: retryTranslation, cancel: cancelTranslation, toggle: toggleTranslation } =
  useMailTranslations(api, () => props.snapshot.context, () => props.account, selected, messages)
function viewTranslation(message: MessageView) {
  const record = translations.value[message.id]
  if (record?.session_id) openExecutionHistory({
    kind: 'mail', id: message.id, name: message.subject ? '邮件翻译 · ' + message.subject : '邮件翻译',
    context: { ...props.snapshot.context }, account: props.account, attempt: record.attempt_id,
  })
}
const pageActive = ref(true)
let refreshedForTarget: typeof pendingMailTarget.value
onActivated(() => {
  pageActive.value = true
})
onDeactivated(() => {
  pageActive.value = false
  remarkDialog.value?.close()
})
watch(
  [
    pendingMailTarget,
    contacts,
    listing,
    pageActive,
    () => editor.value?.editingTemplate,
    () => editor.value?.importingImage,
    () => editor.value?.busy,
  ],
  async () => {
    const target = pendingMailTarget.value
    if (
      !target ||
      !pageActive.value ||
      listing.value ||
      props.account !== target.account ||
      props.snapshot.context.root !== target.context.root ||
      props.snapshot.context.generation !== target.context.generation ||
      editor.value?.editingTemplate ||
      editor.value?.importingImage ||
      editor.value?.busy
    )
      return
    if (!contacts.value.some((c) => c.id === target.contact)) {
      if (target.suggestion) {
        if (refreshedForTarget !== target) {
          refreshedForTarget = target
          listing.value = true
          await refresh()
          return
        }
        pendingMailTarget.value = undefined
        showToast(listError.value || '原邮件的联系人已不存在', { tone: 'error' })
      }
      return
    }
    await leaveEditor(() => {
      if (!pageActive.value || pendingMailTarget.value !== target) return
      pendingMailTarget.value = undefined
      emit('navigate')
      editor.value?.collapse()
      contactSearch.value = ''
      select(target.contact, target.message, target.suggestion)
    })
  },
  { flush: 'post' },
)
watch(() => props.snapshot, refresh, { immediate: true })
onBeforeUnmount(() => {
  pageActive.value = false
  listRequest++
  pageRequest++
})
</script>
<template>
  <div class="threads">
    <aside aria-label="联系人列表">
      <header class="inbox-heading">
        <div>
          <h1>邮箱</h1>
          <div class="account" :title="accountEmail">{{ accountEmail }}</div>
        </div>
        <button class="compose" :aria-expanded="compose" @click="compose = !compose">
          <Icon name="plus" :size="15" />新会话
        </button>
      </header>
      <form v-if="compose" @submit.prevent="leaveEditor(openAddress)">
        <label>收件邮箱<input v-model="address" type="email" required placeholder="name@example.com" /></label
        ><button>打开</button>
      </form>
      <div v-if="compose && temporaryDrafts.length" class="pending-drafts">
        <small>未发送的草稿</small>
        <button v-for="email in temporaryDrafts" :key="email" @click="leaveEditor(()=>{address=email;openAddress()})">{{email}}</button>
      </div>
      <h2 class="list-title">最近会话</h2>
      <label class="contact-search">
        <Icon name="search" :size="15" aria-hidden="true" />
        <input
          v-model="contactSearch"
          type="search"
          aria-label="按备注、姓名或邮箱搜索联系人"
          placeholder="搜索备注、姓名或邮箱"
          @keydown.esc="contactSearch = ''"
        />
      </label>
      <p v-if="listError" role="alert">{{ listError }} <button @click="refresh">重试</button></p>
      <p v-else-if="listing">正在读取本地往来…</p>
      <p v-else-if="!contacts.length">还没有邮件往来</p>
      <p v-else-if="!visibleContacts.length" role="status">没有找到匹配的联系人</p>
      <div class="list">
        <div v-for="c in visibleContacts" :key="c.id" class="contact-row">
          <button
            class="person"
            :title="c.email"
            :class="{ active: selected === c.id }"
            :aria-pressed="selected === c.id"
            @click="leaveEditor(()=>select(c.id))"
          >
            <span class="avatar" :style="{ backgroundColor: avatarTone(c.email) }">{{
              initials(c.remark || c.name || c.email.split('@')[0])
            }}</span>
            <span class="summary"
              ><strong>{{ contactName(c) }}</strong
              ><span>{{ c.draftPreview ? '草稿 · '+c.draftPreview : c.count === 0 ? '暂无邮件往来' : c.preview }}</span></span
            >
            <span class="meta"
              ><small v-if="c.lastAt">{{
                day(c.lastAt) === day(new Date().toISOString()) ? clock(c.lastAt) : day(c.lastAt)
              }}</small
              ><b v-if="c.unread">{{ c.unread }}</b></span
            >
          </button>
          <button
            type="button"
            class="pin"
            :class="{ pinned: c.pinned }"
            :title="c.pinned ? '取消置顶' : '置顶联系人'"
            :aria-label="'置顶联系人 ' + contactName(c)"
            :aria-pressed="c.pinned"
            :disabled="pendingPins.has(c.id)"
            @click="togglePin(c)"
          ><Icon name="pin" :size="13" /></button>
        </div>
      </div>
      <footer>
        <button class="status" @click="leaveEditor(()=>emit('settings'))">{{ syncLabel }}</button>
        <button class="tool" aria-label="邮箱设置" title="邮箱设置" @click="leaveEditor(()=>emit('settings'))">
          <Icon name="settings" :size="15" />
        </button>
        <button
          class="tool"
          aria-label="重新同步"
          title="重新同步"
          :disabled="busy || snapshot.running"
          @click="$emit('sync')"
        >
          <Icon name="refresh-cw" :size="15" />
        </button>
      </footer>
    </aside>
    <main>
      <header v-if="current || temporary">
        <div>
          <div class="contact-heading">
            <strong :title="current ? contactName(current) : temporary">{{ current ? contactName(current) : temporary }}</strong>
            <button v-if="current" class="tool" type="button" title="修改备注名" aria-label="修改备注名"
              @click="editRemark(current)"><Icon name="pencil" :size="15" /></button>
          </div>
          <small v-if="contactSubtitle" :title="contactSubtitle">{{ contactSubtitle }}</small>
        </div>
        <button v-if="originalPage" class="return-latest" @click="load('open')">返回最新邮件</button>
      </header>
      <p v-if="temporary || current?.count === 0">与此地址暂无邮件往来。</p>
      <p v-else-if="!current && !listing">选择联系人查看邮件往来。</p>
      <p v-if="readError" role="alert">{{ readError }} <button @click="load('update')">重新读取</button></p>
      <div ref="scroller" class="history" :class="{ following: followingLatest }" @scroll="trackScroll">
        <div ref="historyContent" class="history-content">
          <button v-if="before" class="older" :disabled="reading" @click="load('older')">加载更早邮件</button>
          <p v-if="reading && !messages.length">正在读取邮件…</p>
          <template v-for="(m, index) in messages" :key="m.id">
            <div v-if="!index || day(m.at) !== day(messages[index - 1].at)" class="date">
              {{ formattedDay(m.at) }}
            </div>
            <article :data-message="m.id" :data-unread="!!m.unread" tabindex="-1" :class="{ out: m.outgoing, highlighted: highlighted === m.id }">
              <div class="byline">
                {{ m.outgoing ? '我' : m.from ? addressName(m.from) : '发件人' }} · {{ clock(m.at) }}
              </div>
              <div class="bubble">
                <div class="cite">
                  <button type="button" title="翻译为中文" :aria-label="'翻译为中文：' + m.subject" @click="translate(m.id)">
                    <Icon name="languages" :size="16" />
                  </button>
                  <button
                    v-if="m.quoteSource"
                    type="button"
                    title="引用回复"
                    :aria-label="'引用回复：' + m.subject"
                    @click="editor?.cite(m.quoteSource)"
                  ><Icon name="reply" :size="16" /></button>
                </div>
                <strong>{{ m.subject }}</strong>
                <small v-if="m.delivery?.rejected?.length">部分收件人未接受 · {{m.delivery.rejected.join('、')}}</small>
                <details>
                  <summary :title="'展开收件详情'">
                    收件人：{{
                      m.to
                        .map((a) => (key(a.email) === key(accountEmail) ? '我' : addressName(a)))
                        .join('、') || '—'
                    }}<template v-if="m.cc.length"
                      >　抄送：{{ m.cc.map(addressName).join('、') }}</template
                    >
                    <Icon name="chevron-down" :size="12" />
                  </summary>
                  <div v-if="m.source">
                    来自开发信审核 · {{ products.find(p => p.id === m.source?.product_id)?.name || m.source.product_id }} · {{ m.source.lead_id }}
                    <button type="button" class="reply-link" @click="viewReview(m.source)">查看草稿</button>
                  </div>
                  <div v-if="m.from">发件人　{{ m.from.email }}</div>
                  <div>收件人　{{ m.to.map((a) => a.email).join('、') || '—' }}</div>
                  <div v-if="m.cc.length">抄送　{{ m.cc.map((a) => a.email).join('、') }}</div>
                  <div v-if="m.bcc.length">密送　{{ m.bcc.map((a) => a.email).join('、') }}</div>
                  <div v-if="m.delivery?.accepted?.length">服务器已接受　{{ m.delivery.accepted.join('、') }}</div>
                  <div v-if="m.delivery?.rejected?.length">服务器已拒绝　{{ m.delivery.rejected.join('、') }}</div>
                </details>
                <button v-if="m.replyTo" class="reply-link" @click="jumpToOriginal(m.replyTo)">
                  查看原邮件 · {{ m.replyTo.subject }}
                </button>
                <HtmlMailBody v-if="m.html" :html="m.html" :subject="m.subject" />
                <template v-else-if="m.body.length > bodyPreviewLength">
                  <p :id="'mail-body-' + m.id">{{ expandedBodies.has(m.id) ? m.body : m.body.slice(0, bodyPreviewLength) }}</p>
                  <button
                    type="button"
                    class="body-toggle"
                    :aria-expanded="expandedBodies.has(m.id)"
                    :aria-controls="'mail-body-' + m.id"
                    @click="toggleBody(m.id, $event)"
                  >{{ expandedBodies.has(m.id) ? '收起全文' : '展开全文' }}</button>
                </template>
                <p v-else>{{ m.body || (m.attachments.length || m.quote ? '' : '无正文') }}</p>
                <details v-if="m.quote">
                  <summary>引用原文</summary>
                  <p>{{ m.quote }}</p>
                </details>
                <div v-for="(a, i) in m.attachments" :key="i" class="file">
                  <button
                    class="file-open"
                    :disabled="!a.previewable || pendingAttachments.has(m.id + ':' + i)"
                    :title="a.previewable ? '用系统默认应用打开 ' + a.filename : a.filename"
                    @click="handleAttachment(m.id, i, 'open')"
                  ><Icon name="file-text" :size="16" /> {{ a.filename }}</button>
                  <small>{{ (a.size_bytes / 1024).toFixed(1) }} KB</small>
                  <button v-if="a.available" class="file-save" :aria-label="'另存为 ' + a.filename"
                    :disabled="pendingAttachments.has(m.id + ':' + i)" @click="handleAttachment(m.id, i, 'save')"
                  >另存为</button>
                  <small v-else>本地不可用</small>
                </div>
                <MailTranslationBody v-if="translations[m.id]" :record="translations[m.id]!" :collapsed="collapsedTranslations.has(m.id)"
                  @history="viewTranslation(m)" @toggle="toggleTranslation(m.id)" @retry="retryTranslation(m.id)" @cancel="cancelTranslation(m.id)" />
                <div v-if="!m.outgoing && m.unread !== undefined" class="read-state">
                  {{ m.unread ? '未读' : '已读' }}
                </div>
              </div>
            </article>
          </template>
        </div>
      </div>
      <button v-if="newMail" class="latest" @click="bottom">查看新消息 ↓</button>
      <MailComposer v-if="composerEmail" ref="editor" :key="key(composerEmail)" :snapshot="snapshot" :account="account"
        :self="accountEmail" :email="composerEmail" @jump="jumpToOriginal" @changed="refresh"/>
    </main>
    <dialog ref="remarkDialog" class="remark-dialog" aria-labelledby="mail-remark-title"
      @close="remarkTarget = undefined" @cancel="savingRemark && $event.preventDefault()">
      <form @submit.prevent="saveRemark">
        <h2 id="mail-remark-title">修改备注名</h2>
        <p>{{ [remarkTarget?.name, remarkTarget?.email].filter(Boolean).join(' · ') }}</p>
        <label>备注名
          <input ref="remarkInput" v-model="remarkDraft" :maxlength="MAX_CONTACT_REMARK_LENGTH"
            :disabled="savingRemark" aria-describedby="mail-remark-hint" autofocus />
        </label>
        <small id="mail-remark-hint">清空并保存可恢复原名称。</small>
        <p v-if="remarkError" role="alert">{{ remarkError }}</p>
        <div class="remark-actions">
          <button type="button" :disabled="savingRemark" @click="remarkDialog?.close()">取消</button>
          <button :disabled="savingRemark">{{ savingRemark ? '正在保存…' : '保存' }}</button>
        </div>
      </form>
    </dialog>
  </div>
</template>
<style scoped>
.threads {
  --rail: light-dark(#f5f6f8, #1c1e22);
  --canvas: light-dark(#fff, #17191d);
  --bubble: light-dark(#f1f3f6, #26292f);
  --out: light-dark(#e5eeff, #253650);
  --selected: light-dark(#dde8fb, #28354a);
  --chip: light-dark(#e1e5ec, #343942);
  --soft-blue: light-dark(#244f96, #bfd4ff);
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: clamp(174px, 28.4%, 346px) minmax(0, 1fr);
  overflow: hidden;
  container-type: inline-size;
}

aside,
main {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
aside {
  background: var(--rail);
  border-right: 1px solid var(--border);
}
main {
  background: var(--canvas);
  position: relative;
}
button,
input {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
  border: 0;
  background: transparent;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible,
summary:focus-visible,
input:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: -2px;
}
h1,
h2,
p {
  margin: 0;
}
.inbox-heading {
  padding: 22px 22px 14px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.inbox-heading > div {
  min-width: 0;
}
h1 {
  font-size: 24px;
  line-height: 1.3;
}
.account,
main header small {
  margin-top: 7px;
  display: block;
  color: var(--text-secondary);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.compose,
.latest,
form button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  padding: 8px 12px;
  background: var(--selected);
  color: var(--soft-blue);
  border-radius: 6px;
  font-weight: 600;
}
.compose:hover,
.latest:hover {
  filter: brightness(1.1);
}
.list-title {
  font-size: 12px;
  color: var(--text-secondary);
  padding: 18px 22px 12px;
  font-weight: 600;
}
.contact-search {
  position: relative;
  margin: 0 21px 10px;
}
.contact-search svg {
  position: absolute;
  left: 9px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-secondary);
  pointer-events: none;
}
.contact-search input {
  box-sizing: border-box;
  padding-left: 30px;
  font-size: 13px;
}
.list,
.history {
  min-height: 0;
  overflow: auto;
  flex: 1;
}
.list {
  padding: 0 9px;
}
.contact-row {
  position: relative;
  margin-bottom: 6px;
  --avatar-end: 54px;
}
.pin {
  position: absolute;
  left: calc(var(--avatar-end) - 16px);
  top: calc(50% + 2px);
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 50%;
  background: var(--bg-panel);
  color: var(--text-secondary);
  opacity: 0;
  pointer-events: none;
}
.contact-row:hover .pin, .contact-row:focus-within .pin, .pin.pinned {
  opacity: 1;
  pointer-events: auto;
}
.pin:is(:hover, :focus-visible), .pin.pinned {
  color: var(--soft-blue);
  background: var(--selected);
}
@media (hover: none) {
  .pin { opacity: 1; pointer-events: auto; }
}
.person {
  width: 100%;
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  align-content: center;
  align-items: center;
  gap: 4px 12px;
  text-align: left;
  padding: 10px 12px;
  min-height: 77px;
  border-radius: 8px;
}
.person:hover,
.tool:hover {
  background: var(--bg-hover);
}
.person.active {
  background: var(--selected);
}
.avatar {
  grid-row: span 2;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  color: #f1f5fa;
  font-weight: 600;
}
.summary,
.meta {
  display: contents;
}
.summary strong,
.summary > span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.summary strong {
  grid-area: 1/2;
  font-size: 14px;
}
.summary > span {
  grid-area: 2/2/3/4;
}
.person:has(.meta b) .summary > span {
  grid-column-end: 3;
}
.meta small {
  grid-area: 1/3;
}
.meta b {
  grid-area: 2/3;
  justify-self: end;
  background: #3768ca;
  color: white;
  border-radius: 99px;
  padding: 1px 6px;
  font-size: 11px;
}
.summary > span,
.meta small,
.byline,
.date,
summary,
footer button {
  font-size: 12px;
  color: var(--text-secondary);
}
footer {
  padding: 10px 17px;
  display: flex;
  gap: 3px;
  align-items: center;
}
.status {
  margin-right: auto;
  text-align: left;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0;
}
.tool {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
}
form {
  padding: 0 16px;
  display: flex;
  gap: 6px;
  align-items: flex-end;
}
form label {
  min-width: 0;
  font-size: 12px;
}
input {
  width: 100%;
  background: var(--bg-input);
  border: 1px solid var(--border);
  padding: 7px;
  border-radius: 5px;
}
main header {
  padding: 16px clamp(16px, 3cqw, 36px);
  border-bottom: 1px solid var(--border);
  min-height: 86px;
  display: flex;
  align-items: center;
  overflow-wrap: anywhere;
}
main header div {
  min-width: 0;
}
main header strong {
  font-size: 22px;
  line-height: 1.25;
}
.contact-heading {
  display: flex;
  align-items: center;
  gap: 6px;
}
.contact-heading .tool {
  flex: none;
  color: var(--text-secondary);
}
.contact-heading strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.remark-dialog {
  width: min(360px, 90vw);
  color: var(--text);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 20px;
}
.remark-dialog::backdrop {
  background: rgb(0 0 0 / 42%);
}
.remark-dialog form, .remark-dialog label {
  display: grid;
  align-items: stretch;
  gap: 8px;
  padding: 0;
}
.remark-dialog p, .remark-dialog small {
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.remark-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.remark-actions button {
  padding: 6px 12px;
  border-radius: 5px;
  background: var(--bg-hover);
}
.remark-actions button:last-child {
  color: var(--soft-blue);
  background: var(--selected);
}
.history {
  padding: 12px clamp(16px, 3cqw, 36px) 22px;
}
.history.following {
  overflow-anchor: none;
}
.history-content {
  display: flow-root;
}
.date,
.older {
  display: block;
  text-align: center;
  margin: 0 auto 16px;
}
.older,
.latest {
  color: var(--soft-blue);
}
.older {
  font-size: 12px;
}
.read-state {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 5px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}
article[data-unread='true'] .read-state {
  color: var(--soft-blue);
}
article[data-unread='true'] .read-state::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}
.byline {
  margin-bottom: 7px;
}
.bubble {
  position: relative;
  background: var(--bubble);
  border-radius: 12px;
  padding: 13px 17px;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.6;
}
.reply-link,
.return-latest {
  padding: 6px 8px;
  border-radius: 5px;
  color: var(--soft-blue);
  background: var(--selected);
  font-size: 12px;
}
.reply-link {
  display: block;
  margin-top: 8px;
  text-align: left;
  overflow-wrap: anywhere;
  border-left: 2px solid currentColor;
}
.return-latest {
  margin-left: auto;
}
.highlighted .bubble {
  outline: 2px solid var(--soft-blue);
}
.bubble strong {
  font-size: 15px;
}
.bubble p {
  white-space: pre-wrap;
  margin: 8px 0 0;
}
.bubble details {
  margin-top: 5px;
}
.body-toggle {
  display: block;
  margin-top: 5px;
  padding: 0;
  color: var(--soft-blue);
  font-size: 12px;
}
.body-toggle:hover {
  text-decoration: underline;
}
.bubble details div {
  font-size: 12px;
  color: var(--text-secondary);
}
summary {
  cursor: pointer;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
summary svg {
  display: inline-block;
  vertical-align: middle;
}
.file {
  display: flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  max-width: 100%;
  margin-top: 12px;
  border-radius: 6px;
  background: var(--chip);
  padding: 7px 10px;
  font-size: 12px;
}
.cite {
  position: absolute;
  inset-inline-start: 100%;
  top: 50%;
  transform: translateY(-50%);
  width: var(--cite-width);
  padding: 0;
  display: grid;
  place-items: center;
  color: var(--text-secondary);
  border-radius: 6px;
  opacity: 0;
  pointer-events: none;
}
.out .cite {
  inset-inline-start: auto;
  inset-inline-end: 100%;
}
article:hover .cite,
article:focus-within .cite {
  opacity: 1;
  pointer-events: auto;
}
.cite button { display: grid; place-items: center; width: var(--cite-width); height: 27px; border-radius: 5px; }
.cite button:is(:hover, :focus-visible) {
  background: var(--bg-hover);
  color: var(--soft-blue);
}
@media (hover: none) {
  .cite {
    opacity: 1;
    pointer-events: auto;
  }
}
.pending-drafts { display:grid; gap:3px; padding:6px 16px; }
.pending-drafts button { text-align:left; overflow-wrap:anywhere; }
.file-open {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 0;
  text-align: left;
  overflow-wrap: anywhere;
}
.file-open svg { flex-shrink: 0; }
.file-open:enabled:hover, .file-save:hover { text-decoration: underline; }
.file-save { color: var(--soft-blue); white-space: nowrap; }
.file small {
  white-space: nowrap;
}
article:has(.html-body) { width: min(700px, 89%); }
.out {
  margin-left: auto;
}
.out .bubble {
  background: var(--out);
}
.out .byline {
  text-align: right;
}
article {
  --cite-width: 32px;
  width: fit-content;
  max-width: min(89%, calc(100% - var(--cite-width)));
  margin-bottom: 20px;
}
.latest {
  position: absolute;
  bottom: 12px;
  right: 20px;
}
.history > p,
aside > p,
main > p {
  padding: 12px 18px;
  color: var(--text-secondary);
}
@container (max-width:640px) {
  .inbox-heading {
    padding: 16px 10px;
    gap: 4px;
  }
  .compose {
    padding: 6px;
    font-size: 12px;
  }
  .contact-row { --avatar-end: 36px; }
  .person {
    grid-template-columns: 30px minmax(0, 1fr) auto;
    gap: 3px 6px;
    padding: 7px;
    min-height: 64px;
  }
  .avatar {
    width: 30px;
    height: 34px;
    border-radius: 9px;
  }
  .list-title {
    padding: 10px;
  }
  .contact-search {
    margin-inline: 10px;
  }
  .meta small {
    font-size: 10px;
  }
  .list {
    padding: 0 4px;
  }
  footer {
    padding: 7px;
  }
  .history {
    padding: 12px;
  }
  article {
    max-width: min(95%, calc(100% - var(--cite-width)));
  }
}
</style>
