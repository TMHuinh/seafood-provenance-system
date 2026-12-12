<script setup lang="ts">
import { useOrganizationsStore } from '../../stores/organizations.store'
import { organizationQuery } from '../organizations/access'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import ProductionFilters from '../../components/ProductionFilters.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import ProductionCharts from './ProductionCharts.vue'
import type { LotOptions, ProductionFilters as Filters, ProductionResponse } from '../../types/lots'
import { date, downloadCsv, quantity, queryString, speciesLabel } from './lot-utils'

const route = useRoute(); const router = useRouter()
const organizations = useOrganizationsStore()
const farmer = computed(() => useAuthStore().user?.role === 'FARMER')
const scoped = (path: string) => organizationQuery(path, organizations.activeId)
const emptyFilters = (): Filters => ({ farmId: '', pondId: '', species: '', from: '', to: '' })
const filters = ref<Filters>(emptyFilters())
const options = ref<LotOptions>({ farms: [], ponds: [] })
const result = ref<ProductionResponse | null>(null)
const loading = ref(false); const optionsLoading = ref(false); const error = ref(''); const optionsError = ref('')
let version = 0; let active = true
const maximum = computed(() => Math.max(1, ...(result.value?.byMonth.map(row => row.quantity) ?? [])))
const cards = computed(() => result.value ? [
  { label: 'Tổng sản lượng', value: `${quantity(result.value.summary.quantity)} kg`, icon: 'scale', tone: 'blue' },
  { label: 'Lần thu hoạch', value: quantity(result.value.summary.harvestCount), icon: 'agriculture', tone: 'green' },
  { label: 'Vụ có thu hoạch', value: quantity(result.value.summary.batchCount), icon: 'calendar_month' },
  { label: 'Cơ sở có thu hoạch', value: quantity(result.value.summary.farmCount), icon: 'domain', tone: 'amber' },
] : [])
const period = computed(() => result.value ? `${result.value.filters.from ? date(result.value.filters.from + 'T00:00:00+07:00') : 'Từ đầu'} — ${result.value.filters.to ? date(result.value.filters.to + 'T00:00:00+07:00') : 'đến nay'}` : '')
const breakdowns = computed(() => {
  const data = result.value
  if (!data) return []
  return [
    { title: 'Sản lượng theo ao nuôi', icon: 'water', labels: ['Ao nuôi', 'Cơ sở nuôi', 'Sản lượng (kg)', 'Lần thu hoạch'], rows: data.byPond.map(row => ({ id: row.pondId, cells: [row.pondName, row.farmName, quantity(row.quantity), quantity(row.harvestCount)] })) },
    { title: 'Sản lượng theo cơ sở', icon: 'domain', labels: ['Cơ sở nuôi', 'Sản lượng (kg)', 'Lần thu hoạch'], rows: data.byFarm.map(row => ({ id: row.farmId, cells: [row.farmName, quantity(row.quantity), quantity(row.harvestCount)] })) },
    { title: 'Sản lượng theo loài', icon: 'set_meal', labels: ['Loài nuôi', 'Sản lượng (kg)', 'Lần thu hoạch'], rows: data.bySpecies.map(row => ({ id: row.species, cells: [speciesLabel(row.species), quantity(row.quantity), quantity(row.harvestCount)] })) },
  ]
})

