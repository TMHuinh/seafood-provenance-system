import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope } from 'vue'
import {
  abbreviateDialogCode, activeDialog, cancelDialog, dialogBusy, dialogError, notify, submitDialog, toastLimit, toasts, useFeedbackDialog, visibleToasts,
} from '../src/components/feedback.ts'

test('dialog abbreviates a UUID in the middle and keeps short codes intact', () => {
  assert.equal(abbreviateDialogCode('1023ec60-b957-413a-b715-3b88cfe43dc5'), '1023ec60-b9…cfe43dc5')
  assert.equal(abbreviateDialogCode('VU-1'), 'VU-1')
})

test('dialog serializes submission, blocks cancellation while busy and can retry an API error', async () => {
  const { askConfirmation } = useFeedbackDialog()
  let calls = 0, finish
  const result = askConfirmation({ title: 'Xóa?', variant: 'danger', async onConfirm() {
    if (++calls === 1) await new Promise((_, reject) => { finish = reject })
  } })
  assert.equal(await askConfirmation({ title: 'Khác?' }), false)
  const pending = submitDialog('')
  assert.equal(dialogBusy.value, true)
  await submitDialog('')
  cancelDialog()
  assert.equal(calls, 1)
  assert.ok(activeDialog.value)
  finish(new Error('Không thể xóa'))
  await pending
  assert.equal(dialogBusy.value, false)
  assert.equal(dialogError.value, 'Không thể xóa')
  await submitDialog('')
  assert.equal(await result, true)
  assert.equal(calls, 2)
  assert.equal(activeDialog.value, null)
})

test('input dialog distinguishes cancellation, an empty value and validated input', async () => {
  const scope = effectScope()
  const { requestInput } = scope.run(useFeedbackDialog)
  const options = { title: 'Nhập ghi chú', label: 'Ghi chú', initialValue: 'Bản nháp', hint: 'Nhập tóm tắt ngắn' }
  const cancelled = requestInput(options)
  assert.equal(activeDialog.value.input.initialValue, 'Bản nháp')
  assert.equal(activeDialog.value.input.hint, options.hint)
  cancelDialog()
  assert.equal(await cancelled, null)
  const empty = requestInput(options)
  await submitDialog('')
  assert.equal(await empty, '')
  const required = requestInput({ ...options, required: true })
  await submitDialog('   ')
  assert.ok(activeDialog.value)
  await submitDialog('  Ghi chú  ')
  assert.equal(await required, '  Ghi chú  ')
  const abandoned = requestInput(options)
  scope.stop()
  assert.equal(await abandoned, null)
})

test('toast variants deduplicate, resume the remaining duration and keep loading until dismissed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const closeLoading = notify('loading', 'Đang lưu')
  assert.equal(notify('loading', 'Đang lưu'), closeLoading)
  notify('success', 'Đã cập nhật', 100)
  const success = toasts.value[1]
  const content = { title: 'Đã lưu', description: 'Bản nháp đã được cập nhật' }
  const closeCustom = notify('info', content, 100)
  assert.equal(notify('info', content, 100), closeCustom)
  assert.equal(toasts.value.at(-1).title, content.title)
  t.mock.timers.tick(35)
  success.pause('pointer', true)
  success.pause('focus', true)
  success.pause('pointer', false)
  t.mock.timers.tick(100)
  assert.deepEqual(toasts.value.map(toast => toast.kind), ['loading', 'success'])
  assert.equal(success.paused, true)
  success.pause('focus', false)
  assert.equal(success.paused, false)
  t.mock.timers.tick(64)
  assert.ok(toasts.value.includes(success))
  t.mock.timers.tick(1)
  assert.deepEqual(toasts.value.map(toast => toast.kind), ['loading'])
  closeLoading()
  assert.deepEqual(toasts.value, [])
})

test('toast queue follows the viewport cap, retains errors and waits to start their timers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => {
    toasts.value.forEach(toast => toast.dismiss())
    toastLimit.value = 3
    cancelDialog()
  })
  const first = notify('info', 'Thông tin', 200)
  notify('warning', 'Cảnh báo', 200)
  notify('success', 'Đã lưu', 200)
  const error = notify('error', 'Lỗi tải ảnh', 100)
  assert.equal(notify('error', 'Lỗi tải ảnh', 100), error)
  assert.deepEqual(visibleToasts.value.map(toast => toast.kind), ['info', 'warning', 'success'])

  t.mock.timers.tick(40)
  toastLimit.value = 2
  assert.deepEqual(visibleToasts.value.map(toast => toast.kind), ['info', 'warning'])
  const cancelled = useFeedbackDialog().askConfirmation({ title: 'Tiếp tục?' })
  t.mock.timers.tick(1_000)
  assert.equal(toasts.value.length, 4)
  first()
  assert.equal(visibleToasts.value[1].progressDuration, 160)
  toastLimit.value = 3
  assert.equal(visibleToasts.value[2].progressDuration, 100)
  cancelDialog()
  assert.equal(await cancelled, false)
  t.mock.timers.tick(99)
  assert.equal(visibleToasts.value[2].kind, 'error')
  t.mock.timers.tick(1)
  assert.deepEqual(visibleToasts.value.map(toast => toast.kind), ['warning', 'success'])
})

test('persistent loading cannot keep errors queued indefinitely', () => {
  toastLimit.value = 2
  try {
    const first = notify('loading', 'Tải chuyến')
    const second = notify('loading', 'Tải ảnh')
    const error = notify('error', 'Lỗi mạng')
    assert.deepEqual(visibleToasts.value.map(toast => toast.dismiss), [first, error])
    error()
    assert.deepEqual(visibleToasts.value.map(toast => toast.dismiss), [first, second])
  } finally {
    toasts.value.forEach(toast => toast.dismiss())
    toastLimit.value = 3
  }
})
