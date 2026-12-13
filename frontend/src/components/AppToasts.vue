<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { VaToast } from 'vuestic-ui'
import { activeDialog, toastLimit, visibleToasts, type Toast, type ToastKind } from './feedback'

const props = defineProps<{ transporter?: boolean; distributor?: boolean }>()
const modalFeedback = computed(() => props.transporter || props.distributor)
const announcements = computed(() => activeDialog.value && !modalFeedback.value ? [] : visibleToasts.value)
const errors = computed(() => announcements.value.filter((toast) => toast.kind === 'error'))
const updates = computed(() => announcements.value.filter((toast) => toast.kind !== 'error'))
let mobile: MediaQueryList | undefined
let observer: MutationObserver | undefined
const modalTarget = shallowRef<HTMLElement>()
const layer = useTemplateRef<HTMLDivElement>('layer')
const transportModal = computed(() => modalFeedback.value && modalTarget.value?.matches('dialog:modal'))
function syncModalTarget() {
  if (!visibleToasts.value.length && !modalTarget.value) return
  const feedback = modalFeedback.value ? document.querySelector<HTMLDialogElement>('dialog.feedback-dialog:modal') : null
  const native = feedback ?? [...document.querySelectorAll<HTMLDialogElement>('dialog:modal:not(.feedback-dialog)')].at(-1)
  const vuestic = [...document.querySelectorAll<HTMLElement>('.va-modal__dialog')]
    .filter((dialog) => dialog.getClientRects().length > 0).at(-1)
  modalTarget.value = visibleToasts.value.length ? native ?? vuestic : undefined
}
function syncLimit() { toastLimit.value = mobile?.matches ? 2 : 3 }
onMounted(() => {
  mobile = window.matchMedia('(width < 768px)')
  syncLimit()
  mobile.addEventListener('change', syncLimit)
  observer = new MutationObserver(syncModalTarget)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
  syncModalTarget()
})
watch([visibleToasts, modalFeedback], syncModalTarget, { flush: 'post' })
watch([transportModal, modalTarget], ([open]) => {
  const element = layer.value
  if (!open || !element?.isConnected || !element.showPopover) return
  // Keep the existing toast stack in the active modal and above its scroll clipping.
  if (element.matches(':popover-open')) element.hidePopover()
  element.showPopover()
}, { flush: 'post' })
onBeforeUnmount(() => {
  mobile?.removeEventListener('change', syncLimit)
  observer?.disconnect()
})

const labels: Record<ToastKind, string> = {
  success: 'Thành công', error: 'Lỗi', warning: 'Cảnh báo', info: 'Thông tin', loading: 'Đang xử lý',
}
const icons: Record<ToastKind, string> = {
  success: 'check_circle_outline', error: 'error_outline', warning: 'warning_amber', info: 'info_outline', loading: 'hourglass_empty',
}

let previousFocus: HTMLElement | null = null
function focusToast(event: FocusEvent, toast: Toast) {
  previousFocus = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null
  toast.pause('focus', true)
}
function disableLeaving(element: Element) {
  if (!(element instanceof HTMLElement)) return
  const focused = element.contains(document.activeElement)
  element.inert = true
  if (!focused) return
  const target = previousFocus?.isConnected && !previousFocus.closest('[inert]')
    ? previousFocus
    : document.getElementById('main-content')
  target?.focus({ preventScroll: true })
}
</script>

<template>
  <Teleport :to="modalTarget ?? 'body'" :disabled="!modalTarget">
  <div ref="layer" class="toast-layer" :popover="transportModal ? 'manual' : undefined">
  <div class="toast-announcement" role="status" aria-atomic="false">
    <span v-for="toast in updates" :key="toast.id">
      {{ toast.title ?? labels[toast.kind] }}. {{ toast.message }}
    </span>
  </div>
  <div class="toast-announcement" role="alert" aria-atomic="false">
    <span v-for="toast in errors" :key="toast.id">
      {{ toast.title ?? labels.error }}. {{ toast.message }}
    </span>
  </div>
  <TransitionGroup tag="div" name="toast" class="toast-stack" :role="visibleToasts.length ? 'region' : undefined"
    :aria-label="visibleToasts.length ? 'Thông báo' : undefined" @before-leave="disableLeaving" @leave="(_, done) => done()">
    <div v-for="toast in visibleToasts" :key="toast.id" class="app-toast" :class="`app-toast--${toast.kind}`"
      @pointerenter="event => { if (event.pointerType !== 'touch') toast.pause('pointer', true) }"
      @pointerleave="toast.pause('pointer', false)" @focusin="focusToast($event, toast)" @focusout="toast.pause('focus', false)">
      <VaToast inline :duration="0" :closeable="false" :title="toast.title ?? labels[toast.kind]" :message="toast.message" aria-hidden="true" />
      <span class="toast-icon" aria-hidden="true">
        <span v-if="toast.kind === 'loading'" class="toast-spinner" />
        <span v-else class="material-icons">{{ icons[toast.kind] }}</span>
      </span>
      <button class="toast-dismiss" type="button" :aria-label="`Đóng thông báo: ${toast.title ?? toast.message}`" @click="toast.dismiss">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
      <div v-if="toast.duration > 0" class="toast-progress" aria-hidden="true">
        <span :style="{
          '--toast-progress-start': toast.progressDuration / toast.duration,
          animationDuration: `${toast.progressDuration}ms`, animationPlayState: toast.paused ? 'paused' : 'running',
        }" />
      </div>
    </div>
  </TransitionGroup>
  </div>
  </Teleport>
