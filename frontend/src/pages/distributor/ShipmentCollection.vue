<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import ShipmentCards from './ShipmentCards.vue'
import DistributorFilters from './DistributorFilters.vue'
import CopyCode from './CopyCode.vue'
import SectionHeading from './SectionHeading.vue'
import StatGrid from './StatGrid.vue'
import { date, kg, labels, shortCode, useCollection, useDistributorData, type Collection, type DistributorTrip } from './workspace'
import { SPECIES_LABELS } from '../../types'

const props = defineProps<{ packaging?: boolean }>()
const mobile = inject('distributorMobile', ref(false))
const workflowOpen = ref(false)
watch(mobile, () => { workflowOpen.value = false })
const collection = useCollection<DistributorTrip>(() => props.packaging ? 'packaging' : 'receipts')
const { result, loading, error, query, load } = collection
const states = computed(() => props.packaging ? ['WAITING', 'READY', 'ISSUED']
  : ['PLANNING', 'IN_TRANSIT', 'PENDING', 'DELIVERED', 'FULL', 'PARTIAL', 'REJECTED', 'CANCELLED'])
const statusIcons: Record<string, string> = {
  WAITING: 'fact_check', READY: 'qr_code_2', ISSUED: 'task_alt',
  IN_TRANSIT: 'local_shipping', PENDING: 'pending_actions', DELIVERED: 'task_alt',
}
const selectedId = ref('')
const workflowPanel = ref<HTMLElement>()
const selectedTrip = computed(() => result.value?.items.find(item => item.id === selectedId.value) || result.value?.items[0])
const { data: pending, loading: loadingPending, error: pendingError, load: loadPending } =
  useDistributorData<Collection<DistributorTrip>>(() => props.packaging ? undefined : 'receipts?status=PENDING')
const selectedPackaging = computed(() => selectedTrip.value?.packaging)
const deliveryUpdates = computed(() => (result.value?.items || [])
  .filter(trip => trip.delivery_reported_at)
  .sort((a, b) => Date.parse(b.delivery_reported_at!) - Date.parse(a.delivery_reported_at!)).slice(0, 4))
