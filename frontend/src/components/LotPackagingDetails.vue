<script setup lang="ts">
import type { LotPackaging } from '../types/trace'
import BlockchainIntegrity from './BlockchainIntegrity.vue'

defineProps<{ items: LotPackaging[]; publicView?: boolean; inline?: boolean }>()
const chainLabels: Record<string, string> = { SUCCESS: 'Đã ghi Blockchain', PENDING: 'Đang chờ ghi', FAILED: 'Đang chờ thử lại' }
const quantityFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const formatDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('/') : date
</script>

<template>
  <p v-if="!items.length" class="empty">Chưa có hồ sơ đóng gói và kiểm định.</p>
  <div v-else class="records">
    <article v-for="item in items" :key="item.transportCode" class="record">
      <header class="record-header">
        <strong>{{ item.distributorName }}</strong>
        <span>Mã chuyến <code>{{ item.transportCode }}</code></span>
      </header>
      <div class="record-grid">
        <section class="detail">
          <h3>Đóng gói</h3>
          <dl>
            <div><dt>Ngày đóng gói</dt><dd><time :datetime="item.packagedDate">{{ formatDate(item.packagedDate) }}</time></dd></div>
            <div><dt>Khối lượng đóng gói</dt><dd>{{ item.quantity == null ? '—' : quantityFormat.format(Number(item.quantity)) + ' kg' }}</dd></div>
            <div><dt>Quy cách</dt><dd>{{ item.specification }}</dd></div>
          </dl>
        </section>
        <section class="detail">
          <h3>Kiểm định</h3>
          <dl>
            <div><dt>Ngày kiểm định</dt><dd><time :datetime="item.inspectionDate">{{ formatDate(item.inspectionDate) }}</time></dd></div>
            <div><dt>Đơn vị kiểm định</dt><dd>{{ item.inspectionUnit }}</dd></div>
            <div><dt>Kết quả kiểm định</dt><dd class="inspection-result">{{ item.inspectionResult }}</dd></div>
          </dl>
        </section>
      </div>
      <div v-if="item.integrity || item.receiptIntegrity || item.verificationStatus || publicView" class="proof">
        <BlockchainIntegrity :check="item.integrity" :status="item.verificationStatus ?? (publicView ? 'UNAVAILABLE' : undefined)"
          :recording-status="item.blockchainStatus" :compact="publicView" :inline="inline"
          label="Hồ sơ đóng gói và kiểm định" show-recording>
          <template v-if="!publicView && item.transactionHash" #evidence>
            <span>Mã giao dịch <code>{{ item.transactionHash }}</code></span>
          </template>
          <template v-else-if="publicView && !item.integrity && item.verificationStatus === 'PENDING' && item.blockchainStatus === 'FAILED'" #evidence>
            Hệ thống chưa lưu được hồ sơ để kiểm tra và sẽ tự thử lại.
          </template>
        </BlockchainIntegrity>
        <BlockchainIntegrity v-if="item.receiptIntegrity" :check="item.receiptIntegrity" show-scope :compact="publicView" :inline="inline" />
      </div>
      <details v-else-if="item.transactionHash" class="proof recording-details" :open="inline">
        <summary>{{ chainLabels[item.blockchainStatus || ''] || 'Bằng chứng ghi Blockchain' }}</summary>
        <p>Mã giao dịch <code>{{ item.transactionHash }}</code></p>
      </details>
      <p v-else-if="item.blockchainStatus" class="proof recording-details">{{ chainLabels[item.blockchainStatus] || 'Chưa xác định' }}</p>
    </article>
  </div>
</template>

<style scoped>
.empty { margin: 0; color: var(--app-muted); }
.records, .record { display: grid; gap: 1rem; min-width: 0; }
.record-header { display: grid; gap: .15rem; overflow-wrap: anywhere; }
.record-header strong { font-size: 1.05rem; }
.record-header span, dt { color: var(--app-muted); font-size: .825rem; }
code { font-size: .8rem; overflow-wrap: anywhere; }
.record-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  gap: .75rem;
}
.detail {
  min-width: 0;
  padding: .9rem 1rem;
  border: 1px solid var(--app-line);
  border-radius: .75rem;
  background: var(--app-canvas);
}
.detail h3 { margin: 0 0 .6rem; color: var(--app-primary-dark); font-size: .95rem; }
dl { display: grid; gap: .55rem; margin: 0; }
dd { margin: 0; color: var(--app-ink); font-weight: 600; overflow-wrap: anywhere; }
.inspection-result { white-space: pre-wrap; }
.proof { border-top: 1px solid var(--app-line); padding-top: .75rem; }
.recording-details { margin: 0; font-size: .8125rem; color: var(--app-muted); }
.recording-details summary { cursor: pointer; }
.recording-details p { margin: .375rem 0 0; }
@media print {
  .detail { break-inside: avoid; background: transparent; }
}
</style>
