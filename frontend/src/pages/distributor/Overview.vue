<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, watch } from 'vue'
import { VaButton } from 'vuestic-ui'
import { api } from '../../api/client'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import { SPECIES_LABELS } from '../../types'
import SectionHeading from './SectionHeading.vue'
import StatGrid from './StatGrid.vue'
import CopyCode from './CopyCode.vue'
import ShipmentCards from './ShipmentCards.vue'
import { useAuthStore } from '../../stores/auth.store'
import { date, kg, labels, loadError, shortCode, useDistributorData, type Collection, type DistributorQr, type DistributorTrip } from './workspace'

defineOptions({ name: 'DistributorOverview' })

interface Overview {
  shipments: { total: number; transit: number; pending: number; delivered: number }
  waiting: number
  qr: { active: number; expiring: number }
  series: { day: string; quantity: number }[]
  pending: { id: string; transport_code: string; delivery_reported_at: string }[]
  packaging: { id: string; transport_code: string; display_status: string }[]
  expiring: { trace_code: string; lot_code: string; public_expires_at: string }[]
}
const mobile = inject('distributorMobile', ref(false))
const auth = useAuthStore()
const selectedPoint = ref<number>()
const result = ref<Overview>()
const days = ref('30')
const loading = ref(true)
const error = ref('')
const recent = useDistributorData<Collection<DistributorTrip>>(() => 'receipts')
const packaging = useDistributorData<Collection<DistributorTrip>>(() => 'packaging?status=READY')
const qrCounts = useDistributorData<Collection<DistributorQr>>(() => 'qr?status=EXPIRED')
let version = 0
async function load() {
  const current = ++version
  loading.value = true; error.value = ''
  try {
    const response = await api.get<Overview>('/distributor/overview?days=' + days.value)
    if (current === version) result.value = response
  } catch (cause) { if (current === version) error.value = loadError(cause) }
  finally { if (current === version) loading.value = false }
}
watch(days, () => { selectedPoint.value = undefined; void load() }, { immediate: true })
onScopeDispose(() => { version++ })
function refresh() { void load(); void recent.load(); void packaging.load(); void qrCounts.load() }
const metrics = computed(() => {
  const row = result.value
  if (!row) return []
  return [
    { name: 'Tổng chuyến hàng', count: row.shipments.total, icon: 'inventory_2', route: 'receipts' },
    { name: 'Đang vận chuyển', count: row.shipments.transit, icon: 'local_shipping', route: 'receipts', status: 'IN_TRANSIT' },
    { name: 'Chờ xác nhận', count: row.shipments.pending, icon: 'pending_actions', route: 'receipts', status: 'PENDING' },
    { name: 'Đã nhận hàng', count: row.shipments.delivered, icon: 'task_alt', route: 'receipts', status: 'DELIVERED' },
    { name: 'QR đang công khai', count: row.qr.active, icon: 'qr_code_2', route: 'distributor-qr', status: 'ACTIVE' },
  ].map(metric => ({ ...metric, title: metric.name, state: metric.status, to: { name: metric.route, query: { status: metric.status } } }))
})
const taskSummary = computed(() => [
  { title: 'Xác nhận hàng đang chờ', note: 'Kiểm tra khối lượng thực nhận', count: result.value?.shipments.pending, icon: 'inventory_2', tone: 'success', name: 'receipts', status: 'PENDING' },
  { title: 'Chờ đóng gói', note: 'Hoàn thiện hồ sơ đóng gói và kiểm định', count: result.value?.waiting, icon: 'fact_check', tone: 'warning', name: 'distributor-packaging', status: 'WAITING' },
  { title: 'Đủ điều kiện phát hành', note: 'Hồ sơ sẵn sàng phát hành mã QR', count: packaging.data.value?.total, icon: 'qr_code_2', tone: 'info', name: 'distributor-packaging', status: 'READY' },
])
const warnings = computed(() => [
  { status: 'EXPIRING', detail: 'Hết hạn trong 72 giờ', icon: 'schedule', tone: 'warning', count: result.value?.qr.expiring },
  { status: 'EXPIRED', detail: 'Đã qua thời hạn công khai', icon: 'timer_off', tone: 'danger', count: qrCounts.data.value?.total },
])
const max = computed(() => {
  const highest = Math.max(0, ...(result.value?.series.map(point => point.quantity) || []))
  return Math.max(4, Math.ceil(highest / 4) * 4)
})
const sum = computed(() => result.value?.series.reduce((total, point) => total + point.quantity, 0) || 0)
const chartPoints = computed(() => {
  const points = result.value?.series || []
  return points.map((point, index) => ({
    ...point,
    x: points.length < 2 ? 500 : index * 1000 / (points.length - 1),
    y: 188 - Math.min(1, point.quantity / max.value) * 164,
  }))
})
const activePoint = computed(() => chartPoints.value[selectedPoint.value ?? -1])
function selectPoint(event: MouseEvent) {
  if (!mobile.value || !chartPoints.value.length) return
  const bounds = (event.currentTarget as SVGElement).getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
  selectedPoint.value = Math.round(ratio * (chartPoints.value.length - 1))
}
const linePath = computed(() => chartPoints.value.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' '))
const areaPath = computed(() => {
  const points = chartPoints.value
  if (!points.length) return ''
  return `M${points[0]!.x},188 ${points.map(point => `L${point.x},${point.y}`).join(' ')} L${points.at(-1)!.x},188 Z`
})
const chartTicks = computed(() => {
  const points = chartPoints.value
  if (!points.length) return []
  return [...new Set([0, Math.floor((points.length - 1) / 3), Math.floor(2 * (points.length - 1) / 3), points.length - 1])]
    .map(index => points[index]!)
})
const chartLevels = computed(() => [1, .75, .5, .25, 0].map(fraction => ({
  value: max.value * fraction,
  y: 24 + (1 - fraction) * 164,
})))
const tasks = computed(() => {
  if (!result.value) return []
  return [
    ...result.value.pending.map(row => ({ key: row.id, icon: 'inventory', title: 'Chờ xác nhận hàng',
      note: `${shortCode(row.transport_code)} · Báo giao ${date(row.delivery_reported_at, true)}`, to: { name: 'receipt-detail', params: { transportId: row.id } } })),
    ...result.value.packaging.map(row => ({ key: row.id, icon: row.display_status === 'READY' ? 'qr_code_2' : 'inventory_2',
      title: row.display_status === 'READY' ? 'Sẵn sàng phát hành QR' : 'Chờ đóng gói & kiểm định',
      note: `${shortCode(row.transport_code)} · ${labels[row.display_status]}`, to: { name: 'receipt-detail', params: { transportId: row.id }, query: { tab: row.display_status === 'READY' ? 'qr' : 'packaging', source: mobile.value ? 'packaging' : undefined } } })),
  ]
})
const dayOptions = [
  { value: '7', label: '7 ngày' },
  { value: '30', label: '30 ngày' },
  { value: '90', label: '90 ngày' },
]
</script>

