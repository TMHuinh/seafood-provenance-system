<script setup lang="ts">
import { useOrganizationsStore } from '../../stores/organizations.store'
import { draftDismiss } from '../../components/overlay-dismiss'
import { notify, useFeedbackDialog } from '../../components/feedback'
import LoadingState from '../../components/LoadingState.vue'
import DecimalField from '../../components/DecimalField.vue'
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
import { type FarmResponse, type Pond, type PondInput, type PondStatus } from '../../types'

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
const visibleItems = computed(() => filteredItems.value.slice((listPage.value - 1) * listPageSize, listPage.value * listPageSize))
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
  <main class="ponds-page" :class="{ 'farmer-ponds': farmer }" :aria-busy="loading">

    <PageHeader title="Ao nuôi" :context="farmName" description="Theo dõi các ao và mở vụ nuôi tại cơ sở này.">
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

    <div v-if="farmer && !loading && !loadError" class="farm-list-summary" aria-label="Ao trong danh sách đã tải">
      <div><va-icon name="water" aria-hidden="true" /><span>Ao nuôi</span><strong>{{ items.length }}</strong></div>
      <div><va-icon name="check_circle" aria-hidden="true" /><span>Hoạt động</span><strong>{{ items.filter(pond => pond.status === 'ACTIVE').length }}</strong></div>
      <div><va-icon name="build" aria-hidden="true" /><span>Bảo trì</span><strong>{{ items.filter(pond => pond.status === 'MAINTENANCE').length }}</strong></div>
    </div>
    <CollectionToolbar :board="farmer" v-model:query="query" v-model:status="filterStatus" v-model:page="listPage" :statuses="statuses" search-placeholder="Mã ao hoặc tên ao…"  :total="filteredItems.length" :page-size="listPageSize" :loading="loading" label="ao trong danh sách đã tải">
    <LoadingState v-if="loading" />
    <va-inner-loading v-else :loading="false">
      <!-- Empty State -->
      <EmptyState v-if="!loading && !loadError && !items.length" title="Chưa có ao nuôi nào" :description="canManageFarm ? 'Thêm ao đầu tiên tại cơ sở này.' : undefined" icon="water">
        <va-button v-if="canManageFarm" icon="add" @click="openCreate">Thêm ao nuôi</va-button>
      </EmptyState>
      <EmptyState v-else-if="!loading && !loadError && !filteredItems.length" title="Không có ao phù hợp" description="Thử đổi từ khóa hoặc trạng thái." />

      <ul v-else-if="farmer" class="pond-records" aria-label="Danh sách ao nuôi">
        <li v-for="pond in visibleItems" :key="pond.id" class="pond-record">
          <div class="record-name"><span class="record-icon"><va-icon name="water" aria-hidden="true" /></span>
            <div><h2>{{ pond.pond_name }}</h2><p>{{ pond.pond_code }}</p></div>
          </div>
          <dl class="record-facts">
            <div><dt>Trạng thái</dt><dd><va-badge :color="statusColors[pond.status]" :text="statusLabels[pond.status]" /></dd></div>
            <div><dt>Diện tích</dt><dd>{{ pond.area === null ? '—' : `${pond.area} ha` }}</dd></div>
            <div><dt>Điều kiện ao</dt><dd>{{ pond.water_type || 'Chưa cập nhật' }}<span v-if="pond.depth != null"> · {{ pond.depth }} m</span></dd></div>
          </dl>
          <div class="record-actions">
            <va-button preset="secondary" :to="{ name: 'pond-detail', params: { farmId, pondId: pond.id } }">Chi tiết</va-button>
            <va-button :to="{ name: 'pond-batches', params: { farmId, pondId: pond.id } }">Xem vụ nuôi</va-button>
            <details v-if="pond.permissions?.includes('MANAGE')" class="record-menu" @keydown.esc.stop="chooseRecordAction($event)">
              <summary :aria-label="`Thao tác với ao ${pond.pond_name}`"><va-icon name="more_horiz" aria-hidden="true" /></summary>
              <div><button type="button" @click="chooseRecordAction($event, () => openEdit(pond))">Chỉnh sửa</button>
                <RouterLink v-if="organizations.abilities.staff" :to="{ name: 'org-staff', params: { orgId: organizations.activeId }, query: { farm: farmId, pond: pond.id } }">Cấp quyền tại ao</RouterLink>
                <button v-if="canManageFarm" type="button" @click="chooseRecordAction($event, () => remove(pond))">Xóa ao</button></div>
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
    <va-modal :class="{ 'farmer-modal': farmer }" title="pond-form-title" :model-value="showForm" @update:model-value="(open: boolean) => { if (!open) close() }" :mobile-fullscreen="farmer" :before-close="formDismiss" close-button aria-close-label="Đóng biểu mẫu" :no-dismiss="saving" hide-default-actions overlay-opacity="0.5">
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
.pond-records { display: grid; padding: 0; margin: 0; list-style: none; }
.pond-record { display: grid; grid-template-columns: minmax(160px, 1.2fr) minmax(280px, 1.5fr) auto; align-items: center; gap: 20px; padding: 16px; border-top: 1px solid var(--app-line); overflow-wrap: anywhere; }
.record-name { display: flex; min-width: 0; gap: 12px; align-items: center; }.record-icon { flex: 0 0 42px; height: 42px; display: grid; place-items: center; border-radius: 10px; background: var(--app-primary-soft); color: var(--app-primary); }
.record-name h2 { margin: 0; font-size: 1rem; }.record-name p { margin: 4px 0 0; color: var(--app-muted); font-size: .875rem; }
.record-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 0; }.record-facts dt { color: var(--app-muted); font-size: .78rem; }.record-facts dd { margin: 5px 0 0; font-weight: 600; }
.record-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }.record-actions :deep(.va-button) { min-height: 44px; }
.record-menu { position: relative; }.record-menu summary { display: grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--app-line); border-radius: 8px; cursor: pointer; }.record-menu summary::-webkit-details-marker { display: none; }
.record-menu > div { position: absolute; right: 0; z-index: 3; min-width: 160px; padding: 4px; border: 1px solid var(--app-line); border-radius: 8px; background: var(--app-surface); box-shadow: 0 6px 18px rgb(0 0 0 / 12%); }.record-menu button, .record-menu a { display: block; width: 100%; min-height: 44px; padding: 10px; border: 0; background: transparent; color: var(--app-ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; }.record-menu button:hover, .record-menu a:hover { background: var(--app-primary-soft); }
@media (max-width: 1100px) { .pond-record { grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); }.record-actions { grid-column: 1 / -1; } }
@media (max-width: 600px) { .pond-record { grid-template-columns: minmax(0, 1fr); gap: 14px; }.record-actions { grid-column: auto; }.record-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

.workspace-content .farmer-ponds .pond-grid { gap: 14px; }
.workspace-content .farmer-ponds .pond-card > .va-card__content { padding: 18px; }
.workspace-content .farmer-ponds .card-actions { padding: 10px 14px; }
.farmer-ponds .stats-grid { gap: 8px; padding-top: 10px; }
.farmer-ponds .pond-name { margin-bottom: 12px; }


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
