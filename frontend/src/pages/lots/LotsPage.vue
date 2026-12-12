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
import type { LotListResponse, LotOptions, ProductionFilters as Filters } from '../../types/lots'
import { date, lotStatusLabels, quantity, queryString, speciesLabel } from './lot-utils'

const route = useRoute(); const router = useRouter()
const organizations = useOrganizationsStore()
const scoped = (path: string) => organizationQuery(path, organizations.activeId)
const auth = useAuthStore()
const emptyFilters = (): Filters => ({ farmId: '', pondId: '', species: '', from: '', to: '' })
const filters = ref<Filters>(emptyFilters())
const search = ref(''); const status = ref('')
const result = ref<LotListResponse | null>(null)
const options = ref<LotOptions>({ farms: [], ponds: [] })
const loading = ref(false); const optionsLoading = ref(false); const error = ref(''); const optionsError = ref('')
let version = 0; let active = true
const pages = computed(() => Math.max(1, result.value?.totalPages ?? 1))
const farmer = computed(() => auth.user?.role === 'FARMER')
const lotMetrics = computed(() => [
  { label: 'Số lô theo bộ lọc', value: result.value?.count ?? 0, icon: 'inventory_2', tone: 'blue' },
  { label: 'Có QR công khai trên trang', value: result.value?.items.filter(lot => lot.qr?.status === 'ACTIVE').length ?? 0, icon: 'qr_code', tone: 'green' },
])
const returnQuery = computed(() => Object.fromEntries(
  ['farmId', 'pondId', 'species', 'from', 'to', 'search', 'status', 'page']
    .flatMap(key => typeof route.query[key] === 'string' && route.query[key] ? [[key, route.query[key]]] : []),
))
const appliedFilters = computed(() => {
  const q = returnQuery.value
  return [
    q.search && `Tìm: ${q.search}`,
    q.status && `Trạng thái: ${lotStatusLabels[q.status] || q.status}`,
    q.farmId && `Cơ sở: ${options.value.farms.find(f => f.id === q.farmId)?.farm_name || q.farmId}`,
    q.pondId && `Ao: ${options.value.ponds.find(p => p.id === q.pondId)?.pond_name || q.pondId}`,
    q.species && `Loài: ${speciesLabel(q.species)}`,
    q.from && `Từ ngày ${date(q.from)}`,
    q.to && `Đến ngày ${date(q.to)}`,
  ].filter(Boolean)
})

async function loadOptions() {
  optionsLoading.value = true; optionsError.value = ''
  try { const response = await api.get<LotOptions>(scoped('/lots/options')); if (active) options.value = response }
  catch (cause) { if (active) optionsError.value = cause instanceof Error ? cause.message : 'Không tải được cơ sở và ao nuôi' }
  finally { if (active) optionsLoading.value = false }
}
async function load() {
  const current = ++version
  const string = (key: string) => typeof route.query[key] === 'string' ? String(route.query[key]) : ''
  filters.value = { farmId: string('farmId'), pondId: string('pondId'), species: string('species'), from: string('from'), to: string('to') }
  search.value = string('search'); status.value = string('status')
  loading.value = true; error.value = ''; result.value = null
  try {
    const response = await api.get<LotListResponse>(scoped(`/lots?${queryString({ ...filters.value, search: search.value, status: status.value, page: string('page') || 1, pageSize: 12 })}`))
    if (current === version) result.value = response
  } catch (cause) { if (current === version) error.value = cause instanceof Error ? cause.message : 'Không tải được danh sách lô' }
  finally { if (current === version) loading.value = false }
}
async function apply(page = 1) {
  const query = Object.fromEntries(new URLSearchParams(queryString({ ...filters.value, search: search.value.trim(), status: status.value, page })))
  if (queryString(query) === queryString(route.query)) await load()
  else await router.push({ query })
}
function changePage(page: number) { return router.push({ query: { ...route.query, page: String(page) } }) }
function reset() { filters.value = emptyFilters(); search.value = ''; status.value = ''; void apply() }
watch(() => route.fullPath, load, { immediate: true })
onMounted(loadOptions)
onUnmounted(() => { active = false; version++ })
</script>

