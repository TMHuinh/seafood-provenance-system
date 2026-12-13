<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { VaButton } from 'vuestic-ui'
import FarmingDialog from './farming/FarmingDialog.vue'
import { abbreviateDialogCode, activeDialog, cancelDialog, dialogBusy, dialogError, notify, submitDialog, type DialogContext } from './feedback'

const props = defineProps<{ transporter?: boolean; distributor?: boolean }>()

const modalFeedback = computed(() => props.transporter || props.distributor)
const messageId = useId()
const contextId = useId()
const formId = useId()
const inputId = useId()
const hintId = useId()
const errorId = useId()
const form = ref<HTMLFormElement>()
const value = ref('')
const shownCode = shallowRef<DialogContext>()
const copiedCode = shallowRef<DialogContext>()
const copyError = ref('')
const description = computed(() => [
  activeDialog.value?.message && messageId,
  activeDialog.value?.context?.length && contextId,
].filter(Boolean).join(' ') || undefined)
const icon = computed(() => activeDialog.value?.icon ?? (
  activeDialog.value?.variant === 'danger' ? 'warning_amber' : activeDialog.value?.input ? 'edit_note' : 'task_alt'
))
watch(activeDialog, (dialog) => {
  value.value = dialog?.input?.initialValue ?? ''
  shownCode.value = undefined
  copiedCode.value = undefined
  copyError.value = ''
}, { immediate: true })
watch(dialogBusy, (busy) => {
  if (busy) form.value?.focus({ preventScroll: true })
  else if (dialogError.value) form.value?.closest('dialog')?.querySelector<HTMLElement>('[autofocus]')?.focus({ preventScroll: props.distributor })
}, { flush: 'post' })
watch(dialogError, (message) => {
  if (modalFeedback.value && message) notify('error', message)
})

function keepTabInDialog(event: KeyboardEvent) {
  const dialog = event.currentTarget as HTMLDialogElement
  const controls = dialog.querySelectorAll<HTMLElement>('input:enabled, button:enabled')
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || event.target === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next?.focus()
  }
}

async function copyCode(field: DialogContext) {
  const dialog = activeDialog.value
  copiedCode.value = undefined
  copyError.value = ''
  try {
    await navigator.clipboard.writeText(field.value)
    if (activeDialog.value === dialog) {
      copiedCode.value = field
      if (modalFeedback.value) notify('success', `Đã sao chép ${field.label.toLowerCase()}.`)
    }
  } catch {
    if (activeDialog.value !== dialog) return
    shownCode.value = field
    const message = 'Không thể sao chép tự động. Hãy chọn mã đầy đủ để sao chép.'
    if (modalFeedback.value) notify('warning', message)
    else copyError.value = message
  }
}

function closeCodeOnEscape(event: KeyboardEvent) {
  if (!shownCode.value) return
  event.stopPropagation()
  if (event.target instanceof HTMLElement && event.target.matches('.feedback-code-tooltip')) {
    (event.currentTarget as HTMLElement).querySelector<HTMLElement>('button')?.focus()
  }
  shownCode.value = undefined
}
function hideCodeOnPointerLeave(event: PointerEvent) {
  if (!(event.currentTarget as HTMLElement).contains(document.activeElement)) shownCode.value = undefined
}
function hideCodeOnFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  if (!(next instanceof Node) || !(event.currentTarget as HTMLElement).contains(next)) shownCode.value = undefined
}
</script>