const workflow = computed(() => [
  { title: 'Tiếp nhận', icon: 'inventory_2', done: true },
  { title: 'Đóng gói', icon: 'all_inbox', done: Boolean(selectedPackaging.value), time: selectedPackaging.value?.packagedDate },
  { title: 'Kiểm định', icon: 'fact_check', done: Boolean(selectedPackaging.value?.inspectionDate), time: selectedPackaging.value?.inspectionDate },
  { title: 'Phát hành QR', icon: 'qr_code_2', done: selectedTrip.value?.display_status === 'ISSUED' },
])
const currentStep = computed(() => workflow.value.findIndex(step => !step.done))
const cards = computed(() => {
  const counts = result.value?.counts || {}
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
  return [{ key: '', title: props.packaging ? 'Tổng hồ sơ' : 'Tổng chuyến', icon: 'inventory_2', count: total },
    ...(props.packaging ? ['WAITING', 'READY', 'ISSUED'] : ['IN_TRANSIT', 'PENDING', 'DELIVERED']).map(key => ({
      key, title: labels[key] ?? key, icon: statusIcons[key] ?? 'inventory_2', count: counts[key] || 0,
    }))]
})
const metrics = computed(() => cards.value.map(card => ({
  ...card, state: card.key, to: { query: { ...query.value, status: card.key || undefined, page: undefined } },
})))
function refresh() { void load(); void loadPending() }
async function showWorkflow(id: string) {
  selectedId.value = id
  if (mobile.value) { workflowOpen.value = true; return }
  await nextTick()
  workflowPanel.value?.focus({ preventScroll: true })
  workflowPanel.value?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <main class="dist dist-collection" :aria-busy="loading || loadingPending">
    <PageHeader :title="packaging ? 'Đóng gói & kiểm định' : 'Hàng nhận'"
      :description="packaging ? 'Theo dõi hồ sơ đóng gói, kiểm định và điều kiện phát hành QR.' : 'Theo dõi chuyến hàng và xác nhận khối lượng thực nhận.'">
      <template v-if="!mobile" #actions><va-button preset="secondary" icon="refresh" :loading="loading" @click="refresh">Làm mới</va-button></template>
    </PageHeader>
    <div class="dist-stack">
      <StatGrid v-if="result" :items="metrics" />
      <div class="dist-split">
      <DistributorFilters :collection="collection" :states="states" :item-label="packaging ? 'hồ sơ' : 'chuyến hàng'">
        <va-button v-if="error" preset="secondary" @click="load">Tải lại danh sách</va-button>
        <LoadingState v-else-if="loading" />
        <EmptyState v-else-if="!result?.items.length" title="Không có kết quả phù hợp" description="Thay đổi bộ lọc để xem các hồ sơ khác." />
        <ShipmentCards v-else-if="mobile" :items="result.items" :packaging="packaging" :query="query" @workflow="showWorkflow" />
        <div v-else class="dist-table-wrap" tabindex="0" role="region" :aria-label="packaging ? 'Bảng hồ sơ đóng gói' : 'Bảng chuyến hàng nhận'">
          <table class="dist-table dist-list-table">
            <thead><tr><th scope="col">Thủy sản / Chuyến và lô</th><th scope="col">Nguồn gửi</th><th scope="col">Ngày chuyển</th><th scope="col">{{ packaging ? 'Khối lượng' : 'Khối lượng gửi' }}</th><th v-if="!packaging" scope="col">Thực nhận</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>
              <tr v-for="trip in result.items" :key="trip.id">
                <td><div class="dist-product">
                  <span class="material-icons dist-icon" data-tone="info" aria-hidden="true">set_meal</span>
                  <div><strong>{{ trip.lot ? SPECIES_LABELS[trip.lot.provenance.batch.species] || '—' : '—' }}</strong>
                    <small><CopyCode :code="trip.transport_code" /></small>
                    <small v-if="trip.lot?.lot_code"><CopyCode :code="trip.lot.lot_code" /></small>
                  </div>
                </div></td>
                <td data-label="Nguồn gửi">{{ trip.lot?.provenance.farm.name || trip.from_location || '—' }}</td>
                <td data-label="Ngày chuyến">{{ date(trip.transport_date) }}</td>
                <td><strong>{{ kg.format(packaging ? trip.packaging?.quantity ?? trip.received_quantity ?? trip.quantity : trip.quantity) }} kg</strong></td>
                <td v-if="!packaging">{{ trip.received_quantity == null ? '—' : kg.format(trip.received_quantity) + ' kg' }}</td>
                <td><div><span class="dist-badge" :data-state="packaging ? trip.display_status : trip.receipt_outcome || trip.display_status">{{ labels[packaging ? trip.display_status : trip.receipt_outcome || trip.display_status] }}</span>
                  <small v-if="packaging && trip.packaging">Kiểm định {{ date(trip.packaging.inspectionDate) }}<template v-if="trip.packaging.inspectionUnit"> · {{ trip.packaging.inspectionUnit }}</template></small></div></td>
                <td data-label="Thao tác">
                  <RouterLink v-if="packaging && trip.trace_code" class="dist-link" :to="{ name: 'distributor-qr-detail', params: { traceCode: trip.trace_code } }">Quản lý QR →</RouterLink>
                  <RouterLink v-else class="dist-link" :to="{ name: 'receipt-detail', params: { transportId: trip.id }, query: { ...query, tab: packaging ? (trip.display_status === 'READY' ? 'qr' : 'packaging') : trip.display_status === 'IN_TRANSIT' ? 'journey' : undefined, source: packaging ? 'packaging' : undefined } }">
                    {{ packaging ? (trip.display_status === 'READY' ? 'Phát hành QR' : 'Đóng gói') : (trip.display_status === 'PENDING' ? 'Xác nhận nhận hàng' : 'Xem chi tiết') }} →
                  </RouterLink>
                  <button v-if="packaging" type="button" class="step-select" aria-controls="shipment-workflow"
                    :aria-pressed="selectedTrip?.id === trip.id" @click="showWorkflow(trip.id)">Xem tiến trình</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </DistributorFilters>
      <aside class="dist-aside dist-stack">
        <template v-if="packaging">
          <component :is="mobile ? FarmingDialog : 'section'" id="shipment-workflow" ref="workflowPanel"
            v-bind="mobile ? { modelValue: workflowOpen, title: 'Tiến trình lô hàng', class: 'dist-sheet' }
              : { class: 'dist-card dist-pad dist-stack', tabindex: -1, 'aria-labelledby': 'shipment-workflow-title' }"
            @update:model-value="workflowOpen = $event">
            <SectionHeading v-if="!mobile" id="shipment-workflow-title" icon="layers" title="Tiến trình lô hàng" tone="success"
              :description="selectedTrip ? shortCode(selectedTrip.lot?.lot_code || selectedTrip.transport_code) : undefined" />
            <CopyCode v-else-if="selectedTrip" :code="selectedTrip.lot?.lot_code || selectedTrip.transport_code" />
            <LoadingState v-if="loading" />
            <EmptyState v-else-if="!selectedTrip" title="Chưa có hồ sơ để xem tiến trình" />
            <ol v-else class="workflow">
              <li v-for="(step, index) in workflow" :key="step.title" :data-done="step.done" :aria-current="index === currentStep ? 'step' : undefined">
                <span class="material-icons" aria-hidden="true">{{ step.done ? 'check_circle' : step.icon }}</span>
                <div><strong>{{ step.title }}</strong>
                  <small>{{ step.done ? 'Hoàn tất' : index === currentStep ? 'Cần xử lý' : 'Chờ bước trước' }}<template v-if="step.time"> · {{ date(step.time) }}</template></small>
                </div>
              </li>
            </ol>
            <template v-if="mobile" #actions><VaButton @click="workflowOpen = false">Đóng</VaButton></template>
          </component>
          <section v-if="result" class="dist-card dist-pad dist-stack">
            <SectionHeading icon="fact_check" title="Việc cần hoàn tất" tone="success" />
            <ul class="dist-rows">
              <li v-for="card in metrics.slice(1)" :key="card.key"><RouterLink :to="card.to">
                <span class="material-icons dist-icon" aria-hidden="true">{{ card.icon }}</span><strong class="dist-row-copy">{{ card.title }}</strong>
                <span class="dist-count">{{ kg.format(card.count) }}</span>
              </RouterLink></li>
            </ul>
          </section>
        </template>
        <template v-else>
        <section class="dist-card dist-pad dist-stack" :aria-busy="loadingPending">
          <SectionHeading icon="pending_actions" title="Cần xử lý ngay" tone="warning" description="Các chuyến hàng chờ xác nhận khối lượng." />
          <va-button v-if="pendingError" preset="secondary" @click="loadPending">Tải lại chuyến chờ xác nhận</va-button>
          <LoadingState v-else-if="loadingPending" />
          <EmptyState v-else-if="!pending?.items.length" class="dist-empty-compact" heading="h3" title="Không có chuyến hàng chờ xác nhận" icon="inventory_2" />
          <ul v-else class="dist-rows">
            <li v-for="trip in pending.items.slice(0, 4)" :key="trip.id"><RouterLink :to="{ name: 'receipt-detail', params: { transportId: trip.id }, query }">
              <span class="material-icons dist-icon" aria-hidden="true">inventory_2</span>
              <span class="dist-row-copy"><strong>{{ shortCode(trip.transport_code) }}</strong><small>Báo giao {{ date(trip.delivery_reported_at, true) }}</small></span>
              <span class="material-icons" aria-hidden="true">chevron_right</span>
            </RouterLink></li>
          </ul>
          <RouterLink v-if="pending?.total" class="dist-link" :to="{ name: 'receipts', query: { status: 'PENDING' } }">Xem tất cả ({{ kg.format(pending.total) }}) →</RouterLink>
        </section>
        <section v-if="!loading && deliveryUpdates.length" class="dist-card dist-pad dist-stack">
          <SectionHeading icon="history" title="Báo giao gần đây" description="Các lần báo giao của chuyến hàng trên trang này." />
          <ul class="dist-rows">
            <li v-for="trip in deliveryUpdates" :key="trip.id"><RouterLink :to="{ name: 'receipt-detail', params: { transportId: trip.id }, query: { ...query, tab: 'journey' } }">
              <span class="material-icons dist-icon" data-tone="info" aria-hidden="true">local_shipping</span>
              <span class="dist-row-copy"><strong>{{ shortCode(trip.transport_code) }}</strong><small>{{ date(trip.delivery_reported_at, true) }}</small></span>
              <span class="material-icons" aria-hidden="true">chevron_right</span>
            </RouterLink></li>
          </ul>
        </section>
        </template>
      </aside>
      </div>
    </div>
  </main>
</template>

<style scoped>
.step-select { min-height: 34px; padding: 4px 8px; border: 1px solid var(--app-line); border-radius: 8px; color: var(--app-primary-dark); background: var(--app-surface); font: inherit; font-size: 12px; cursor: pointer; }
.step-select[aria-pressed=true], .step-select:hover { border-color: var(--app-primary); background: var(--app-primary-soft); }
#shipment-workflow { scroll-margin-top: calc(var(--app-header-height) + 10px); }
.workflow { display: grid; margin: 0; padding: 0; list-style: none; }
.workflow li { display: flex; gap: 10px; align-items: center; padding: 9px; border-bottom: 1px solid var(--app-line); }
.workflow li:last-child { border-bottom: 0; }
.workflow li[aria-current=step] { border-radius: var(--app-control-radius); background: var(--app-primary-soft); }
.workflow li > span { color: var(--app-muted); font-size: 21px; }
.workflow li[data-done=true] > span { color: var(--app-success); }
.workflow small { display: block; color: var(--app-muted); font-size: 12px; }
</style>
