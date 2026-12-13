<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { VaDateInput, VaTimeInput } from 'vuestic-ui'
import { vietnamDay } from '../utils/vietnam-date'

const model = defineModel<string>({ default: '' })
const props = defineProps<{
  label?: string
  min?: string
  max?: string
  error?: string
  disabled?: boolean
  readonly?: boolean
  datetime?: boolean
  required?: boolean
  calendarTeleport?: string | HTMLElement
  inlineCalendar?: boolean
  allowedDays?: (day: string) => boolean
}>()
const picker = ref<InstanceType<typeof VaDateInput>>()
const calendarOptions = useTemplateRef<HTMLDivElement>('calendarOptions')
const calendarOpen = ref(false)
defineExpose({ focus: () => picker.value?.focus() })

watch(calendarOpen, (open, _, cleanup) => {
  const dialog = calendarOptions.value?.closest('dialog')
  if (!open || !dialog) return
  function dismiss(event: Event) {
    if (event instanceof KeyboardEvent && event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    calendarOpen.value = false
    picker.value?.focus()
  }
  // Desktop Escape and Capacitor's synthetic cancel both close the picker before the sheet.
  dialog.addEventListener('keydown', dismiss, true)
  dialog.addEventListener('cancel', dismiss, true)
  cleanup(() => {
    dialog.removeEventListener('keydown', dismiss, true)
    dialog.removeEventListener('cancel', dismiss, true)
  })
})

const pad = (n: number) => String(n).padStart(2, '0')
// Vuestic's calendar uses local Date fields. These Dates carry a calendar day only.
function pickerDay(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  const value = new Date(2000, 0, 1, 12)
  value.setFullYear(year!, month! - 1, date)
  return value
}
const dayKey = (date: Date) => `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const calendarDay = computed(() => model.value ? pickerDay(model.value.slice(0, 10)) : undefined)
function viewFor(date = pickerDay(vietnamDay())) { return { year: date.getFullYear(), month: date.getMonth() } }
const view = ref(viewFor(calendarDay.value))
watch(calendarDay, date => { view.value = viewFor(date) })
const clock = computed(() => {
  const [hours, minutes] = (model.value.slice(11, 16) || '00:00').split(':').map(Number)
  return new Date(2000, 0, 1, hours, minutes)
})
const showDay = (date: Date) => dayKey(date).split('-').reverse().join('/')
const showClock = (date?: Date) => date ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : ''
const months = Array.from({ length: 12 }, (_, i) => `Tháng ${i + 1}`)
const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
function allowed(date: Date) {
  const day = dayKey(date)
  return (!props.min || day >= props.min.slice(0, 10)) && (!props.max || day <= props.max.slice(0, 10))
    && (props.allowedDays?.(day) ?? true)
}
function updateDay(value: unknown) {
  if (!(value instanceof Date)) { model.value = ''; return }
  if (!allowed(value)) return
  model.value = dayKey(value) + (props.datetime ? `T${model.value.slice(11, 16) || '00:00'}` : '')
}
function updateClock(value?: Date) {
  if (value && model.value) model.value = model.value.slice(0, 11) + showClock(value)
}
</script>

<template>
  <div :class="{ 'datetime-field': datetime }">
    <VaDateInput ref="picker" :model-value="calendarDay" v-model:view="view" :format-date="showDay"
      :teleport="calendarOptions ?? calendarTeleport" :is-open="inlineCalendar ? calendarOpen : undefined"
      @update:is-open="inlineCalendar && (calendarOpen = $event)"
      :input-aria-label="label" :label="label" placeholder="dd/MM/yyyy" :allowed-days="allowed"
      :month-names="months" :weekday-names="weekdays" first-weekday="Monday"
      :highlight-today="false"
      :disabled="disabled" :readonly="readonly" :required="required" :clearable="!required && !readonly"
      :error="Boolean(error)" :error-messages="error" @update:model-value="updateDay" />
    <div v-if="inlineCalendar" ref="calendarOptions" class="inline-calendar" />
    <VaTimeInput v-if="datetime" :model-value="clock" :ampm="false" view="minutes" label="Giờ (HH:mm)"
      :format="showClock" :teleport="calendarTeleport"
      :input-aria-label="`${label ?? 'Thời gian'} (HH:mm)`" :disabled="disabled || !model" :readonly="readonly"
      @update:model-value="updateClock" />
  </div>
</template>

<style scoped>
.datetime-field { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .65fr); gap: 8px; }
.va-date-input, .va-time-input { width: 100%; }
.inline-calendar:not(:has(.va-dropdown__content-wrapper)) { display: none; }
.inline-calendar {
  display: grid;
  justify-items: center;
  min-width: 0;
  --va-date-picker-cell-size: 32px;
}
.inline-calendar :deep(.va-dropdown__content-wrapper) {
  position: static !important;
  transform: none !important;
  max-height: none !important;
  max-width: 100%;
}
</style>
