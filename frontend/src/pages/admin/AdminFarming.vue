<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminBadge from './AdminBadge.vue'
import { date, followRow, label, number, useAdminData, useAdminQuery, type Page } from './admin-data'

interface FarmRow {
  id: string; name?: string; code?: string; unit?: string; address?: string; status?: string | boolean
  farm_id?: string; pond_id?: string; farm?: string; pond?: string; pond_count?: number; batch_count?: number
  organization_id?: string
  species?: string; stocking_date?: string; expected_harvest_date?: string; seed_source?: string; seed_quantity?: number
  log_date?: string; log_type?: string; details?: Record<string, unknown>; version_number?: number
  harvest_date?: string; quantity?: number; is_final?: boolean; lot_id?: string; lot_code?: string
  created_at?: string; correction_reason?: string; water_type?: string; area?: number
}
const route = useRoute()
const { value, update, url } = useAdminQuery()
const level = computed(() => String(route.params.level ?? ''))
const id = computed(() => String(route.params.id ?? ''))
const section = computed(() => value('section') || 'journal')
const sections = { journal: 'Nhật ký đã xác nhận', harvests: 'Các đợt thu hoạch', history: 'Lịch sử vụ nuôi' }
const { data, error, busy, load } = useAdminData<Page<FarmRow> & { item?: FarmRow }>(() => {
  const path = id.value ? `/farming/${level.value}/${encodeURIComponent(id.value)}` : '/farming'
  return url(path, ['search', 'unitId', 'status', 'page', 'section'])
})
const search = ref('')
const status = ref('')
watch(() => [value('search'), value('status')], ([s, t]) => { search.value = s ?? ''; status.value = t ?? '' }, { immediate: true })
const nextLevel = computed(() => ({ '': 'farms', farms: 'ponds', ponds: 'batches' })[id.value ? level.value : ''])
const title = computed(() => data.value?.item?.name || data.value?.item?.code || 'Giám sát nuôi trồng')
const headings = computed(() => level.value === 'batches' && id.value
  ? section.value === 'harvests' ? ['Ngày thu', 'Khối lượng', 'Đợt thu', 'Lô thủy sản']
    : section.value === 'history' ? ['Phiên bản', 'Thời điểm', 'Lý do'] : ['Ngày ghi', 'Hoạt động', 'Chi tiết']
  : !id.value ? ['Cơ sở', 'Đơn vị', 'Trạng thái', 'Số ao']
    : level.value === 'farms' ? ['Ao nuôi', 'Mã ao', 'Trạng thái', 'Số vụ']
      : ['Vụ nuôi', 'Loài nuôi', 'Ngày thả', 'Trạng thái'])
