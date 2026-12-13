<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate } from '../../utils/vietnam-date'
import { computed, useTemplateRef } from 'vue'
const props = defineProps<{ anchor?: string | null; inlinePicker?: boolean }>()
const pickerOptions = useTemplateRef<HTMLDivElement>('pickerOptions')
const policy = defineModel<{ mode: string; vietnamTime?: string }>({ required: true })
const expected = computed(() => {
  if (policy.value.mode === 'UNLIMITED') return 'Không giới hạn'
  const time = policy.value.mode === 'CUSTOM' ? Date.parse((policy.value.vietnamTime || '') + ':00+07:00')
    : Math.max(Date.now(), props.anchor ? Date.parse(props.anchor) : 0) + Number(policy.value.mode) * 86400000
  return Number.isFinite(time) ? formatVietnamDate(time, true) : 'Chưa chọn'
})
const options = [
  { value: 'UNLIMITED', label: 'Không giới hạn' },
  { value: '7', label: '7 ngày' },
  { value: '15', label: '15 ngày' },
  { value: '30', label: '30 ngày' },
  { value: 'CUSTOM', label: 'Ngày giờ tùy chỉnh' },
]
</script>

<template>
  <div class="publication-fields">
    <label class="dist-field">Thời hạn công khai
      <select :value="policy.mode" aria-label="Thời hạn công khai"
        @change="policy = { ...policy, mode: ($event.target as HTMLSelectElement).value }">
        <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
    </label>
    <VietnamDateField v-if="policy.mode === 'CUSTOM'" datetime required label="Ngày giờ hết hạn (Việt Nam)" input-aria-label="Ngày giờ hết hạn (Việt Nam)"
      :calendar-teleport="pickerOptions ?? undefined" :model-value="policy.vietnamTime"
      @update:model-value="policy = { ...policy, vietnamTime: String($event ?? '') }" />
    <div v-if="inlinePicker && policy.mode === 'CUSTOM'" ref="pickerOptions" class="publication-picker-options" />
    <p class="dist-muted" role="status">Hạn dự kiến · {{ expected }}<span v-if="policy.mode !== 'UNLIMITED'"> (giờ Việt Nam)</span></p>
  </div>
</template>
<style scoped>
.publication-fields { display: grid; gap: 9px; max-width: 430px; }
.publication-picker-options:not(:has(.va-dropdown__content-wrapper)) { display: none; }
.publication-picker-options {
  display: grid;
  justify-items: center;
  border: 1px solid var(--app-line);
  border-radius: var(--app-control-radius);
  background: var(--app-surface);
  --va-date-picker-cell-size: clamp(28px, 8vw, 36px);
}
.publication-picker-options :deep(.va-dropdown__content-wrapper) {
  /* Vuestic sets overlay positions inline. Keep the picker in the dialog's normal flow. */
  position: static !important;
  transform: none !important;
  max-height: none !important;
  max-width: 100%;
  box-shadow: none;
}
</style>
