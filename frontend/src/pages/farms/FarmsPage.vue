<script setup lang="ts">
import { draftDismiss } from '../../components/overlay-dismiss'
import { notify, useFeedbackDialog } from '../../components/feedback'
import LoadingState from '../../components/LoadingState.vue'
import DecimalField from '../../components/DecimalField.vue'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import { storeToRefs } from 'pinia'
import { 
  VaButton, VaInnerLoading, VaModal, VaInput, VaSwitch, 
  VaAlert, VaCard, VaCardContent, VaBadge, VaIcon
} from 'vuestic-ui'
import { useRouter } from 'vue-router'

import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { useFarmsStore } from '../../stores/farms.store'
import type { Farm, FarmInput } from '../../types'

const organizations = useOrganizationsStore()
const authStore = useAuthStore()
const farmsStore = useFarmsStore()
const router = useRouter()
const { items, canCreate, loading, saving, error } = storeToRefs(farmsStore)
const { askConfirmation } = useFeedbackDialog()

function chooseRecordAction(event: Event, action?: () => void) {
  const menu = (event.currentTarget as HTMLElement).closest('details')
  if (menu) { menu.open = false; menu.querySelector('summary')?.focus() }
  action?.()
}

const showForm = ref(false)
const editingId = ref<string | null>(null)
const formError = ref('')
const loadError = ref('')

const query = ref(''); const filterStatus = ref(''); const listPage = ref(1); const listPageSize = 9
const statuses = [{ value: 'active', label: 'Hoạt động' }, { value: 'inactive', label: 'Tạm ngưng' }]
const filteredItems = computed(() => {
  const term = query.value.trim().toLocaleLowerCase('vi')
  return items.value.filter((farm) => {
    const matchesStatus = !filterStatus.value || filterStatus.value === (farm.status ? 'active' : 'inactive')
    return matchesStatus && `${farm.farm_name} ${farm.address ?? ''}`.toLocaleLowerCase('vi').includes(term)
  })
})
const pondCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const pond of organizations.current?.ponds ?? []) {
    counts.set(pond.farmId, (counts.get(pond.farmId) ?? 0) + 1)
  }
  return counts
})
const visibleItems = computed(() => filteredItems.value.slice((listPage.value - 1) * listPageSize, listPage.value * listPageSize))
watch([query, filterStatus], () => { listPage.value = 1 })
watch(() => filteredItems.value.length, (length) => { listPage.value = Math.min(listPage.value, Math.max(1, Math.ceil(length / listPageSize))) })

const form = reactive({
  farmName: '',
  address: '',
  area: '',
  certification: '',
  status: true,
})

const formTitle = computed(() => (editingId.value ? 'Cập nhật cơ sở nuôi' : 'Tạo cơ sở nuôi mới'))

function resetForm() {
  editingId.value = null
  form.farmName = ''
  form.address = ''
  form.area = ''
  form.certification = ''
  form.status = true
  formError.value = ''
}

function openCreate() {
  resetForm()
  showForm.value = true
}

function openEdit(farm: Farm) {
  editingId.value = farm.id
  form.farmName = farm.farm_name
  form.address = farm.address ?? ''
  form.area = farm.area?.toString() ?? ''
  form.certification = farm.certification ?? ''
  form.status = farm.status
  formError.value = ''
  showForm.value = true
}

const formDismiss = draftDismiss(() => form, () => saving.value, {
  opened: showForm,
  context: () => [{ label: 'Biểu mẫu', value: formTitle.value }],
}).dismiss
function closeForm() {
  showForm.value = false
  resetForm()
}

function optionalNumber(value: string | number): number | null {
  if (value === '' || value === null || value === undefined) return null
  const normalized = Number(value)
  return Number.isFinite(normalized) ? normalized : null
}

