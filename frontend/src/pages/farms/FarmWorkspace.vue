<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { VaAlert, VaButton } from 'vuestic-ui'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import ProductionScopePicker from '../../components/farming/ProductionScopePicker.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { useFarmsStore } from '../../stores/farms.store'
import { usePondsStore } from '../../stores/ponds.store'
import { usePondBatchesStore } from '../../stores/pond-batches.store'
import { SPECIES_LABELS } from '../../types'
import { changedScope, chooseScope, queryScope, scopeDestination, type ProductionSection } from './production-scope-navigation'

const props = defineProps<{ section: ProductionSection }>()
const router = useRouter()
const route = useRoute()
const organizations = useOrganizationsStore()
const farms = useFarmsStore()
const ponds = usePondsStore()
const batches = usePondBatchesStore()
const farmId = ref('')
const pondId = ref('')
const batchId = ref('')
const unavailableScope = ref(false)
const farmerV2 = computed(() => props.section === 'ponds' || props.section === 'batches')
const needsPond = computed(() => props.section !== 'ponds')
const needsBatch = computed(() => ['logs', 'harvest', 'transport'].includes(props.section))
const titles = { ponds: 'Ao nuôi', batches: 'Vụ nuôi', logs: 'Nhật ký nuôi', harvest: 'Thu hoạch & Lô hàng', transport: 'Vận chuyển' }
const availablePonds = computed(() => ponds.scope !== farmId.value ? [] : ponds.items.filter(pond =>
  props.section === 'transport' ? pond.permissions?.includes('TRANSPORT_CREATE')
    : props.section === 'harvest' ? pond.permissions?.some(permission => ['HARVEST_CREATE', 'HARVEST_EDIT', 'HARVEST_CONFIRM'].includes(permission)) : true))
const availableBatches = computed(() => batches.scope === `/farms/${farmId.value}/ponds/${pondId.value}/batches` ? batches.items : [])
const canCreateLog = computed(() => availablePonds.value.find(item => item.id === pondId.value)?.permissions?.includes('LOG_CREATE'))
const error = computed(() => farms.error || (needsPond.value && farmId.value && ponds.error) || (needsBatch.value && pondId.value && batches.error))
const loading = computed(() => farms.loading || (needsPond.value && !!farmId.value && ponds.loading) || (needsBatch.value && !!pondId.value && batches.loading))
const ready = computed(() => !loading.value && !error.value && !unavailableScope.value && farms.items.some(item => item.id === farmId.value)
  && (!needsPond.value || availablePonds.value.some(item => item.id === pondId.value))
  && (!needsBatch.value || availableBatches.value.some(item => item.id === batchId.value)))
// A route query wins once, then explicit user choices take precedence until the query changes.
const pending = { farm: null as string | null, pond: null as string | null, batch: null as string | null }
let applyingRoute = false
let farmsRequested = false
function preferredScope(items: { id: string }[], requested: string | null, selected: string) {
  const choice = chooseScope(items, requested ?? selected)
  if (requested && !choice) unavailableScope.value = true
  return choice
}
function reconcileFarm() {
  if (farmsRequested && !farms.loading && !farms.error) {
    farmId.value = preferredScope(farms.items, pending.farm, farmId.value)
    pending.farm = null
  }
}
function reconcilePond() {
  if (needsPond.value && farmId.value && ponds.scope === farmId.value && !ponds.loading && !ponds.error) {
    pondId.value = preferredScope(availablePonds.value, pending.pond, pondId.value)
    pending.pond = null
  }
}
function reconcileBatch() {
  if (needsBatch.value && pondId.value && !batches.loading && !batches.error && batches.scope === `/farms/${farmId.value}/ponds/${pondId.value}/batches`) {
    batchId.value = preferredScope(availableBatches.value, pending.batch, batchId.value)
    pending.batch = null
  }
}
watch(farmId, id => {
  pondId.value = ''; batchId.value = ''
  if (!applyingRoute && pending.farm === null) { pending.pond = null; pending.batch = null }
  if (id && needsPond.value) void ponds.load(id)
}, { flush: 'sync' })
watch(pondId, id => {
  batchId.value = ''
  if (!applyingRoute && pending.pond === null) pending.batch = null
  if (id && needsBatch.value) void batches.load(farmId.value, id)
}, { flush: 'sync' })
watch(() => [farms.loading, farms.error, farms.items], reconcileFarm, { deep: true })
watch(() => [ponds.loading, ponds.error, ponds.scope, availablePonds.value], reconcilePond, { deep: true })
watch(() => [batches.loading, batches.error, batches.scope, availableBatches.value], reconcileBatch, { deep: true })
watch(() => [queryScope(route.query, 'farm'), queryScope(route.query, 'pond'), queryScope(route.query, 'batch')], (next, previous) => {
  const changed = changedScope(next, previous)
  if (changed < 0) return
  unavailableScope.value = false
  applyingRoute = true
  if (changed === 0) { pending.farm = next[0]!; farmId.value = ''; pondId.value = ''; batchId.value = '' }
  if (changed <= 1) { pending.pond = next[1]!; pondId.value = ''; batchId.value = '' }
  pending.batch = next[2]!; batchId.value = ''
  if (changed === 0) reconcileFarm()
  else if (changed === 1) reconcilePond()
  else reconcileBatch()
  applyingRoute = false
}, { immediate: true })
watch(() => props.section, () => {
  unavailableScope.value = false
  applyingRoute = true
  farmId.value = ''; pondId.value = ''; batchId.value = ''
  pending.farm = queryScope(route.query, 'farm'); pending.pond = queryScope(route.query, 'pond'); pending.batch = queryScope(route.query, 'batch')
  applyingRoute = false
  void farms.load()
})

