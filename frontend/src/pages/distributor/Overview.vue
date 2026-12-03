<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { VaButton } from 'vuestic-ui'
import { api } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import { date, errorMessage, kg, labels } from './workspace'

interface Overview {
  shipments: { total: number; transit: number; pending: number; delivered: number }
  waiting: number
  qr: { active: number; expiring: number }
  series: { day: string; quantity: number }[]
  pending: { id: string; transport_code: string; delivery_reported_at: string }[]
  packaging: { id: string; transport_code: string; display_status: string }[]
  expiring: { trace_code: string; lot_code: string; public_expires_at: string }[]
}
const auth = useAuthStore()
const result = ref<Overview>()
const days = ref('30')
const loading = ref(true)
const error = ref('')
let version = 0
async function load() {
  const current = ++version
  loading.value = true; error.value = ''
  try {
    const response = await api.get<Overview>('/distributor/overview?days=' + days.value)
    if (current === version) result.value = response
  } catch (cause) { if (current === version) error.value = errorMessage(cause) }
  finally { if (current === version) loading.value = false }
}
watch(days, load, { immediate: true })
onScopeDispose(() => { version++ })
const metrics = computed(() => {
  const row = result.value
  if (!row) return []
  return [
    { name: 'Tổng chuyến hàng', count: row.shipments.total, icon: 'inventory_2', route: 'receipts' },
    { name: 'Đang vận chuyển', count: row.shipments.transit, icon: 'local_shipping', route: 'receipts', status: 'IN_TRANSIT' },
    { name: 'Chờ xác nhận', count: row.shipments.pending, icon: 'pending_actions', route: 'receipts', status: 'PENDING' },
    { name: 'Đã nhận hàng', count: row.shipments.delivered, icon: 'task_alt', route: 'receipts', status: 'DELIVERED' },
    { name: 'Chờ đóng gói', count: row.waiting, icon: 'fact_check', route: 'distributor-packaging', status: 'WAITING' },
    { name: 'QR đang công khai', count: row.qr.active, icon: 'qr_code_2', route: 'distributor-qr', status: 'ACTIVE' },
    { name: 'QR sắp hết hạn', count: row.qr.expiring, icon: 'schedule', route: 'distributor-qr', status: 'EXPIRING', hint: 'Trong 72 giờ' },
  ]
})
const max = computed(() => {
  const highest = Math.max(0, ...(result.value?.series.map(point => point.quantity) || []))
  return Math.max(4, Math.ceil(highest / 4) * 4)
})
const sum = computed(() => result.value?.series.reduce((total, point) => total + point.quantity, 0) || 0)
const tasks = computed(() => {
  if (!result.value) return []
  return [
    ...result.value.pending.map(row => ({ key: row.id, icon: 'inventory', title: row.transport_code,
      note: 'Chờ xác nhận · ' + date(row.delivery_reported_at, true), to: { name: 'receipt-detail', params: { transportId: row.id } } })),
    ...result.value.packaging.map(row => ({ key: row.id, icon: 'fact_check', title: row.transport_code,
      note: labels[row.display_status], to: { name: 'receipt-detail', params: { transportId: row.id }, query: { tab: row.display_status === 'READY' ? 'qr' : 'packaging' } } })),
    ...result.value.expiring.map(row => ({ key: row.trace_code, icon: 'schedule', title: row.lot_code,
      note: 'QR sắp hết hạn · ' + date(row.public_expires_at, true), to: { name: 'distributor-qr-detail', params: { traceCode: row.trace_code } } })),
  ]
})
</script>