async function submit() {
  if (saving.value) return
  formError.value = ''
  if (!form.farmName.trim()) {
    formError.value = 'Vui lòng nhập tên cơ sở nuôi'
    return
  }

  const payload: FarmInput = {
    farmName: form.farmName.trim(),
    address: form.address.trim() || null,
    area: optionalNumber(form.area),
    certification: form.certification.trim() || null,
    status: form.status,
  }

  try {
    if (editingId.value) {
      await farmsStore.update(editingId.value, payload)
      notify('success', 'Đã cập nhật cơ sở nuôi thành công.')
    } else {
      await farmsStore.create(organizations.activeId
        ? { ...payload, organizationId: organizations.activeId }
        : payload)
      notify('success', 'Đã tạo cơ sở nuôi mới thành công.')
    }
    closeForm()
    if (organizations.activeId) void organizations.load()
  } catch {
    notify('error', error.value || 'Không thể lưu cơ sở nuôi.')
  }
}

async function removeFarm(farm: Farm) {
  if (saving.value || loading.value) return
  const organizationId = organizations.activeId
  await askConfirmation({
    title: 'Xóa cơ sở nuôi?',
    message: 'Xóa cơ sở nuôi có thể làm mất dữ liệu liên quan.',
    variant: 'danger',
    icon: 'delete_outline',
    context: [{ label: 'Cơ sở nuôi', value: farm.farm_name }],
    confirmLabel: 'Xóa cơ sở',
    async onConfirm() {
      if (organizationId !== organizations.activeId || saving.value || loading.value) return
      try {
        await farmsStore.remove(farm.id)
        notify('success', { title: 'Đã xóa cơ sở nuôi', description: `${farm.farm_name} đã được xóa khỏi danh sách.` })
        if (organizations.activeId) void organizations.load()
      } catch { notify('error', error.value || 'Không thể xóa cơ sở nuôi.') }
    },
  })
}

function formatArea(value: number | null): string {
  return value === null ? 'Chưa cập nhật' : `${new Intl.NumberFormat('vi-VN').format(value)} ha`
}

async function load() {
  loadError.value = ''
  await farmsStore.load()
  loadError.value = error.value
}
onMounted(load)
</script>

