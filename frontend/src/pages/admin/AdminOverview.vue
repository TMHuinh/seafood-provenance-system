<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api } from '../../api/client'
import type { ProductionResponse } from '../../types/lots'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminMetric from './AdminMetric.vue'
import AdminBars from './AdminBars.vue'
import AdminBreakdown from './AdminBreakdown.vue'
import { date, errorText, label, number, useAdminData, useAdminQuery } from './admin-data'
interface Overview {
  period: { from: string; to: string }
  metrics: {
    users: number; active_users: number; farms: number; active_batches: number; lots: number
    quantity: string; waiting_receipts: number; active_qr: number; blockchain: Record<string, number>
    waiting_trips: { id: string; transport_code: string; harvest_lot_id: string | null; delivery_reported_at: string }[]
  }
}
const { value, update, url } = useAdminQuery()
const { data, busy, error, load } = useAdminData<Overview>(() => url('/overview', ['from', 'to']))
const from = ref(value('from'))
const to = ref(value('to'))
watch(data, result => {
  if (result) { from.value = result.period.from; to.value = result.period.to }
})
const metrics = computed(() => data.value?.metrics)
const reportPeriod = computed(() => data.value ? { from: data.value.period.from, to: data.value.period.to } : undefined)
const production = useAdminData<ProductionResponse>(() => reportPeriod.value
  ? '/reports?' + new URLSearchParams(reportPeriod.value) : null)
const trend = computed(() => production.data.value?.byMonth.map(row => ({
  label: row.month.split('-').reverse().join('/'), value: row.quantity,
})) ?? [])
const lotStates = [
  { key: 'COMPLETED', color: 'var(--app-success)' },
  { key: 'SHIPPED', color: 'var(--app-info)' },
  { key: 'PACKAGED', color: 'var(--app-primary)' },
  { key: 'CREATED', color: 'var(--app-warning)' },
]
const lotBreakdown = ref<number[]>()
const lotBusy = ref(true)
const lotError = ref('')
async function loadLots() {
  lotBusy.value = true
  lotError.value = ''
  try {
    const counts = await Promise.all(lotStates.map(state =>
      api.get<{ count: number }>(`/admin/lots?status=${state.key}&pageSize=1`)))
    lotBreakdown.value = counts.map(row => row.count)
  } catch (cause) { lotError.value = errorText(cause) }
  finally { lotBusy.value = false }
}
void loadLots()
const segments = computed(() => lotBreakdown.value?.map((count, index) => {
  const state = lotStates[index]!
  return { label: label(state.key), value: count, color: state.color, to: { name: 'admin-lots', query: { status: state.key } } }
}) ?? [])
const cards = computed(() => {
  const result = data.value
  if (!result) return []
  const { metrics: m, period } = result
  return [
    { title: 'Tài khoản', count: number(m.users), note: `${number(m.active_users)} đang hoạt động`, icon: 'people', route: 'admin-users', tone: 'neutral' },
    { title: 'Cơ sở đang hoạt động', count: number(m.farms), note: `${number(m.active_batches)} vụ đang mở`, icon: 'water', route: 'admin-farming', tone: 'good' },
    { title: 'Lô thủy sản', count: number(m.lots), note: `${number(m.active_qr)} mã QR công khai`, icon: 'inventory_2', route: 'admin-lots', tone: 'neutral' },
    { title: 'Sản lượng trong kỳ', count: `${number(m.quantity)} kg`, note: `${date(period.from)} – ${date(period.to)}`, icon: 'bar_chart', route: 'admin-reports', tone: 'good' },
  ]
})
</script>
<template>
  <AdminPage title="Tổng quan hệ thống" description="Theo dõi sản lượng và các hồ sơ cần kiểm tra.">
    <form class="admin-filters" @submit.prevent="update({ from, to })">
      <label>Từ ngày thu hoạch<input v-model="from" type="date" lang="vi" :max="to || undefined" required /></label>
      <label>Đến ngày thu hoạch<input v-model="to" type="date" lang="vi" :min="from || undefined" required /></label>
      <button class="admin-primary">Áp dụng</button>
    </form>
    <AdminResults v-if="!metrics" :busy="busy" :error="error" @retry="load" />
    <template v-else>
      <section class="admin-kpis" aria-label="Chỉ số toàn hệ thống">
        <AdminMetric v-for="card in cards" :key="card.title" :value="card.count" :label="card.title" :icon="card.icon" :note="card.note" :tone="card.tone"
          :to="{ name: card.route, query: card.route === 'admin-reports' ? reportPeriod : {} }" />
      </section>
      <div class="admin-chart-grid">
        <section class="admin-panel" aria-label="Sản lượng theo thời gian">
          <header class="admin-section-head">
            <div><h2>Sản lượng theo thời gian</h2><p class="admin-muted">Thu hoạch theo tháng · kg</p></div>
            <RouterLink :to="{ name: 'admin-reports', query: reportPeriod }">Xem báo cáo <span class="material-icons" aria-hidden="true">arrow_forward</span></RouterLink>
          </header>
          <AdminResults v-if="production.busy.value || production.error.value" :busy="production.busy.value" :error="production.error.value" @retry="production.load" />
          <AdminBars v-else :items="trend" />
        </section>
        <section class="admin-panel" aria-label="Trạng thái lô thủy sản">
          <div><h2>Trạng thái lô thủy sản</h2><p class="admin-muted">Tất cả lô trên hệ thống</p></div>
          <AdminResults v-if="lotBusy || lotError" :busy="lotBusy" :error="lotError" @retry="loadLots" />
          <AdminBreakdown v-else :items="segments" label="tổng số lô" />
        </section>
      </div>
      <section v-if="metrics.waiting_trips.length" class="admin-panel">
        <h2>Chuyến chờ xác nhận gần đây</h2>
        <ul class="admin-console-list">
          <li v-for="trip in metrics.waiting_trips" :key="trip.id">
            <RouterLink v-if="trip.harvest_lot_id" :to="{ name: 'admin-trace', params: { id: trip.harvest_lot_id } }">{{ trip.transport_code }}</RouterLink>
            <span v-else>{{ trip.transport_code }}</span>
            <time>{{ date(trip.delivery_reported_at, true) }}</time>
          </li>
        </ul>
      </section>
      <section class="admin-panel"><h2>Cần theo dõi</h2>
        <ul class="admin-console-list">
          <li><span class="admin-signal"><span class="material-icons" aria-hidden="true">local_shipping</span>Chuyến đã báo giao, chờ xác nhận</span><strong>{{ number(metrics.waiting_receipts) }}</strong></li>
          <li><RouterLink class="admin-signal" :to="{ name: 'admin-blockchain', query: { status: 'PENDING' } }"><span class="material-icons" aria-hidden="true">schedule</span>Bằng chứng blockchain đang chờ</RouterLink><strong>{{ number(metrics.blockchain.PENDING ?? 0) }}</strong></li>
          <li><RouterLink class="admin-signal" :to="{ name: 'admin-blockchain', query: { status: 'FAILED' } }"><span class="material-icons" aria-hidden="true">error_outline</span>Bằng chứng blockchain ghi thất bại</RouterLink><strong>{{ number(metrics.blockchain.FAILED ?? 0) }}</strong></li>
        </ul>
      </section>
    </template>
  </AdminPage>
</template>
<style scoped>
.admin-signal { display: inline-flex; gap: 10px; align-items: center; font-size: 13px; }
.admin-signal .material-icons { font-size: 19px; color: var(--app-muted); }
</style>
