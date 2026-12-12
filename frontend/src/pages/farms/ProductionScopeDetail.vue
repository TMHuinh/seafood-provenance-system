<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import PageHeader from '../../components/PageHeader.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { useAuthStore } from '../../stores/auth.store'
import { STATUS_LABELS, type BatchItem, type BatchListResponse, type FarmResponse, type PondListResponse } from '../../types'
import { organizationQuery } from '../organizations/access'
import { organizationsPath, permissionLabels, type StaffDirectory } from '../organizations/model'
import { useOrganizationData } from '../organizations/useOrganizationData'
import { formatVietnamDate } from '../../utils/vietnam-date'

const props = defineProps<{ farmId: string; pondId?: string }>()
const route = useRoute()
const organizations = useOrganizationsStore()
const auth = useAuthStore()
const farmer = computed(() => auth.user?.role === 'FARMER')
const employee = computed(() => farmer.value && organizations.current?.role === 'EMPLOYEE')
const farmPath = computed(() => '/farms/' + encodeURIComponent(props.farmId))
const scope = computed(() => [props.farmId, props.pondId, organizations.activeId])
const { data, error, loading, load } = useOrganizationData(scope, async () => {
  const base = farmPath.value
  const pondId = props.pondId
  const [farmResult, pondList] = await Promise.all([
    api.get<FarmResponse>(base), api.get<PondListResponse>(base + '/ponds'),
  ])
  const ponds = pondList.items
  const pond = pondId ? ponds.find(item => item.id === pondId) : undefined
  if (pondId && !pond) throw new Error('Không tìm thấy ao trong cơ sở này.')
  const management = Boolean(farmResult.farm.can_manage && organizations.abilities.staff)
  const farmOrg = farmResult.farm.organization_id
  const staff = farmOrg && management
    ? api.get<StaffDirectory>(organizationsPath(farmOrg) + '/staff')
    : Promise.resolve(null)
  const batches = pond
    ? api.get<{ items: BatchItem[] }>(base + '/ponds/' + encodeURIComponent(pond.id) + '/batches')
    : api.get<BatchListResponse>(organizationQuery('/batches?' + new URLSearchParams({ farmId: props.farmId, pageSize: '12' }), organizations.activeId))
  const [batchResult, staffResult] = await Promise.all([batches, staff])
  return { farm: farmResult.farm, pond, ponds, batches: batchResult.items,
    staff: staffResult?.staff.filter(item => item.active && item.farmId === props.farmId
      && (!pond || item.grants.some(grant => grant.pondId === pond.id))) ?? [],
    management,
  }
})

const harvestPermitted = computed(() => {
  if (!organizations.current) return true
  const allowed = ['HARVEST_CREATE', 'HARVEST_EDIT', 'HARVEST_CONFIRM']
  const ponds = data.value?.pond ? [data.value.pond] : data.value?.ponds
  return ponds?.some(pond => allowed.some(action => pond.permissions?.includes(action)))
})
const tabs = computed(() => [
  { id: 'overview', name: 'Tổng quan' },
  ...(props.pondId ? [] : [{ id: 'ponds', name: 'Ao nuôi' }]),
  { id: 'seasons', name: 'Vụ nuôi' },
  { id: 'logs', name: 'Nhật ký' },
  ...(data.value?.management ? [{ id: 'staff', name: props.pondId ? 'Nhân viên phụ trách' : 'Nhân viên' }] : []),
  ...(harvestPermitted.value ? [{ id: 'harvest', name: 'Thu hoạch' }] : []),
])
const selected = computed(() => tabs.value.find(tab => tab.id === route.query.view)?.id ?? 'overview')
const activeSeasons = computed(() => data.value?.batches.filter(item => ['GROWING', 'READY_FOR_HARVEST'].includes(item.status)) ?? [])
const currentBatch = computed(() => props.pondId ? data.value?.batches.find(item => ['PREPARING', 'GROWING', 'READY_FOR_HARVEST'].includes(item.status)) : undefined)
const pondStatuses: Record<string, string> = { ACTIVE: 'Hoạt động', INACTIVE: 'Ngừng hoạt động', MAINTENANCE: 'Bảo trì' }
const back = computed(() => props.pondId
  ? { name: 'ponds', params: { farmId: props.farmId } }
  : { name: employee.value ? 'farm-ponds' : 'farms' })
