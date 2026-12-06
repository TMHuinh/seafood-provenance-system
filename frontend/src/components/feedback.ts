import { computed, getCurrentScope, onScopeDispose, ref, shallowRef, watch } from 'vue'

export interface DialogContext {
  label: string
  value: string
  code?: boolean
}

export function abbreviateDialogCode(value: string) {
  return value.length > 22 ? `${value.slice(0, 11)}…${value.slice(-8)}` : value
}

interface DialogOptions {
  title: string
  message?: string
  variant?: 'default' | 'danger'
  icon?: string
  context?: readonly DialogContext[]
  confirmLabel?: string
  cancelLabel?: string
}

interface InputOptions extends DialogOptions {
  label: string
  initialValue?: string
  required?: boolean
  hint?: string
  onConfirm?: (value: string) => void | Promise<void>
}

interface DialogRequest extends DialogOptions {
  input?: Pick<InputOptions, 'label' | 'initialValue' | 'required' | 'hint'>
  onConfirm?: InputOptions['onConfirm']
  resolve: (value: string | null) => void
}

export const activeDialog = shallowRef<DialogRequest | null>(null)
export const dialogBusy = ref(false)
export const dialogError = ref('')

function finish(dialog: DialogRequest, value: string | null) {
  if (activeDialog.value !== dialog) return
  activeDialog.value = null
  dialogBusy.value = false
  dialogError.value = ''
  dialog.resolve(value)
}

export function cancelDialog() {
  if (activeDialog.value && !dialogBusy.value) finish(activeDialog.value, null)
}

export async function submitDialog(value: string) {
  const dialog = activeDialog.value
  if (!dialog || dialogBusy.value || (dialog.input?.required && !value.trim())) return
  dialogBusy.value = true
  dialogError.value = ''
  try {
    await dialog.onConfirm?.(value)
    finish(dialog, value)
  } catch (error) {
    if (activeDialog.value !== dialog) return
    dialogBusy.value = false
    dialogError.value = error instanceof Error && error.message ? error.message : 'Không thể hoàn tất thao tác. Vui lòng thử lại.'
  }
}

export function useFeedbackDialog() {
  let owned: DialogRequest | undefined

  function open(options: Omit<DialogRequest, 'resolve'>) {
    if (activeDialog.value) return Promise.resolve(null)
    return new Promise<string | null>((resolve) => {
      owned = { ...options, resolve(value) { owned = undefined; resolve(value) } }
      activeDialog.value = owned
    })
  }

  if (getCurrentScope()) onScopeDispose(() => { if (owned) finish(owned, null) })

  return {
    async askConfirmation(options: DialogOptions & { onConfirm?: () => void | Promise<void> }) {
      return (await open(options)) !== null
    },
    requestInput({ label, initialValue, required, hint, ...options }: InputOptions) {
      return open({ ...options, input: { label, initialValue, required, hint } })
    },
  }
}

export type ToastKind = 'success' | 'error' | 'warning' | 'info' | 'loading'
type ToastPause = 'pointer' | 'focus' | 'dialog'

export interface Toast {
  id: number
  kind: ToastKind
  title?: string
  message: string
  duration: number
  readonly progressDuration: number
  readonly paused: boolean
  dismiss: () => void
  pause: (reason: ToastPause, paused: boolean) => void
}

interface QueuedToast extends Toast {
  setVisible: (visible: boolean) => void
}

export const toastLimit = ref<2 | 3>(3)
export const toasts = shallowRef<QueuedToast[]>([])
export const visibleToasts = computed(() => {
  const limit = toastLimit.value
  const visible = toasts.value.slice(0, limit)
  if (visible.length === limit && visible.every((item) => item.duration <= 0)) {
    const error = toasts.value.slice(limit).find((item) => item.kind === 'error')
    if (error) visible[limit - 1] = error
  }
  return visible
})

watch([visibleToasts, activeDialog], ([visible, dialog], [previous]) => {
  for (const toast of previous) if (!visible.includes(toast)) toast.setVisible(false)
  for (const toast of visible) {
    toast.pause('dialog', Boolean(dialog))
    toast.setVisible(true)
  }
}, { flush: 'sync' })

let nextToastId = 0

export function notify(kind: ToastKind, content: string | { title: string; description: string }, duration = kind === 'loading' ? 0 : kind === 'error' ? 8000 : 5000) {
  const title = typeof content === 'string' ? undefined : content.title
  const message = typeof content === 'string' ? content : content.description
  const duplicate = toasts.value.find((item) => item.kind === kind && item.title === title && item.message === message)
  if (duplicate) return duplicate.dismiss

  let timer: ReturnType<typeof setTimeout> | undefined
  let remaining = duration
  let deadline = 0
  let visible = false
  const progressDuration = ref(duration)
  const paused = ref(false)
  const pauses = new Set<ToastPause>()
  function startTimer() {
    deadline = Date.now() + remaining
    timer = setTimeout(item.dismiss, remaining)
  }
  function stopTimer() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    remaining = Math.max(0, deadline - Date.now())
  }
  const item: QueuedToast = {
    id: ++nextToastId,
    kind,
    title,
    message,
    duration,
    get progressDuration() { return progressDuration.value },
    get paused() { return paused.value },
    dismiss() {
      stopTimer()
      toasts.value = toasts.value.filter((toast) => toast !== item)
    },
    setVisible(next) {
      if (visible === next || duration <= 0) return
      visible = next
      if (visible) {
        if (!paused.value) startTimer()
      } else {
        stopTimer()
        progressDuration.value = remaining
        pauses.delete('pointer')
        pauses.delete('focus')
        paused.value = pauses.size > 0
      }
    },
    pause(reason, hold) {
      if (duration <= 0 || !toasts.value.includes(item)) return
      if (hold) pauses.add(reason)
      else pauses.delete(reason)
      const shouldPause = pauses.size > 0
      if (shouldPause === paused.value) return
      if (shouldPause) stopTimer()
      else if (visible) startTimer()
      paused.value = shouldPause
    },
  }
  toasts.value = [...toasts.value, item]
  return item.dismiss
}
