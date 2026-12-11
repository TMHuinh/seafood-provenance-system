<script setup lang="ts">
import { vietnamDay } from '../../utils/vietnam-date'
import { computed, ref } from 'vue'
import { VaAlert, VaButton, VaIcon } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import { recordingStatuses } from '../batches/batch-lifecycle'
import OwnerDashboard from './OwnerDashboard.vue'
import EmployeeDashboard from './EmployeeDashboard.vue'
import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { FARMING_LOG_TYPE_LABELS, SPECIES_LABELS, STATUS_LABELS, type BatchItem, type BatchListResponse, type FarmingLogListResponse, type HarvestLot } from '../../types'
import type { ProductionResponse } from '../../types/lots'
import { date, quantity } from '../lots/lot-utils'
import { organizationQuery } from './access'
import { organizationsPath, type StaffDirectory } from './model'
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
const today = vietnamDay()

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
  // ponytail: Activity covers the same eight recent batches as the dashboard. A full timeline needs a paginated feed.
  const detailed = await Promise.all(summary.items.map(async batch => {
    const pond = ponds.value.find(item => item.pondId === batch.pond?.id)
    if (!pond) return { batch, logs: [], harvests: [], ownLogs: [] }
    const farmingLogs = api.get<FarmingLogListResponse>(`/farming-logs/batch/${batch.id}`)
    const harvestLots = owner.value
      ? api.get<{ items: HarvestLot[] }>(`/farms/${pond.farmId}/ponds/${pond.pondId}/batches/${batch.id}/harvests`)
      : Promise.resolve(null)
    const [logs, harvest] = await Promise.all([farmingLogs, harvestLots])
    return {
      batch, logs: logs.items, harvests: harvest?.items ?? [],
      ownLogs: employee.value ? logs.items.filter(log => log.created_by === auth.user?.id) : [],
    }
  }))
  return { summary, detailed, report: reportResult, staff: staffResult?.staff ?? [], activations: staffResult?.activations ?? [] }
})

const activeStaff = computed(() => (data.value?.staff ?? []).filter(item =>
  item.active && (!farmId.value || item.farmId === farmId.value)))
const pendingActivations = computed(() => (data.value?.activations ?? []).filter(item =>
  !farmId.value || item.farmId === farmId.value).length)
const canRecord = computed(() => ponds.value.some(pond => pond.actions.includes('LOG_CREATE')))
const readyBatches = computed(() => data.value?.summary.summary.byStatus?.READY_FOR_HARVEST ?? 0)
const activeBatches = computed(() => (data.value?.summary.summary.byStatus?.GROWING ?? 0) + readyBatches.value)
const todaysLogs = computed(() => (data.value?.detailed ?? []).flatMap(item => item.ownLogs.filter(log => vietnamDay(log.log_date) === today && log.lifecycle_status !== 'REVOKED')))
const activity = computed(() => (data.value?.detailed ?? []).flatMap(({ batch, logs, harvests }) => {
  const pond = batch.pond
  if (!pond?.farm_id) return []
  const params = { farmId: pond.farm_id, pondId: pond.id }
  return [
    ...logs.filter(log => log.lifecycle_status === 'CONFIRMED').map(log => ({
      id: `log-${log.id}`, icon: 'description', timestamp: log.confirmed_at ?? log.updated_at,
      title: `Xác nhận nhật ký · ${pond.pond_name}`, detail: batch.batch_code,
      destination: { name: 'farming-logs', params: { ...params, batchId: batch.id }, query: { logId: log.id } },
    })),
    ...harvests.map(lot => ({
      id: `lot-${lot.id}`, icon: 'agriculture', timestamp: lot.created_at,
      title: `Thu hoạch · ${pond.pond_name}`, detail: `${quantity(lot.quantity)} kg · ${batch.batch_code}`,
      destination: { name: 'pond-batches', params, query: { harvest: batch.id, view: 'lots' } },
    })),
  ]
}).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 3))
const yieldRows = computed(() => data.value?.report?.byMonth.slice(-6) ?? [])
const farmYield = computed(() => data.value?.report?.byFarm ?? [])
const pondRecords = computed(() => ponds.value.map(pond => ({
  id: pond.pondId, title: pond.name, detail: pond.code,
  destination: { name: 'pond-detail', params: { farmId: pond.farmId, pondId: pond.pondId } },
})))
const directAssignments = computed(() => new Set(activeStaff.value.flatMap(item => item.grants.map(grant => grant.pondId))))
const unassigned = computed(() => ponds.value.filter(pond => !directAssignments.value.has(pond.pondId)).length)
const ownDrafts = computed(() => (data.value?.detailed ?? []).flatMap(({ batch, ownLogs }) =>
  ownLogs.filter(log => log.lifecycle_status === 'DRAFT').flatMap(log => {
    const destination = logLink(batch, { logId: log.id })
    return destination ? [{
      id: log.id, title: FARMING_LOG_TYPE_LABELS[log.log_type],
      detail: `${batch.batch_code} · ${date(log.log_date, true)}`, destination,
    }] : []
  })))
