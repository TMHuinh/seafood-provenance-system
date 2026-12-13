<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import { SPECIES_LABELS } from '../../types'
import CopyCode from './CopyCode.vue'
import { date, kg, labels, type DistributorTrip } from './workspace'

defineProps<{ items: DistributorTrip[]; packaging?: boolean; query?: LocationQuery }>()
const emit = defineEmits<{ workflow: [id: string] }>()
</script>

<template>
  <ul class="dist-mobile-list">
    <li v-for="trip in items" :key="trip.id" class="dist-card dist-mobile-card">
      <div class="dist-card-heading">
        <span class="dist-species material-icons" :data-species="trip.lot?.provenance.batch.species" aria-hidden="true">set_meal</span>
        <h3>{{ trip.lot ? SPECIES_LABELS[trip.lot.provenance.batch.species] || 'Thủy sản' : 'Chuyến hàng' }}</h3>
        <span class="dist-badge" :data-state="packaging ? trip.display_status : trip.receipt_outcome || trip.display_status">
          {{ labels[packaging ? trip.display_status : trip.receipt_outcome || trip.display_status] }}
        </span>
      </div>
      <dl class="dist-card-codes">
        <div><dt>Mã chuyến</dt><dd><CopyCode :code="trip.transport_code" /></dd></div>
        <div v-if="trip.lot?.lot_code"><dt>Mã lô</dt><dd><CopyCode :code="trip.lot.lot_code" /></dd></div>
      </dl>
      <dl class="dist-card-facts">
        <div><dt>Nguồn gửi</dt><dd>{{ trip.lot?.provenance.farm.name || trip.from_location || '—' }}</dd></div>
        <div><dt>Ngày chuyến</dt><dd>{{ date(trip.transport_date) }}</dd></div>
        <div><dt>{{ packaging ? 'Khối lượng' : 'Khối lượng gửi' }}</dt>
          <dd>{{ kg.format(packaging ? trip.packaging?.quantity ?? trip.received_quantity ?? trip.quantity : trip.quantity) }} kg</dd></div>
        <div v-if="!packaging"><dt>Thực nhận</dt>
          <dd>{{ trip.received_quantity != null && ['DELIVERED', 'REJECTED'].includes(trip.status) ? kg.format(trip.received_quantity) + ' kg' : '—' }}</dd></div>
        <div v-if="packaging && trip.packaging"><dt>Kiểm định</dt>
          <dd>{{ date(trip.packaging.inspectionDate) }}<template v-if="trip.packaging.inspectionUnit"> · {{ trip.packaging.inspectionUnit }}</template></dd></div>
      </dl>
      <div class="dist-card-actions">
        <RouterLink v-if="packaging && trip.trace_code" class="dist-primary"
          :to="{ name: 'distributor-qr-detail', params: { traceCode: trip.trace_code } }">Quản lý QR</RouterLink>
        <RouterLink v-else class="dist-primary"
          :to="{ name: 'receipt-detail', params: { transportId: trip.id }, query: {
            ...query, tab: packaging ? (trip.display_status === 'READY' ? 'qr' : 'packaging') : trip.display_status === 'IN_TRANSIT' ? 'journey' : undefined,
            source: packaging ? 'packaging' : undefined,
          } }">
          {{ packaging ? (trip.display_status === 'READY' ? 'Phát hành QR' : 'Đóng gói') : (trip.display_status === 'PENDING' ? 'Xác nhận nhận hàng' : 'Xem chi tiết') }}
          <span class="material-icons" aria-hidden="true">chevron_right</span>
        </RouterLink>
        <button v-if="packaging" class="dist-button" type="button" aria-haspopup="dialog" @click="emit('workflow', trip.id)">Xem tiến trình</button>
      </div>
    </li>
  </ul>
</template>
