<script setup lang="ts">
import { ref } from 'vue'
import { shortCode } from './workspace'
const props = defineProps<{ code: string }>()
const note = ref('')
async function copy() {
  try { await navigator.clipboard.writeText(props.code); note.value = 'Đã sao chép' }
  catch { note.value = 'Chọn mã đầy đủ để sao chép' }
}
</script>

<template>
  <details class="code">
    <summary :title="code" :aria-label="'Xem mã đầy đủ ' + code">{{ shortCode(code) }}</summary>
    <div><code>{{ code }}</code><button type="button" @click="copy">Sao chép</button><small v-if="note" role="status">{{ note }}</small></div>
  </details>
</template>

<style scoped>
.code summary { width: fit-content; color: var(--app-primary-dark); font-weight: 650; cursor: pointer; }
.code div { display: grid; gap: 5px; margin-top: 5px; padding: 8px; border-radius: 8px; background: var(--app-canvas); }
.code code { overflow-wrap: anywhere; user-select: all; }
.code button { justify-self: start; border: 0; background: transparent; color: var(--app-primary-dark); cursor: pointer; font: inherit; text-decoration: underline; min-height: 32px; }
</style>