const recentBatches = computed(() => (data.value?.summary.items ?? []).flatMap(batch => {
  const create = canLog(batch)
  const destination = logLink(batch, create ? { create: 'log' } : undefined)
  return destination ? [{
    id: batch.id, title: `${batch.batch_code} · ${SPECIES_LABELS[batch.species]}`,
    detail: [batch.pond?.pond_name, STATUS_LABELS[batch.status]].filter(Boolean).join(' · '),
    destination, action: create ? 'Ghi nhật ký' : 'Xem nhật ký',
  }] : []
}))
const recordDestination = computed(() => {
  const items = data.value?.summary.items ?? []
  const candidates = items.filter(canLog)
  const batch = candidates.length === 1 && (data.value?.summary.totalPages ?? 0) <= 1 ? candidates[0] : undefined
  return (batch ? logLink(batch, { create: 'log' }) : null) ?? { name: 'farm-logs' }
})

function logLink(batch: BatchItem, query?: { create?: string; logId?: string }) {
  const pond = batch.pond
  if (!pond?.farm_id) return null
  return { name: 'farming-logs', params: { farmId: pond.farm_id, pondId: pond.id, batchId: batch.id }, query }
}
function canLog(batch: BatchItem) {
  return recordingStatuses.has(batch.status) && ponds.value.some(pond => pond.pondId === batch.pond?.id && (owner.value || pond.actions.includes('LOG_CREATE')))
}
</script>

<template>
  <main class="page-container farming-dashboard farmer-v2-page farmer-overview">
    <FarmerHero overview :title="`Xin chào,\n${auth.fullName}`"
      :context="owner ? undefined : facilities[0]?.name"
      :description="owner ? 'Theo dõi hoạt động nuôi trồng, sản lượng và tiến độ vụ nuôi tại các cơ sở của bạn.' : 'Theo dõi ao được giao và công việc của bạn.'">
      <template #actions>
        <RouterLink v-if="employee && canRecord" class="overview-hero-link" :to="recordDestination">
          <VaIcon name="edit_note" aria-hidden="true" />Ghi nhật ký<VaIcon name="chevron_right" aria-hidden="true" />
        </RouterLink>
        <template v-else-if="owner">
          <RouterLink class="overview-hero-link" :to="{ name: 'farms' }">
            <VaIcon name="domain" aria-hidden="true" />Quản lý cơ sở<VaIcon name="chevron_right" aria-hidden="true" />
          </RouterLink>
          <RouterLink class="overview-hero-link overview-hero-link--secondary" :to="{ name: 'farm-batches', query: { farmId: farmId || undefined } }">
            <VaIcon name="layers" aria-hidden="true" />Xem vụ nuôi<VaIcon name="chevron_right" aria-hidden="true" />
          </RouterLink>
        </template>
      </template>
    </FarmerHero>

    <EmptyState v-if="!member" title="Chưa có đơn vị nuôi trồng"
      description="Mở liên kết trong email xác nhận khi bạn có nơi làm việc mới.">
      <VaButton preset="secondary" :to="{ name: 'personal-profile' }">Xem hồ sơ cá nhân</VaButton>
    </EmptyState>
    <EmptyState v-else-if="!organizations.abilities.production" title="Chưa được giao ao"
      :description="facilities[0] ? 'Cơ sở làm việc · ' + facilities[0].name : undefined">
      <VaButton preset="secondary" :to="{ name: 'organizations' }">Thông tin đơn vị</VaButton>
    </EmptyState>
    <template v-else>
      <LoadingState v-if="loading" />
      <VaAlert v-else-if="error" color="danger" role="alert">
        {{ error }} <VaButton preset="secondary" size="small" @click="load">Thử lại</VaButton>
        <VaButton v-if="owner && farmId" preset="secondary" size="small" @click="farmId = ''">Tất cả cơ sở</VaButton>
      </VaAlert>
      <template v-else-if="data">
        <OwnerDashboard v-if="owner" :activity="activity" :has-batches="!!data.summary.summary.total" :yield-rows="yieldRows" :farm-yield="farmYield"
          :farm-count="farmId ? 1 : facilities.length" :pond-count="ponds.length" :active-batches="activeBatches"
          :ready-batches="readyBatches" :staff-count="activeStaff.length" :pending-activations="pendingActivations" :unassigned="unassigned"
          :organization-id="organizations.activeId" :farm-id="farmId">
          <template #scope>
            <label v-if="facilities.length > 1" class="org-select dashboard-filter">
              Phạm vi cơ sở
              <select v-model="farmId">
                <option value="">Tất cả cơ sở</option>
                <option v-for="farm in facilities" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
              </select>
            </label>
          </template>
        </OwnerDashboard>
        <template v-else>
          <FarmerMetrics :metrics="[
            { label: 'Cơ sở nuôi', value: facilities.length, icon: 'domain' },
            { label: 'Ao được giao', value: ponds.length, icon: 'waves', tone: 'blue' },
            { label: 'Vụ đang hoạt động', value: activeBatches, icon: 'calendar_month', tone: 'green' },
            { label: 'Sẵn sàng thu hoạch', value: readyBatches, icon: 'task_alt', tone: 'amber' },
          ]" aria-label="Tóm tắt sản xuất" />
          <EmployeeDashboard :ponds="pondRecords" :batches="recentBatches" :drafts="ownDrafts"
            :today-count="todaysLogs.length" />
        </template>
      </template>
    </template>
  </main>
</template>

<style src="./overview.css"></style>