<template>
  <main class="page-container lots-page" :class="{ 'farmer-lots farmer-v2-page farmer-production-page': farmer }" :aria-busy="loading">
    <component :is="farmer ? FarmerHero : PageHeader" :title="farmer ? 'Lô thu hoạch' : 'Tìm kiếm lô hàng'" description="Tra cứu các lô thu hoạch, nguồn gốc và hồ sơ truy xuất.">
      <template #actions>
        <VaButton v-if="farmer" preset="secondary" icon="bar_chart" :to="{ name: 'production' }">Thống kê sản lượng</VaButton>
        <RouterLink v-else class="text-link" :to="{ name: 'production' }">Thống kê sản lượng →</RouterLink>
      </template>
    </component>
    <FarmerMetrics v-if="farmer && result" :metrics="lotMetrics" aria-label="Tóm tắt lô thu hoạch" />
    <form class="filter-card" :class="{ 'production-panel': farmer }" @submit.prevent="apply()">
      <div v-if="farmer" class="production-tabs lot-status-tabs" role="group" aria-label="Lọc theo trạng thái lô">
        <button type="button" :aria-pressed="!returnQuery.status" :disabled="loading" @click="status = ''; apply()">Tất cả</button>
        <button v-for="(label, value) in lotStatusLabels" :key="value" type="button" :aria-pressed="returnQuery.status === value"
          :disabled="loading" @click="status = value; apply()">{{ label }}</button>
      </div>
      <div class="search-row">
        <label>
          <span :class="{ 'farmer-visually-hidden': farmer }">Từ khóa</span>
          <span class="lot-search">
            <VaIcon v-if="farmer" name="search" aria-hidden="true" />
            <input v-model="search" type="search" maxlength="100" placeholder="Mã lô, mã vụ, cơ sở, ao hoặc nguồn giống…" />
          </span>
        </label>
        <label>Trạng thái lô<select v-model="status"><option value="">Tất cả trạng thái</option><option v-for="(label, value) in lotStatusLabels" :key="value" :value="value">{{ label }}</option></select></label>
        <div v-if="farmer" class="actions">
          <va-button type="submit" icon="search" :loading="loading">Tìm lô hàng</va-button>
          <va-button type="button" preset="secondary" :disabled="loading" @click="reset">Xóa bộ lọc</va-button>
        </div>
      </div>
      <details v-if="farmer" class="advanced-filters">
        <summary><VaIcon name="tune" aria-hidden="true" /> Bộ lọc nâng cao <VaIcon class="filter-chevron" name="expand_more" aria-hidden="true" /></summary>
        <ProductionFilters v-model="filters" :options="options" :disabled="optionsLoading" />
      </details>
      <ProductionFilters v-else v-model="filters" :options="options" :disabled="optionsLoading" />
      <va-alert v-if="optionsError" color="danger" role="alert">{{ optionsError }} <va-button type="button" preset="secondary" @click="loadOptions">Thử lại</va-button></va-alert>
      <div v-if="!farmer" class="actions"><va-button type="submit" icon="search" :loading="loading">Tìm lô hàng</va-button><va-button type="button" preset="secondary" :disabled="loading" @click="reset">Xóa bộ lọc</va-button></div>
    </form>
    <div v-if="farmer && appliedFilters.length" class="applied-filters" aria-label="Bộ lọc đang áp dụng">
      <span>Bộ lọc đang áp dụng:</span><span v-for="chip in appliedFilters" :key="chip" class="filter-chip">{{ chip }}</span>
    </div>
    <va-alert v-if="error" color="danger" role="alert">{{ error }} <va-button preset="secondary" @click="load">Thử lại</va-button></va-alert>
    <LoadingState v-if="loading" />
    <template v-else-if="result">
      <div class="list-heading"><p role="status">{{ result.count.toLocaleString('vi-VN') }} lô hàng · Trang {{ result.page }} / {{ pages }}</p><small>Danh sách xếp theo thời điểm tạo lô mới nhất.</small></div>
      <EmptyState v-if="!result.items.length" title="Không tìm thấy lô hàng" description="Thử đổi từ khóa hoặc mở rộng khoảng ngày thu hoạch." />
      <div v-else-if="!farmer" class="table-scroll">
        <table><caption class="sr-only">Các lô thu hoạch phù hợp bộ lọc</caption><thead><tr><th>Lô / Vụ nuôi</th><th>Nguồn gốc</th><th>Thu hoạch</th><th>Khối lượng</th><th>Trạng thái lô / QR</th><th>Hồ sơ</th></tr></thead>
          <tbody><tr v-for="lot in result.items" :key="lot.id">
            <td><strong>{{ lot.lotCode }}</strong><small>{{ lot.batch.code }} · {{ speciesLabel(lot.species) }}</small></td>
            <td>{{ lot.farm.name }}<small>{{ lot.pond.name }} · {{ lot.pond.code }}</small></td>
            <td>{{ date(lot.harvestDate) }}</td><td class="numeric">{{ quantity(lot.quantity) }} kg</td>
            <td>{{ lotStatusLabels[lot.status] || lot.status }}<small>{{ !lot.qr ? 'Chưa phát hành QR' : lot.qr.status === 'ACTIVE' ? 'QR công khai' : 'QR đã thu hồi' }}</small></td>
            <td class="row-actions"><RouterLink :to="{ name: 'lot-report', params: { lotId: lot.id } }">Báo cáo truy xuất</RouterLink><RouterLink v-if="lot.qr" :to="{ name: 'trace', params: { traceCode: lot.qr.traceCode } }">Xem QR công khai</RouterLink></td>
          </tr></tbody>
        </table>
      </div>
      <section v-if="farmer && result.items.length" class="lot-results" aria-label="Danh sách lô thu hoạch">
        <div class="lot-results-head" aria-hidden="true"><span>Lô thu hoạch</span><span>Ngày thu hoạch</span><span>Khối lượng</span><span>Chuỗi nguồn gốc</span><span>Trạng thái lô và QR</span><span></span></div>
        <details v-for="lot in result.items" :key="lot.id" class="production-panel lot-card">
          <summary>
            <span class="lot-code"><span class="production-icon"><VaIcon name="inventory_2" aria-hidden="true" /></span><strong>{{ lot.lotCode }}</strong></span>
            <span class="lot-date"><VaIcon name="event" aria-hidden="true" /> <time :datetime="lot.harvestDate">{{ date(lot.harvestDate) }}</time></span>
            <strong class="numeric lot-quantity">{{ quantity(lot.quantity) }} kg</strong>
            <span class="lot-source"><VaIcon name="link" aria-hidden="true" /><span>{{ speciesLabel(lot.species) }} · {{ lot.pond.name }}<small>{{ lot.farm.name }}</small></span></span>
            <span class="lot-status">
              <span class="farmer-status" :data-status="lot.status">{{ lotStatusLabels[lot.status] || lot.status }}</span>
              <span class="farmer-status" :data-status="lot.qr?.status"><VaIcon name="qr_code" aria-hidden="true" />{{ !lot.qr ? 'Chưa phát hành QR' : lot.qr.status === 'ACTIVE' ? 'QR công khai' : 'QR đã thu hồi' }}</span>
            </span>
            <VaIcon class="lot-chevron" name="expand_more" aria-hidden="true" />
          </summary>
          <div class="lot-detail">
            <h2><VaIcon name="account_tree" aria-hidden="true" /> Chuỗi nguồn gốc</h2>
            <dl class="lot-origin">
              <div><dt>Cơ sở nuôi</dt><dd>{{ lot.farm.name }}</dd></div>
              <div><dt>Ao nuôi</dt><dd>{{ lot.pond.name }} · {{ lot.pond.code }}</dd></div>
              <div><dt>Vụ nuôi</dt><dd><code>{{ lot.batch.code }}</code></dd></div>
              <div><dt>Mã lô</dt><dd><code>{{ lot.lotCode }}</code></dd></div>
            </dl>
            <div class="card-actions">
              <VaButton icon="description" :to="{ name: 'lot-report', params: { lotId: lot.id }, query: returnQuery }">Báo cáo truy xuất</VaButton>
              <VaButton preset="secondary" icon="agriculture" :to="{ name: 'pond-batches', params: { farmId: lot.farm.id, pondId: lot.pond.id }, query: { harvest: lot.batch.id } }">Mở thu hoạch</VaButton>
              <VaButton v-if="lot.qr" preset="secondary" icon="qr_code" :to="{ name: 'trace', params: { traceCode: lot.qr.traceCode } }">Xem QR công khai</VaButton>
            </div>
          </div>
        </details>
      </section>
      <nav v-if="pages > 1" class="pagination" aria-label="Phân trang lô hàng"><va-button preset="secondary" :disabled="result.page <= 1" @click="changePage(result.page - 1)">← Trước</va-button><span>{{ result.page }} / {{ pages }}</span><va-button preset="secondary" :disabled="result.page >= pages" @click="changePage(result.page + 1)">Sau →</va-button></nav>
    </template>
  </main>