<template>
  <main class="dist dist-stack dist-overview" :aria-busy="loading || recent.loading.value || packaging.loading.value || qrCounts.loading.value">
    <p v-if="mobile" class="dist-organization">{{ auth.organizationName || auth.fullName }}</p>
    <PageHeader title="Tổng quan vận hành" description="Theo dõi hoạt động tiếp nhận, đóng gói, quản lý mã QR và phân phối thủy sản.">
      <template #actions>
        <RouterLink class="dist-primary" :to="{ name: 'receipts', query: { status: 'PENDING' } }"><span class="material-icons" aria-hidden="true">inventory_2</span>Xác nhận hàng</RouterLink>
        <RouterLink class="dist-button" :to="{ name: 'distributor-qr' }"><span class="material-icons" aria-hidden="true">qr_code_2</span>Quản lý QR</RouterLink>
        <RouterLink class="dist-button" :to="{ name: 'distributor-labels' }"><span class="material-icons" aria-hidden="true">print</span>In nhãn</RouterLink>
      </template>
    </PageHeader>
    <div v-if="error" class="dist-row"><va-button preset="secondary" @click="refresh">Thử lại tổng quan</va-button></div>
    <LoadingState v-if="loading && !result" />
    <template v-if="result">
      <StatGrid :items="metrics" />
      <div class="overview-grid">
        <section class="dist-card dist-pad dist-stack chart-card" aria-labelledby="received-title" :aria-busy="loading">
          <div class="dist-row dist-between chart-heading">
            <SectionHeading icon="bar_chart" title="Khối lượng tiếp nhận" id="received-title" description="Theo ngày xác nhận tại Việt Nam" />
            <div class="chart-controls">
              <div class="range-select" role="group" aria-label="Khoảng thời gian">
                <button v-for="option in dayOptions" :key="option.value" type="button" :aria-pressed="days === option.value" @click="days = option.value">{{ option.label }}</button>
              </div>
              <va-button v-if="!mobile" preset="secondary" icon="refresh" :loading="loading" aria-label="Làm mới dữ liệu tổng quan" title="Làm mới dữ liệu tổng quan" @click="refresh" />
            </div>
          </div>
          <LoadingState v-if="loading" />
          <p v-else-if="error" class="dist-muted">Chọn lại khoảng thời gian hoặc thử tải lại.</p>
          <EmptyState v-else-if="!sum" title="Chưa có khối lượng tiếp nhận" :description="`Chưa ghi nhận hàng thực nhận trong ${days} ngày qua.`" />
          <template v-else>
          <div class="chart-content">
          <div class="chart-total"><span class="material-icons dist-icon" aria-hidden="true">scale</span><strong>{{ kg.format(sum) }} <span>kg</span></strong><span>Trong {{ days }} ngày</span></div>
          <div class="chart-main">
          <div class="chart-unit">Khối lượng (kg)</div>
          <div class="chart" role="img" :aria-label="`Biểu đồ khối lượng tiếp nhận trong ${days} ngày, tổng ${kg.format(sum)} kg`">
            <div class="axis" aria-hidden="true"><span v-for="level in chartLevels" :key="level.y" :style="{ top: level.y / 2 + '%' }">{{ kg.format(level.value) }}</span></div>
            <svg class="chart-plot" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true" @click="selectPoint">
              <defs><linearGradient id="received-area" x1="0%" x2="0%" y1="0%" y2="100%"><stop offset="0%" stop-color="currentColor" stop-opacity=".32" /><stop offset="100%" stop-color="currentColor" stop-opacity=".04" /></linearGradient></defs>
              <line v-for="level in chartLevels" :key="level.y" x1="0" :y1="level.y" x2="1000" :y2="level.y" />
              <path v-if="areaPath" :d="areaPath" fill="url(#received-area)" />
              <path v-if="linePath" :d="linePath" class="chart-line" />
              <line v-if="mobile && activePoint" class="chart-guide" :x1="activePoint.x" :x2="activePoint.x" y1="24" y2="188" />
              <circle v-for="point in chartPoints" :key="point.day" :cx="point.x" :cy="point.y" r="3" class="chart-point">
                <title>{{ date(point.day) }} · {{ kg.format(point.quantity) }} kg</title>
              </circle>
            </svg>
          </div>
          <div class="axis-days" aria-hidden="true"><span v-for="point in (mobile && chartTicks.length > 3 ? [chartTicks[0]!, chartTicks[2]!, chartTicks[3]!] : chartTicks)" :key="point.day">{{ date(point.day) }}</span></div>
          <output v-if="mobile && activePoint" class="chart-reading" aria-live="polite">{{ date(activePoint.day) }} · {{ kg.format(activePoint.quantity) }} kg</output>
          </div>
          </div>
          <details><summary>Xem bảng số liệu theo ngày</summary>
            <table class="dist-table chart-data"><thead><tr><th scope="col">Ngày xác nhận</th><th scope="col">Thực nhận (kg)</th></tr></thead>
              <tbody><tr v-for="point in result.series" :key="point.day"><td>{{ date(point.day) }}</td><td>{{ kg.format(point.quantity) }}</td></tr></tbody>
            </table>
          </details>
          </template>
        </section>
        <section class="dist-card dist-pad dist-stack work" aria-labelledby="work-title">
          <SectionHeading icon="task_alt" id="work-title" title="Việc cần xử lý" description="Các bước tiếp theo trong vận hành phân phối." tone="success" />
          <ul class="dist-rows">
            <li v-for="task in taskSummary" :key="task.title"><RouterLink :to="{ name: task.name, query: { status: task.status } }">
              <span class="material-icons dist-icon" :data-tone="task.tone" aria-hidden="true">{{ task.icon }}</span>
              <span class="dist-row-copy"><strong>{{ task.title }}</strong><small>{{ task.note }}</small></span>
              <span v-if="task.count !== undefined" class="dist-count">{{ kg.format(task.count) }}</span>
              <span class="material-icons" aria-hidden="true">chevron_right</span>
            </RouterLink></li>
          </ul>
          <p v-if="packaging.error.value" class="dist-muted">Chưa tải được số hồ sơ sẵn sàng phát hành.</p>
          <EmptyState v-else-if="!tasks.length && !packaging.loading.value" class="dist-empty-compact" heading="h3" title="Không có hồ sơ đang chờ xử lý" />
          <details v-if="tasks.length">
          <summary>Xem hồ sơ cần xử lý</summary>
          <ul class="dist-rows task-details">
            <li v-for="task in tasks" :key="task.key"><RouterLink :to="task.to">
              <span class="material-icons dist-icon" aria-hidden="true">{{ task.icon }}</span>
              <span class="dist-row-copy"><strong>{{ task.title }}</strong><small>{{ task.note }}</small></span>
            </RouterLink></li>
          </ul>
          </details>
        </section>
      </div>
      <div class="overview-grid overview-grid--secondary">
        <section class="dist-card dist-pad dist-stack">
          <div class="dist-row dist-between">
            <SectionHeading icon="local_shipping" title="Chuyến hàng gần đây" />
            <RouterLink class="dist-link" :to="{ name: 'receipts' }">Xem tất cả →</RouterLink>
          </div>
          <LoadingState v-if="recent.loading.value" />
          <div v-else-if="recent.error.value"><va-button preset="secondary" @click="recent.load">Tải lại chuyến gần đây</va-button></div>
          <EmptyState v-else-if="!recent.data.value?.items.length" title="Chưa có chuyến hàng" />
          <ShipmentCards v-else-if="mobile" :items="recent.data.value.items.slice(0, 5)" />
          <div v-else class="dist-table-wrap" role="region" aria-label="Chuyến hàng gần đây" tabindex="0">
            <table class="dist-table dist-list-table recent-table">
              <thead><tr><th scope="col">Thủy sản / Chuyến và lô</th><th scope="col">Nguồn gửi</th><th scope="col">Ngày chuyển</th><th scope="col">Khối lượng gửi</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
              <tbody><tr v-for="trip in recent.data.value.items.slice(0, 5)" :key="trip.id">
                <td><strong>{{ trip.lot ? SPECIES_LABELS[trip.lot.provenance.batch.species] : '—' }}</strong><small><CopyCode :code="trip.transport_code" /></small><small v-if="trip.lot"><CopyCode :code="trip.lot.lot_code" /></small></td>
                <td>{{ trip.lot?.provenance.farm.name || trip.from_location || '—' }}</td>
                <td>{{ date(trip.transport_date) }}</td>
                <td><strong>{{ kg.format(trip.quantity) }} kg</strong></td>
                <td><span class="dist-badge" :data-state="trip.receipt_outcome || trip.display_status">{{ labels[trip.receipt_outcome || trip.display_status] }}</span></td>
                <td><RouterLink class="dist-link" :to="{ name: 'receipt-detail', params: { transportId: trip.id } }">Chi tiết →</RouterLink></td>
              </tr></tbody>
            </table>
          </div>
        </section>
        <section class="dist-card dist-pad dist-stack work">
          <SectionHeading icon="warning_amber" title="Cảnh báo QR" description="Theo dõi thời hạn công khai của mã truy xuất." tone="warning" />
          <ul class="dist-rows">
            <li v-for="item in warnings" :key="item.status"><RouterLink :to="{ name: 'distributor-qr', query: { status: item.status } }">
              <span class="material-icons dist-icon" :data-tone="item.tone" aria-hidden="true">{{ item.icon }}</span>
              <span class="dist-row-copy"><strong>QR {{ labels[item.status]?.toLowerCase() }}</strong><small>{{ item.detail }}</small></span>
              <span v-if="item.count !== undefined" class="dist-count">{{ kg.format(item.count) }}</span>
            </RouterLink></li>
          </ul>
          <p v-if="qrCounts.error.value" class="dist-muted">Chưa tải được số mã QR đã hết hạn.</p>
          <details v-if="result.expiring.length">
            <summary>Xem các mã sắp hết hạn gần nhất</summary>
            <ul class="dist-rows task-details"><li v-for="item in result.expiring" :key="item.trace_code">
              <RouterLink :to="{ name: 'distributor-qr-detail', params: { traceCode: item.trace_code } }">
                <span class="dist-row-copy"><strong>{{ shortCode(item.lot_code) }}</strong><small>{{ date(item.public_expires_at, true) }}</small></span>
              </RouterLink>
            </li></ul>
          </details>
        </section>
      </div>
    </template>
  </main>
