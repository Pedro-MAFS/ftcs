<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { AgentTimelineItem } from '../../types/electron'
import { kindLabel, subagentCurrent, subagentStatus } from './copy-agent-session'
import { useWorkspace } from '../../composables/useWorkspace'

const props = defineProps<{ items: AgentTimelineItem[]; emptyLabel: string; viewed?: boolean }>()
const workspace = useWorkspace()
const expanded = ref(new Set<string>())
const timelineEl = ref<HTMLElement | null>(null)
const pinToBottom = ref(true)

function isTimelineExpanded(item: AgentTimelineItem) {
  if (!props.viewed) return workspace.isTimelineExpanded(item)
  return expanded.value.has(item.id) ? !!item.collapsed : !item.collapsed
}
function toggleTimelineExpand(id: string) {
  if (!props.viewed) return workspace.toggleTimelineExpand(id)
  if (expanded.value.has(id)) expanded.value.delete(id)
  else expanded.value.add(id)
}

function stepKey(itemId: string, stepId: string): string {
  return `step:${itemId}:${stepId}`
}

function isStepExpanded(itemId: string, stepId: string): boolean {
  return isTimelineExpanded({
    id: stepKey(itemId, stepId),
    kind: 'tool',
    time: '',
    title: '',
    body: '',
    collapsed: true,
  })
}

function preview(body: string, max = 160): string {
  const text = body.trim()
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

function onTimelineScroll(): void {
  const el = timelineEl.value
  if (!el) return
  pinToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

watch(
  () => props.items,
  async () => {
    await nextTick()
    if (pinToBottom.value && timelineEl.value) {
      timelineEl.value.scrollTop = timelineEl.value.scrollHeight
    }
  },
  { deep: true, flush: 'post' },
)
</script>

<template>
<div
      ref="timelineEl"
      class="agent-panel__timeline"
      @scroll.passive="onTimelineScroll"
    >
      <div
        v-for="item in items"
        :key="item.id"
        class="tl-item"
        :class="[
          `tl-item--${item.kind}`,
          item.status ? `is-${item.status}` : '',
          item.subagent ? 'tl-item--subagent' : '',
        ]"
      >
        <div class="tl-item__head">
          <span class="tl-item__badge">{{ item.subagent ? '子代理' : kindLabel(item.kind) }}</span>
          <span class="tl-item__title">{{ item.subagent?.description || item.title }}</span>
          <span class="tl-item__time">{{ item.time }}</span>
        </div>

        <template v-if="item.subagent">
          <p class="tl-subagent__status">{{ subagentStatus(item) }}</p>
          <p class="tl-subagent__current">{{ subagentCurrent(item) }}</p>
          <button
            v-if="item.subagent.steps.length || item.body"
            type="button"
            class="tl-item__toggle"
            @click="toggleTimelineExpand(item.id)"
          >
            {{ isTimelineExpanded(item) ? '收起' : `展开 ${item.subagent.toolCount} 步` }}
          </button>
          <div v-if="isTimelineExpanded(item)" class="tl-subagent__steps">
            <div
              v-for="step in item.subagent.steps"
              :key="step.id"
              class="tl-step"
              :class="step.status ? `is-${step.status}` : ''"
            >
              <div class="tl-step__head">
                <span class="tl-step__title">{{ step.title }}</span>
              </div>
              <template v-if="step.body">
                <pre v-if="isStepExpanded(item.id, step.id)" class="tl-item__body">{{ step.body }}</pre>
                <pre v-else class="tl-item__body tl-item__body--preview">{{ preview(step.body, 80) }}</pre>
                <button
                  type="button"
                  class="tl-item__toggle"
                  @click="toggleTimelineExpand(stepKey(item.id, step.id))"
                >
                  {{ isStepExpanded(item.id, step.id) ? '收起' : '展开' }}
                </button>
              </template>
            </div>
            <pre v-if="item.body" class="tl-item__body tl-subagent__result">{{ item.body }}</pre>
          </div>
        </template>

        <template v-else-if="item.collapsed || item.kind === 'reasoning' || item.kind === 'user'">
          <pre v-if="isTimelineExpanded(item)" class="tl-item__body">{{ item.body }}</pre>
          <pre v-else class="tl-item__body tl-item__body--preview">{{ preview(item.body) }}</pre>
          <button
            type="button"
            class="tl-item__toggle"
            @click="toggleTimelineExpand(item.id)"
          >
            {{ isTimelineExpanded(item) ? '收起' : '展开全文' }}
          </button>
        </template>
        <pre v-else class="tl-item__body">{{ item.body }}</pre>
      </div>

      <p v-if="!items.length" class="agent-panel__empty">
        {{ emptyLabel }}
      </p>
    </div>
</template>
