<script setup lang="ts">
import type { PublicTrace } from '../../types/trace'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import { traceSourceId } from './trace-sources'
import { formatVietnamDate } from '../../utils/vietnam-date'

defineProps<{ history: NonNullable<PublicTrace['logs'][number]['history']>; anchor?: string }>()

const fieldLabels = {
  feedAmount: 'Lượng thức ăn (kg)',
  temperature: 'Nhiệt độ (°C)',
  salinity: 'Độ mặn (‰)',
  ph: 'pH',
  dissolvedOxygen: 'Oxy hòa tan (mg/L)',
  mortalityCount: 'Số lượng chết',
}
function format(value: string | null, time = false) {
  return value && Number.isFinite(Date.parse(value))
    ? formatVietnamDate(value, time)
    : 'Chưa có thông tin'
}
</script>

<template>
  <p v-if="!history.complete" class="history-note">Hồ sơ công khai chỉ có một phần lịch sử.</p>
  <ol class="version-list">
    <li
      v-for="version in history.versions"
      :id="traceSourceId(version.sourceKey) ?? (anchor && `${anchor}-version-${version.number}`)"
      :key="version.number"
      tabindex="-1"
    >
      <header class="version-heading">
        <h4>Phiên bản {{ version.number }} · {{ version.status === 'ACTIVE' ? 'Đang công bố' : 'Đã được thay thế' }}</h4>
        <BlockchainIntegrity :check="version.integrity" :status="version.verificationStatus"
          :recording-status="version.blockchainStatus" show-recording compact />
      </header>
      <p>Ngày nhật ký {{ format(version.logDate) }}</p>
      <p>
        {{ version.number === 1 ? 'Xác nhận' : 'Xác nhận đính chính' }} ·
        {{ format(version.confirmedAt, true) }}
      </p>
      <p v-if="version.summary">{{ version.summary }}</p>
      <p v-if="version.changes.length && version.changeVerificationStatus === 'MISMATCH'" class="history-warning">Một trong hai phiên bản dùng để so sánh có sai lệch.</p>
      <dl v-if="version.changes.length || Object.keys(version.measurements).length">
        <div v-for="change in version.changes" :key="`change-${change.field}`">
          <dt>{{ fieldLabels[change.field] }} · Trước → Sau</dt>
          <dd>{{ change.before ?? 'Chưa ghi nhận' }} → {{ change.after ?? 'Chưa ghi nhận' }}</dd>
        </div>
        <template v-for="(value, field) in version.measurements" :key="field">
          <div v-if="!version.changes.some((change) => change.field === field)">
            <dt>{{ fieldLabels[field] }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </template>
      </dl>
    </li>
  </ol>
</template>

<style scoped>
.history-note,
p,
dt {
  color: var(--app-muted);
}
.version-list {
  display: grid;
  gap: 8px;
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
}
.version-list li {
  padding: 12px;
  border: 1px solid var(--app-line);
  border-radius: 8px;
  scroll-margin: 16px 0 76px;
}
h4 {
  margin: 0;
  font-size: 14px;
}
.version-heading { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 0 12px; }
p {
  margin: 3px 0;
  font-size: 13px;
}
.history-warning {
  color: var(--app-danger);
}
dl {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  margin: 8px 0 0;
}
dt {
  font-size: 12px;
}
dd {
  font-weight: 600;
  margin: 2px 0 0;
}
@media print {
  .version-list li {
    break-inside: avoid;
  }
}
</style>