<template>
  <main class="farms-page" :class="{ 'farmer-farms': authStore.user?.role === 'FARMER' }" :aria-busy="loading">
    <PageHeader title="Cơ sở nuôi" :context="organizations.current?.organizationName" description="Theo dõi địa điểm, ao nuôi và thông tin của từng cơ sở.">
      <template #actions>
        <va-button v-if="canCreate" icon="add" @click="openCreate">Thêm cơ sở mới</va-button>
      </template>
    </PageHeader>

    <!-- Thông báo -->
    <va-alert v-if="loadError" color="danger" class="mb-4" icon="warning" outline closeable role="alert">
      {{ loadError }} <va-button preset="secondary" size="small" @click="load">Thử lại</va-button>
    </va-alert>

    <div v-if="authStore.user?.role === 'FARMER' && !loading && !loadError" class="farm-list-summary" aria-label="Cơ sở trong danh sách đã tải">
      <div><va-icon name="domain" aria-hidden="true" /><span>Cơ sở nuôi</span><strong>{{ items.length }}</strong></div>
      <div><va-icon name="check_circle" aria-hidden="true" /><span>Đang hoạt động</span><strong>{{ items.filter(farm => farm.status).length }}</strong></div>
      <div><va-icon name="pause_circle" aria-hidden="true" /><span>Tạm ngưng</span><strong>{{ items.filter(farm => !farm.status).length }}</strong></div>
    </div>
    <section class="farms-panel" aria-label="Danh sách cơ sở nuôi">
      <CollectionToolbar :board="authStore.user?.role === 'FARMER'" v-model:query="query" v-model:status="filterStatus" v-model:page="listPage" :statuses="statuses" search-placeholder="Tên cơ sở hoặc địa chỉ…" :total="filteredItems.length" :page-size="listPageSize" :loading="loading" label="cơ sở trong danh sách đã tải">
    <LoadingState v-if="loading" />
    <va-inner-loading v-else :loading="false">
        <!-- Empty State -->
        <EmptyState v-if="!loading && !loadError && !items.length" title="Bạn chưa có cơ sở nuôi nào" :description="canCreate ? 'Hãy tạo cơ sở đầu tiên để quản lý ao và theo dõi vụ nuôi.' : undefined" icon="water">
          <va-button v-if="canCreate" icon="add" @click="openCreate">Tạo cơ sở mới</va-button>
        </EmptyState>
        <EmptyState v-else-if="!loading && !loadError && !filteredItems.length" title="Không có cơ sở phù hợp" description="Thử đổi từ khóa hoặc trạng thái." />

        <ul v-else-if="authStore.user?.role === 'FARMER'" class="farm-records" aria-label="Danh sách cơ sở nuôi">
          <li v-for="farm in visibleItems" :key="farm.id" class="farm-record">
            <div class="record-name">
              <span class="record-icon"><va-icon name="domain" aria-hidden="true" /></span>
              <div><h2>{{ farm.farm_name }}</h2><p>{{ farm.address || 'Chưa cập nhật địa chỉ' }}</p></div>
            </div>
            <dl class="record-facts">
              <div><dt>Trạng thái</dt><dd><va-badge :color="farm.status ? 'success' : 'secondary'" :text="farm.status ? 'Hoạt động' : 'Tạm ngưng'" /></dd></div>
              <div><dt>Diện tích</dt><dd>{{ formatArea(farm.area) }}</dd></div>
              <div><dt>{{ organizations.activeId ? 'Ao nuôi' : 'Chứng nhận' }}</dt><dd>{{ organizations.activeId ? (pondCounts.get(farm.id) ?? 0) : (farm.certification || 'Chưa có') }}</dd></div>
            </dl>
            <div class="record-actions">
              <va-button preset="secondary" :to="{ name: 'farm-detail', params: { farmId: farm.id } }">Chi tiết</va-button>
              <va-button :to="{ name: 'ponds', params: { farmId: farm.id } }">Xem ao</va-button>
              <details v-if="farm.can_manage" class="record-menu" @keydown.esc.stop="chooseRecordAction($event)">
                <summary :aria-label="`Thao tác với cơ sở ${farm.farm_name}`"><va-icon name="more_horiz" aria-hidden="true" /></summary>
                <div><button type="button" @click="chooseRecordAction($event, () => openEdit(farm))">Chỉnh sửa</button>
                  <RouterLink v-if="farm.organization_id && organizations.abilities.staff" :to="{ name: 'org-staff', params: { orgId: farm.organization_id }, query: { farm: farm.id } }">Nhân viên</RouterLink>
                  <button type="button" @click="chooseRecordAction($event, () => removeFarm(farm))">Xóa cơ sở</button></div>
              </details>
            </div>
          </li>
        </ul>
        <!-- Shared role layout -->
        <div v-else class="farm-grid">
          <va-card v-for="farm in visibleItems" :key="farm.id" class="farm-card hover-elevation">
            <va-card-content>
              <div class="card-header">
                <div class="farm-icon-box">
                  <va-icon name="domain" size="24px" color="primary" aria-hidden="true" />
                </div>
                <va-badge 
                  :color="farm.status ? 'success' : 'secondary'" 
                  :text="farm.status ? 'Hoạt động' : 'Tạm ngưng'"
                  class="status-badge"
                />
              </div>

              <div class="card-body">
                <h2 class="farm-title">{{ farm.farm_name }}</h2>
                <p class="address-text">
                  <va-icon name="place" size="small" color="secondary" class="mr-1" />
                  {{ farm.address || 'Chưa cập nhật địa chỉ' }}
                </p>

                <div class="stats-grid">
                  <div class="stat-item">
                    <span class="stat-label">Diện tích</span>
                    <span class="stat-value">{{ formatArea(farm.area) }}</span>
                  </div>
                  <div class="stat-item">
                    <span class="stat-label">{{ organizations.activeId ? 'Ao nuôi' : 'Chứng nhận' }}</span>
                    <span class="stat-value highlight">{{ organizations.activeId ? (pondCounts.get(farm.id) ?? 0) : (farm.certification || 'Chưa có') }}</span>
                  </div>
                </div>
              </div>
            </va-card-content>

            <!-- Card Actions -->
            <div class="card-actions-custom">
              <va-button 
                preset="primary" 
                icon="water" 
                class="flex-1"
                @click="router.push({ name: 'farm-detail', params: { farmId: farm.id } })"
              >
                Chi tiết cơ sở
              </va-button>
              <va-button v-if="farm.can_manage" preset="secondary" icon="edit" color="info" aria-label="Chỉnh sửa" @click="openEdit(farm)" />
              <VaButton v-if="farm.can_manage && farm.organization_id && organizations.abilities.staff" preset="secondary" icon="groups"
                aria-label="Nhân viên tại cơ sở" :to="{ name: 'org-staff', params: { orgId: farm.organization_id }, query: { farm: farm.id } }" />
              <va-button v-if="farm.can_manage" preset="secondary" icon="delete"  color="danger" aria-label="Xóa" @click="removeFarm(farm)" />
            </div>
          </va-card>
        </div>
      </va-inner-loading>
      </CollectionToolbar>
    </section>

    <!-- Vuestic Modal Form -->
    <va-modal :class="{ 'farmer-modal': authStore.user?.role === 'FARMER' }" title="farm-form-title" :model-value="showForm" @update:model-value="(open: boolean) => { if (!open) closeForm() }" :mobile-fullscreen="authStore.user?.role === 'FARMER'" :before-close="formDismiss" close-button aria-close-label="Đóng biểu mẫu" :no-dismiss="saving" hide-default-actions overlay-opacity="0.5">
      <template #header>
        <h2 id="farm-form-title" class="modal-title">{{ formTitle }}</h2>
      </template>
      
      <form @submit.prevent="submit" class="modern-form">
        <h3 class="form-section-heading">Thông tin cơ sở</h3>
        <va-input 
          v-model="form.farmName" 
          label="Tên cơ sở nuôi *" 
          placeholder="VD: Cơ sở nuôi tôm Minh Hải" 
          class="col-span-2"
          :rules="[(v) => !!v || 'Vui lòng nhập tên cơ sở']"
        />
        
        <va-input 
          v-model="form.address" 
          label="Địa chỉ" 
          placeholder="Xã, Huyện, Tỉnh" 
          class="col-span-2"
        >
          <template #prependInner>
            <va-icon name="place" color="secondary" size="small" />
          </template>
        </va-input>
        
        <h3 class="form-section-heading">Quy mô và chứng nhận</h3>
        <DecimalField v-model="form.area" label="Diện tích (ha)" placeholder="VD: 12.5" />
        
        <va-input 
          v-model="form.certification" 
          label="Chứng nhận" 
          placeholder="VD: VietGAP, ASC..." 
        />
        
        <div v-if="editingId" class="col-span-2 switch-wrapper">
          <va-switch 
            v-model="form.status" 
            size="small"
            :label="form.status ? 'Cơ sở đang hoạt động' : 'Tạm ngưng hoạt động'" 
            :color="form.status ? 'success' : 'secondary'"
          />
        </div>

        <va-alert v-if="formError" color="danger" outline size="small" class="col-span-2 mt-2" role="alert">
          {{ formError }}
        </va-alert>

        <div class="form-actions col-span-2">
          <va-button preset="secondary" type="button" color="secondary" :disabled="saving" @click="formDismiss(closeForm)">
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
.farm-records { display: grid; padding: 0; margin: 0; list-style: none; }
.farm-record { display: grid; grid-template-columns: minmax(180px, 1.3fr) minmax(280px, 1.5fr) auto; align-items: center; gap: 20px; padding: 16px; border-top: 1px solid var(--app-line); overflow-wrap: anywhere; }
.record-name { display: flex; min-width: 0; gap: 12px; align-items: center; }
.record-icon { flex: 0 0 42px; height: 42px; display: grid; place-items: center; border-radius: 10px; background: var(--app-primary-soft); color: var(--app-primary); }
.record-name h2 { margin: 0; font-size: 1rem; }.record-name p { margin: 4px 0 0; color: var(--app-muted); font-size: .875rem; }
.record-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 0; }.record-facts dt { color: var(--app-muted); font-size: .78rem; }.record-facts dd { margin: 5px 0 0; font-weight: 600; }
.record-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }.record-actions :deep(.va-button) { min-height: 44px; }
.record-menu { position: relative; }.record-menu summary { display: grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--app-line); border-radius: 8px; cursor: pointer; }.record-menu summary::-webkit-details-marker { display: none; }
.record-menu > div { position: absolute; right: 0; z-index: 3; min-width: 150px; padding: 4px; border: 1px solid var(--app-line); border-radius: 8px; background: var(--app-surface); box-shadow: 0 6px 18px rgb(0 0 0 / 12%); }.record-menu button, .record-menu a { display: block; width: 100%; min-height: 44px; padding: 10px; border: 0; background: transparent; color: var(--app-ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; }.record-menu button:hover, .record-menu a:hover { background: var(--app-primary-soft); }
@media (max-width: 1100px) { .farm-record { grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); }.record-actions { grid-column: 1 / -1; } }
@media (max-width: 600px) { .farm-record { grid-template-columns: minmax(0, 1fr); gap: 14px; }.record-actions { grid-column: auto; }.record-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }



.workspace-content .farmer-farms .farm-grid { gap: 14px; }
.workspace-content .farmer-farms .farm-card > .va-card__content { padding: 18px; }
.workspace-content .farmer-farms .card-actions-custom { padding: 10px 16px; }
.farmer-farms .farm-card .card-header { margin-bottom: 12px; }
.farmer-farms .farm-card .address-text { margin-bottom: 12px; }
.farmer-farms .farm-card .farm-icon-box { width: 42px; height: 42px; background: var(--app-primary-soft); }

.farms-page { 
  width: min(1180px, calc(100% - 2rem)); 
  margin: 0 auto; 
  padding: 2.5rem 0 4rem; 
  font-family: inherit;
}

/* Header Styles */

/* Grid & Cards */
.farms-panel { min-height: 300px; } 
.farm-grid { 
  display: grid; 
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  gap: 1.5rem; 
}

.farm-card {
  border-radius: 16px;
  border: 1px solid var(--app-line);
  box-shadow: none;
  transition: border-color var(--app-motion);
  display: flex;
  flex-direction: column;
}
.farm-card:hover {
  transform: none;
  box-shadow: none;
  border-color: var(--va-primary);
}

.card-header { 
  display: flex; 
  align-items: flex-start; 
  justify-content: space-between; 
  margin-bottom: 1rem;
}
.farm-icon-box { 
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px; 
  height: 48px; 
  border-radius: 12px; 
  background: #f0fdfa; /* Light teal matching primary */
}
.status-badge { font-weight: 600; letter-spacing: 0.3px; }