function retry() {
  if (farms.error) void farms.load()
  else if (ponds.error && farmId.value) void ponds.load(farmId.value)
  else if (pondId.value) void batches.load(farmId.value, pondId.value)
}
function open(createLog = false) {
  if (!ready.value || (createLog && !canCreateLog.value)) return
  const destination = scopeDestination(props.section, farmId.value, pondId.value, batchId.value, route.query, createLog)
  if (destination) void router.push({ ...destination, query: destination.query as LocationQueryRaw })
}
// A single farm already identifies the pond list; keep browser Back from reopening it.
watch([ready, () => organizations.current?.role], ([value, role]) => { if (value && role === 'EMPLOYEE' && props.section === 'ponds' && farms.items.length === 1) {
  const destination = scopeDestination('ponds', farmId.value, '', '', route.query)
  if (destination) void router.replace({ ...destination, query: destination.query as LocationQueryRaw })
} })
onMounted(() => { farmsRequested = true; void farms.load() })
</script>

<template>
  <main class="page-container" :class="{ 'farmer-v2-page': farmerV2 }">
    <FarmerHero v-if="farmerV2" :title="titles[section]" :context="organizations.current?.organizationName"
      :description="section === 'ponds' ? 'Chọn cơ sở để quản lý ao nuôi.' : 'Chọn cơ sở và ao để quản lý vụ nuôi.'" />
    <PageHeader v-else :title="titles[section]" description="Chọn phạm vi làm việc để mở dữ liệu tương ứng." />
    <va-alert v-if="error" color="danger" role="alert">{{ error }} <va-button size="small" preset="secondary" @click="retry">Thử lại</va-button></va-alert>
    <va-alert v-else-if="unavailableScope" color="warning" role="status">Không tìm thấy phạm vi trong liên kết. Chọn lại từ danh sách bên dưới.</va-alert>
    <EmptyState v-if="!farms.loading && !farms.error && !farms.items.length" title="Chưa có cơ sở nuôi">
      <RouterLink v-if="organizations.abilities.facilities" :to="{ name: 'farms' }">Mở quản lý cơ sở</RouterLink>
      <RouterLink v-else :to="{ name: 'organizations' }">Xem thông tin đơn vị</RouterLink>
    </EmptyState>
    <section v-else class="scope-layout" aria-label="Phạm vi sản xuất">
      <ProductionScopePicker title="Cơ sở nuôi" :label="farmId ? 'Đã chọn' : 'Chọn cơ sở'" :items="farms.items.map(farm => ({ id: farm.id, label: farm.farm_name, detail: farm.address || undefined }))" :selected="farmId" :loading="farms.loading" empty="Chưa có cơ sở nuôi" @select="unavailableScope = false; farmId = $event" />
      <ProductionScopePicker v-if="needsPond && farmId" title="Ao nuôi" :label="pondId ? 'Đã chọn' : 'Chọn ao'" :items="availablePonds.map(pond => ({ id: pond.id, label: pond.pond_name, detail: pond.pond_code }))" :selected="pondId" :loading="ponds.loading" empty="Không có ao phù hợp trong cơ sở này." @select="unavailableScope = false; pondId = $event" />
      <ProductionScopePicker v-if="needsBatch && pondId" title="Vụ nuôi" :label="batchId ? 'Đã chọn' : 'Chọn vụ'" :items="availableBatches.map(batch => ({ id: batch.id, label: batch.batch_code, detail: SPECIES_LABELS[batch.species] }))" :selected="batchId" :loading="batches.loading" empty="Ao này chưa có vụ nuôi." @select="unavailableScope = false; batchId = $event" />
      <div class="scope-actions">
        <va-button icon="arrow_forward" :disabled="!ready" :loading="loading" @click="open()">Mở {{ titles[section].toLocaleLowerCase('vi') }}</va-button>
        <va-button v-if="section === 'logs' && canCreateLog" preset="secondary" icon="add" :disabled="!ready" @click="open(true)">Ghi nhật ký mới</va-button>
        <p v-if="!ready && !loading && !error && !unavailableScope" class="scope-hint" role="status">
          {{ !farmId ? 'Chọn cơ sở nuôi để tiếp tục.' : needsPond && !pondId ? 'Chọn ao nuôi để tiếp tục.' : 'Chọn vụ nuôi để tiếp tục.' }}
        </p>
        <RouterLink v-if="needsPond && farmId && !ponds.loading && !ponds.error && !availablePonds.length" :to="{ name: 'ponds', params: { farmId } }">Xem ao tại cơ sở này</RouterLink>
        <RouterLink v-if="needsBatch && pondId && !batches.loading && !batches.error && !availableBatches.length" :to="{ name: 'pond-batches', params: { farmId, pondId } }">Quản lý vụ tại ao này</RouterLink>
      </div>
    </section>
  </main>
</template>

<style scoped>
.scope-layout { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 245px), 1fr)); align-items: stretch; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.scope-layout > :deep(.scope-stage + .scope-stage) { border-inline-start: 1px solid var(--app-line); }
.scope-actions { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: var(--app-space-4); border-top: 1px solid var(--app-line); }
.scope-actions :deep(.va-button) { min-height: 44px; }
.scope-hint { margin: 0; color: var(--app-muted); font-size: .875rem; }
a { color: var(--app-primary); text-decoration: underline; }
@media (max-width: 767px) {
  .scope-layout { grid-template-columns: 1fr; }
  .scope-layout > :deep(.scope-stage + .scope-stage) { border-inline-start: 0; border-top: 1px solid var(--app-line); }
}
</style>
