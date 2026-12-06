<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: boolean
  title: string
  busy?: boolean
  descriptionId?: string
  variant?: 'confirm' | 'form'
}>(), { variant: 'confirm' })
const emit = defineEmits<{ 'update:modelValue': [open: boolean] }>()
const dialog = ref<HTMLDialogElement>()
const titleId = useId()

function syncDialog() {
  if (props.modelValue && !dialog.value?.open) dialog.value?.showModal()
  else if (!props.modelValue && dialog.value?.open) dialog.value.close()
}
function requestClose() {
  if (!props.busy) emit('update:modelValue', false)
}

onMounted(syncDialog)
onBeforeUnmount(() => { if (dialog.value?.open) dialog.value.close() })
watch(() => props.modelValue, syncDialog, { flush: 'post' })
</script>

<template>
  <dialog ref="dialog" class="farming-dialog" :class="'farming-dialog--' + variant"
    :aria-labelledby="titleId" :aria-describedby="descriptionId" :aria-busy="busy" @cancel.prevent="requestClose">
    <slot name="heading" :title-id="titleId"><h2 :id="titleId">{{ title }}</h2></slot>
    <div class="farming-dialog-body"><slot /></div>
    <div v-if="$slots.actions" class="farming-dialog-actions"><slot name="actions" /></div>
  </dialog>
</template>

<style scoped>
.farming-dialog {
  width: min(480px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  padding: 20px;
  color: var(--app-ink);
  background: var(--app-surface);
  border: 1px solid var(--app-line);
  border-radius: var(--app-radius);
}
.farming-dialog--form { width: min(640px, calc(100% - 32px)); }
.farming-dialog::backdrop { background: rgb(19 47 58 / 43%); }
h2 { margin: 0 0 12px; font-size: 1.2rem; overflow-wrap: anywhere; }
.farming-dialog-body { min-width: 0; overflow-wrap: anywhere; }
.farming-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.farming-dialog-actions :deep(button) { min-height: 44px; }
@media (max-width: 640px) {
  .farming-dialog--form {
    width: 100%; height: 100%; max-width: 100%; max-height: 100dvh; margin: 0; border-radius: 0;
    padding-bottom: calc(20px + env(safe-area-inset-bottom));
  }
}
</style>
