<script setup lang="ts">
defineProps<{ label: string; steps: readonly string[]; selected: number; statuses?: string[] }>()
defineEmits<{ select: [index: number] }>()
</script>

<template>
  <div class="step-layout">
    <nav class="steps" :aria-label="label">
      <strong>{{ label }}</strong>
      <button v-for="(step, index) in steps" :key="step" type="button"
        :aria-current="selected === index ? 'step' : undefined" @click="$emit('select', index)">
        <span class="number">{{ index + 1 }}</span>
        <span>{{ step }}<small v-if="statuses?.[index]">{{ statuses[index] }}</small></span>
      </button>
    </nav>
    <div class="step-content"><slot /></div>
  </div>
</template>

<style scoped>
.step-layout { display: grid; grid-template-columns: clamp(140px, 19%, 192px) minmax(0, 1fr); gap: 18px; align-items: start; }
.steps { padding: 14px 8px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-panel); }
.steps strong { display: block; color: var(--text-secondary); font-size: 13px; padding: 0 8px 10px; }
.steps button { display: flex; width: 100%; align-items: center; gap: 10px; text-align: left; padding: 11px 8px; color: var(--text-secondary); border: 0; border-radius: 7px; font: inherit; font-size: 13px; background: transparent; cursor: pointer; }
.steps button:hover { background: var(--bg-hover); }
.steps button[aria-current] { background: var(--accent-muted); color: var(--accent); font-weight: 600; }
.number { display: grid; place-items: center; flex: 0 0 23px; height: 23px; border-radius: 50%; background: var(--bg-hover); }
[aria-current] .number { color: white; background: var(--accent); }
small { display: block; font-size: 11px; font-weight: 400; margin-top: 2px; }
.step-content { min-width: 0; }
@container site (max-width: 660px) {
  .step-layout { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .steps { display: flex; overflow-x: auto; padding: 4px; }
  .steps strong { display: none; }
  .steps button { width: auto; flex: none; padding: 7px; }
  .steps small { display: none; }
}
</style>