async function loadOptions() {
  optionsLoading.value = true; optionsError.value = ''
  try { const response = await api.get<LotOptions>(scoped('/lots/options')); if (active) options.value = response }
  catch (cause) { if (active) optionsError.value = cause instanceof Error ? cause.message : 'Không tải được bộ lọc' }
  finally { if (active) optionsLoading.value = false }
}
async function load() {
  const current = ++version
  const string = (key: string) => typeof route.query[key] === 'string' ? String(route.query[key]) : ''
  filters.value = { farmId: string('farmId'), pondId: string('pondId'), species: string('species'), from: string('from'), to: string('to') }
  loading.value = true; error.value = ''; result.value = null
  try {
    const response = await api.get<ProductionResponse>(scoped(`/lots/production?${queryString(filters.value)}`))
    if (current === version) result.value = response
  } catch (cause) { if (current === version) error.value = cause instanceof Error ? cause.message : 'Không tải được thống kê sản lượng' }
  finally { if (current === version) loading.value = false }
}
async function apply() {
  const query = Object.fromEntries(new URLSearchParams(queryString(filters.value)))
  if (queryString(query) === queryString(route.query)) await load()
  else await router.push({ query })
}
function reset() { filters.value = emptyFilters(); void apply() }
function exportCsv() {
  const data = result.value
  if (!data) return
  const rows: (string | number | null)[][] = [
    ['THỐNG KÊ SẢN LƯỢNG'], ['Thời điểm lập', date(data.generatedAt, true)], ['Khoảng thu hoạch', period.value],
    ['Cơ sở', options.value.farms.find(f => f.id === data.filters.farmId)?.farm_name || data.filters.farmId || 'Tất cả'],
    ['Ao', options.value.ponds.find(p => p.id === data.filters.pondId)?.pond_name || data.filters.pondId || 'Tất cả'],
    ['Loài', data.filters.species ? speciesLabel(data.filters.species) : 'Tôm và cua'],
    ['Tổng sản lượng (kg)', data.summary.quantity], ['Số lần thu hoạch', data.summary.harvestCount], ['Số vụ', data.summary.batchCount], [],
    ['Theo tháng', 'Sản lượng (kg)', 'Lần thu hoạch'], ...data.byMonth.map(r => [r.month, r.quantity, r.harvestCount]), [],
    ['Theo loài', 'Sản lượng (kg)', 'Lần thu hoạch'], ...data.bySpecies.map(r => [speciesLabel(r.species), r.quantity, r.harvestCount]), [],
    ['Theo cơ sở', 'Sản lượng (kg)', 'Lần thu hoạch'], ...data.byFarm.map(r => [r.farmName, r.quantity, r.harvestCount]), [],
    ['Theo ao', 'Cơ sở', 'Sản lượng (kg)', 'Lần thu hoạch'], ...data.byPond.map(r => [r.pondName, r.farmName, r.quantity, r.harvestCount]),
  ]
  downloadCsv(`san-luong-${data.generatedAt.slice(0, 10)}.csv`, rows)
}
watch(() => route.fullPath, load, { immediate: true })
onMounted(loadOptions)
onUnmounted(() => { active = false; version++ })
</script>