<template>
  <FarmingDialog v-if="activeDialog" class="feedback-dialog" :class="{ 'feedback-dialog--danger': activeDialog.variant === 'danger' }"
    :model-value="true" :title="activeDialog.title" :busy="dialogBusy" :description-id="description"
    :role="activeDialog.variant === 'danger' ? 'alertdialog' : 'dialog'" @update:model-value="cancelDialog"
    @keydown.tab.stop="keepTabInDialog" @keydown.esc.prevent.stop @keyup.esc.stop="cancelDialog">
    <template #heading="{ titleId }">
      <header class="feedback-heading">
        <div class="feedback-symbol" aria-hidden="true"><span class="material-icons">{{ icon }}</span></div>
        <h2 :id="titleId">{{ activeDialog.title }}</h2>
      </header>
    </template>
    <form :id="formId" ref="form" tabindex="-1" class="feedback-form" @submit.prevent="submitDialog(value)">
      <p v-if="activeDialog.message" :id="messageId" class="feedback-description">{{ activeDialog.message }}</p>
      <dl v-if="activeDialog.context?.length" :id="contextId" class="feedback-context">
        <div v-for="(field, index) in activeDialog.context" :key="field.label" class="feedback-context-row">
          <dt>{{ field.label }}</dt>
          <dd v-if="field.code" class="feedback-code" @keyup.esc="closeCodeOnEscape"
            @focusout="hideCodeOnFocusOut" @pointerleave="hideCodeOnPointerLeave">
            <button v-if="abbreviateDialogCode(field.value) !== field.value" type="button" class="feedback-code-value"
              :aria-label="field.value" :aria-expanded="shownCode === field" :aria-controls="`${contextId}-code-${index}`"
              :disabled="dialogBusy" @focus="shownCode = field" @click="shownCode = field"
              @pointerenter="event => { if (event.pointerType !== 'touch') shownCode = field }">
              <bdi aria-hidden="true">{{ abbreviateDialogCode(field.value) }}</bdi>
            </button>
            <bdi v-else>{{ field.value }}</bdi>
            <button type="button" class="feedback-copy" :aria-label="`Sao chép ${field.label.toLowerCase()}`"
              :disabled="dialogBusy" @click="copyCode(field)">
              <span class="material-icons" aria-hidden="true">{{ copiedCode === field ? 'check' : 'content_copy' }}</span>
            </button>
            <span v-show="shownCode === field" :id="`${contextId}-code-${index}`" class="feedback-code-tooltip" role="tooltip" tabindex="-1">{{ field.value }}</span>
          </dd>
          <dd v-else><bdi>{{ field.value }}</bdi></dd>
        </div>
      </dl>
      <p v-if="!modalFeedback" class="sr-only" role="status">{{ copiedCode ? `Đã sao chép ${copiedCode.label.toLowerCase()}.` : '' }}</p>
      <p v-if="copyError" class="feedback-hint" role="status">{{ copyError }}</p>
      <div v-if="activeDialog.input" class="feedback-field">
        <label :for="inputId">{{ activeDialog.input.label }} <span v-if="activeDialog.input.required" aria-hidden="true">*</span></label>
        <input :id="inputId" v-model="value" :required="activeDialog.input.required" :disabled="dialogBusy"
          :aria-describedby="[activeDialog.input.hint && hintId, !modalFeedback && dialogError && errorId].filter(Boolean).join(' ') || undefined"
          type="text" autofocus>
        <p v-if="activeDialog.input.hint" :id="hintId" class="feedback-hint">{{ activeDialog.input.hint }}</p>
      </div>
      <p v-if="dialogError && !modalFeedback" :id="errorId" class="feedback-error" role="alert">
        <span class="material-icons" aria-hidden="true">error_outline</span><span>{{ dialogError }}</span>
      </p>
    </form>
    <template #actions>
      <VaButton class="feedback-cancel" type="button" preset="secondary" color="secondary" :autofocus="!activeDialog.input"
        :disabled="dialogBusy" @click="cancelDialog">{{ activeDialog.cancelLabel ?? 'Hủy' }}</VaButton>
      <VaButton class="feedback-confirm" type="submit" :form="formId" :color="activeDialog.variant === 'danger' ? 'danger' : 'primary'"
        :aria-label="dialogBusy ? 'Đang xử lý' : undefined"
        :loading="dialogBusy" :disabled="dialogBusy || Boolean(activeDialog.input?.required && !value.trim())">
        {{ activeDialog.confirmLabel ?? 'Xác nhận' }}
      </VaButton>
    </template>
  </FarmingDialog>
</template>

