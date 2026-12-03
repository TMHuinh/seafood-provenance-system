<script setup lang="ts">
import { computed } from 'vue'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import DistributorFilters from './DistributorFilters.vue'
import CopyCode from './CopyCode.vue'
import { date, kg, labels, useCollection, type DistributorTrip } from './workspace'
import { SPECIES_LABELS } from '../../types'

const props = defineProps<{ packaging?: boolean }>()
const collection = useCollection<DistributorTrip>(() => props.packaging ? 'packaging' : 'receipts')
const { result, loading, error, query, load } = collection
const states = computed(() => props.packaging ? ['WAITING', 'READY', 'ISSUED']
  : ['IN_TRANSIT', 'PENDING', 'DELIVERED', 'FULL', 'PARTIAL', 'REJECTED', 'PLANNING', 'CANCELLED'])
const cards = computed(() => {
  const counts = result.value?.counts || {}
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  return [{ key: '', title: props.packaging ? 'Tổng hồ sơ' : 'Tổng chuyến', icon: 'inventory_2', count: total },
    ...(props.packaging ? ['WAITING', 'READY', 'ISSUED'] : ['IN_TRANSIT', 'PENDING', 'DELIVERED']).map((key, i) => ({
      key, title: labels[key], icon: (props.packaging ? ['fact_check', 'qr_code_2', 'task_alt'] : ['local_shipping', 'pending_actions', 'task_alt'])[i], count: counts[key] || 0,
    }))]
})
</script>

<template>
  <main class="dist">
    <PageHeader :title="packaging ? 'Đóng gói & kiểm định' : 'Hàng nhận'"
      :description="packaging ? 'Theo dõi hồ sơ đóng gói, kiểm định và điều kiện phát hành QR.' : 'Theo dõi chuyến hàng và xác nhận khối lượng thực nhận.'">
      <template #actions><va-button preset="secondary" icon="refresh" :loading="loading" @click="load">Làm mới</va-button></template>
    </PageHeader>
    <div class="dist-stack">
      <div v-if="result" class="dist-kpis">
        <RouterLink v-for="card in cards" :key="card.key" class="dist-card dist-kpi" :to="{ query: { status: card.key || undefined } }">
          <i class="material-icons" aria-hidden="true">{{ card.icon }}</i><strong>{{ kg.format(card.count) }}</strong><span>{{ card.title }}</span>
        </RouterLink>
      </div>
      <DistributorFilters :collection="collection" :states="states" :item-label="packaging ? 'hồ sơ' : 'chuyến hàng'">
        <p v-if="error" class="dist-error" role="alert">{{ error }}</p>
        <LoadingState v-else-if="loading" />
        <EmptyState v-else-if="!result?.items.length" title="Không có kết quả phù hợp" description="Thay đổi bộ lọc để xem các hồ sơ khác." />
        <div v-else class="dist-table-wrap">
          <table class="dist-table dist-responsive">
            <thead><tr><th scope="col">Chuyến và lô hàng</th><th scope="col">Nguồn gửi</th><th scope="col">Ngày chuyến</th><th scope="col">Khối lượng</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>
              <tr v-for="trip in result.items" :key="trip.id">
                <td data-label="Chuyến và lô"><div><CopyCode :code="trip.transport_code" /><small>{{ trip.lot?.lot_code || '—' }} · {{ trip.lot ? SPECIES_LABELS[trip.lot.provenance.batch.species] || '—' : '—' }}</small></div></td>
                <td data-label="Nguồn gửi">{{ trip.lot?.provenance.farm.name || trip.from_location || '—' }}</td>
                <td data-label="Ngày chuyến">{{ date(trip.transport_date) }}</td>
                <td data-label="Khối lượng"><div><strong>{{ kg.format(trip.packaging?.quantity ?? trip.received_quantity ?? trip.quantity) }} kg</strong><small>{{ trip.packaging ? 'Đã đóng gói' : trip.received_quantity != null ? 'Thực nhận' : 'Đã gửi' }}</small></div></td>
                <td data-label="Trạng thái"><div><span class="dist-badge" :data-state="packaging ? trip.display_status : trip.receipt_outcome || trip.display_status">{{ labels[packaging ? trip.display_status : trip.receipt_outcome || trip.display_status] }}</span><small v-if="packaging && trip.packaging">Kiểm định {{ date(trip.packaging.inspectionDate) }}</small></div></td>
                <td data-label="Thao tác">
                  <RouterLink v-if="packaging && trip.trace_code" class="dist-link" :to="{ name: 'distributor-qr-detail', params: { traceCode: trip.trace_code } }">Quản lý QR →</RouterLink>
                  <RouterLink v-else class="dist-link" :to="{ name: 'receipt-detail', params: { transportId: trip.id }, query: { ...query, tab: packaging ? (trip.display_status === 'READY' ? 'qr' : 'packaging') : trip.display_status === 'IN_TRANSIT' ? 'journey' : undefined, source: packaging ? 'packaging' : undefined } }">
                    {{ packaging ? (trip.display_status === 'READY' ? 'Phát hành QR' : 'Đóng gói') : (trip.display_status === 'PENDING' ? 'Xác nhận nhận hàng' : 'Xem chi tiết') }} →
                  </RouterLink>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </DistributorFilters>
    </div>
  </main>
</template>
