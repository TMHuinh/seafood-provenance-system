<script setup lang="ts">
import { notify } from '../../components/feedback'

const props = defineProps<{ code: string; label: string }>()

async function copy() {
  try {
    await navigator.clipboard.writeText(props.code)
    notify('success', 'Đã sao chép mã')
  } catch {
    notify('info', 'Chọn mã đầy đủ để sao chép')
  }
}
</script>

<template>
  <details class="transport-code">
    <summary :aria-label="`Xem ${label.toLowerCase()} đầy đủ: ${code}`">
      <span>{{ label }}</span>
      <strong>{{ code.length > 17 ? code.slice(0, 10) + '…' + code.slice(-5) : code }}</strong>
    </summary>
    <div>
      <code>{{ code }}</code>
      <button type="button" class="transport-button" @click="copy">Sao chép</button>
    </div>
  </details>
</template>

<style scoped>
.transport-code { min-width: 0; }
.transport-code summary { min-height: 44px; align-content: center; cursor: pointer; }
.transport-code summary span { color: var(--app-muted); margin-inline-end: 4px; }
.transport-code summary strong { color: var(--app-primary-dark); }
.transport-code div { display: grid; justify-items: start; gap: 8px; margin-top: 4px; }
.transport-code code { max-width: 100%; overflow-wrap: anywhere; user-select: all; }
</style>
