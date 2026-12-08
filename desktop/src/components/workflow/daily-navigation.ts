import { shallowRef } from 'vue'
import { useMainViewTabs } from '../../composables/useMainViewTabs'
import { useWorkspace } from '../../composables/useWorkspace'
import { pendingMailTarget } from '../mailbox/mail-navigation'
import type { DailyDestination, DailyItemRef } from '../../../shared/daily-suggestions'

// The review tab can be cached while the user is acting on a suggestion at Home.
export const unsavedReview = shallowRef<{
  product: string; lead: string; recipient: string; draftId?: string; discard: () => void
}>()

export const pendingRelease = shallowRef<{
  root: string; commit: Extract<DailyDestination, { kind: 'site_commit' }>
}>()

export const pendingSeo = shallowRef<{
  ref: DailyItemRef; target: Extract<DailyDestination, { kind: 'website_seo' }>
}>()

let navigationSequence = 0

export function useDailySuggestionNavigation() {
  const tabs = useMainViewTabs()
  const { selectProduct, activeProductId } = useWorkspace()

  return async (row: DailyItemRef, current: () => boolean, discardApproved = false) => {
    const request = ++navigationSequence
    const productBefore = activeProductId.value
    const valid = (product = productBefore) => current() && request === navigationSequence && activeProductId.value === product
    const target = await window.ftcs!.resolveDailySuggestionTarget(row)
    if (!valid()) return
    if (target.kind === 'website_seo') {
      pendingRelease.value = undefined
      pendingSeo.value = { ref: row, target }
      await tabs.openPageTab('site')
      return
    }
    if (target.kind === 'website' || target.kind === 'site_commit') pendingSeo.value = undefined
    if (target.kind === 'library') await tabs.openPageTab('input')
    else if (target.kind === 'mailbox') await tabs.openPageTab('mailbox')
    else if (target.kind === 'website') {
      pendingRelease.value = undefined
      await tabs.openPageTab('site')
    } else if (target.kind === 'mail_message') {
      const state = await window.ftcs!.mailbox.snapshot()
      if (!valid()) return
      if (state.active !== target.account_id || state.context.root !== row.workspaceContext.root)
        throw new Error('当前托管邮箱已改变')
      pendingMailTarget.value = { context: state.context, account: target.account_id, contact: target.contact_id, message: target.message_id, suggestion: true }
      await tabs.openPageTab('mailbox')
    } else if (target.kind === 'site_commit') {
      pendingRelease.value = { root: row.workspaceContext.root, commit: target }
      await tabs.openPageTab('site')
    } else {
      const edits = unsavedReview.value
      if (edits && (edits.product !== target.product_id || (target.kind === 'outreach_draft' &&
          (edits.lead !== target.lead_id || edits.recipient !== target.recipient_key || edits.draftId !== target.draft_id)))) {
        if (!discardApproved) return 'confirm' as const
        edits.discard()
      }
      if (target.product_id !== activeProductId.value) {
        await selectProduct(target.product_id)
        if (!valid(target.product_id)) return
      }
      if (target.kind === 'explore') await tabs.openPageTab('explore')
      else if (target.kind === 'profile') await tabs.openPageTab('profile')
      else if (target.kind === 'leads') await tabs.openPageTab('leads')
      else {
        const query = { productId: target.product_id, leadId: target.lead_id, suggestion: row.itemId + '/' + request }
        if (target.kind === 'lead') await tabs.openPageTab('leads', query)
        else await tabs.openPageTab('email', { ...query, recipientKey: target.recipient_key, draftId: target.draft_id })
      }
    }
  }
}
