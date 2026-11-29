import { shallowRef } from 'vue'
import type { DailyDestination } from '../../../shared/daily-suggestions'

// The review tab can be cached while the user is acting on a suggestion at Home.
export const unsavedReview = shallowRef<{
  product: string; lead: string; recipient: string; draftId?: string; discard: () => void
}>()

export const pendingRelease = shallowRef<{
  root: string; commit: Extract<DailyDestination, { kind: 'site_commit' }>
}>()