const pondWork = computed(() => {
  const pond = data.value?.pond
  if (!farmer.value || !pond) return null
  const params = { farmId: props.farmId, pondId: pond.id }
  const batch = activeSeasons.value.length === 1 ? activeSeasons.value[0] : undefined
  if (!batch) return { label: 'Mở vụ nuôi', icon: 'calendar_month', to: { name: 'pond-batches', params } }
  const create = pond.permissions?.includes('LOG_CREATE')
  return {
    label: create ? 'Ghi nhật ký' : 'Xem nhật ký',
    icon: create ? 'edit_note' : 'visibility',
    to: { name: 'farming-logs', params: { ...params, batchId: batch.id }, query: create ? { create: 'log' } : undefined },
  }
})
const assignments = computed(() => ({
  name: 'org-staff', params: { orgId: data.value?.farm.organization_id ?? '' },
  query: { farm: props.farmId, pond: props.pondId },
}))

function batchLink(batch: BatchItem) {
  const pondId = props.pondId || batch.pond?.id
  if (!pondId) return null
  const params = { farmId: props.farmId, pondId }
  if (selected.value === 'logs') return { name: 'farming-logs', params: { ...params, batchId: batch.id } }
  return { name: 'pond-batches', params, query: selected.value === 'harvest' ? { harvest: batch.id } : {} }
}
</script>

