<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminBadge from './AdminBadge.vue'
import { followRow, label, number, useAdminData, useAdminQuery, type Page } from './admin-data'
interface Unit {
  id: string; name: string; type: string; address: string | null; status: boolean; farm_count: number
  phone: string | null; email: string | null; tax_code: string | null; representative: string | null; certification: string | null
  activities: string[]
}
const route = useRoute()
const { value, update, url } = useAdminQuery()
const id = computed(() => String(route.params.id ?? ''))
const { data, error, busy, load } = useAdminData<Page<Unit> & { item?: Unit }>(() =>
  id.value ? `/units/${encodeURIComponent(id.value)}` : url('/units', ['search', 'type', 'page']))
const search = ref('')
const type = ref('')
watch(() => [value('search'), value('type')], ([s, t]) => { search.value = s ?? ''; type.value = t ?? '' }, { immediate: true })
</script>
<template>
  <AdminPage :title="id ? data?.item?.name || 'Hồ sơ đơn vị' : 'Quản lý đơn vị'"
    :description="id ? undefined : 'Tra cứu đơn vị tham gia chuỗi cung ứng và tài khoản liên quan.'">
    <template v-if="id" #breadcrumbs><nav class="admin-crumbs"><RouterLink :to="{ name: 'admin-units', params: { id: '' } }">Danh sách đơn vị</RouterLink></nav></template>
    <form v-if="!id" class="admin-filters" aria-label="Lọc đơn vị" @submit.prevent="update({ search, type })">
      <label class="admin-search">Tìm đơn vị<input v-model.trim="search" maxlength="100" placeholder="Tên, mã số thuế hoặc địa chỉ" /></label>
      <label>Nhóm đơn vị<select v-model="type"><option value="">Tất cả</option>
        <option v-for="group in ['FARMING_UNIT', 'TRANSPORTER', 'DISTRIBUTOR', 'COMPANY', 'PROCESSOR']" :key="group" :value="group">{{ label(group) }}</option>
      </select></label><button class="admin-primary"><span class="material-icons" aria-hidden="true">filter_list</span>Lọc</button>
    </form>
    <AdminResults :busy="busy" :error="error" :count="data?.count" :page="Number(value('page') || 1)" @retry="load" @page="update({ page: String($event) })">
      <article v-if="data?.item" class="admin-panel admin-entity-banner">
        <span class="admin-row-icon material-icons" aria-hidden="true">corporate_fare</span>
        <div class="admin-entity-summary">
        <div class="admin-actions"><h2>Hồ sơ đơn vị</h2><AdminBadge :status="data.item.status ? 'ACTIVE' : 'INACTIVE'" /></div>
        <dl class="admin-details">
          <div><dt>Loại đơn vị</dt><dd>{{ label(data.item.type) }}</dd></div>
          <div v-if="data.item.activities.length"><dt>Hoạt động</dt><dd>{{ data.item.activities.map(label).join(', ') }}</dd></div>
          <div><dt>Người đại diện</dt><dd>{{ data.item.representative || '—' }}</dd></div>
          <div><dt>Mã số thuế</dt><dd>{{ data.item.tax_code || '—' }}</dd></div>
          <div><dt>Email</dt><dd>{{ data.item.email || '—' }}</dd></div>
          <div><dt>Số điện thoại</dt><dd>{{ data.item.phone || '—' }}</dd></div>
          <div><dt>Địa chỉ</dt><dd>{{ data.item.address || '—' }}</dd></div>
          <div><dt>Chứng nhận</dt><dd>{{ data.item.certification || '—' }}</dd></div>
        </dl>
        <div class="admin-actions">
          <RouterLink class="admin-button" :to="{ name: 'admin-users', query: { unitId: id } }"><span class="material-icons" aria-hidden="true">people</span>Xem tài khoản</RouterLink>
          <RouterLink class="admin-button" :to="{ name: 'admin-farming', params: { level: '', id: '' }, query: { unitId: id } }"><span class="material-icons" aria-hidden="true">water</span>Xem cơ sở</RouterLink>
          <RouterLink v-if="data.item.type === 'FARMING_UNIT'" class="admin-button" :to="{ name: 'admin-reports', query: { organizationId: id } }"><span class="material-icons" aria-hidden="true">bar_chart</span>Xem sản lượng</RouterLink>
        </div>
        </div>
      </article>
      <div v-else-if="data" class="admin-table-wrap"><table class="admin-table admin-card-table" role="table" aria-label="Danh sách đơn vị">
        <thead><tr><th>Đơn vị</th><th>Loại đơn vị</th><th>Trạng thái</th><th>Cơ sở</th></tr></thead>
        <tbody><tr v-for="unit in data.items" :key="unit.id" @click="followRow">
          <td class="admin-cell-main"><div class="admin-avatar"><span class="material-icons" aria-hidden="true">{{ unit.type === 'FARMING_UNIT' ? 'water' : 'corporate_fare' }}</span>
            <div><RouterLink class="admin-row-link" :to="{ name: 'admin-units', params: { id: unit.id } }">{{ unit.name }}</RouterLink><small>{{ unit.address || 'Chưa có địa chỉ' }}</small></div></div></td>
          <td data-label="Loại đơn vị"><AdminBadge :status="unit.type" /><small v-if="unit.activities.length">{{ unit.activities.map(label).join(', ') }}</small></td>
          <td data-label="Trạng thái"><AdminBadge :status="unit.status ? 'ACTIVE' : 'INACTIVE'" /></td><td data-label="Cơ sở">{{ number(unit.farm_count) }}</td>
        </tr></tbody>
      </table></div>
    </AdminResults>
  </AdminPage>
</template>
