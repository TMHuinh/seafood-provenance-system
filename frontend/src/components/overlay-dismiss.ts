import { watch, type WatchSource } from 'vue'
import { activeDialog, useFeedbackDialog, type DialogContext } from './feedback'

export function draftDismiss(readDraft: () => unknown, busy: () => boolean, options: {
  opened?: WatchSource<boolean>
  context?: () => DialogContext[]
} = {}) {
  const { askConfirmation } = useFeedbackDialog()
  let baseline = JSON.stringify(readDraft())
  let revision = 0
  const markClean = () => { baseline = JSON.stringify(readDraft()); revision++ }
  if (options.opened) watch(options.opened, markClean, { flush: 'sync' })
  async function dismiss(close: () => void) {
    if (busy() || activeDialog.value) return
    if (baseline !== JSON.stringify(readDraft())) {
      const snapshot = revision
      const discard = await askConfirmation({
        title: 'Bỏ thay đổi chưa lưu?',
        message: 'Nếu tiếp tục, các thay đổi chưa lưu sẽ bị mất.',
        variant: 'danger',
        icon: 'edit_off',
        context: options.context?.(),
        confirmLabel: 'Bỏ thay đổi',
        cancelLabel: 'Tiếp tục chỉnh sửa',
      })
      if (!discard || busy() || snapshot !== revision) return
    }
    close()
  }
  return { dismiss, markClean }
}

export function dismissOnBackdrop(event: MouseEvent, close: () => void) {
  const dialog = event.currentTarget
  if (!(dialog instanceof HTMLDialogElement) || event.target !== dialog) return
  const rect = dialog.getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX >= rect.right ||
      event.clientY < rect.top || event.clientY >= rect.bottom) close()
}
