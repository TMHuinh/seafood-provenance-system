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
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import { abbreviateDialogCode, notify } from '../../components/feedback'
import type { LotListResponse, LotOptions, ProductionFilters as Filters } from '../../types/lots'
import { date, lotStatusLabels, quantity, queryString, speciesLabel } from './lot-utils'

const route = useRoute(); const router = useRouter()
const organizations = useOrganizationsStore()
const scoped = (path: string) => organizationQuery(path, organizations.activeId)
const auth = useAuthStore()
const emptyFilters = (): Filters => ({ farmId: '', pondId: '', species: '', from: '', to: '' })
const filters = ref<Filters>(emptyFilters())
const advanced = ref(false)
const draft = ref<Filters>(emptyFilters())
const search = ref(''); const status = ref('')
const result = ref<LotListResponse | null>(null)
const options = ref<LotOptions>({ farms: [], ponds: [] })
const loading = ref(false); const optionsLoading = ref(false); const error = ref(''); const optionsError = ref('')
let version = 0; let active = true
const pages = computed(() => Math.max(1, result.value?.totalPages ?? 1))
const farmer = computed(() => auth.user?.role === 'FARMER')
const lotMetrics = computed(() => [
  { label: 'Có QR công khai trên trang', value: result.value?.items.filter(lot => lot.qr?.status === 'ACTIVE').length ?? 0, icon: 'qr_code', tone: 'green' },
])
const returnQuery = computed(() => Object.fromEntries(
  ['farmId', 'pondId', 'species', 'from', 'to', 'search', 'status', 'page']
    .flatMap(key => typeof route.query[key] === 'string' && route.query[key] ? [[key, route.query[key]]] : []),
))
const appliedFilters = computed(() => {
  const q = returnQuery.value
  return [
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
function openFilters() {
  draft.value = { ...filters.value }
  advanced.value = true
}
function applyFilters() {
  filters.value = { ...draft.value }
  advanced.value = false
  void apply()
}
async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    notify('success', 'Đã sao chép mã lô.')
  } catch {
    notify('info', 'Chọn mã lô đầy đủ để sao chép.')
  }
}
watch(() => route.fullPath, load, { immediate: true })
onMounted(loadOptions)
onUnmounted(() => { active = false; version++ })
</script>

<template>
  <main class="page-container lots-page" :class="{ 'farmer-lots farmer-v2-page farmer-production-page': farmer }" :aria-busy="loading">
    <component :is="farmer ? FarmerHero : PageHeader" :title="farmer ? 'Lô thu hoạch' : 'Tìm kiếm lô hàng'" description="Tra cứu các lô thu hoạch, nguồn gốc và hồ sơ truy xuất.">
      <template #actions>
        <VaButton v-if="farmer" color="#d8f8ec" text-color="#084a45" icon="bar_chart" :to="{ name: 'production' }">Thống kê sản lượng</VaButton>
        <RouterLink v-else class="text-link" :to="{ name: 'production' }">Thống kê sản lượng →</RouterLink>
      </template>
    </component>
    <FarmerMetrics v-if="farmer && result" :metrics="lotMetrics" aria-label="Tóm tắt lô thu hoạch" />
    <div v-if="farmer" class="production-tabs lot-status-tabs" role="group" aria-label="Lọc theo trạng thái lô">
        <button type="button" :aria-pressed="!returnQuery.status" :disabled="loading" @click="status = ''; apply()">Tất cả</button>
        <button v-for="(label, value) in lotStatusLabels" :key="value" type="button" :aria-pressed="returnQuery.status === value"
          :disabled="loading" @click="status = value; apply()">{{ label }}</button>
    </div>
    <form class="filter-card" :class="{ 'production-panel': farmer }" @submit.prevent="apply()">
      <div class="search-row">
        <label>
          <span :class="{ 'farmer-visually-hidden': farmer }">Từ khóa</span>
          <span class="lot-search">
            <VaIcon v-if="farmer" name="search" aria-hidden="true" />
            <input v-model="search" type="search" maxlength="100" placeholder="Mã lô, mã vụ, cơ sở, ao hoặc nguồn giống…" />
          </span>
        </label>
        <label v-if="!farmer">Trạng thái lô<select v-model="status"><option value="">Tất cả trạng thái</option><option v-for="(label, value) in lotStatusLabels" :key="value" :value="value">{{ label }}</option></select></label>
        <VaButton v-else type="button" preset="secondary" icon="tune" aria-haspopup="dialog" :disabled="loading" @click="openFilters">
          Lọc<span class="filter-long"> nâng cao</span><span v-if="appliedFilters.length"> ({{ appliedFilters.length }})</span>
        </VaButton>
        <div v-if="farmer" class="actions">
          <va-button type="submit" icon="search" :loading="loading">Tìm lô hàng</va-button>
          <va-button type="button" preset="secondary" :disabled="loading" @click="reset">Xóa bộ lọc</va-button>
        </div>
      </div>
      <ProductionFilters v-if="!farmer" v-model="filters" :options="options" :disabled="optionsLoading" />
      <va-alert v-if="!farmer && optionsError" color="danger" role="alert">{{ optionsError }} <va-button type="button" preset="secondary" @click="loadOptions">Thử lại</va-button></va-alert>
      <div v-if="!farmer" class="actions"><va-button type="submit" icon="search" :loading="loading">Tìm lô hàng</va-button><va-button type="button" preset="secondary" :disabled="loading" @click="reset">Xóa bộ lọc</va-button></div>
    </form>
    <FarmingDialog v-if="farmer" v-model="advanced" class="lot-filter-sheet" title="Bộ lọc nâng cao" variant="form">
      <form v-if="advanced" class="lot-filter-form" @submit.prevent="applyFilters">
        <ProductionFilters v-model="draft" :options="options" :disabled="optionsLoading || Boolean(optionsError)" calendar-teleport=".lot-filter-sheet" />
        <LoadingState v-if="optionsLoading" />
        <VaAlert v-if="optionsError" color="danger" role="alert">{{ optionsError }} <VaButton type="button" preset="secondary" @click="loadOptions">Thử lại</VaButton></VaAlert>
        <div class="actions">
          <VaButton type="button" preset="secondary" @click="advanced = false">Hủy</VaButton>
          <VaButton type="submit" icon="check" :disabled="optionsLoading || Boolean(optionsError)">Áp dụng bộ lọc</VaButton>
        </div>
      </form>
    </FarmingDialog>
    <div v-if="farmer && appliedFilters.length" class="applied-filters" aria-label="Bộ lọc đang áp dụng">
      <span>Bộ lọc đang áp dụng:</span><span v-for="chip in appliedFilters" :key="chip" class="filter-chip">{{ chip }}</span>
    </div>
    <va-alert v-if="error" color="danger" role="alert">{{ error }} <va-button preset="secondary" @click="load">Thử lại</va-button></va-alert>
    <LoadingState v-if="loading" />
    <template v-else-if="result">
      <div v-if="!farmer" class="list-heading"><p role="status">{{ result.count.toLocaleString('vi-VN') }} lô hàng · Trang {{ result.page }} / {{ pages }}</p><small>Danh sách xếp theo thời điểm tạo lô mới nhất.</small></div>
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
        <div class="lot-results-head" aria-hidden="true"><span>Lô thu hoạch</span><span>Ngày thu hoạch</span><span>Khối lượng</span><span>Chuỗi nguồn gốc</span><span>Trạng thái lô</span><span>QR</span><span></span></div>
        <details v-for="lot in result.items" :key="lot.id" class="production-panel lot-card">
          <summary>
            <span class="lot-code"><span class="production-icon"><VaIcon name="inventory_2" aria-hidden="true" /></span><strong :title="lot.lotCode">{{ abbreviateDialogCode(lot.lotCode) }}</strong></span>
            <span class="lot-date"><VaIcon name="event" aria-hidden="true" /> <time :datetime="lot.harvestDate">{{ date(lot.harvestDate) }}</time></span>
            <strong class="numeric lot-quantity">{{ quantity(lot.quantity) }} kg</strong>
            <span class="lot-source"><VaIcon name="link" aria-hidden="true" /><span>{{ speciesLabel(lot.species) }} · {{ lot.pond.name }}<small>{{ lot.farm.name }}</small></span></span>
            <span class="farmer-status lot-status" :data-status="lot.status">{{ lotStatusLabels[lot.status] || lot.status }}</span>
            <span class="farmer-status lot-qr" :data-status="!lot.qr ? undefined : lot.qr.status === 'ACTIVE' ? 'ACTIVE' : 'REVOKED'"><VaIcon name="qr_code" aria-hidden="true" />{{ !lot.qr ? 'Chưa phát hành QR' : lot.qr.status === 'ACTIVE' ? 'QR công khai' : 'QR đã thu hồi' }}</span>
            <VaIcon class="lot-chevron" name="expand_more" aria-hidden="true" />
          </summary>
          <div class="lot-detail">
            <h2><VaIcon name="account_tree" aria-hidden="true" /> Chuỗi nguồn gốc</h2>
            <dl class="lot-origin">
              <div><dt><VaIcon name="domain" aria-hidden="true" /> Cơ sở nuôi</dt><dd>{{ lot.farm.name }}</dd></div>
              <div><dt><VaIcon name="water" aria-hidden="true" /> Ao nuôi</dt><dd>{{ lot.pond.name }} <small>{{ lot.pond.code }}</small></dd></div>
              <div><dt><VaIcon name="event" aria-hidden="true" /> Vụ nuôi</dt><dd><code>{{ lot.batch.code }}</code></dd></div>
              <div><dt><VaIcon name="sell" aria-hidden="true" /> Mã lô</dt><dd><code>{{ lot.lotCode }}</code>
                <VaButton size="small" preset="plain" icon="content_copy" @click="copyCode(lot.lotCode)">Sao chép mã</VaButton>
              </dd></div>
            </dl>
            <div class="card-actions">
              <VaButton icon="description" :to="{ name: 'lot-report', params: { lotId: lot.id }, query: returnQuery }">Báo cáo truy xuất</VaButton>
              <VaButton preset="secondary" border-color="primary" icon="agriculture" :to="{ name: 'pond-batches', params: { farmId: lot.farm.id, pondId: lot.pond.id }, query: { harvest: lot.batch.id } }">Mở thu hoạch</VaButton>
              <VaButton v-if="lot.qr" preset="secondary" border-color="primary" icon="qr_code" :to="{ name: 'trace', params: { traceCode: lot.qr.traceCode } }">Xem QR công khai</VaButton>
            </div>
          </div>
        </details>
      </section>
      <footer v-if="farmer" class="lots-footer">
        <p role="status">{{ result.count.toLocaleString('vi-VN') }} lô hàng · Trang {{ result.page }} / {{ pages }}</p>
        <nav v-if="pages > 1" class="pagination" aria-label="Phân trang lô hàng">
          <VaButton preset="secondary" border-color="primary" :disabled="result.page <= 1" @click="changePage(result.page - 1)">← Trước</VaButton>
          <VaButton preset="secondary" border-color="primary" :disabled="result.page >= pages" @click="changePage(result.page + 1)">Sau →</VaButton>
        </nav>
      </footer>
      <nav v-else-if="pages > 1" class="pagination" aria-label="Phân trang lô hàng"><va-button preset="secondary" :disabled="result.page <= 1" @click="changePage(result.page - 1)">← Trước</va-button><span>{{ result.page }} / {{ pages }}</span><va-button preset="secondary" :disabled="result.page >= pages" @click="changePage(result.page + 1)">Sau →</va-button></nav>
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
.lots-footer { display: grid; gap: 8px; padding-block: 8px; text-align: center; }
.lots-footer p { margin: 0; color: var(--app-muted); font-size: 14px; font-weight: 600; }
.lots-footer .pagination { justify-content: center; margin: 0; }
.list-heading { margin-bottom: 12px; } small { color: var(--app-muted); }
.table-scroll { overflow-x: auto; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
table { border-collapse: collapse; width: 100%; text-align: left; font-size: .9rem; }
th, td { padding: 16px; vertical-align: top; border-bottom: 1px solid var(--app-line); }
th { background: var(--app-primary-soft); font-weight: 600; white-space: nowrap; }
td:first-child { max-width: 310px; overflow-wrap: anywhere; } td small { display: block; margin-top: 6px; }
.numeric { font-variant-numeric: tabular-nums; white-space: nowrap; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.row-actions a { display: block; padding: 5px 0; min-width: 130px; }
:is(.row-actions a, .text-link) { color: var(--app-primary-dark); text-decoration: underline; }
.applied-filters { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; margin: 0 0 1rem; color: var(--app-muted); }
.filter-chip { padding: .3rem .65rem; border: 1px solid var(--app-line); border-radius: 999px; background: var(--app-surface); overflow-wrap: anywhere; }
.farmer-lots .filter-card { gap: 10px; margin: 0; padding: 12px 14px; }
.farmer-lots :deep(.farmer-metrics) { grid-template-columns: minmax(0, 1fr); }
.farmer-lots .search-row { grid-template-columns: minmax(0, 1fr) auto auto; align-items: end; }
.farmer-lots :deep(.va-button) { text-decoration: none; }
.farmer-lots :deep(.va-button--normal) {
  --va-button-size: 44px;
  --va-button-border-radius: var(--app-control-radius);
  --va-button-font-size: 14px;
  --va-button-font-weight: 600;
  --va-button-content-px: 14px;
  --va-button-content-py: 8px;
}
.farmer-lots :deep(.va-button--normal .va-button__left-icon) { font-size: 18px; margin-inline-end: 6px; }
.lot-search { position: relative; display: block; }
.lot-search .va-icon { position: absolute; inset: 50% auto auto 12px; transform: translateY(-50%); color: var(--app-muted); pointer-events: none; }
.farmer-lots .lot-search input { padding-inline-start: 38px; }
.lot-status-tabs { margin: 0; flex-wrap: wrap; }
.lot-filter-sheet.farming-dialog { margin: auto; }
.lot-filter-form { display: grid; gap: 14px; }
.lot-filter-form .actions { justify-content: end; }
.lot-filter-form :deep(.production-filters > *) { min-width: 0; }
.lot-filter-form :deep(.va-button) { min-height: 44px; }
.farmer-lots .applied-filters { margin: 0; }
.lot-results { display: grid; gap: 8px; }
.lot-results-head, .lot-card > summary {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(90px, .75fr) minmax(76px, .65fr) minmax(0, 1fr) minmax(106px, .8fr) minmax(112px, .85fr) 18px;
  align-items: center;
  gap: 8px 12px;
  padding: 10px 14px;
}
.lot-results-head { color: var(--app-ink); font-size: 12px; font-weight: 700; border: 1px solid transparent; padding-block: 0 2px; }
.lot-card { padding: 0; }
.lot-card[open] { border-color: #88c9be; }
.lot-card > summary { border-radius: inherit; list-style: none; cursor: pointer; }
.lot-card > summary::-webkit-details-marker { display: none; }
.lot-card > summary:hover, .lot-card[open] > summary { background: var(--app-primary-soft); }
.lot-card[open] > summary { border-end-start-radius: 0; border-end-end-radius: 0; }
.lot-code, .lot-date, .lot-source { display: flex; align-items: center; gap: 6px; min-width: 0; overflow-wrap: anywhere; }
.lot-code { gap: 8px; line-height: 1.3; font-variant-numeric: tabular-nums; }
.lot-code .production-icon { width: 32px; height: 32px; font-size: 18px; }
.lot-date, .lot-quantity { font-variant-numeric: tabular-nums; }
.lot-quantity { overflow-wrap: anywhere; white-space: normal; color: var(--app-primary-dark); font-size: 16px; }
.lot-date .va-icon, .lot-source .va-icon { flex: none; color: var(--app-primary-dark); font-size: 17px; }
.lot-source small { display: block; }
.lot-status, .lot-qr { justify-self: start; }
.lot-status[data-status="PACKAGED"] { background: var(--app-primary-soft); color: var(--app-primary-dark); }
.lot-status[data-status="SHIPPED"] { background: #e4f1fb; color: #0a5e82; }
.lot-qr[data-status="REVOKED"] { background: #fcebe9; color: #9c3530; }
.lot-qr::before { display: none; }
.lot-qr .va-icon { flex: none; font-size: 15px; }
.lot-chevron { color: var(--app-primary-dark); }
.lot-card[open] .lot-chevron { transform: rotate(180deg); }
.lot-detail { min-width: 0; padding: 14px; border-top: 1px solid var(--app-line); border-radius: 0 0 var(--app-radius) var(--app-radius); background: linear-gradient(180deg, var(--app-canvas), var(--app-surface)); }
.lot-detail h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; color: var(--app-primary-dark); }
.lot-origin { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 14px; margin-block: 8px 12px; }
.lot-origin > div { min-width: 0; padding: 9px 10px; border: 1px solid var(--app-line); border-radius: 10px; background: var(--app-surface); }
.lot-origin dt { display: flex; align-items: center; gap: 7px; color: var(--app-muted); font-size: 12px; }
.lot-origin dt .va-icon { padding: 4px; border-radius: 6px; background: var(--app-primary-soft); color: var(--app-primary-dark); font-size: 16px; }
.lot-origin dd { margin: 4px 0 0; overflow-wrap: anywhere; font-weight: 600; }
.lot-origin small { display: block; font-weight: 400; }
.lot-origin code { user-select: all; font-size: .91em; }
.lot-origin dd :deep(.va-button) { display: flex; margin-top: 2px; min-height: 32px; }
.card-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.lot-card > summary:focus-visible, .lot-status-tabs button:focus-visible { outline: 2px solid var(--app-primary); outline-offset: -2px; }
@media (max-width: 1000px) {
  .lot-results-head { display: none; }
  .lot-card > summary { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) 20px; }
  .lot-code { grid-column: 1 / 3; }
  .lot-chevron { grid-area: 1 / 3; }
  .lot-date, .lot-status { grid-column: 1; }
  .lot-quantity, .lot-qr { grid-column: 2 / 4; }
  .lot-source { grid-column: 1 / -1; }
  .lot-status { grid-row: 4; }
  .lot-qr { grid-row: 4; }
}
@media (max-width: 700px) {
  .farmer-lots :deep(.farmer-hero) { grid-template-columns: minmax(0, 1fr); }
  .farmer-lots :deep(.farmer-hero-actions) { grid-area: 4 / 1; justify-content: flex-start; }
  .farmer-lots .search-row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
  .farmer-lots .search-row .actions { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .filter-long { display: none; }
  .farmer-lots :is(input, select) { min-height: 48px; font-size: 16px; }
  .farmer-lots :deep(.va-button--normal), .lot-origin dd :deep(.va-button) { min-height: 48px; }
  .lot-status-tabs { gap: 6px; }
  .lot-status-tabs button { padding-inline: 10px; font-size: 13px; }
  .lot-origin { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .lot-origin > :last-child { grid-column: 1 / -1; }
  .card-actions :deep(.va-button) { flex: 1 1 auto; }
  .lot-filter-sheet.farming-dialog {
    width: 100%; height: auto; max-height: min(84dvh, 670px); max-width: none;
    margin: auto 0 0; border-radius: 18px 18px 0 0;
    padding: 16px 16px max(16px, env(safe-area-inset-bottom));
    overscroll-behavior: contain;
  }
  .lot-filter-form :deep(.production-filters) { grid-template-columns: minmax(0, 1fr); }
  .lot-filter-form .actions > * { flex: 1; }
}
@media (max-width: 600px) { .search-row { grid-template-columns: 1fr; } }
</style>