<template>
  <main class="dist dist-stack">
    <PageHeader title="Tổng quan" :description="auth.organizationName || 'Không gian Nhà phân phối'">
      <template #actions><va-button preset="secondary" icon="refresh" :loading="loading" @click="load">Làm mới</va-button></template>
    </PageHeader>
    <p v-if="error" class="dist-error" role="alert">{{ error }}</p>
    <LoadingState v-if="loading && !result" />
    <template v-if="result">
      <div class="dist-kpis" aria-label="Chỉ số hoạt động">
        <RouterLink v-for="metric in metrics" :key="metric.name" class="dist-card dist-kpi" :to="{ name: metric.route, query: { status: metric.status } }">
          <i class="material-icons" aria-hidden="true">{{ metric.icon }}</i>
          <strong>{{ kg.format(metric.count) }}</strong><span>{{ metric.name }}</span>
          <small v-if="metric.hint" class="dist-muted">{{ metric.hint }}</small>
        </RouterLink>
      </div>
      <div class="overview-grid">
        <section class="dist-card dist-pad dist-stack" aria-labelledby="received-title" :aria-busy="loading">
          <div class="dist-row dist-between">
            <div><h2 id="received-title">Khối lượng tiếp nhận</h2><p class="dist-muted">Theo ngày xác nhận tại Việt Nam</p></div>
            <label class="dist-field">Khoảng thời gian<select v-model="days"><option value="7">7 ngày</option><option value="30">30 ngày</option><option value="90">90 ngày</option></select></label>
          </div>
          <p class="total"><strong>{{ kg.format(sum) }}</strong> kg</p>
          <div class="chart" aria-hidden="true">
            <div class="axis"><span v-for="level in [4,3,2,1,0]" :key="level">{{ kg.format(max * level / 4) }}</span></div>
            <div class="plot">
              <div class="bars">
                <div v-for="point in result.series" :key="point.day" :title="date(point.day) + ' · ' + kg.format(point.quantity) + ' kg'">
                  <span v-if="point.quantity" :style="{ height: point.quantity * 100 / max + '%' }"></span>
                </div>
              </div>
            </div>
          </div>
          <div class="axis-days"><span>{{ date(result.series[0]?.day) }}</span><span>{{ date(result.series.at(-1)?.day) }}</span></div>
          <details><summary>Xem bảng số liệu theo ngày</summary>
            <table class="dist-table"><thead><tr><th scope="col">Ngày xác nhận</th><th scope="col">Thực nhận (kg)</th></tr></thead>
              <tbody><tr v-for="point in result.series" :key="point.day"><td>{{ date(point.day) }}</td><td>{{ kg.format(point.quantity) }}</td></tr></tbody>
            </table>
          </details>
        </section>
        <section class="dist-card dist-pad work" aria-labelledby="work-title">
          <h2 id="work-title">Việc cần xử lý</h2>
          <p v-if="!tasks.length" class="dist-muted">Bạn không có việc đang chờ xử lý.</p>
          <ul v-else>
            <li v-for="task in tasks" :key="task.key"><RouterLink :to="task.to">
              <span class="material-icons task-icon" aria-hidden="true">{{ task.icon }}</span>
              <span><strong>{{ task.title }}</strong><small>{{ task.note }}</small></span>
              <span class="material-icons task-arrow" aria-hidden="true">chevron_right</span>
            </RouterLink></li>
          </ul>
        </section>
      </div>
    </template>
  </main>
</template>

<style scoped>
.dist > :first-child { margin-bottom: 0; }
.overview-grid { display: grid; grid-template-columns: minmax(0,1.7fr) minmax(0,1fr); gap: 18px; align-items: start; }
.total strong { font-size: 2rem; font-weight: 700; letter-spacing: -.04em; }
.chart { min-width: 0; display: grid; grid-template-columns: auto minmax(0,1fr); gap: 8px; height: 175px; }
.axis { display: flex; flex-direction: column; justify-content: space-between; color: var(--app-muted); font-size: .72rem; }
.plot { background: repeating-linear-gradient(to top, var(--app-line) 0 1px, transparent 1px 25%); border-top: 1px solid var(--app-line); }
.bars { display: flex; gap: clamp(1px,.3vw,4px); height: 100%; align-items: stretch; }
.bars div { flex: 1 1 0; display: flex; align-items: end; justify-content: center; }
.bars span { width: 100%; max-width: 38px; display: block; background: linear-gradient(#169587,var(--app-primary)); border-radius: 3px 3px 0 0; }
.bars div:hover span { background: var(--app-primary-dark); }
.axis-days { display: flex; justify-content: space-between; color: var(--app-muted); font-size: .75rem; margin-top: -13px; padding-left: 25px; }
summary { cursor: pointer; font-weight: 650; color: var(--app-primary-dark); }
.work ul { padding: 0; margin: 12px 0 0; list-style: none; }
.work p { margin-top: 12px; }
.work li + li { border-top: 1px solid var(--app-line); }
.work a { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 10px; padding: 11px 3px; color: var(--app-ink); text-decoration: none; overflow-wrap: anywhere; }
.work a:hover { color: var(--app-primary-dark); }
.work small { display: block; color: var(--app-muted); }
.task-icon { display: grid; place-items: center; width: 33px; height: 33px; border-radius: 8px; color: var(--app-primary-dark); background: var(--app-primary-soft); font-size: 18px; }
.task-arrow { color: var(--app-primary-dark); font-size: 20px; }
@media (max-width: 950px) { .overview-grid { grid-template-columns: 1fr; } }
</style>
