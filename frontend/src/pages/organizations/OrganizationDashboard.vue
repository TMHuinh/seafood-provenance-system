<script setup lang="ts">
import { computed, ref } from 'vue'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import PageHeader from '../../components/PageHeader.vue'
import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { SPECIES_LABELS, STATUS_LABELS, type BatchItem, type BatchListResponse, type FarmingLogListResponse, type HarvestDraft } from '../../types'
import type { ProductionResponse } from '../../types/lots'
import { quantity } from '../lots/lot-utils'
import { organizationQuery } from './access'
import { date, organizationsPath, roleLabels, type StaffDirectory } from './model'
import { useOrganizationData } from './useOrganizationData'
import './organizations.css'
import './workspace.css'

const organizations = useOrganizationsStore()
const auth = useAuthStore()
const member = computed(() => organizations.current)
const owner = computed(() => member.value?.role === 'OWNER')
const employee = computed(() => member.value?.role === 'EMPLOYEE')
const farmId = ref('')
const facilities = computed(() => member.value?.farms ?? [])
const ponds = computed(() => (member.value?.ponds ?? []).filter(item => !farmId.value || item.farmId === farmId.value))
const localDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' })
const today = localDay.format(new Date())

function batchPath(query: URLSearchParams) {
  if (farmId.value) query.set('farmId', farmId.value)
  return organizationQuery('/batches?' + query, organizations.activeId)
}

const { data, loading, error, load } = useOrganizationData(() => [organizations.activeId, farmId.value], async () => {
  if (!member.value || !organizations.abilities.production) return null
  const path = organizationsPath(organizations.activeId)
  const production = api.get<BatchListResponse>(batchPath(new URLSearchParams({ pageSize: '8' })))
  const staff = organizations.abilities.staff
    ? api.get<StaffDirectory>(path + '/staff')
    : Promise.resolve(null)
  const reportQuery = new URLSearchParams()
  if (farmId.value) reportQuery.set('farmId', farmId.value)
  const report = organizations.abilities.facilities
    ? api.get<ProductionResponse>(organizationQuery('/lots/production?' + reportQuery, organizations.activeId))
    : Promise.resolve(null)
  const [summary, staffResult, reportResult] = await Promise.all([production, staff, report])
  const detailed = await Promise.all(summary.items.map(async batch => {
    const pond = ponds.value.find(item => item.pondId === batch.pond?.id)
    if (!pond) return { batch, logs: [], harvests: [], canConfirm: false, ownLogs: [] }
    const canConfirm = owner.value || pond.actions.includes('LOG_CONFIRM')
    const farmingLogs = employee.value || canConfirm
      ? api.get<FarmingLogListResponse>(`/farming-logs/batch/${batch.id}`)
      : Promise.resolve(null)
    const harvestDrafts = (owner.value || pond.actions.includes('HARVEST_CONFIRM'))
      ? api.get<{ drafts?: HarvestDraft[] }>(`/farms/${pond.farmId}/ponds/${pond.pondId}/batches/${batch.id}/harvests`)
      : Promise.resolve(null)
    const [logs, harvest] = await Promise.all([farmingLogs, harvestDrafts])
    return {
      batch, canConfirm, logs: logs?.items ?? [], harvests: harvest?.drafts ?? [],
      ownLogs: (logs?.items ?? []).filter(log => log.created_by === auth.user?.id),
    }
  }))
  return { summary, detailed, report: reportResult, staff: staffResult?.staff ?? [], activations: staffResult?.activations ?? [] }
})

const activeStaff = computed(() => (data.value?.staff ?? []).filter(item =>
  item.active && (!farmId.value || item.farmId === farmId.value)))
const pendingActivations = computed(() => (data.value?.activations ?? []).filter(item =>
  !farmId.value || item.farmId === farmId.value).length)
const canRecord = computed(() => ponds.value.some(pond => pond.actions.includes('LOG_CREATE')))
const activeBatches = computed(() => (data.value?.summary.summary.byStatus?.GROWING ?? 0)
  + (data.value?.summary.summary.byStatus?.READY_FOR_HARVEST ?? 0))
const ownDrafts = computed(() => (data.value?.detailed ?? []).flatMap(item => item.ownLogs.filter(log => log.lifecycle_status === 'DRAFT')))
const todaysLogs = computed(() => (data.value?.detailed ?? []).flatMap(item => item.ownLogs.filter(log => localDay.format(new Date(log.log_date)) === today && log.lifecycle_status !== 'REVOKED')))
const tasks = computed(() => (data.value?.detailed ?? []).flatMap(item => {
  const logs = item.canConfirm ? item.logs.filter(log => log.lifecycle_status === 'DRAFT') : []
  return [
    ...logs.map(log => ({ id: log.id, title: 'Nhật ký chờ xác nhận', destination: logLink(item.batch), detail: item.batch.batch_code })),
    ...item.harvests.map(draft => ({ id: draft.id, title: 'Thu hoạch chờ xác nhận', destination: harvestLink(item.batch), detail: item.batch.batch_code })),
  ]
}).filter(item => item.destination))
const yieldRows = computed(() => data.value?.report?.byMonth.slice(-6) ?? [])
const maxYield = computed(() => Math.max(1, ...yieldRows.value.map(row => row.quantity)))
const directAssignments = computed(() => new Set(activeStaff.value.flatMap(item => item.grants.map(grant => grant.pondId))))
const unassigned = computed(() => ponds.value.filter(pond => !directAssignments.value.has(pond.pondId)).length)