<template>
  <main class="page-container org-page" :class="{ 'farmer-scope-detail': farmer }">
    <RouterLink :to="back">← {{ pondId ? 'Danh sách ao' : employee ? 'Ao được giao' : 'Cơ sở nuôi' }}</RouterLink>
    <PageHeader :title="data?.pond?.pond_name || data?.farm.farm_name || (pondId ? 'Chi tiết ao' : 'Chi tiết cơ sở')"
      :context="data?.pond ? data.farm.farm_name : organizations.current?.organizationName">
      <template #actions>
        <VaButton v-if="data?.management" :to="assignments" preset="secondary" icon="person_add">Quản lý nhân viên</VaButton>
        <VaButton v-if="data && !pondId" :to="{ name: 'ponds', params: { farmId } }" icon="water">Danh sách ao</VaButton>
        <VaButton v-else-if="pondWork" :to="pondWork.to" :icon="pondWork.icon">{{ pondWork.label }}</VaButton>
      </template>
    </PageHeader>
    <LoadingState v-if="loading" />
    <VaAlert v-else-if="error" color="danger" role="alert">
      {{ error }} <VaButton preset="secondary" size="small" @click="load">Thử lại</VaButton>
    </VaAlert>
    <template v-else-if="data">
      <div v-if="farmer" class="scope-summary" aria-label="Tóm tắt phạm vi">
        <div><VaIcon :name="data.pond ? 'water' : 'domain'" aria-hidden="true" /><span>Phạm vi</span><strong>{{ data.pond ? data.pond.pond_code : data.farm.farm_name }}</strong></div>
        <div><VaIcon name="waves" aria-hidden="true" /><span>{{ data.pond ? 'Trạng thái ao' : 'Ao nuôi' }}</span><strong>{{ data.pond ? pondStatuses[data.pond.status] : data.ponds.length }}</strong></div>
        <div><VaIcon name="calendar_month" aria-hidden="true" /><span>{{ pondId ? 'Vụ đang nuôi' : 'Vụ đang nuôi gần đây' }}</span><strong>{{ activeSeasons.length }}</strong><small v-if="!pondId">Trong tối đa 12 vụ gần nhất</small></div>
      </div>
      <section v-if="farmer && data.pond && currentBatch" class="current-batch" aria-labelledby="current-batch-title">
        <div class="current-batch-heading"><VaIcon name="water" aria-hidden="true" /><div><span>Vụ nuôi hiện tại</span><h2 id="current-batch-title">{{ currentBatch.batch_code }}</h2></div><strong class="current-batch-status" :data-status="currentBatch.status">{{ STATUS_LABELS[currentBatch.status] }}</strong></div>
        <div class="current-batch-facts">
          <div><span>{{ currentBatch.status === 'PREPARING' ? 'Dự kiến thả giống' : 'Ngày thả giống' }}</span><strong>{{ formatVietnamDate(currentBatch.stocking_date) }}</strong></div>
          <div><span>Dự kiến thu hoạch</span><strong>{{ currentBatch.expected_harvest_date ? formatVietnamDate(currentBatch.expected_harvest_date) : 'Chưa cập nhật' }}</strong></div>
          <RouterLink :to="{ name: 'pond-batches', params: { farmId, pondId } }">Mở vụ nuôi →</RouterLink>
        </div>
      </section>
      <section v-if="farmer && data.pond && currentBatch" class="batch-stage" aria-label="Trạng thái vụ nuôi">
        <h2>Giai đoạn vụ nuôi</h2>
        <ol>
          <li v-for="status in (['PREPARING', 'GROWING', 'READY_FOR_HARVEST'] as const)" :key="status" :aria-current="currentBatch.status === status ? 'step' : undefined">
            <span class="stage-dot" aria-hidden="true" />{{ STATUS_LABELS[status] }}
          </li>
        </ol>
      </section>
      <nav class="workspace-nav" aria-label="Chi tiết hồ sơ">
        <RouterLink v-for="tab in tabs" :key="tab.id" :to="{ query: { ...(farmer ? route.query : {}), view: tab.id === 'overview' ? undefined : tab.id } }"
          custom v-slot="{ href, navigate }">
          <a :href="href" :aria-current="selected === tab.id ? 'page' : undefined" @click="navigate">{{ tab.name }}</a>
        </RouterLink>
      </nav>
      <section v-if="selected === 'overview'" class="org-panel org-stack">
        <h2>Thông tin {{ pondId ? 'ao' : 'cơ sở' }}</h2>
        <dl>
          <template v-if="data.pond">
            <dt>Mã ao</dt><dd>{{ data.pond.pond_code }}</dd>
            <dt>Trạng thái</dt><dd>{{ pondStatuses[data.pond.status] }}</dd>
            <dt>Diện tích</dt><dd>{{ data.pond.area == null ? '—' : data.pond.area + ' ha' }}</dd>
            <dt>Độ sâu</dt><dd>{{ data.pond.depth == null ? '—' : data.pond.depth + ' m' }}</dd>
            <dt>Loại nước</dt><dd>{{ data.pond.water_type || '—' }}</dd>
          </template>
          <template v-else>
            <dt>Địa chỉ</dt><dd>{{ data.farm.address || '—' }}</dd>
            <dt>Trạng thái</dt><dd>{{ data.farm.status ? 'Hoạt động' : 'Tạm ngưng' }}</dd>
            <dt>Diện tích</dt><dd>{{ data.farm.area == null ? '—' : data.farm.area + ' ha' }}</dd>
            <dt>Chứng nhận</dt><dd>{{ data.farm.certification || '—' }}</dd>
            <dt>Ao nuôi</dt><dd>{{ data.ponds.length }}</dd>
          </template>
          <dt>{{ pondId ? 'Vụ đang nuôi' : 'Vụ đang nuôi gần đây' }}</dt><dd>{{ activeSeasons.length }}</dd>
          <template v-if="data.management">
            <dt>Nhân viên phụ trách</dt><dd>{{ data.staff.length }}</dd>
          </template>
        </dl>
      </section>
      <section v-else-if="selected === 'ponds'" class="org-panel org-stack">
        <h2>Ao nuôi</h2>
        <EmptyState v-if="!data.ponds.length" title="Chưa có ao nuôi" />
        <ul v-else class="org-list org-records">
          <li v-for="pond in data.ponds" :key="pond.id" class="org-row">
            <div><strong>{{ pond.pond_name }}</strong><p class="org-muted">{{ pond.pond_code }} · {{ pondStatuses[pond.status] }}</p></div>
            <RouterLink :to="{ name: 'pond-detail', params: { farmId, pondId: pond.id } }">Chi tiết</RouterLink>
          </li>
        </ul>
      </section>
      <section v-else-if="selected === 'staff'" class="org-panel org-stack">
        <h2>Nhân viên đang làm việc</h2>
        <EmptyState v-if="!data.staff.length" title="Chưa có nhân viên trong phạm vi này" />
        <ul v-else class="org-list org-records">
          <li v-for="item in data.staff" :key="item.id" class="org-row">
            <div>
              <strong>{{ item.fullName }}</strong>
              <p v-if="pondId" class="org-muted">
                {{ item.grants.find(grant => grant.pondId === pondId)?.actions.map(action => permissionLabels[action]).join(', ') }}
              </p>
              <p v-else class="org-muted">{{ item.grants.length }} ao được giao</p>
            </div>
            <RouterLink :to="{ ...assignments, name: 'org-staff-detail', params: { ...assignments.params, memberId: item.id } }">
              Quyền theo ao
            </RouterLink>
          </li>
        </ul>
      </section>
      <section v-else class="org-panel org-stack">
        <h2>{{ selected === 'seasons' ? 'Vụ nuôi' : selected === 'logs' ? 'Nhật ký theo vụ' : 'Thu hoạch theo vụ' }}</h2>
        <p v-if="!pondId && (farmer || data.batches.length)" class="org-muted">Tối đa 12 vụ gần nhất tại cơ sở.</p>
        <EmptyState v-if="!data.batches.length" title="Chưa có vụ nuôi" />
        <ul v-if="data.batches.length" class="org-list org-records">
          <li v-for="batch in data.batches" :key="batch.id" class="org-row">
            <div>
              <strong>{{ batch.batch_code }}</strong>
              <p class="org-muted">{{ [batch.pond?.pond_name, STATUS_LABELS[batch.status]].filter(Boolean).join(' · ') }}</p>
            </div>
            <RouterLink v-if="batchLink(batch)" :to="batchLink(batch)!">{{ selected === 'logs' ? 'Mở nhật ký' : selected === 'harvest' ? 'Mở thu hoạch' : 'Mở vụ nuôi' }}</RouterLink>
          </li>
        </ul>
      </section>
    </template>
  </main>
