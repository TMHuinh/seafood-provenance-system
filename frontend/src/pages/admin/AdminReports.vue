<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import type { LotOptions, ProductionResponse } from '../../types/lots'
import { vietnamDay } from '../../utils/vietnam-date'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminMetric from './AdminMetric.vue'
import AdminBars from './AdminBars.vue'
import AdminBreakdown from './AdminBreakdown.vue'
import { date, followRow, label, number, useAdminData, useAdminQuery } from './admin-data'
interface Report extends ProductionResponse {
  unitActivity: { organization_id: string | null; name: string | null; quantity: string; harvests: number; trips: number; receipts: number }[]
}
const { value, update, url } = useAdminQuery()
const keys = ['organizationId', 'farmId', 'pondId', 'species', 'from', 'to'] as const
const today = vietnamDay()
const defaultFilter = { from: today.slice(0, 7) + '-01', to: today }
const filter = reactive(Object.fromEntries(keys.map(key => [key, value(key) || (key === 'from' || key === 'to' ? defaultFilter[key] : '')])) as Record<typeof keys[number], string>)
watch(() => keys.map(value), values => { keys.forEach((key, index) => {
  filter[key] = values[index] || (key === 'from' || key === 'to' ? defaultFilter[key] : '')
}) })
const options = useAdminData<LotOptions>(() => url('/lots/options', ['organizationId']))
const { data, busy, error, load } = useAdminData<Report>(() => {
  const query = new URLSearchParams(keys.map(key => [key, value(key) || (key === 'from' || key === 'to' ? defaultFilter[key] : '')]))
  return `/reports?${query}`
})
const monthSeries = computed(() => data.value?.byMonth.map(row => ({
  label: row.month.split('-').reverse().join('/'), value: row.quantity,
})) ?? [])
const farmSeries = computed(() => data.value?.byFarm.slice(0, 5).map(row => ({
  id: row.farmId, label: row.farmName, value: row.quantity,
})) ?? [])
const speciesSeries = computed(() => data.value?.bySpecies.map(row => ({
  label: label(row.species), value: row.quantity, color: row.species === 'CRAB' ? 'var(--app-info)' : 'var(--app-primary)',
})) ?? [])
function cell(value: string | number) {
  const text = String(value)
  return '"' + (/^[\s\ufeff]*[=+@-]|^[\t\r\n]/.test(text) && typeof value === 'string' ? "'" : '') + text.replaceAll('"', '""') + '"'
}
function exportCsv() {
  const report = data.value
  if (!report) return
  const { from, to } = report.filters
  const rows = [
    ['Báo cáo sản lượng theo bộ lọc', from, to],
    ['Nhóm', 'Tên', 'Sản lượng (kg)', 'Lần thu hoạch', 'Chuyến phụ trách', 'Chuyến đã nhận'],
    ['Toàn hệ thống theo bộ lọc', 'Tổng cộng', report.summary.quantity, report.summary.harvestCount],
    ...report.byMonth.map(row => ['Theo tháng', row.month, row.quantity, row.harvestCount]),
    ...report.bySpecies.map(row => ['Theo loài', label(row.species), row.quantity, row.harvestCount]),
    ...report.byFarm.map(row => ['Theo cơ sở', row.farmName, row.quantity, row.harvestCount]),
    ...report.byPond.map(row => ['Theo ao', `${row.farmName} / ${row.pondName}`, row.quantity, row.harvestCount]),
    ...report.unitActivity.map(row => ['Theo đơn vị', row.name || 'Chưa gắn đơn vị', Number(row.quantity), row.harvests, row.trips, row.receipts]),
  ]
  const blob = new Blob(['\ufeff' + rows.map(row => row.map(entry => cell(entry ?? '')).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  const file = URL.createObjectURL(blob)
  link.href = file
  link.download = `san-luong-${from}-${to}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(file), 1000)
}
</script>
<template>
  <AdminPage title="Báo cáo & thống kê" description="Tổng hợp sản lượng đã thu hoạch và hoạt động của các đơn vị trong chuỗi.">
    <template #actions><button :disabled="!data || busy" class="admin-primary" type="button" @click="exportCsv"><span class="material-icons" aria-hidden="true">download</span>Xuất CSV</button></template>
    <form class="admin-filters" aria-label="Kỳ báo cáo và phạm vi sản lượng" @submit.prevent="update(filter)">
      <label>Từ ngày<input v-model="filter.from" type="date" lang="vi" required :max="filter.to || undefined" /></label>
      <label>Đến ngày<input v-model="filter.to" type="date" lang="vi" required :min="filter.from || undefined" /></label>
      <label>Loài<select v-model="filter.species" aria-label="Loài"><option value="">Tất cả</option><option value="SHRIMP">Tôm</option><option value="CRAB">Cua</option></select></label>
      <label>Cơ sở<select v-model="filter.farmId" @change="filter.pondId = ''"><option value="">Tất cả</option>
        <option v-for="farm in options.data.value?.farms" :key="farm.id" :value="farm.id">{{ farm.farm_name }}</option></select></label>
      <label v-if="filter.farmId">Ao<select v-model="filter.pondId"><option value="">Tất cả</option>
        <option v-for="pond in options.data.value?.ponds.filter(p => p.farm_id === filter.farmId)" :key="pond.id" :value="pond.id">{{ pond.pond_name }}</option></select></label>
      <button type="submit"><span class="material-icons" aria-hidden="true">filter_list</span>Lập báo cáo</button><button v-if="filter.organizationId" type="button" @click="update({ organizationId: '', farmId: '', pondId: '' })">Bỏ lọc đơn vị</button>
    </form>
    <p v-if="options.error.value" class="admin-error" role="alert">Bộ lọc cơ sở: {{ options.error.value }} <button @click="options.load">Tải lại</button></p>
    <AdminResults v-if="busy || error" :busy="busy" :error="error" @retry="load" />
    <template v-if="data">
      <section class="admin-kpis" aria-label="Tổng sản lượng">
        <AdminMetric label="Sản lượng" :value="`${number(data.summary.quantity)} kg`" icon="scale" tone="good" />
        <AdminMetric label="Lần thu hoạch" :value="number(data.summary.harvestCount)" icon="inventory_2" tone="neutral" />
        <AdminMetric label="Vụ có thu hoạch" :value="number(data.summary.batchCount)" icon="water" tone="good" />
        <AdminMetric label="Cơ sở có thu hoạch" :value="number(data.summary.farmCount)" icon="domain" tone="neutral" />
      </section>
      <p class="admin-muted">Kỳ thu hoạch {{ date(data.filters.from) }} – {{ date(data.filters.to) }} · Lập lúc {{ date(data.generatedAt, true) }}</p>
      <div class="admin-chart-grid">
        <section class="admin-panel"><div><h2>Sản lượng theo loài</h2><p class="admin-muted">Tỷ trọng theo khối lượng thu hoạch</p></div>
          <AdminBreakdown v-if="speciesSeries.length" :items="speciesSeries" label="tổng kg" unit="kg" />
          <p v-else class="admin-muted">Chưa có sản lượng theo loài.</p>
        </section>
        <section class="admin-panel"><div><h2>Top cơ sở theo sản lượng</h2><p class="admin-muted">Tối đa 5 cơ sở trong kỳ</p></div>
          <AdminBars :items="farmSeries" horizontal />
        </section>
      </div>
      <section class="admin-panel"><h2>Sản lượng theo tháng</h2><AdminBars :items="monthSeries" /></section>
      <section class="admin-panel"><h2>Sản lượng theo cơ sở</h2>
        <div v-if="data.byFarm.length" class="admin-table-wrap" role="region" aria-label="Bảng sản lượng theo cơ sở" tabindex="0"><table class="admin-table"><thead><tr><th>Cơ sở nuôi</th><th class="admin-number">Sản lượng</th><th class="admin-number">Lần thu hoạch</th></tr></thead>
          <tbody><tr v-for="row in data.byFarm" :key="row.farmId" @click="followRow"><td><RouterLink class="admin-row-link" :to="{ name: 'admin-farming', params: { level: 'farms', id: row.farmId } }">{{ row.farmName }}</RouterLink></td><td class="admin-number">{{ number(row.quantity) }} kg</td><td class="admin-number">{{ number(row.harvestCount) }}</td></tr></tbody>
        </table></div><p v-else class="admin-muted">Chưa có dữ liệu theo cơ sở.</p>
      </section>
      <section class="admin-panel"><h2>Hoạt động của các đơn vị</h2>
        <p class="admin-muted">Chuyến phụ trách và chuyến đã nhận được tính trên các lô thu hoạch trong kỳ.</p>
        <div v-if="data.unitActivity.length" class="admin-table-wrap" role="region" aria-label="Bảng hoạt động của các đơn vị" tabindex="0"><table class="admin-table">
          <thead><tr><th>Đơn vị</th><th>Sản lượng</th><th>Lần thu hoạch</th><th>Chuyến phụ trách</th><th>Chuyến đã nhận</th></tr></thead>
          <tbody><tr v-for="row in data.unitActivity" :key="row.organization_id || 'none'" @click="followRow">
            <td><RouterLink v-if="row.organization_id" class="admin-row-link" :to="{ name: 'admin-units', params: { id: row.organization_id } }">{{ row.name }}</RouterLink><span v-else>Chưa gắn đơn vị</span></td>
            <td>{{ number(row.quantity) }} kg</td><td>{{ number(row.harvests) }}</td><td>{{ number(row.trips) }}</td><td>{{ number(row.receipts) }}</td>
          </tr></tbody>
        </table></div><p v-else class="admin-muted">Chưa có hoạt động trong kỳ đã chọn.</p>
      </section>
    </template>
  </AdminPage>
</template>