</template>

<style scoped>
.overview-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(290px, .9fr); gap: 16px; align-items: stretch; }
.chart-card { gap: 14px; align-content: start; }
.chart-heading { align-items: flex-start; }
.chart-heading p { margin-top: 3px; font-size: 12px; }
.chart-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.range-select { display: flex; flex-wrap: wrap; gap: 4px; }
.range-select button { min-height: 40px; padding: 6px 11px; border: 1px solid var(--app-line); border-radius: 9px; background: var(--app-surface-muted); color: var(--app-ink); font: inherit; font-size: 12px; cursor: pointer; }
.range-select button[aria-pressed=true] { background: var(--app-primary-dark); border-color: var(--app-primary-dark); color: white; }
.chart-content { display: grid; grid-template-columns: minmax(124px, .28fr) minmax(0, 1fr); gap: 12px; padding: 12px; border: 1px solid var(--app-line); border-radius: var(--app-radius); }
.chart-main { min-width: 0; }
.chart-total { display: grid; justify-content: start; align-content: center; gap: 8px; padding: 13px; border-radius: var(--app-control-radius); background: var(--app-primary-soft); }
.chart-total strong { color: var(--app-ink); font-size: clamp(28px, 3vw, 38px); letter-spacing: -.045em; line-height: 1.05; font-variant-numeric: tabular-nums; }
.chart-total > span:last-child, .chart-unit { color: var(--app-muted); font-size: 12px; }
.chart-total strong span { font-size: .62em; }
.chart { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 8px; min-width: 0; height: 210px; }
.axis { position: relative; color: var(--app-muted); font-size: 11px; font-variant-numeric: tabular-nums; text-align: right; }
.axis span { position: absolute; right: 0; transform: translateY(-50%); }
.chart-plot { width: 100%; height: 100%; overflow: visible; color: var(--app-primary); }
.chart-plot line { stroke: var(--app-line); stroke-width: 1; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.chart-line { fill: none; stroke: var(--app-primary-dark); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.chart-point { fill: var(--app-surface); stroke: var(--app-primary-dark); stroke-width: 1.7; vector-effect: non-scaling-stroke; }
.chart-point:hover { r: 5; fill: var(--app-primary-dark); }
.axis-days { display: flex; justify-content: space-between; gap: 4px; padding-left: 60px; color: var(--app-muted); font-size: 10px; }
.axis-days span { flex: 1 1 0; text-align: center; }
.axis-days span:first-child { text-align: left; }
.axis-days span:last-child { text-align: right; }
.work { align-content: start; }
.task-details { margin-top: 12px; }
.chart-data { min-width: 0; margin-top: 12px; }
.recent-table { min-width: 610px; }
.overview-grid--secondary { grid-template-columns: minmax(0, 1.85fr) minmax(270px, .9fr); }
@media (max-width: 980px) { .overview-grid { grid-template-columns: 1fr; } }
@media (max-width: 600px) {
  .chart-content { grid-template-columns: minmax(0, 1fr); }
  .chart-total { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .chart-total .dist-icon { display: none; }
  .chart { height: 180px; grid-template-columns: 35px minmax(0, 1fr); }
  .axis-days { padding-left: 43px; }
  .chart-card { padding: 15px; }
}
</style>