</template>

<style scoped>
.farmer-scope-detail { overflow-wrap: anywhere; }
.scope-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
.scope-summary > div { display: grid; grid-template-columns: 44px minmax(0, 1fr); align-content: center; gap: 4px 12px; min-width: 0; min-height: 100px; padding: 16px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); box-shadow: var(--app-shadow); }
.scope-summary .va-icon { grid-row: 1 / span 3; display: grid; place-items: center; width: 44px; min-width: 44px; height: 44px; min-height: 44px; border-radius: 12px; background: var(--app-primary-soft); color: var(--app-primary-dark); }
.scope-summary span, .scope-summary small { color: var(--app-muted); font-size: .82rem; }
.scope-summary strong { color: var(--app-ink); font-size: 1.1rem; }
.current-batch { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 16px 24px; margin-bottom: 16px; padding: 18px 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); box-shadow: var(--app-shadow); }
.current-batch-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; min-width: 0; }
.current-batch-heading > div { min-width: 0; }
.current-batch-heading > .va-icon { display: grid; place-items: center; flex: 0 0 44px; height: 44px; border-radius: 12px; color: var(--app-primary-dark); background: var(--app-primary-soft); }
.current-batch-heading h2 { margin: 3px 0 0; font-size: 1rem; overflow-wrap: anywhere; }
.current-batch :is(span, .current-batch-facts > div) { color: var(--app-muted); font-size: .8rem; }
.current-batch-status { padding: 6px 10px; border-radius: var(--app-pill-radius); background: var(--app-success-soft); color: var(--app-success); font-size: .8rem; white-space: nowrap; }
.current-batch-status[data-status="PREPARING"] { color: var(--app-warning); background: var(--app-warning-soft); }
.current-batch-status[data-status="READY_FOR_HARVEST"] { color: var(--app-info); background: var(--app-info-soft); }
.current-batch-facts { display: flex; align-items: center; flex-wrap: wrap; gap: 12px 24px; }
.current-batch-facts > div { display: grid; gap: 4px; }
.current-batch-facts strong { color: var(--app-ink); font-size: .875rem; white-space: nowrap; }
.current-batch-facts a { color: var(--app-primary-dark); font-weight: 600; }
.batch-stage { display: flex; align-items: center; gap: 24px; margin-bottom: 16px; padding: 18px 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); box-shadow: var(--app-shadow); }
.batch-stage h2 { flex: 0 0 auto; margin: 0; font-size: 1rem; }
.batch-stage ol {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  list-style: none;
}
.batch-stage li {
  position: relative;
  display: grid;
  justify-items: center;
  align-content: start;
  gap: 8px;
  color: var(--app-muted);
  font-size: .85rem;
  text-align: center;
}
.batch-stage li + li::before {
  content: '';
  position: absolute;
  inset: 5px calc(50% + 6px) auto calc(-50% + 6px);
  border-top: 2px solid var(--app-control-line);
}
.batch-stage li[aria-current] { color: var(--app-primary-dark); font-weight: 700; }
.stage-dot { width: 12px; height: 12px; box-sizing: border-box; border: 2px solid var(--app-control-line); border-radius: 50%; }
.batch-stage li[aria-current] .stage-dot { border-color: var(--app-primary); background: var(--app-primary); }
@media (max-width: 767px) {
  .batch-stage { align-items: stretch; flex-direction: column; gap: 16px; padding: 16px; }
}
.farmer-scope-detail .workspace-nav { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 16px; padding: 6px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.farmer-scope-detail .workspace-nav a { min-height: 44px; display: inline-flex; align-items: center; padding: 8px 12px; border-radius: 8px; }
.farmer-scope-detail .workspace-nav a[aria-current="page"] { color: #fff; background: var(--app-primary-dark); font-weight: 700; }
.farmer-scope-detail .org-panel { border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); padding: 20px; box-shadow: var(--app-shadow); }
.farmer-scope-detail .org-panel > dl { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(0, 2fr); gap: 12px; margin: 0; }
.farmer-scope-detail .org-panel dt { color: var(--app-muted); }.farmer-scope-detail .org-panel dd { margin: 0; font-weight: 600; }
@media (max-width: 600px) { .scope-summary { grid-template-columns: 1fr; gap: 8px; }.scope-summary > div { min-height: 76px; padding: 12px; }.farmer-scope-detail .org-panel { padding: 16px; } }
</style>
