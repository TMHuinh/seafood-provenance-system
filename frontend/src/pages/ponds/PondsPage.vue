<script setup lang="ts">
import { useOrganizationsStore } from '../../stores/organizations.store'
import { draftDismiss } from '../../components/overlay-dismiss'
import { notify, useFeedbackDialog } from '../../components/feedback'
import LoadingState from '../../components/LoadingState.vue'
import DecimalField from '../../components/DecimalField.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import { computed, reactive, ref, watch, onUnmounted } from 'vue'
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import {
  VaButton, VaInnerLoading, VaModal, VaInput, VaSelect,
  VaAlert, VaCard, VaCardContent, VaBadge, VaIcon
} from 'vuestic-ui'
import { api } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import { usePondsStore } from '../../stores/ponds.store'
import { organizationQuery } from '../organizations/access'
import { useOrganizationData } from '../organizations/useOrganizationData'
import { SPECIES_LABELS, STATUS_LABELS, type BatchListResponse, type FarmResponse, type Pond, type PondInput, type PondStatus } from '../../types'

const route = useRoute()
const router = useRouter()
const organizations = useOrganizationsStore()
const store = usePondsStore()
const auth = useAuthStore()
const farmer = computed(() => auth.user?.role === 'FARMER')
const { items, loading, saving, error } = storeToRefs(store)
const { askConfirmation } = useFeedbackDialog()
const farmId = computed(() => String(route.params.farmId))
const farmName = ref('')
const canManageFarm = ref(false)
let contextVersion = 0

function chooseRecordAction(event: Event, action?: () => void) {
  const menu = (event.currentTarget as HTMLElement).closest('details')
  if (menu) { menu.open = false; menu.querySelector('summary')?.focus() }
  action?.()
}

const showForm = ref(false)
const editingId = ref<string | null>(null)
const formError = ref('')
const loadError = ref('')
const editingPond = computed(() => items.value.find((pond) => pond.id === editingId.value) ?? null)

const query = ref(''); const filterStatus = ref(''); const listPage = ref(1); const listPageSize = 9
const filteredItems = computed(() => items.value.filter((item) => (!filterStatus.value || item.status === filterStatus.value) && `${item.pond_code} ${item.pond_name ?? ''}`.toLocaleLowerCase('vi').includes(query.value.trim().toLocaleLowerCase('vi'))))
const { data: occupancy, loading: occupancyLoading, error: occupancyError, load: loadOccupancy } = useOrganizationData(
  () => [farmer.value, farmId.value, store.scope, loading.value, items.value.length, organizations.activeId],
  async () => {
    if (!farmer.value || loading.value || store.scope !== farmId.value) return
    if (!items.value.length) return new Map<string, BatchListResponse['items'][number]>()
    const farm = farmId.value
    const organization = organizations.activeId
    const lists = await Promise.all(['PREPARING', 'GROWING', 'READY_FOR_HARVEST'].map(async status => {
      const params = new URLSearchParams({ farmId: farm, status, pageSize: '100' })
      const path = () => organizationQuery('/batches?' + params, organization)
      const first = await api.get<BatchListResponse>(path())
      const rows = [...first.items]
      for (let page = 2; page <= first.totalPages; page++) {
        params.set('page', String(page))
        rows.push(...(await api.get<BatchListResponse>(path())).items)
      }
      return rows
    }))
    return new Map(lists.flat().flatMap(batch => batch.pond ? [[batch.pond.id, batch] as const] : []))
  },
)
const metrics = computed(() => {
  const batches = occupancy.value
  return [
    { label: 'Tổng số ao', value: items.value.length, icon: 'waves' },
    { label: 'Đang có vụ', value: batches ? items.value.filter(pond => batches.has(pond.id)).length : '—', icon: 'calendar_month', tone: 'blue' },
    { label: 'Ao trống hoạt động', value: batches ? items.value.filter(pond => pond.status === 'ACTIVE' && !batches.has(pond.id)).length : '—', icon: 'layers', tone: 'green' },
    { label: 'Ngừng hoặc bảo trì', value: items.value.filter(pond => pond.status !== 'ACTIVE').length, icon: 'pause_circle_outline', tone: 'amber' },
  ]
})
const visibleItems = computed(() => filteredItems.value.slice((listPage.value - 1) * listPageSize, listPage.value * listPageSize))
const visiblePonds = computed(() => visibleItems.value.map(pond => ({ pond, batch: occupancy.value?.get(pond.id) })))
watch([query, filterStatus], () => { listPage.value = 1 })
watch(() => filteredItems.value.length, (length) => { listPage.value = Math.min(listPage.value, Math.max(1, Math.ceil(length / listPageSize))) })