const detailLabels: Record<string, string> = { feedType: 'Loại thức ăn', feedAmount: 'Lượng thức ăn', medicineName: 'Thuốc', dose: 'Liều lượng', temperature: 'Nhiệt độ', salinity: 'Độ mặn', pH: 'pH', dissolvedOxygen: 'Oxy hòa tan', mortalityCount: 'Số con chết', note: 'Ghi chú' }
function statusText(input: FarmRow['status']) { return typeof input === 'boolean' ? input ? 'ACTIVE' : 'INACTIVE' : input ?? '' }
const context = computed(() => {
  const item = data.value?.item
  if (!item) return null
  if (level.value === 'batches' && item.pond_id) return { path: `/farming/ponds/${item.pond_id}`, title: 'Vụ tại ao này', icon: 'calendar_today' }
  if (level.value === 'ponds' && item.farm_id) return { path: `/farming/farms/${item.farm_id}`, title: 'Ao tại cơ sở này', icon: 'water' }
  return { path: '/farming?' + new URLSearchParams(item.organization_id ? { unitId: item.organization_id } : {}), title: 'Cơ sở nuôi', icon: 'domain' }
})
const related = useAdminData<Page<FarmRow>>(() => context.value?.path ?? null)
</script>
<template>
  <AdminPage :title="title" :description="id ? undefined : 'Theo dõi hồ sơ cơ sở, ao và vụ nuôi theo từng đơn vị.'">
    <template v-if="id" #breadcrumbs>
      <nav class="admin-crumbs" aria-label="Đường dẫn hồ sơ">
        <RouterLink :to="{ name: 'admin-farming', params: { level: '', id: '' } }"><span class="material-icons" aria-hidden="true">arrow_back</span>Cơ sở nuôi</RouterLink>
        <RouterLink v-if="data?.item?.farm_id" :to="{ name: 'admin-farming', params: { level: 'farms', id: data.item.farm_id } }">{{ data.item.farm }}</RouterLink>
        <RouterLink v-if="data?.item?.pond_id" :to="{ name: 'admin-farming', params: { level: 'ponds', id: data.item.pond_id } }">{{ data.item.pond }}</RouterLink>
      </nav>
    </template>
    <div :class="id && context ? 'admin-split' : 'admin-column'">
    <aside v-if="id && context" class="admin-panel">
      <h2>{{ context.title }}</h2>
      <p v-if="data?.item?.organization_id" class="admin-muted"><RouterLink :to="{ name: 'admin-units', params: { id: data.item.organization_id } }">{{ data.item.unit || 'Hồ sơ đơn vị' }}</RouterLink></p>
      <AdminResults v-if="related.busy.value || related.error.value" :busy="related.busy.value" :error="related.error.value" @retry="related.load" />
      <nav v-else class="admin-context-nav" :aria-label="context.title">
        <RouterLink v-for="row in related.data.value?.items" :key="row.id"
          :to="{ name: 'admin-farming', params: { level, id: row.id } }" :aria-current="row.id === id ? 'page' : undefined">
          <span class="material-icons" aria-hidden="true">{{ context.icon }}</span>{{ row.name || row.code }}
        </RouterLink>
      </nav>
      <p v-if="(related.data.value?.count ?? 0) > (related.data.value?.items.length ?? 0)" class="admin-muted">Mở danh sách ở cấp trên để xem các mục còn lại.</p>
    </aside>
    <div class="admin-column">
    <section v-if="data?.item" class="admin-panel" aria-label="Thông tin hồ sơ">
      <div class="admin-section-head">
        <h2>{{ level === 'batches' ? 'Thông tin vụ nuôi' : level === 'ponds' ? 'Thông tin ao nuôi' : 'Thông tin cơ sở' }}</h2>
        <AdminBadge :status="statusText(data.item.status)" />
      </div>
      <dl class="admin-details">
        <div v-if="data.item.unit"><dt>Đơn vị</dt><dd>{{ data.item.unit }}</dd></div>
        <div v-if="data.item.address"><dt>Địa chỉ</dt><dd>{{ data.item.address }}</dd></div>
        <div v-if="data.item.water_type"><dt>Loại nước</dt><dd>{{ data.item.water_type }}</dd></div>
        <div v-if="data.item.area"><dt>Diện tích</dt><dd>{{ number(data.item.area) }} m²</dd></div>
        <div v-if="data.item.species"><dt>Loài nuôi</dt><dd>{{ label(data.item.species) }}</dd></div>
        <div v-if="data.item.seed_source"><dt>Nguồn giống</dt><dd>{{ data.item.seed_source }}</dd></div>
        <div v-if="data.item.seed_quantity != null"><dt>Số lượng thả</dt><dd>{{ number(data.item.seed_quantity) }}</dd></div>
        <div v-if="data.item.stocking_date"><dt>Ngày thả</dt><dd>{{ date(data.item.stocking_date) }}</dd></div>
        <div v-if="data.item.expected_harvest_date"><dt>Dự kiến thu</dt><dd>{{ date(data.item.expected_harvest_date) }}</dd></div>
      </dl>
    </section>
    <nav v-if="level === 'batches' && id" class="admin-tabs" aria-label="Hồ sơ vụ nuôi">
      <button v-for="(name, key) in sections" :key="key" type="button" :aria-current="section === key ? 'page' : undefined" @click="update({ section: key })">{{ name }}</button>
    </nav>
    <form v-else class="admin-filters" aria-label="Lọc hồ sơ nuôi trồng" @submit.prevent="update({ search, status })">
      <label class="admin-search">{{ !id ? 'Tìm cơ sở' : level === 'farms' ? 'Tìm ao' : 'Tìm vụ nuôi' }}<input v-model.trim="search" maxlength="100" /></label>
      <label v-if="level === 'ponds'">Trạng thái vụ<select v-model="status"><option value="">Tất cả</option>
        <option v-for="state in ['PREPARING', 'GROWING', 'READY_FOR_HARVEST', 'HARVESTED', 'COMPLETED', 'CANCELLED']" :key="state" :value="state">{{ label(state) }}</option>
      </select></label><button class="admin-primary"><span class="material-icons" aria-hidden="true">filter_list</span>Lọc</button><button v-if="value('unitId')" type="button" @click="update({ unitId: '' })">Bỏ lọc đơn vị</button>
    </form>
    <AdminResults :busy="busy" :error="error" :count="data?.count" :page="Number(value('page') || 1)" @retry="load" @page="update({ page: String($event) })">
      <div v-if="data" class="admin-table-wrap" role="region" aria-label="Bảng hồ sơ nuôi trồng" tabindex="0"><table class="admin-table">
        <thead><tr><th v-for="heading in headings" :key="heading">{{ heading }}</th></tr></thead>
        <tbody><tr v-for="row in data.items" :key="row.id" @click="followRow">
          <template v-if="nextLevel">
            <td><RouterLink class="admin-row-link" :to="{ name: 'admin-farming', params: { level: nextLevel, id: row.id } }">{{ row.name || row.code }}</RouterLink><small v-if="row.address">{{ row.address }}</small></td>
            <template v-if="nextLevel === 'batches'"><td>{{ label(row.species) }}</td><td>{{ date(row.stocking_date) }}</td><td><AdminBadge :status="statusText(row.status)" /></td></template>
            <template v-else><td>{{ row.unit || row.code || '—' }}</td><td><AdminBadge :status="statusText(row.status)" /></td><td>{{ number(row.pond_count ?? row.batch_count ?? 0) }}</td></template>
          </template>
          <template v-else-if="section === 'harvests'">
            <td>{{ date(row.harvest_date) }}</td><td>{{ number(row.quantity ?? 0) }} kg</td><td>{{ row.is_final ? 'Đợt cuối' : 'Thu một phần' }}</td>
            <td><RouterLink v-if="row.lot_id" class="admin-row-link" :to="{ name: 'admin-trace', params: { id: row.lot_id } }">{{ row.lot_code }}</RouterLink><span v-else>—</span></td>
          </template>
          <template v-else-if="section === 'history'"><td>{{ row.version_number }}</td><td>{{ date(row.created_at, true) }}</td><td>{{ row.correction_reason || 'Khởi tạo vụ nuôi' }}</td></template>
          <template v-else>
            <td>{{ date(row.log_date, true) }}</td><td>{{ label(row.log_type) }}<small>Phiên bản {{ row.version_number }}</small></td>
            <td><ul><li v-for="(entry, key) in row.details" :key="key">{{ detailLabels[key] || key }}: {{ entry }}</li></ul></td>
          </template>
        </tr></tbody>
      </table></div>
    </AdminResults>
    </div>
    </div>
  </AdminPage>
</template>