</template>

<style scoped>
.toast-layer:not([popover]) { display: contents; }
.toast-layer:popover-open {
  position: fixed;
  inset: 0;
  margin: 0;
  padding: 0;
  border: 0;
  overflow: visible;
  background: transparent;
  pointer-events: none;
}
.toast-layer::backdrop { pointer-events: none; }
.toast-layer[popover] .toast-stack {
  --toast-top: calc(var(--transporter-viewport-offset, 0px) + max(8px, env(safe-area-inset-top)));
  max-height: calc(var(--transporter-viewport-height, 100dvh) - max(8px, env(safe-area-inset-top)) - max(8px, env(safe-area-inset-bottom)));
}
.toast-announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.toast-stack {
  --toast-top: calc(var(--app-header-height) + max(4px, env(safe-area-inset-top)));
  position: fixed;
  z-index: calc(var(--va-z-index-teleport-overlay, 1000) + 100);
  inset-block-start: var(--toast-top);
  inset-inline-end: max(4px, env(safe-area-inset-right));
  width: min(27rem, calc(100% - max(4px, env(safe-area-inset-left)) - max(4px, env(safe-area-inset-right))));
  max-height: calc(100dvh - var(--toast-top) - max(4px, env(safe-area-inset-bottom)));
  display: grid;
  gap: 10px;
  padding: var(--app-space-3);
  overflow: auto;
  scrollbar-width: thin;
  pointer-events: none;
}
.app-toast {
  --toast-accent: var(--app-info);
  --toast-tint: var(--app-info-soft);
  position: relative;
  min-width: 0;
  pointer-events: auto;
}
.app-toast--success { --toast-accent: var(--app-success); --toast-tint: var(--app-success-soft); }
.app-toast--error { --toast-accent: var(--app-danger); --toast-tint: var(--app-danger-soft); }
.app-toast--warning { --toast-accent: var(--app-warning); --toast-tint: var(--app-warning-soft); }
.app-toast--loading { --toast-accent: var(--app-primary-dark); --toast-tint: var(--app-primary-soft); }
.app-toast :deep(.va-toast) {
  --va-toast-transition: none;
  --va-toast-width: 100%;
  --va-toast-padding: 15px 48px 16px 62px;
  --va-toast-border-radius: calc(var(--app-radius) + 2px);
  --va-toast-border-color: var(--app-line);
  --va-toast-box-shadow: 0 5px 16px -4px rgb(14 49 55 / 18%), 0 2px 5px rgb(14 49 55 / 5%);
  --va-toast-content-padding-right: 0;
  --va-toast-content-font-size: var(--app-text-sm);
  --va-toast-content-line-height: 1.5;
  --va-toast-title-margin: 0 0 4px;
  min-height: 74px;
  background: var(--app-surface) !important;
  color: var(--app-muted) !important;
  overflow-wrap: anywhere;
  white-space: pre-line;
}
.app-toast :deep(.va-toast__group) { min-width: 0; }
.app-toast :deep(.va-toast__title) {
  color: var(--app-ink);
  font-size: var(--app-text-base);
  letter-spacing: normal;
  line-height: 1.35;
  text-transform: none;
}
.toast-icon {
  position: absolute;
  inset-block-start: 14px;
  inset-inline-start: 14px;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: calc(var(--app-control-radius) + 2px);
  background: var(--toast-tint);
  color: var(--toast-accent);
}
.toast-icon .material-icons { font-size: 21px; }
.toast-spinner {
  width: 17px;
  height: 17px;
  border: 2px solid color-mix(in srgb, currentColor 27%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: toast-spin 800ms linear infinite;
}
.toast-dismiss {
  position: absolute;
  inset-block-start: 8px;
  inset-inline-end: 4px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: var(--app-control-radius);
  background: transparent;
  color: var(--app-muted);
  cursor: pointer;
}
.toast-dismiss .material-icons { font-size: 19px; }
.toast-dismiss:hover { background: var(--app-canvas); color: var(--app-ink); }
.toast-dismiss:focus-visible { outline-offset: -3px; }
.toast-progress {
  position: absolute;
  inset: auto 14px 6px;
  height: 2px;
  border-radius: var(--app-pill-radius);
  background: var(--toast-tint);
  overflow: hidden;
  pointer-events: none;
}
.toast-progress span {
  display: block;
  height: 100%;
  background: var(--toast-accent);
  transform-origin: left;
  animation: toast-countdown linear both;
}
.toast-move, .toast-enter-active { transition: transform 180ms cubic-bezier(.2, .7, .3, 1), opacity 180ms ease; }
.toast-enter-from { opacity: 0; transform: translateY(-6px) scale(.99); }
@keyframes toast-spin { to { transform: rotate(360deg); } }
@keyframes toast-countdown { from { transform: scaleX(var(--toast-progress-start)); } to { transform: scaleX(0); } }
@media (prefers-reduced-motion: reduce) {
  .toast-move, .toast-enter-active { transition: none; }
  .toast-spinner, .toast-progress span { animation: none; }
}
</style>
