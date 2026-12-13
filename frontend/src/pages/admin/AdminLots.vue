<script setup lang="ts">
import { reactive, watch } from 'vue'
import type { LotItem, LotOptions } from '../../types/lots'
import { shortCode } from '../distributor/workspace'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminBadge from './AdminBadge.vue'
import { date, followRow, label, number, qrLabel, useAdminData, useAdminQuery, type Page } from './admin-data'
interface Trip { code: string; status: string; recipient: string | null; receipt: string | null; inspection: string | null }
interface Lot extends LotItem { trips: Trip[]; codes: { code: string; status: string }[] }
const { value, update, url } = useAdminQuery()
const keys = ['search', 'farmId', 'pondId', 'species', 'from', 'to', 'status', 'organizationId'] as const
const filter = reactive(Object.fromEntries(keys.map(key => [key, value(key)])) as Record<typeof keys[number], string>)
watch(() => keys.map(value), values => { keys.forEach((key, index) => { filter[key] = values[index] ?? '' }) })
const { data, busy, error, load } = useAdminData<Page<Lot>>(() => url('/lots', [...keys, 'page']))
const options = useAdminData<LotOptions>(() => url('/lots/options', ['organizationId']))
</script>
<template>
  <AdminPage title="Giám sát lô thủy sản" description="Theo dõi thu hoạch, vận chuyển, kiểm định và công khai mã QR của từng lô.">
    <form class="admin-filters" aria-label="Lọc lô thủy sản" @submit.prevent="update(filter)">
      <label class="admin-search">Tìm lô<input v-model.trim="filter.search" maxlength="100" placeholder="Mã lô hoặc mã vụ" /></label>
      <label>Cơ sở<select v-model="filter.farmId" @change="filter.pondId = ''"><option value="">Tất cả</option>
        <option v-for="farm in options.data.value?.farms" :key="farm.id" :value="farm.id">{{ farm.farm_name }}</option></select></label>
      <label v-if="filter.farmId">Ao<select v-model="filter.pondId"><option value="">Tất cả</option>
        <option v-for="pond in options.data.value?.ponds.filter(p => p.farm_id === filter.farmId)" :key="pond.id" :value="pond.id">{{ pond.pond_name }}</option></select></label>
      <label>Loài<select v-model="filter.species" aria-label="Loài"><option value="">Tất cả</option><option value="SHRIMP">Tôm</option><option value="CRAB">Cua</option></select></label>
      <label>Trạng thái<select v-model="filter.status"><option value="">Tất cả</option>
        <option v-for="state in ['CREATED', 'PACKAGED', 'SHIPPED', 'COMPLETED']" :key="state" :value="state">{{ label(state) }}</option></select></label>
      <label>Từ ngày<input v-model="filter.from" type="date" lang="vi" :max="filter.to || undefined" /></label>
      <label>Đến ngày<input v-model="filter.to" type="date" lang="vi" :min="filter.from || undefined" /></label>
      <button class="admin-primary"><span class="material-icons" aria-hidden="true">filter_list</span>Lọc</button><button type="button" @click="update({}, false)">Xóa bộ lọc</button>
    </form>
    <p v-if="options.error.value" class="admin-error" role="alert">Bộ lọc cơ sở: {{ options.error.value }} <button @click="options.load">Tải lại</button></p>
    <AdminResults :busy="busy" :error="error" :count="data?.count" :page="Number(value('page') || 1)" @retry="load" @page="update({ page: String($event) })">
      <div v-if="data" class="admin-table-wrap" role="region" aria-label="Bảng lô thủy sản" tabindex="0"><table class="admin-table admin-card-table" role="table" aria-label="Danh sách lô">
        <thead><tr><th>Mã lô</th><th>Nguồn gốc</th><th class="admin-number">Khối lượng</th><th>Trạng thái</th><th>Vận chuyển &amp; Kiểm định</th><th>Mã QR</th></tr></thead>
        <tbody><tr v-for="lot in data.items" :key="lot.id" @click="followRow">
          <td class="admin-cell-main"><RouterLink class="admin-code admin-row-link" :title="lot.lotCode" :aria-label="`Xem hồ sơ ${lot.lotCode}`" :to="{ name: 'admin-trace', params: { id: lot.id } }">{{ shortCode(lot.lotCode) }}</RouterLink><small>{{ date(lot.harvestDate) }} · {{ label(lot.species) }}</small></td>
          <td data-label="Nguồn gốc"><strong>{{ lot.farm.name }}</strong><small :title="lot.batch.code">{{ lot.pond.name }} · {{ shortCode(lot.batch.code) }}</small></td>
          <td class="admin-number" data-label="Khối lượng"><strong>{{ number(lot.quantity) }} kg</strong></td><td data-label="Trạng thái"><AdminBadge :status="lot.status" /></td>
          <td data-label="Vận chuyển và kiểm định"><ul v-if="lot.trips.length"><li v-for="trip in lot.trips" :key="trip.code"><strong class="admin-code" :title="trip.code">{{ shortCode(trip.code) }}</strong>
            <small>{{ label(trip.status) }}<template v-if="trip.recipient"> · {{ trip.recipient }}</template></small>
            <small v-if="trip.receipt">{{ label(trip.receipt) }}</small><small v-if="trip.inspection">Kiểm định: {{ trip.inspection }}</small>
          </li></ul><span v-else>Chưa có chuyến</span></td>
          <td data-label="Mã QR"><ul v-if="lot.codes.length"><li v-for="qr in lot.codes" :key="qr.code"><RouterLink
            :to="{ name: 'admin-trace', params: { id: '' }, query: { code: qr.code } }"><AdminBadge :status="qr.status" :text="qrLabel(qr.status)" /></RouterLink></li></ul>
            <span v-else>Chưa phát hành</span></td>
        </tr></tbody>
      </table></div>
    </AdminResults>
  </AdminPage>
</template>