function logLink(batch: BatchItem, create = false) {
  const pond = batch.pond
  if (!pond?.farm_id) return null
  return {
    name: 'farming-logs', params: { farmId: pond.farm_id, pondId: pond.id, batchId: batch.id },
    query: create ? { create: 'log' } : {},
  }
}
function harvestLink(batch: BatchItem) {
  const pond = batch.pond
  if (!pond?.farm_id) return null
  return { name: 'pond-batches', params: { farmId: pond.farm_id, pondId: pond.id }, query: { harvest: batch.id } }
}
function canLog(batch: BatchItem) {
  return ponds.value.some(pond => pond.pondId === batch.pond?.id && (owner.value || pond.actions.includes('LOG_CREATE')))
}
</script>

<template>
  <main class="page-container org-page">
    <PageHeader title="Tổng quan nuôi trồng" :context="member?.organizationName"
      :description="member ? roleLabels[member.role] : undefined">
      <template #actions>
        <VaButton v-if="member && employee && canRecord" icon="add" :to="{ name: 'farm-logs' }">Ghi nhật ký</VaButton>
        <VaButton v-else-if="owner" icon="domain" :to="{ name: 'farms' }">Mở cơ sở nuôi</VaButton>
      </template>
    </PageHeader>
    <EmptyState v-if="!member" title="Chưa có đơn vị nuôi trồng"
      description="Khi có nơi làm việc mới, bạn có thể mở liên kết xác nhận được gửi đến email của mình.">
      <VaButton preset="secondary" :to="{ name: 'personal-profile' }">Xem hồ sơ cá nhân</VaButton>
    </EmptyState>
    <EmptyState v-else-if="!organizations.abilities.production" title="Chưa được giao ao"
      :description="facilities[0] ? 'Cơ sở làm việc · ' + facilities[0].name : undefined">
      <VaButton preset="secondary" :to="{ name: 'organizations' }">Thông tin đơn vị</VaButton>
    </EmptyState>
    <template v-else>
      <div v-if="facilities.length > 1" class="dashboard-filter">
        <label class="org-select">Lọc theo cơ sở
          <select v-model="farmId">
            <option value="">Tất cả cơ sở trong phạm vi</option>
            <option v-for="farm in facilities" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
          </select>
        </label>
      </div>
      <LoadingState v-if="loading" />
      <VaAlert v-else-if="error" color="danger" role="alert">
        {{ error }} <VaButton preset="secondary" size="small" @click="load">Thử lại</VaButton>
      </VaAlert>
      <template v-else-if="data">
        <dl class="workspace-stats dashboard-counts">
          <div v-if="!employee" class="workspace-stat"><dt>Cơ sở nuôi</dt><dd class="workspace-stat-value">{{ farmId ? 1 : facilities.length }}</dd></div>
          <div class="workspace-stat"><dt>{{ employee ? 'Ao được phân công' : 'Ao nuôi' }}</dt><dd class="workspace-stat-value">{{ ponds.length }}</dd></div>
          <div class="workspace-stat"><dt>Vụ đang nuôi</dt><dd class="workspace-stat-value">{{ activeBatches }}</dd></div>
          <div v-if="!employee" class="workspace-stat"><dt>Nhân viên hoạt động</dt><dd class="workspace-stat-value">{{ activeStaff.length }}</dd></div>
          <div v-if="employee" class="workspace-stat"><dt>Nhật ký hôm nay</dt><dd class="workspace-stat-value">{{ todaysLogs.length }}</dd></div>
          <div v-if="employee" class="workspace-stat"><dt>Nhật ký nháp</dt><dd class="workspace-stat-value">{{ ownDrafts.length }}</dd></div>
        </dl>
        <p v-if="employee && data.summary.totalPages > 1" class="org-muted">Số liệu nhật ký dựa trên {{ data.summary.items.length }} vụ gần nhất.</p>
        <div class="workspace-columns">
          <section class="org-panel org-stack">
            <div class="org-row">
              <h2>{{ employee ? 'Ao được giao' : 'Ao nuôi' }}</h2>
              <RouterLink v-if="ponds.length" :to="{ name: 'farm-ponds' }">Xem tất cả</RouterLink>
            </div>
            <p v-if="employee && facilities[0]" class="org-muted">Cơ sở làm việc · {{ facilities[0].name }}</p>
            <p v-if="!ponds.length" class="org-muted">Chưa có ao trong phạm vi này.</p>
            <ul v-else class="org-list org-records">
              <li v-for="pond in ponds.slice(0, 5)" :key="pond.pondId" class="org-row">
                <div><strong>{{ pond.name }}</strong><p class="org-muted">{{ pond.code }}</p></div>
                <RouterLink :to="{ name: 'pond-detail', params: { farmId: pond.farmId, pondId: pond.pondId } }">Chi tiết</RouterLink>
              </li>
            </ul>
            <p v-if="owner && ponds.length" class="org-muted">{{ unassigned }} ao chưa phân công nhân viên</p>
          </section>
          <section v-if="tasks.length || !employee" class="org-panel org-stack">
            <h2>Cần xác nhận</h2>
            <p v-if="!tasks.length" class="org-muted">Không có hồ sơ chờ xác nhận trong các vụ gần nhất.</p>
            <ul v-else class="org-list org-records">
              <li v-for="task in tasks.slice(0, 8)" :key="task.id" class="org-row">
                <div><strong>{{ task.title }}</strong><p class="org-muted">{{ task.detail }}</p></div>
                <RouterLink v-if="task.destination" :to="task.destination">Mở hồ sơ</RouterLink>
              </li>
            </ul>
          </section>
        </div>
        <div v-if="yieldRows.length || owner" class="workspace-columns dashboard-recent">
          <section v-if="yieldRows.length" class="org-panel org-stack">
            <div class="org-row">
              <h2>Sản lượng theo tháng</h2>
              <RouterLink :to="{ name: 'production', query: { farmId: farmId || undefined } }">Xem báo cáo</RouterLink>
            </div>
            <ul class="org-list">
              <li v-for="row in yieldRows" :key="row.month" class="dashboard-meter">
                <label :for="'production-' + row.month">{{ row.month.slice(5) }}/{{ row.month.slice(0, 4) }}</label>
                <meter :id="'production-' + row.month" :value="row.quantity" :max="maxYield">{{ row.quantity }}</meter>
                <strong>{{ quantity(row.quantity) }} kg</strong>
              </li>
            </ul>
            <template v-if="data.report && data.report.byFarm.length > 1">
              <h3>Sản lượng theo cơ sở</h3>
              <ul class="org-list org-records">
                <li v-for="farm in data.report.byFarm" :key="farm.farmId" class="org-row">
                  <strong>{{ farm.farmName }}</strong><span>{{ quantity(farm.quantity) }} kg</span>
                </li>
              </ul>
            </template>
          </section>
          <section v-if="owner" class="org-panel org-stack">
            <h2>Nhân viên</h2>
            <p class="org-muted">{{ pendingActivations }} yêu cầu xác nhận nơi làm việc</p>
            <RouterLink :to="{ name: 'org-staff', params: { orgId: organizations.activeId } }">
              Quản lý nhân viên
            </RouterLink>
          </section>
        </div>
        <section class="org-panel org-stack dashboard-recent">
          <div class="org-row">
            <h2>{{ employee ? 'Vụ nuôi của tôi' : 'Vụ nuôi gần đây' }}</h2>
            <RouterLink :to="{ name: 'farm-batches' }">Mở vụ nuôi</RouterLink>
          </div>
          <p v-if="!data.summary.items.length" class="org-muted">Chưa có vụ nuôi trong phạm vi này.</p>
          <ul v-else class="org-list org-records">
            <li v-for="batch in data.summary.items" :key="batch.id" class="org-row">
              <div>
                <strong>{{ batch.batch_code }} · {{ SPECIES_LABELS[batch.species] }}</strong>
                <p class="org-muted">{{ batch.pond?.farm_name }} / {{ batch.pond?.pond_name }} · {{ STATUS_LABELS[batch.status] }}</p>
                <p class="org-muted">Ngày tạo {{ date(batch.created_at) }}</p>
              </div>
              <VaButton v-if="logLink(batch)" :to="logLink(batch, canLog(batch))!" preset="secondary">
                <VaIcon :name="canLog(batch) ? 'edit' : 'visibility'" aria-hidden="true" />
                {{ canLog(batch) ? 'Ghi nhật ký' : 'Xem nhật ký' }}
              </VaButton>
            </li>
          </ul>
        </section>
      </template>
    </template>
  </main>
</template>

<style scoped>
.dashboard-filter { max-width: 360px; margin-bottom: var(--app-space-4); }
.dashboard-counts { margin: 0 0 var(--app-space-4); }
.dashboard-counts dd { margin: 0; }
.dashboard-recent { margin-top: var(--app-space-4); }
.dashboard-meter { display: grid; grid-template-columns: minmax(112px, 1fr) 2fr auto; align-items: center; gap: .55rem; }
.dashboard-meter meter { width: 100%; }
</style>
