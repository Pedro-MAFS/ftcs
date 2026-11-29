<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute, RouterView } from 'vue-router'
import TitleBar from './TitleBar.vue'
import ActivityRail from './ActivityRail.vue'
import Sidebar from './Sidebar.vue'
import LayoutSplitter from './LayoutSplitter.vue'
import MainTabBar from './MainTabBar.vue'
import AgentPanel from './AgentPanel.vue'
import StatusBar from './StatusBar.vue'
import UpdateBanner from '../update/UpdateBanner.vue'
import { useWorkspace } from '../../composables/useWorkspace'
import { useWorkspaceLayout } from '../../composables/useWorkspaceLayout'
import { isBusinessPage, useMainViewTabs } from '../../composables/useMainViewTabs'
import { useDefaultLanding } from '../../composables/useDefaultLanding'
import { useUpdateCheck } from '../../composables/useUpdateCheck'

import { pendingMailTarget } from '../mailbox/mail-navigation'
import ConfirmDialog from '../shared/ConfirmDialog.vue'
import { useDailySuggestionNavigation } from '../workflow/daily-navigation'
import { localDay, type DailyItemRef } from '../../../shared/daily-suggestions'
import { showToast } from '../../composables/useToast'

const route = useRoute()
const { setAgentContext } = useWorkspace()
const { settle, landingSettled } = useDefaultLanding()
const { bootstrapUpdateCheck } = useUpdateCheck()
const { fill, exitFill, widths, setBodyWidth, noteSettingsOpen, replaceLayout } = useWorkspaceLayout()
const { activeTab, settingsCover, cachedViewNames, applyPublishedTabs, openPageTab } = useMainViewTabs()

const bodyRef = ref<HTMLElement | null>(null)
const layoutReady = ref(false)
let bodyObserver: ResizeObserver | null = null
let stopMailNavigation: (() => void) | undefined
const navigateSuggestion = useDailySuggestionNavigation()
const discardFor = shallowRef<DailyItemRef>()
let suggestionRequest = 0
async function openSuggestion(row: DailyItemRef, discardApproved = false) {
  const request = ++suggestionRequest
  const page = route.name
  discardFor.value = undefined
  if (fill.value === 'agent') exitFill()
  const current = () => request === suggestionRequest && page === route.name && row.date === localDay()
  try {
    if (await navigateSuggestion(row, current, discardApproved) === 'confirm' && current()) discardFor.value = row
  } catch (error) {
    if (request === suggestionRequest) showToast(String(error instanceof Error ? error.message : error)
      .replace(/^Error invoking remote method '[^']+': Error: /, ''), { tone: 'error' })
  }
}
watch([layoutReady, landingSettled], ([ready, settled], _, cleanup) => {
  if (ready && settled) {
    const stop = window.ftcs?.onOpenDailySuggestion?.(row => void openSuggestion(row))
    if (stop) cleanup(stop)
  }
}, { flush: 'post' })
let stopBrowserTabs: (() => void) | null = null
const settingsOpen = computed(() => route.name === 'settings' || settingsCover.value)

watch(
  settingsOpen,
  (open) => {
    noteSettingsOpen(open)
  },
  { immediate: true },
)

watch(
  [activeTab, settingsCover],
  () => {
    if (settingsCover.value) return
    const tab = activeTab.value
    if (!tab || tab.kind !== 'page' || !isBusinessPage(tab.page)) return
    setAgentContext(tab.page)
  },
  { immediate: true },
)

watch([activeTab, settingsCover, fill], () => {
  const tab = activeTab.value
  const show = fill.value !== 'agent' && !settingsCover.value && tab?.kind === 'browser'
  if (show) return
  void window.ftcs?.setBuiltinBrowserSlot?.({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    visible: false,
    browserKey: tab?.kind === 'browser' ? tab.browserKey : '',
  })
})

onMounted(() => {
  stopMailNavigation = window.ftcs?.mailbox?.onOpen(async target => {
    const state = await window.ftcs!.mailbox.snapshot().catch(() => undefined)
    if (!state || state.active !== target.account || state.context.root !== target.context.root ||
        state.context.generation !== target.context.generation ||
        state.accounts.find(account => account.id === target.account)?.notifications === false) return
    if (fill.value === 'agent') exitFill()
    await openPageTab('mailbox')
    pendingMailTarget.value = target
  })
  void bootstrapUpdateCheck()
  void settle()
  const apply = window.ftcs?.onBuiltinBrowserTabs
  if (apply) {
    stopBrowserTabs = apply((payload) => {
      void applyPublishedTabs(payload)
    })
  }
  void window.ftcs?.getBuiltinBrowserTabs?.().then((payload) => {
    void applyPublishedTabs(payload)
  })
  void (async () => {
    try {
      const stored = await window.ftcs?.getMainViewLayout?.()
      if (stored) replaceLayout(stored)
    } catch {
      // 读失败按默认比例显示，不把默认值写回去。
    } finally {
      layoutReady.value = true
    }
    await nextTick()
    const el = bodyRef.value
    if (!el || typeof ResizeObserver === 'undefined') return
    const publish = () => setBodyWidth(el.clientWidth)
    bodyObserver = new ResizeObserver(publish)
    bodyObserver.observe(el)
    publish()
  })()
})

onUnmounted(() => {
  suggestionRequest++
  stopMailNavigation?.()
  stopBrowserTabs?.()
  stopBrowserTabs = null
  bodyObserver?.disconnect()
  bodyObserver = null
})
</script>

<template>
  <div class="workspace">
    <TitleBar />
    <ConfirmDialog :open="!!discardFor" title="有未保存的开发信" message="打开这条建议将切换编辑对象，放弃当前修改吗？"
      confirm-label="放弃修改并前往" @cancel="discardFor = undefined" @confirm="discardFor && openSuggestion(discardFor, true)" />
    <UpdateBanner />
    <div v-if="layoutReady" ref="bodyRef" class="workspace__body">
      <ActivityRail v-if="fill === 'none'" />
      <Sidebar v-if="fill === 'none'" :settings="settingsOpen" />
      <LayoutSplitter v-if="fill === 'none'" side="left" />
      <main
        v-if="fill !== 'agent'"
        class="workspace__main"
        :style="{ width: `${widths.main}px` }"
      >
        <MainTabBar />
        <RouterView v-slot="{ Component }">
          <KeepAlive :include="cachedViewNames">
            <component :is="Component" />
          </KeepAlive>
        </RouterView>
      </main>
      <LayoutSplitter v-if="fill === 'none'" side="right" />
      <AgentPanel v-if="fill !== 'main'" />
    </div>
    <StatusBar />
  </div>
</template>
