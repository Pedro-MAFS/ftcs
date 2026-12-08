<script setup lang="ts">
import type { DailyList } from '../../../shared/daily-suggestions'

defineProps<{ items: DailyList['items']; busy?: Set<string>; errors?: Record<string, string> }>()
defineEmits<{ open: [id: string]; done: [id: string]; skip: [id: string] }>()

const pageNames = {
  library: '资料库', profile: '产品画像', leads: '线索库', mailbox: '邮箱',
  mail_message: '邮箱',
  outreach_draft: '邮件审核',
  lead: '线索库',
  explore: '获客探索',
  website: '独立站',
  website_seo: '独立站',
} satisfies Record<DailyList['items'][number]['target']['kind'], string>
</script>

<template>
  <ol class="daily-rows" role="list">
    <li v-for="item in items" :key="item.id" class="daily-row">
      <strong class="daily-row__title">{{ item.title }}</strong>
      <div v-if="item.feedback.state === 'pending'" class="daily-row__page daily-row__actions">
        <button type="button" class="btn-secondary" :disabled="busy?.has(item.id)" @click="$emit('open', item.id)">去{{ pageNames[item.target.kind] }}</button>
        <button type="button" :disabled="busy?.has(item.id)" @click="$emit('done', item.id)">标记完成</button>
        <button type="button" :disabled="busy?.has(item.id)" @click="$emit('skip', item.id)">不适用</button>
      </div>
      <span v-else class="daily-row__page">{{ pageNames[item.target.kind] }}</span>
      <p class="daily-row__basis">{{ item.basis }}</p>
      <p v-if="errors?.[item.id]" class="daily-row__reason" role="alert">{{ errors[item.id] }}</p>
      <p v-if="item.feedback.state === 'not_applicable' && item.feedback.reason" class="daily-row__reason">
        不适用原因 · {{ item.feedback.reason }}
      </p>
    </li>
  </ol>
</template>