<template>
  <main class="page-container production-page" :class="{ 'farmer-production farmer-v2-page farmer-production-page': farmer }" :aria-busy="loading">
    <component :is="farmer ? FarmerHero : PageHeader" title="Thống kê sản lượng" description="Tổng hợp khối lượng thực tế từ các lần thu hoạch, bao gồm thu hoạch một phần.">
      <template #actions>
        <VaButton v-if="farmer" color="#d8f8ec" text-color="#084a45" icon="download" :disabled="!result || loading" @click="exportCsv">Xuất CSV</VaButton>
        <VaButton v-else preset="secondary" icon="download" :disabled="!result || loading" @click="exportCsv">Xuất CSV</VaButton>
      </template>
    </component>
    <FarmerMetrics v-if="farmer && result" :metrics="cards" aria-label="Tóm tắt sản lượng" />
    <form class="filter-card" :class="{ 'production-panel': farmer }" @submit.prevent="apply">
      <h2 v-if="farmer" class="report-heading"><VaIcon name="tune" aria-hidden="true" /> Phạm vi thống kê</h2>
      <ProductionFilters v-model="filters" :options="options" :disabled="optionsLoading" />
      <va-alert v-if="optionsError" color="danger" role="alert">{{ optionsError }} <va-button type="button" preset="secondary" @click="loadOptions">Thử lại</va-button></va-alert>
      <div class="actions"><va-button type="submit" :icon="farmer ? 'search' : undefined" :loading="loading" :disabled="loading">Xem thống kê</va-button><va-button type="button" preset="secondary" :disabled="loading" @click="reset">Xóa bộ lọc</va-button></div>
    </form>
    <va-alert v-if="error" color="danger" role="alert">{{ error }} <span v-if="farmer">Nếu phạm vi quá lớn, hãy thu hẹp khoảng ngày hoặc chọn cơ sở.</span> <va-button preset="secondary" @click="load">Thử lại</va-button></va-alert>
    <LoadingState v-if="loading" />
    <template v-else-if="result">
      <p class="period"><VaIcon v-if="farmer" name="event" aria-hidden="true" /> {{ period }} · Cập nhật {{ date(result.generatedAt, true) }} (giờ Việt Nam)</p>
      <div v-if="!farmer" class="summary-cards"><article v-for="card in cards" :key="card.label">
        <p>{{ card.label }}</p><strong>{{ card.value }}</strong>
      </article></div>
      <EmptyState v-if="!result.summary.harvestCount" title="Chưa có thu hoạch trong phạm vi này" description="Thử mở rộng khoảng ngày hoặc chọn cơ sở khác." />
      <template v-else-if="farmer">
        <ProductionCharts :result="result" />
        <div class="report-breakdowns">
          <section v-for="group in breakdowns" :key="group.title" class="production-panel report-table">
            <h2 class="report-heading"><VaIcon :name="group.icon" aria-hidden="true" /> {{ group.title }}</h2>
            <table v-if="group.rows.length" role="table" :aria-label="group.title">
              <thead role="rowgroup"><tr role="row"><th v-for="label in group.labels" :key="label" scope="col" role="columnheader">{{ label }}</th></tr></thead>
              <tbody role="rowgroup"><tr v-for="row in group.rows" :key="row.id" role="row">
                <td v-for="(cell, index) in row.cells" :key="index" role="cell">
                  <span v-if="index" class="report-cell-label" aria-hidden="true">{{ group.labels[index] }}</span>
                  <span>{{ cell }}</span>
                </td>
              </tr></tbody>
            </table>
            <p v-else class="muted">Chưa có số liệu trong phạm vi này.</p>
          </section>
        </div>
        <details v-if="result.byMonth.length" class="production-panel report-table monthly-data">
          <summary>Bảng số liệu theo tháng</summary>
          <table aria-label="Bảng số liệu theo tháng" role="table">
            <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Tháng</th><th scope="col" role="columnheader">Sản lượng (kg)</th><th scope="col" role="columnheader">Lần thu hoạch</th></tr></thead>
            <tbody role="rowgroup"><tr v-for="row in result.byMonth" :key="row.month" role="row">
              <td role="cell">{{ row.month.slice(5) }}/{{ row.month.slice(0, 4) }}</td>
              <td role="cell"><span class="report-cell-label" aria-hidden="true">Sản lượng (kg)</span><span>{{ quantity(row.quantity) }}</span></td>
              <td role="cell"><span class="report-cell-label" aria-hidden="true">Lần thu hoạch</span><span>{{ quantity(row.harvestCount) }}</span></td>
            </tr></tbody>
          </table>
        </details>
      </template>
      <template v-else>
        <section class="panel"><h2>Sản lượng theo tháng</h2><p class="muted">Hiển thị các tháng có ghi nhận thu hoạch; đơn vị kg.</p>
          <div class="monthly-chart" role="list" aria-label="Sản lượng theo tháng">
            <div v-for="row in result.byMonth" :key="row.month" class="chart-row" role="listitem" :title="`${row.harvestCount.toLocaleString('vi-VN')} lần thu hoạch`"><span>{{ row.month.slice(5) }}/{{ row.month.slice(0, 4) }}</span><div class="bar-track" aria-hidden="true"><div :style="{ width: `${Math.max(.5, row.quantity / maximum * 100)}%` }" /></div><strong>{{ quantity(row.quantity) }} kg</strong></div>
          </div>
          <details><summary>Bảng số liệu theo tháng</summary><div class="table-scroll"><table><thead><tr><th>Tháng</th><th>Sản lượng (kg)</th><th>Lần thu hoạch</th></tr></thead><tbody><tr v-for="row in result.byMonth" :key="row.month"><td>{{ row.month }}</td><td>{{ quantity(row.quantity) }}</td><td>{{ row.harvestCount }}</td></tr></tbody></table></div></details>
        </section>
        <div class="breakdowns">
          <section class="panel"><h2>Theo loài nuôi</h2><table><thead><tr><th>Loài</th><th>Khối lượng</th><th>Lần thu</th></tr></thead><tbody><tr v-for="row in result.bySpecies" :key="row.species"><td>{{ speciesLabel(row.species) }}</td><td>{{ quantity(row.quantity) }} kg</td><td>{{ row.harvestCount }}</td></tr></tbody></table></section>
          <section class="panel"><h2>Theo cơ sở nuôi</h2><div class="table-scroll"><table><thead><tr><th>Cơ sở</th><th>Khối lượng</th><th>Lần thu</th></tr></thead><tbody><tr v-for="row in result.byFarm" :key="row.farmId"><td>{{ row.farmName }}</td><td>{{ quantity(row.quantity) }} kg</td><td>{{ row.harvestCount }}</td></tr></tbody></table></div></section>
        </div>
        <section class="panel"><h2>Theo ao nuôi</h2><div class="table-scroll"><table><thead><tr><th>Ao</th><th>Cơ sở</th><th>Sản lượng (kg)</th><th>Lần thu hoạch</th></tr></thead><tbody><tr v-for="row in result.byPond" :key="row.pondId"><td>{{ row.pondName }}</td><td>{{ row.farmName }}</td><td>{{ quantity(row.quantity) }}</td><td>{{ row.harvestCount }}</td></tr></tbody></table></div></section>
      </template>
      <p class="muted">Số liệu cộng theo ngày thu hoạch ở múi giờ Việt Nam. Loài và tên nguồn gốc dùng hồ sơ tại lúc tạo lô; các lần thu cũ chưa có lô dùng thông tin vụ hiện có.</p>
    </template>
  </main>
