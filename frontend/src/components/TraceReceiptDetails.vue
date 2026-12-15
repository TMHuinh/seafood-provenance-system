<script setup lang="ts">
import BlockchainIntegrity from './BlockchainIntegrity.vue'
import { RECEIPT_LABELS } from '../types'
import type { PublicTrace } from '../types/trace'
import { receiptDifference, traceWeight } from '../utils/trace-weight'

defineProps<{ trip: PublicTrace['transports'][number]; inline?: boolean }>()
</script>

<template>
  <dl class="receipt-facts">
    <div><dt>Khối lượng gửi</dt><dd>{{ traceWeight(trip.quantity) }}</dd></div>
    <div><dt>Khối lượng thực nhận</dt><dd>{{ traceWeight(trip.receivedQuantity) }}</dd></div>
    <div><dt>Chênh lệch (thực nhận trừ gửi)</dt><dd>{{ receiptDifference(trip.quantity, trip.receivedQuantity) }}</dd></div>
    <div><dt>Đơn vị nhận</dt><dd>{{ trip.recipientName || 'Chưa ghi nhận' }}</dd></div>
    <div>
      <dt>Kết quả tiếp nhận</dt>
      <dd>{{ trip.receiptOutcome ? RECEIPT_LABELS[trip.receiptOutcome]
        : trip.status === 'REJECTED' ? RECEIPT_LABELS.REJECTED
        : trip.status === 'DELIVERED' && trip.receiptConfirmed !== false ? 'Đã xác nhận nhận hàng'
        : 'Chưa có kết quả tiếp nhận' }}</dd>
    </div>
  </dl>
  <BlockchainIntegrity v-if="trip.receiptIntegrity" :check="trip.receiptIntegrity"
    label="Xác thực thực nhận trên Blockchain" :inline="inline" />
  <BlockchainIntegrity v-if="trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'"
    :check="trip.receiptConfirmationIntegrity" show-scope :inline="inline" />
</template>

<style scoped>
.receipt-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr));
  gap: 10px 16px;
  margin: 8px 0;
  overflow-wrap: anywhere;
}
dt { color: var(--app-muted); font-size: .8rem; }
dd { margin: 2px 0 0; font-weight: 600; }
</style>