</template>

<style scoped>
.filter-card { display: grid; gap: 16px; padding: 20px; margin-bottom: 24px; background: var(--app-surface); border: 1px solid var(--app-line); border-radius: var(--app-radius); }
.search-row { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
label { display: grid; gap: 6px; font-size: .85rem; font-weight: 600; }
input, select { width: 100%; min-height: 44px; padding: 8px 12px; font: inherit; color: var(--app-ink); background: var(--app-surface); border: 1px solid var(--app-control-line); border-radius: var(--app-control-radius); }
.actions, .pagination { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.pagination { justify-content: end; margin-top: 20px; }
.list-heading { margin-bottom: 12px; } small { color: var(--app-muted); }
.table-scroll { overflow-x: auto; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
table { border-collapse: collapse; width: 100%; text-align: left; font-size: .9rem; }
th, td { padding: 16px; vertical-align: top; border-bottom: 1px solid var(--app-line); }
th { background: var(--app-primary-soft); font-weight: 600; white-space: nowrap; }
td:first-child { max-width: 310px; overflow-wrap: anywhere; } td small { display: block; margin-top: 6px; }
.numeric { font-variant-numeric: tabular-nums; white-space: nowrap; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.row-actions a { display: block; padding: 5px 0; min-width: 130px; }
a { color: var(--app-primary-dark); text-decoration: underline; }
.applied-filters { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; margin: 0 0 1rem; color: var(--app-muted); }
.filter-chip { padding: .3rem .65rem; border: 1px solid var(--app-line); border-radius: 999px; background: var(--app-surface); overflow-wrap: anywhere; }
.farmer-lots .filter-card { gap: 10px; margin: 0; padding: 12px 14px; }
.farmer-lots .search-row { grid-template-columns: minmax(0, 2fr) minmax(160px, 1fr) auto; align-items: end; }
.lot-search { position: relative; display: block; }
.lot-search .va-icon { position: absolute; inset: 50% auto auto 12px; transform: translateY(-50%); color: var(--app-muted); pointer-events: none; }
.farmer-lots .lot-search input { padding-inline-start: 38px; }
.lot-status-tabs { margin: 0; flex-wrap: wrap; }
.advanced-filters { border-top: 1px solid var(--app-line); }
.advanced-filters summary {
  display: flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  min-height: 44px;
  padding-inline: 4px;
  color: var(--app-primary-dark);
  cursor: pointer;
  font-weight: 650;
}
.advanced-filters summary .va-icon { font-size: 20px; }
.advanced-filters[open] .filter-chevron { transform: rotate(180deg); }
.advanced-filters[open] { padding-bottom: 6px; }
.farmer-lots .applied-filters, .farmer-lots .list-heading, .farmer-lots .pagination { margin: 0; }
.farmer-lots .list-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; }
.farmer-lots .list-heading p { margin: 0; font-weight: 650; }
.lot-results { display: grid; gap: 8px; }
.lot-results-head, .lot-card > summary {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(100px, .8fr) minmax(75px, .65fr) minmax(0, 1.1fr) minmax(125px, 1fr) 20px;
  align-items: center;
  gap: 8px 12px;
  padding: 10px 14px;
}
.lot-results-head { color: var(--app-muted); font-size: 12px; font-weight: 700; }
.lot-card { padding: 0; }
.lot-card > summary { border-radius: inherit; list-style: none; cursor: pointer; }
.lot-card > summary::-webkit-details-marker { display: none; }
.lot-card > summary:hover, .lot-card[open] > summary { background: var(--app-primary-soft); }
.lot-card[open] > summary { border-end-start-radius: 0; border-end-end-radius: 0; }
.lot-code, .lot-date, .lot-source { display: flex; align-items: center; gap: 6px; min-width: 0; overflow-wrap: anywhere; }
.lot-code { gap: 8px; line-height: 1.3; }
.lot-date, .lot-quantity { font-variant-numeric: tabular-nums; }
.lot-date .va-icon, .lot-source .va-icon { flex: none; color: var(--app-primary-dark); font-size: 17px; }
.lot-source small { display: block; }
.lot-status { display: flex; flex-wrap: wrap; gap: 5px; }
.lot-status .va-icon { font-size: 15px; }
.lot-chevron { color: var(--app-primary-dark); }
.lot-card[open] .lot-chevron { transform: rotate(180deg); }
.lot-detail { min-width: 0; padding: 12px 14px; border-top: 1px solid var(--app-line); }
.lot-detail h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; color: var(--app-primary-dark); }
.lot-origin { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 14px; margin-block: 8px 12px; }
.lot-origin dt { color: var(--app-muted); font-size: 12px; }
.lot-origin dd { margin: 4px 0 0; overflow-wrap: anywhere; }
.lot-origin code { user-select: all; }
.card-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 10px; border-top: 1px solid var(--app-line); }
.lot-card > summary:focus-visible, .advanced-filters summary:focus-visible { outline: 2px solid var(--app-primary); outline-offset: -2px; }
@media (max-width: 700px) {
  .farmer-lots :deep(.farmer-hero) { grid-template-columns: minmax(0, 1fr); }
  .farmer-lots :deep(.farmer-hero-actions) { grid-area: 4 / 1; justify-content: flex-start; }
  .farmer-lots .search-row { grid-template-columns: minmax(0, 1fr); }
  .farmer-lots :is(input, select) { min-height: 48px; font-size: 16px; }
  .farmer-lots .actions :deep(.va-button), .card-actions :deep(.va-button), .advanced-filters summary { min-height: 48px; }
  .lot-status-tabs { overflow-x: auto; flex-wrap: nowrap; scrollbar-width: thin; scrollbar-color: #93c9c1 transparent; padding: 3px; }
  .lot-status-tabs button { white-space: nowrap; }
  .lot-results-head { display: none; }
  .lot-card > summary { grid-template-columns: minmax(0, 1fr) auto; }
  .lot-code { grid-area: 1 / 1; }
  .lot-chevron { grid-area: 1 / 2; justify-self: end; }
  .lot-date { grid-area: 2 / 1; }
  .lot-quantity { grid-area: 2 / 2; }
  .lot-source, .lot-status { grid-column: 1 / -1; }
  .lot-origin { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) { .search-row { grid-template-columns: 1fr; } }
</style>
