<script setup lang="ts">
import type { DailyList } from '../../../shared/daily-suggestions'

defineProps<{ items: DailyList['items'] }>()

const pageNames = {
  mail_message: '邮箱',
  outreach_draft: '邮件审核',
  lead: '线索库',
  explore: '获客探索',
  website: '独立站',
} satisfies Record<DailyList['items'][number]['target']['kind'], string>
</script>

<template>
  <ol class="daily-rows" role="list">
    <li v-for="item in items" :key="item.id" class="daily-row">
      <strong class="daily-row__title">{{ item.title }}</strong>
      <span class="daily-row__page">{{ pageNames[item.target.kind] }}</span>
      <p class="daily-row__basis">{{ item.basis }}</p>
      <p v-if="item.feedback.state === 'not_applicable' && item.feedback.reason" class="daily-row__reason">
        不适用原因 · {{ item.feedback.reason }}
      </p>
    </li>
  </ol>
</template>
