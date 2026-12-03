<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ anchor?: string | null }>()
const policy = defineModel<{ mode: string; vietnamTime?: string }>({ required: true })
const expected = computed(() => {
  if (policy.value.mode === 'UNLIMITED') return 'Không giới hạn'
  const time = policy.value.mode === 'CUSTOM' ? Date.parse((policy.value.vietnamTime || '') + ':00+07:00')
    : Math.max(Date.now(), props.anchor ? Date.parse(props.anchor) : 0) + Number(policy.value.mode) * 86400000
  return Number.isFinite(time) ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(time) : 'Chưa chọn'
})
</script>

<template>
  <div class="publication-fields">
    <label class="dist-field">Thời hạn công khai
      <select :value="policy.mode" @change="policy = { ...policy, mode: ($event.target as HTMLSelectElement).value }">
        <option value="UNLIMITED">Không giới hạn</option>
        <option value="7">7 ngày</option><option value="15">15 ngày</option><option value="30">30 ngày</option>
        <option value="CUSTOM">Ngày giờ tùy chỉnh</option>
      </select>
    </label>
    <label v-if="policy.mode === 'CUSTOM'" class="dist-field">Ngày giờ hết hạn (Việt Nam)
      <input type="datetime-local" required :value="policy.vietnamTime" @input="policy = { ...policy, vietnamTime: ($event.target as HTMLInputElement).value }" />
    </label>
    <p class="dist-muted" role="status">Hạn dự kiến · {{ expected }}<span v-if="policy.mode !== 'UNLIMITED'"> (giờ Việt Nam)</span></p>
  </div>
</template>
<style scoped>
.publication-fields { display: grid; gap: 9px; max-width: 430px; }
</style>