const form = reactive({
  pondName: '',
  area: '' as string | number,
  depth: '' as string | number,
  waterType: '',
  status: 'ACTIVE' as PondStatus
})

// Options cho VaSelect
const statuses: { value: PondStatus; label: string }[] = [
  { value: 'ACTIVE', label: 'Đang hoạt động' },
  { value: 'INACTIVE', label: 'Ngừng hoạt động' },
  { value: 'MAINTENANCE', label: 'Bảo trì' }
]
const waterTypes = ['Nước ngọt', 'Nước lợ', 'Nước mặn']

// UI Helpers
const statusLabels: Record<PondStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
  MAINTENANCE: 'Đang bảo trì'
}
const statusColors: Record<PondStatus, string> = {
  ACTIVE: 'success',
  INACTIVE: 'secondary',
  MAINTENANCE: 'warning'
}

function numberOrNull(value: string | number) {
  if (value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function reset() {
  editingId.value = null
  form.pondName = ''
  form.area = ''
  form.depth = ''
  form.waterType = ''
  form.status = 'ACTIVE'
  formError.value = ''
}

function openCreate() { if (saving.value || loading.value) return;
  reset()
  showForm.value = true
}

function openEdit(pond: Pond) {
  if (saving.value || loading.value) return
  editingId.value = pond.id
  form.pondName = pond.pond_name
  form.area = pond.area ?? ''
  form.depth = pond.depth ?? ''
  form.waterType = pond.water_type ?? ''
  form.status = pond.status
  showForm.value = true
}

const formDismiss = draftDismiss(() => form, () => saving.value, {
  opened: showForm,
  context: () => [{ label: 'Biểu mẫu', value: editingId.value ? 'Cập nhật ao nuôi' : 'Tạo ao nuôi mới' }],
}).dismiss
function close() {
  showForm.value = false
  reset()
}

async function submit() {
  if (saving.value || loading.value) return
  const version = contextVersion
  formError.value = ''

  if (!form.pondName.trim()) {
    formError.value = 'Vui lòng nhập tên ao'
    return
  }

  const payload: PondInput = {
    pondName: form.pondName.trim(),
    area: numberOrNull(form.area),
    depth: numberOrNull(form.depth),
    waterType: form.waterType.trim() || null,
    status: form.status
  }

  try {
    if (editingId.value) {
      await store.update(farmId.value, editingId.value, payload)
      if (version !== contextVersion) return
      notify('success', 'Đã cập nhật thông tin ao nuôi.')
    } else {
      await store.create(farmId.value, payload)
      if (version !== contextVersion) return
      notify('success', 'Đã tạo ao nuôi mới thành công.')
    }
    close()
    if (organizations.activeId) void organizations.load()
  } catch {
    if (version === contextVersion) notify('error', error.value || 'Không thể lưu ao nuôi.')
  }
}

async function remove(pond: Pond) {
  if (saving.value || loading.value) return
  const version = contextVersion
  await askConfirmation({
    title: 'Xóa ao nuôi?',
    message: 'Dữ liệu của ao sẽ không thể khôi phục sau khi xóa.',
    variant: 'danger',
    icon: 'delete_outline',
    context: [{ label: 'Ao nuôi', value: pond.pond_name }, { label: 'Mã ao', value: pond.pond_code, code: true }],
    confirmLabel: 'Xóa ao',
    async onConfirm() {
      if (version !== contextVersion || saving.value || loading.value) return
      try {
        await store.remove(farmId.value, pond.id)
        if (version !== contextVersion) return
        notify('success', { title: 'Đã xóa ao nuôi', description: `${pond.pond_name} đã được xóa khỏi danh sách.` })
        if (organizations.activeId) void organizations.load()
      } catch { if (version === contextVersion) notify('error', error.value || 'Không thể xóa ao nuôi.') }
    },
  })
}

async function loadContext() {
  const version = ++contextVersion; const id = farmId.value
  canManageFarm.value = false
showForm.value = false; reset(); farmName.value = ''; query.value = ''; filterStatus.value = ''
  loadError.value = ''
  await store.load(id)
  if (version !== contextVersion) return
  loadError.value = error.value
  try {
    const res = await api.get<FarmResponse>(`/farms/${id}`)
    if (version === contextVersion) {
      farmName.value = res.farm.farm_name
      canManageFarm.value = res.farm.can_manage === true
    }
  } catch (e) { if (version === contextVersion) loadError.value = e instanceof Error ? e.message : 'Không tải được cơ sở nuôi.' }
}
watch(farmId, loadContext, { immediate: true })

onUnmounted(() => { ++contextVersion })
</script>

<template>
  <main class="ponds-page" :class="{ 'farmer-v2-page': farmer }" :aria-busy="loading">

    <FarmerHero v-if="farmer" title="Ao nuôi" :context="farmName" description="Theo dõi ao và vụ nuôi hiện tại.">
      <template #actions><va-button v-if="canManageFarm" icon="add" :disabled="loading || saving" @click="openCreate">Thêm ao nuôi</va-button></template>
    </FarmerHero>
    <PageHeader v-else title="Ao nuôi" :context="farmName" description="Theo dõi các ao và mở vụ nuôi tại cơ sở này.">
      <template #actions>
        <VaButton v-if="canManageFarm && organizations.abilities.staff" preset="secondary" icon="groups"
          :to="{ name: 'org-staff', params: { orgId: organizations.activeId }, query: { farm: farmId } }">Nhân viên tại cơ sở</VaButton>
        <va-button v-if="canManageFarm" icon="add" :disabled="loading || saving" @click="openCreate">Thêm ao nuôi</va-button>
      </template>
    </PageHeader>

    <!-- Thông báo -->
    <va-alert v-if="loadError" color="danger" class="mb-4" icon="warning" outline closeable role="alert">
      {{ loadError }} <va-button preset="secondary" size="small" @click="loadContext()">Thử lại</va-button>
    </va-alert>

    <FarmerMetrics v-if="farmer && !loading && !loadError" :metrics="metrics" aria-label="Tóm tắt ao nuôi" />
    <div v-if="farmer && occupancyError" class="farmer-page-tools">
      <p role="status">Chưa tải được vụ hiện tại. <button type="button" @click="loadOccupancy()">Thử lại</button></p>
    </div>
    <CollectionToolbar :board="farmer" :farmer="farmer" :compact-statuses="farmer" v-model:query="query" v-model:status="filterStatus" v-model:page="listPage" :statuses="statuses" search-placeholder="Mã ao hoặc tên ao…"  :total="filteredItems.length" :page-size="listPageSize" :loading="loading" label="ao nuôi">
      <template v-if="farmer" #filters>
        <label v-if="(organizations.current?.farms.length ?? 0) > 1">Cơ sở nuôi
          <select :value="farmId" @change="router.push({ name: 'ponds', params: { farmId: ($event.target as HTMLSelectElement).value } })">
            <option v-for="farm in organizations.current?.farms" :key="farm.id" :value="farm.id">{{ farm.name }}</option>
          </select>
        </label>
        <VaButton v-if="canManageFarm && organizations.abilities.staff" preset="secondary" icon="groups"
          :to="{ name: 'org-staff', params: { orgId: organizations.activeId }, query: { farm: farmId } }">Nhân viên tại cơ sở</VaButton>
      </template>
    <LoadingState v-if="loading" />
    <va-inner-loading v-else :loading="false">
      <!-- Empty State -->
      <EmptyState v-if="!loading && !loadError && !items.length" title="Chưa có ao nuôi nào" :description="canManageFarm ? 'Thêm ao đầu tiên tại cơ sở này.' : undefined" icon="water">
        <va-button v-if="canManageFarm" icon="add" @click="openCreate">Thêm ao nuôi</va-button>
      </EmptyState>
      <EmptyState v-else-if="!loading && !loadError && !filteredItems.length" title="Không có ao phù hợp" description="Thử đổi từ khóa hoặc trạng thái." />

      <ul v-else-if="farmer" class="farmer-records" aria-label="Danh sách ao nuôi">
        <li v-for="{ pond, batch } in visiblePonds" :key="pond.id" class="farmer-record farmer-record--pond">
          <div class="farmer-record-art" aria-hidden="true" />
          <div class="farmer-record-body">
            <div class="farmer-record-heading">
              <h2>{{ pond.pond_name }}</h2>
              <span class="farmer-status" :data-status="pond.status">{{ statusLabels[pond.status] }}</span>
            </div>
            <p class="farmer-record-meta"><VaIcon name="tag" aria-hidden="true" /><span :title="pond.pond_code">{{ pond.pond_code }}</span></p>
            <dl class="farmer-record-facts">
              <div><dt><VaIcon name="square_foot" aria-hidden="true" />Diện tích</dt><dd>{{ pond.area == null ? '—' : Number(pond.area).toLocaleString('vi-VN') + ' ha' }}</dd></div>
              <div v-if="pond.water_type || pond.depth != null"><dt><VaIcon name="water_drop" aria-hidden="true" />Điều kiện ao</dt><dd>{{ [pond.water_type, pond.depth != null ? pond.depth + ' m' : ''].filter(Boolean).join(' · ') }}</dd></div>
              <div v-if="batch" class="farmer-pond-batch">
                <dt><VaIcon name="calendar_month" aria-hidden="true" />Vụ hiện tại</dt>
                <dd><span class="farmer-status" :data-status="batch.status">{{ STATUS_LABELS[batch.status] }}</span>
                  <span class="farmer-code" :title="batch.batch_code">{{ batch.batch_code }}</span>
                  <small>{{ SPECIES_LABELS[batch.species] }}</small>
                </dd>
              </div>
              <div v-else><dt><VaIcon name="calendar_month" aria-hidden="true" />Vụ hiện tại</dt><dd>{{ occupancy ? 'Chưa có vụ' : occupancyLoading ? 'Đang tải…' : 'Chưa xác định' }}</dd></div>
            </dl>
          </div>
          <div class="farmer-record-actions">
            <va-button icon="calendar_month" :to="{ name: 'pond-batches', params: { farmId, pondId: pond.id } }">Quản lý vụ</va-button>
            <va-button v-if="batch" preset="secondary" icon="edit_note"
              :to="{ name: 'farming-logs', params: { farmId, pondId: pond.id, batchId: batch.id } }">Nhật ký</va-button>
            <details class="farmer-record-menu" name="pond-actions" @keydown.esc.stop="chooseRecordAction($event)">
              <summary :aria-label="'Thao tác với ao ' + pond.pond_name"><va-icon name="more_horiz" aria-hidden="true" /></summary>
              <div class="farmer-menu-items">
                <RouterLink :to="{ name: 'pond-detail', params: { farmId, pondId: pond.id } }">Xem chi tiết</RouterLink>
                <button v-if="pond.permissions?.includes('MANAGE')" type="button" @click="chooseRecordAction($event, () => openEdit(pond))">Chỉnh sửa</button>
                <RouterLink v-if="pond.permissions?.includes('MANAGE') && organizations.abilities.staff" :to="{ name: 'org-staff', params: { orgId: organizations.activeId }, query: { farm: farmId, pond: pond.id } }">Cấp quyền tại ao</RouterLink>
                <button v-if="pond.permissions?.includes('MANAGE') && canManageFarm" type="button" class="is-danger" @click="chooseRecordAction($event, () => remove(pond))">Xóa ao</button>
              </div>
            </details>
          </div>
        </li>
      </ul>
      <!-- Shared role layout -->
      <div v-else class="pond-grid">
        <va-card v-for="pond in visibleItems" :key="pond.id" class="pond-card hover-elevation">
          <va-card-content>
            <div class="card-top">
              <div class="pond-code-badge">
                <va-icon name="tag" size="small" class="mr-1" />
                <strong>{{ pond.pond_code }}</strong>
              </div>
              <va-badge :color="statusColors[pond.status]" :text="statusLabels[pond.status]" class="status-badge" />
            </div>

            <h2 class="pond-name">{{ pond.pond_name }}</h2>

            <div class="stats-grid">
              <div class="stat-item">
                <span class="stat-label">Diện tích</span>
                <span class="stat-value">{{ pond.area === null ? '—' : `${pond.area} ha` }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">Độ sâu</span>
                <span class="stat-value">{{ pond.depth === null ? '—' : `${pond.depth} m` }}</span>
              </div>
              <div class="stat-item full-width mt-2">
                <span class="stat-label">Loại nước</span>
                <span class="stat-value water-type">
                  <va-icon name="waves" size="small" class="mr-1 text-info" />
                  {{ pond.water_type || 'Chưa cập nhật' }}
                </span>
              </div>
            </div>
          </va-card-content>

          <!-- Footer Actions -->
          <div class="card-actions">
            <va-button preset="primary" icon="calendar_month" class="flex-1"
              @click="router.push({ name: 'pond-batches', params: { farmId, pondId: pond.id } })">
              Xem vụ nuôi
            </va-button>
            <VaButton v-if="farmer" preset="secondary" icon="info" aria-label="Chi tiết ao"
              :to="{ name: 'pond-detail', params: { farmId, pondId: pond.id } }" />
            <VaButton v-if="pond.permissions?.includes('MANAGE') && organizations.abilities.staff"
              preset="secondary" icon="groups" aria-label="Cấp quyền tại ao"
              :to="{ name: 'org-staff', params: { orgId: organizations.activeId }, query: { farm: farmId, pond: pond.id } }" />
            <va-button v-if="pond.permissions?.includes('MANAGE')" preset="secondary" icon="edit" color="info" aria-label="Chỉnh sửa" @click="openEdit(pond)" />
            <va-button v-if="canManageFarm && pond.permissions?.includes('MANAGE')" preset="secondary" icon="delete" color="danger" aria-label="Xóa" @click="remove(pond)" />
          </div>
        </va-card>
      </div>
    </va-inner-loading>
    </CollectionToolbar>

    <!-- Modal Form -->
    <va-modal :class="{ 'farmer-modal farmer-v2-modal': farmer }" title="pond-form-title" :model-value="showForm" @update:model-value="(open: boolean) => { if (!open) close() }" :mobile-fullscreen="farmer" :before-close="formDismiss" close-button aria-close-label="Đóng biểu mẫu" :no-dismiss="saving" hide-default-actions overlay-opacity="0.5">
      <template #header>
        <h2 id="pond-form-title" class="modal-title">{{ editingId ? 'Cập nhật ao nuôi' : 'Tạo ao nuôi mới' }}</h2>
      </template>

      <form @submit.prevent="submit" class="modern-form">
        <div v-if="editingPond" class="generated-code col-span-2"><span>Mã ao</span><strong>{{ editingPond.pond_code }}</strong><small>Mã ao được hệ thống tạo tự động và không thể sửa.</small></div>
        <p v-else class="generated-code-hint col-span-2">Mã ao sẽ được tạo tự động khi lưu.</p>
        <h3 class="form-section-heading">Thông tin và điều kiện ao</h3>
        <va-input v-model="form.pondName" label="Tên ao *" placeholder="VD: Ao số 1" class="col-span-2"
          :rules="[(v) => !!v || 'Bắt buộc']" />

        <DecimalField v-model="form.area" label="Diện tích (ha)" placeholder="VD: 0.5" />
        <DecimalField v-model="form.depth" label="Độ sâu (m)" placeholder="VD: 1.2" />

        <va-select v-model="form.waterType" :options="waterTypes" label="Loại nước" placeholder="Chọn loại nước"
          clearable class="col-span-1" />

        <va-select v-model="form.status" :options="statuses" value-by="value" text-by="label" label="Trạng thái"
          class="col-span-1" />

        <va-alert v-if="formError" color="danger" outline size="small" class="col-span-2 mt-2" role="alert">
          {{ formError }}
        </va-alert>

        <div class="form-actions col-span-2">
          <va-button preset="secondary" type="button" color="secondary" :disabled="saving" @click="formDismiss(close)">
            Hủy
          </va-button>
          <va-button type="submit" :loading="saving" color="primary">
            {{ editingId ? 'Lưu thay đổi' : 'Tạo mới' }}
          </va-button>
        </div>
      </form>
    </va-modal>
  </main>
</template>

<style scoped>

.ponds-page {
  width: min(1180px, calc(100% - 2rem));
  margin: 0 auto;
  padding: 1.5rem 0 4rem;
  font-family: inherit;
}

.back-btn {
  margin-bottom: 1rem;
  margin-left: -0.5rem;
}

/* Header Styles */

/* Empty State */

/* Grid Layout */
.pond-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 1.5rem;
}

/* Cards */
.pond-card {
  border-radius: 16px;
  border: 1px solid var(--app-line);
  box-shadow: none;
  transition: border-color var(--app-motion);
  display: flex;
  flex-direction: column;
}

.pond-card:hover {
  transform: none;
  box-shadow: none;
  border-color: #cbd5e1;
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.75rem;
}

.pond-code-badge {
  display: inline-flex;
  align-items: center;
  background: #f1f5f9;
  padding: 0.25rem 0.75rem;
  border-radius: 6px;
  color: #334155;
  font-size: 0.85rem;
}

.status-badge {
  font-weight: 600;
  letter-spacing: 0.3px;
}

.pond-name {
  margin: 0 0 1.25rem;
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--app-ink);
}

/* Card Stats */
.stats-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  padding-top: 1rem;
  border-top: 1px dashed var(--app-line);
}

.stat-item {
  flex: 1;
  min-width: 45%;
}

.full-width {
  flex: 100%;
}

.stat-label {
  display: block;
  font-size: 0.75rem;
  color: var(--app-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 0.25rem;
}

.stat-value {
  font-weight: 600;
  color: var(--app-ink);
  font-size: 0.95rem;
}

.water-type {
  display: flex;
  align-items: center;
  color: #0284c7;
}

/* Card Actions */
.card-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 1rem 1.25rem;
  background: var(--app-canvas);
  border-top: 1px solid #f1f5f9;
  border-radius: 0 0 16px 16px;
  margin-top: auto;
}

.flex-1 {
  flex: 1;
}

/* Modal & Form */






/* Utilities */
.mr-1 {
  margin-right: 0.35rem;
}

.mb-4 {
  margin-bottom: 1rem;
}

.mt-2 {
  margin-top: 0.5rem;
}

.mt-4 {
  margin-top: 1rem;
}

.text-info {
  color: #0284c7;
}

/* Responsive */
@media (max-width: 768px) {

  .pond-grid {
    grid-template-columns: 1fr;
  }


}
</style>