<style scoped>
.feedback-dialog.farming-dialog {
  --dialog-accent: var(--app-primary-dark);
  --dialog-tint: var(--app-primary-soft);
  --dialog-gutter: var(--app-space-6);
  --dialog-focus: var(--app-primary-dark);
  width: min(30rem, calc(100% - max(16px, env(safe-area-inset-left)) - max(16px, env(safe-area-inset-right))));
  max-height: calc(100dvh - max(16px, env(safe-area-inset-top)) - max(16px, env(safe-area-inset-bottom)));
  padding: 0;
  border-radius: calc(var(--app-radius) + 6px);
  border-color: color-mix(in srgb, var(--app-line), var(--app-surface) 35%);
  box-shadow: 0 24px 70px -22px rgb(10 40 46 / 48%), 0 4px 16px rgb(10 40 46 / 10%);
  overflow: hidden;
}
.feedback-dialog.farming-dialog[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
}
.feedback-dialog.feedback-dialog--danger {
  --dialog-accent: var(--app-danger);
  --dialog-tint: var(--app-danger-soft);
}
.feedback-dialog.farming-dialog::backdrop {
  background: rgb(11 35 43 / 50%);
  backdrop-filter: blur(2px);
}
.feedback-heading { padding: var(--dialog-gutter) var(--dialog-gutter) var(--app-space-2); }
.feedback-symbol {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  margin-bottom: var(--app-space-4);
  border: 1px solid color-mix(in srgb, var(--dialog-accent) 17%, var(--dialog-tint));
  border-radius: calc(var(--app-control-radius) + 5px);
  background: var(--dialog-tint);
  color: var(--dialog-accent);
}
.feedback-symbol .material-icons { font-size: 26px; }
.feedback-dialog--danger .feedback-symbol .material-icons { font-size: 24px; }
.feedback-dialog--danger .feedback-symbol { border-color: color-mix(in srgb, var(--dialog-accent) 29%, var(--dialog-tint)); }
.feedback-dialog--danger .feedback-heading h2 { color: color-mix(in srgb, var(--app-ink) 82%, var(--dialog-accent)); }
.feedback-heading h2 {
  margin: 0;
  font-size: var(--app-text-section);
  font-weight: 700;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.feedback-dialog :deep(.farming-dialog-body) { overflow: auto; }
.feedback-form {
  display: grid;
  gap: var(--app-space-4);
  padding: 0 var(--dialog-gutter) var(--dialog-gutter);
}
.feedback-form:focus { outline: none; }
.feedback-form p { margin: 0; white-space: pre-line; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.feedback-description { color: var(--app-muted); line-height: 1.6; text-wrap: pretty; }
.feedback-context {
  margin: 0;
  padding: var(--app-space-1) var(--app-space-3);
  border: 1px solid var(--app-line);
  border-radius: calc(var(--app-control-radius) + 2px);
  background: color-mix(in srgb, var(--app-canvas) 76%, var(--app-surface));
  font-size: var(--app-text-sm);
  line-height: 1.45;
}
.feedback-context-row {
  display: grid;
  gap: var(--app-space-1);
  padding-block: var(--app-space-2);
}
.feedback-context-row + .feedback-context-row { border-top: 1px solid var(--app-line); }
.feedback-context dt, .feedback-hint { color: var(--app-muted); }
.feedback-context dd { margin: 0; text-align: start; font-weight: 600; overflow-wrap: anywhere; }
.feedback-code { display: flex; align-items: center; gap: var(--app-space-2); position: relative; min-width: 0; }
.feedback-code-value, .feedback-copy {
  min-height: var(--app-control-height);
  border: 0;
  border-radius: var(--app-control-radius);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.feedback-code-value { padding: 0; text-align: start; }
.feedback-copy { display: grid; place-items: center; min-width: var(--app-control-height); }
.feedback-copy .material-icons { font-size: 18px; color: var(--app-primary-dark); }
.feedback-copy:hover { background: var(--app-primary-soft); }
.feedback-code-tooltip {
  position: absolute;
  z-index: 1;
  inset-block-end: 100%;
  inset-inline-start: 0;
  max-width: 100%;
  padding: var(--app-space-2) var(--app-space-3);
  border: 1px solid var(--app-line);
  border-radius: var(--app-control-radius);
  background: var(--app-ink);
  color: var(--app-surface);
  font-weight: 400;
  user-select: text;
}
.feedback-field { display: grid; gap: var(--app-space-2); }
.feedback-field label { font-weight: 600; }
.feedback-field label span { color: var(--app-danger); }
.feedback-field input {
  width: 100%;
  min-height: 46px;
  padding-inline: var(--app-space-3);
  background: var(--app-surface);
  color: var(--app-ink);
  border: 1px solid var(--app-control-line);
  border-radius: var(--app-control-radius);
  font: inherit;
  font-size: 1rem;
}
.feedback-hint { font-size: var(--app-text-sm); line-height: 1.5; }
.feedback-error {
  display: flex;
  align-items: flex-start;
  gap: var(--app-space-2);
  padding: var(--app-space-3);
  border-radius: var(--app-control-radius);
  background: var(--app-danger-soft);
  color: var(--app-danger);
  font-size: var(--app-text-sm);
  line-height: 1.5;
}
.feedback-error .material-icons { font-size: 18px; flex: none; }
.feedback-dialog :deep(.farming-dialog-actions) {
  margin: 0;
  padding: var(--app-space-4) var(--dialog-gutter);
  border-top: 1px solid var(--app-line);
  background: color-mix(in srgb, var(--app-canvas) 70%, var(--app-surface));
}
.feedback-dialog :deep(.va-button) {
  min-width: 5.5rem;
  padding-inline: var(--app-space-4);
}
.feedback-dialog :deep(.va-button__content) { white-space: normal; overflow-wrap: anywhere; }
.feedback-dialog :deep(.feedback-cancel) { box-shadow: inset 0 0 0 1px var(--app-line); background: var(--app-surface); }
.feedback-dialog :deep(.va-button:focus-visible), .feedback-field input:focus-visible,
.feedback-code button:focus-visible {
  outline: var(--app-focus-width) solid var(--dialog-focus);
  outline-offset: 3px;
}
.feedback-dialog :deep(.farming-dialog-actions) { gap: var(--app-space-3); }
.feedback-dialog :deep(.feedback-confirm), .feedback-dialog :deep(.feedback-cancel) { min-width: 7rem; }
.feedback-dialog :deep(.feedback-confirm:not(:disabled)) {
  box-shadow: 0 2px 4px color-mix(in srgb, var(--dialog-accent) 22%, transparent);
}
@media (max-width: 480px) {
  .feedback-dialog.farming-dialog { --dialog-gutter: 20px; }
  .feedback-heading h2 { font-size: 20px; }
  .feedback-dialog :deep(.farming-dialog-actions) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .feedback-dialog :deep(.va-button) { min-width: 0; padding-inline: var(--app-space-2); }
  .feedback-dialog :deep(.feedback-confirm), .feedback-dialog :deep(.feedback-cancel) { min-width: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .feedback-dialog[open] { animation: feedback-enter 180ms cubic-bezier(.2, .7, .3, 1) both; }
  @keyframes feedback-enter {
    from { opacity: 0; transform: translateY(8px) scale(.985); }
    to { opacity: 1; transform: none; }
  }
}
</style>