</template>

<style scoped>
.filter-card, .panel { padding: 20px; background: var(--app-surface); border: 1px solid var(--app-line); border-radius: var(--app-radius); margin-bottom: 20px; min-width: 0; }
.farmer-production .filter-card { margin: 0; padding: 14px 16px; }
.filter-card :deep(.production-filters) {
  --filter-height: var(--app-control-height);
  --filter-inset: 10px;
  --filter-icon-size: 18px;
  grid-template-columns: repeat(3, minmax(0, 1fr)) repeat(2, minmax(0, 1.25fr));
  align-items: start;
}
.filter-card :deep(.production-filters > *) { min-width: 0; }
.filter-card :deep(.production-filters > label),
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__label--outer) {
  color: var(--app-ink);
  font: 600 var(--app-text-sm)/20px var(--va-font-family);
  letter-spacing: normal;
  text-transform: none;
  white-space: normal;
}
.filter-card :deep(.production-filters > label) { position: relative; }
.filter-card :deep(.production-filters > label::after) {
  content: 'expand_more' / '';
  position: absolute;
  inset-inline-end: var(--filter-inset);
  bottom: calc((var(--filter-height) - var(--filter-icon-size)) / 2);
  color: var(--app-muted);
  font: var(--filter-icon-size)/1 'Material Icons';
  pointer-events: none;
}
.filter-card :deep(.production-filters select) {
  appearance: none;
  min-width: 0;
  height: var(--filter-height);
  min-height: var(--filter-height);
  padding-inline: var(--filter-inset) calc(var(--filter-inset) * 2 + var(--filter-icon-size));
}
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__fieldset) {
  min-width: 0;
  margin: 0;
  padding: 0;
}
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__label--outer) {
  margin: 0 0 6px;
  color: var(--app-ink) !important;
}
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__field) {
  --va-input-wrapper-items-gap: 4px;
  min-height: var(--filter-height);
  padding-inline: var(--filter-inset);
  border-width: 1px;
  border-radius: var(--app-control-radius);
}
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__field::after) { background: var(--app-surface); }
.filter-card :deep(.production-filters select),
.filter-card :deep(.va-date-input__anchor input) {
  color: var(--app-ink);
  font: 400 var(--app-text-base)/20px var(--va-font-family);
}
.filter-card :deep(.va-date-input__anchor input) { padding: 0; }
.filter-card :deep(.va-date-input__anchor .va-input-wrapper__field .va-icon) {
  flex: none;
  font-size: var(--filter-icon-size) !important;
}
.farmer-production .filter-card .actions { justify-content: end; gap: 8px; margin-top: 12px; }
.farmer-production .actions :deep(.va-button) { min-height: 44px; }
.farmer-production :deep(.farmer-metrics dd) { font-size: clamp(21px, 2vw, 30px); overflow-wrap: anywhere; }
.report-heading { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; }
.report-heading .va-icon { font-size: 21px; color: var(--app-primary-dark); }
.report-breakdowns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.report-breakdowns > :first-child { grid-column: 1 / -1; }
.report-table { padding: 12px 14px; }
.report-table :is(th, td) { overflow-wrap: anywhere; }
.report-table th { background: var(--app-primary-soft); color: var(--app-primary-dark); }
.report-table th:first-child { border-start-start-radius: 8px; }
.report-table th:last-child { border-start-end-radius: 8px; }
.report-table :is(th, td):nth-last-child(-n+2) { text-align: right; }
.report-table td:first-child, .report-table td:nth-last-child(2) { color: var(--app-ink); font-weight: 700; }
.report-table tr:last-child td { border-bottom: 0; }
.report-cell-label { display: none; }
.monthly-data > summary { margin: -2px 0; font-weight: 650; display: list-item; align-content: center; }
.monthly-data[open] > summary { margin-bottom: 8px; }
.farmer-production .period .va-icon { margin-right: 4px; color: var(--app-primary-dark); }
.farmer-production .filter-card .va-alert { margin-top: 12px; }
.actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }
.summary-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin: 20px 0; }
.summary-cards article { padding: 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); overflow-wrap: anywhere; }
.summary-cards p, .muted, .period { color: var(--app-muted); font-size: .88rem; }
.summary-cards strong { display: block; font-size: clamp(1.2rem, 2.2vw, 1.8rem); margin-top: 8px; color: var(--app-primary-dark); }
h2 { font-size: 1.08rem; margin: 0 0 12px; } .breakdowns { display: grid; grid-template-columns: 1fr 1.5fr; gap: 20px; }
.monthly-chart { display: grid; gap: 14px; margin: 20px 0; max-height: 400px; overflow-y: auto; }
.chart-row { display: grid; grid-template-columns: 75px minmax(20px, 1fr) 120px; gap: 12px; align-items: center; font-size: .88rem; }
.chart-row strong { text-align: right; font-variant-numeric: tabular-nums; } .bar-track { background: var(--app-primary-soft); border-radius: 4px; height: 20px; } .bar-track > div { height: 100%; background: var(--app-primary); border-radius: 4px; }
.table-scroll { overflow-x: auto; } table { width: 100%; text-align: left; border-collapse: collapse; font-size: .88rem; } th, td { padding: 12px 8px; border-bottom: 1px solid var(--app-line); } th { color: var(--app-muted); font-weight: 600; } td:not(:first-child) { font-variant-numeric: tabular-nums; }
summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; color: var(--app-primary-dark); }
@media (max-width: 800px) { .summary-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } .breakdowns { grid-template-columns: 1fr; gap: 0; } }
@media (max-width: 480px) { .chart-row { grid-template-columns: 58px minmax(10px, 1fr) 92px; gap: 6px; font-size: .8rem; } }
@media (max-width: 1000px) {
  .filter-card :deep(.production-filters) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 700px) {
  .farmer-production :deep(.farmer-hero) { grid-template-columns: minmax(0, 1fr); }
  .farmer-production :deep(.farmer-hero-actions) { grid-area: 4 / 1; justify-content: flex-start; }
  .farmer-production .filter-card { padding: 12px; }
  .filter-card :deep(.production-filters) {
    --filter-height: 48px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .filter-card :deep(.production-filters > :first-child) { grid-column: 1 / -1; }
  .farmer-production .actions :deep(.va-button) { min-height: 48px; }
  .farmer-production .actions > * { flex: 1 1 auto; }
  .report-breakdowns { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .report-table table, .report-table tbody { display: block; }
  .report-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .report-table tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; padding: 10px; border: 1px solid var(--app-line); border-radius: 9px; background: var(--app-canvas); }
  .report-table tbody tr + tr { margin-top: 7px; }
  .report-table td:nth-child(n) { display: grid; gap: 2px; padding: 0; border: 0; text-align: left; }
  .report-table td:first-child, .report-table td:nth-last-child(3):not(:first-child) { grid-column: 1 / -1; }
  .report-cell-label { display: block; color: var(--app-muted); font-size: 12px; font-weight: 500; }
}
@media (max-width: 400px) {
  .filter-card :deep(.production-filters) { grid-template-columns: minmax(0, 1fr); }
}
@media (forced-colors: active) {
  .filter-card :deep(.production-filters select) { appearance: auto; }
  .filter-card :deep(.production-filters > label::after) { content: none; }
}
</style>
