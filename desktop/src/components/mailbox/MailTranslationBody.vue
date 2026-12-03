<script setup lang="ts">
import type { MailTranslation } from '../../../shared/mail-translation'
defineProps<{ record: MailTranslation; collapsed: boolean }>()
defineEmits<{ toggle: []; retry: []; cancel: []; history: [] }>()
</script>

<template>
  <section class="translation" aria-live="polite">
    <template v-if="record.state === 'ready'">
      <button type="button" :aria-expanded="!collapsed" @click="$emit('toggle')">
        AI 翻译 · {{ collapsed ? '展开译文' : '收起译文' }}
      </button>
      <div v-if="!collapsed">
        <template v-for="(part, i) in record.translation" :key="i">
          <div v-if="part.kind === 'table'" class="table-scroll">
            <table><tbody><tr v-for="(row, r) in part.rows" :key="r">
              <td v-for="cell in row" :key="cell.id" :colspan="cell.colSpan" :rowspan="cell.rowSpan">{{ cell.text }}</td>
            </tr></tbody></table>
          </div>
          <strong v-else-if="part.kind === 'subject'">{{ part.text }}</strong>
          <p v-else>{{ part.kind === 'item' ? '• ' : '' }}{{ part.text }}</p>
        </template>
      </div>
    </template>
    <template v-else-if="record.state === 'queued' || record.state === 'running'">
      <span v-if="record.state === 'running'" class="spinner" aria-hidden="true"></span>
      {{ record.state === 'queued' ? '等待翻译' : '翻译中' }}
      <button type="button" @click="$emit('cancel')">取消</button>
    </template>
    <template v-else>
      {{ record.state === 'interrupted' ? '翻译已中断' : record.state === 'cancelled' ? '已取消翻译' : '翻译失败' }}
      <span v-if="record.state === 'failed'">{{ record.error }}</span>
      <button type="button" @click="$emit('retry')">重试</button>
    </template>
    <button v-if="record.session_id" type="button" class="history" @click="$emit('history')">查看执行记录</button>
  </section>
</template>

<style scoped>
.translation { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
button { color: var(--soft-blue); font-size: 12px; }
.history { margin-inline-start: 4px; }
p, td, strong { white-space: pre-wrap; }
strong { display: block; margin-top: 6px; }
p { margin: 6px 0; }
.table-scroll { max-width: 100%; overflow-x: auto; }
table { border-collapse: collapse; }
td { border: 1px solid var(--border); padding: 4px 8px; }
.spinner { display: inline-block; width: .8em; height: .8em; border: 2px solid var(--border); border-top-color: currentColor; border-radius: 50%; animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
