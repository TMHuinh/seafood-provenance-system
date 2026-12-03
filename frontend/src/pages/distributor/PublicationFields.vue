<script setup lang="ts">
import { computed } from 'vue'
import { VaInput } from 'vuestic-ui'
const props = defineProps<{ anchor?: string | null }>()
const policy = defineModel<{ mode: string; vietnamTime?: string }>({ required: true })
const expected = computed(() => {
  if (policy.value.mode === 'UNLIMITED') return 'Không giới hạn'
  const time = policy.value.mode === 'CUSTOM' ? Date.parse((policy.value.vietnamTime || '') + ':00+07:00')
    : Math.max(Date.now(), props.anchor ? Date.parse(props.anchor) : 0) + Number(policy.value.mode) * 86400000
  return Number.isFinite(time) ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(time) : 'Chưa chọn'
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
    <va-input v-if="policy.mode === 'CUSTOM'" type="datetime-local" required label="Ngày giờ hết hạn (Việt Nam)" input-aria-label="Ngày giờ hết hạn (Việt Nam)"
      :model-value="policy.vietnamTime" @update:model-value="policy = { ...policy, vietnamTime: String($event ?? '') }" />
    <p class="dist-muted" role="status">Hạn dự kiến · {{ expected }}<span v-if="policy.mode !== 'UNLIMITED'"> (giờ Việt Nam)</span></p>
  </div>
</template>
<style scoped>
.publication-fields { display: grid; gap: 9px; max-width: 430px; }
</style>