.farm-title { 
  margin: 0 0 0.5rem; 
  font-size: 1.25rem; 
  font-weight: 700;
  color: var(--app-ink);
}
.address-text { 
  display: flex;
  align-items: flex-start;
  color: var(--app-muted);
  font-size: 0.9rem;
  min-height: 2.5rem; 
  margin: 0 0 1.5rem 0;
  line-height: 1.4;
}

.stats-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  padding-top: 1rem;
  border-top: 1px dashed var(--app-line);
}
.stat-item {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.stat-label { font-size: 0.8rem; color: var(--app-muted); }
.stat-value { font-weight: 600; color: var(--app-ink); }
.stat-value.highlight { color: var(--va-primary); }

.card-actions-custom { 
  display: flex; 
  align-items: center; 
  gap: 0.5rem; 
  padding: 1rem 1.25rem;
  background: var(--app-canvas);
  border-top: 1px solid #f1f5f9;
  border-radius: 0 0 16px 16px;
  margin-top: auto;
}
.flex-1 { flex: 1; }

/* Empty State */

/* Modal & Form */
.switch-wrapper {
  padding: 0.75rem;
  background: var(--app-canvas);
  border-radius: 8px;
  border: 1px solid var(--app-line);
}

/* Utilities */
.mr-1 { margin-right: 0.25rem; }
.mb-4 { margin-bottom: 1rem; }
.mt-4 { margin-top: 1rem; }
.mt-2 { margin-top: 0.5rem; }

/* Responsive */
@media (max-width: 768px) { 

  .farm-grid { grid-template-columns: 1fr; } 
}
</style>
