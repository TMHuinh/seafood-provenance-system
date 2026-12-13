<script setup lang="ts">
import { draftDismiss } from '../../components/overlay-dismiss'
import { notify, useFeedbackDialog } from '../../components/feedback'
import LoadingState from '../../components/LoadingState.vue'
import DecimalField from '../../components/DecimalField.vue'
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate as displayDate, shiftDay, vietnamDay } from '../../utils/vietnam-date'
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
  VaAlert, VaCard, VaCardContent, VaBadge, VaCheckbox, VaIcon, VaTextarea
} from 'vuestic-ui'
import { usePondsStore } from '../../stores/ponds.store'
import { usePondBatchesStore } from '../../stores/pond-batches.store'
import BatchVersionList from './BatchVersionList.vue'
import BatchDetailDrawer from './BatchDetailDrawer.vue'
import HarvestModal from './HarvestModal.vue'
import { recordingStatuses as harvestableStatuses, startRecordingHint } from './batch-lifecycle'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { useAuthStore } from '../../stores/auth.store'
import { api, ApiError } from '../../api/client'
import { SPECIES_LABELS, STATUS_LABELS, type BatchVersion, type BatchInput, type BatchItem, type BatchStatusCode, type HarvestLot, type Species } from '../../types'

const route = useRoute(); const router = useRouter(); const store = usePondBatchesStore(); const pondsStore = usePondsStore()
const auth = useAuthStore()
const organizations = useOrganizationsStore()
const farmer = computed(() => auth.user?.role === 'FARMER')
const { items, loading, saving, error } = storeToRefs(store)
const { askConfirmation } = useFeedbackDialog()
const farmId = computed(() => String(route.params.farmId)); const pondId = computed(() => String(route.params.pondId))
const pond = computed(() => pondsStore.scope === farmId.value ? pondsStore.items.find((item) => item.id === pondId.value) : undefined)
const farmName = computed(() => organizations.current?.farms.find(farm => farm.id === farmId.value)?.name)
const pondName = computed(() => pond.value?.pond_name ?? '')
const permissions = computed(() => pond.value?.permissions ?? [])
const canCreateBatch = computed(() => permissions.value.includes('BATCH_CREATE'))
const canEditBatch = computed(() => permissions.value.includes('BATCH_EDIT'))
const canRemoveBatch = computed(() => permissions.value.includes('MANAGE'))
const showForm = ref(false); const editingId = ref<string | null>(null); const formError = ref('')
const starting = ref(false)
const loadError = ref('')
const correctionReason = ref(''); const expectedVersion = ref(1)
const cancellation = reactive({ pondEmptyConfirmed: false, cancelledEndDate: '' })
const editingBatch = computed(() => items.value.find((item) => item.id === editingId.value) ?? null)
const historyItems = ref<BatchVersion[]>([]); const historyTitle = ref(''); const historyLoading = ref(false)
const historyBatchId = ref('')
const detailId = ref('')
const detailSection = ref<'general' | 'history'>('general')

function openDetail(item: BatchItem, section: 'general' | 'history' = 'general') {
  detailSection.value = section
  detailId.value = item.id
}

function chooseAction(event: Event, action?: () => void) {
  const menu = (event.currentTarget as HTMLElement).closest('details')
  if (menu) {
    menu.open = false
    menu.querySelector('summary')?.focus()
  }
  action?.()
}

const detailBatch = computed(() => items.value.find((item) => item.id === detailId.value))
const harvestBatchId = ref<string | null>(null)
watch([() => route.query.harvest, items, loading], ([id, rows, pending], [previousId]) => {
  if (!pending && typeof id === 'string' && rows.some((item) => item.id === id)) harvestBatchId.value = id
  if (id == null && typeof previousId === 'string') harvestBatchId.value = null
})

function closeHarvest() {
  harvestBatchId.value = null
  if (!route.query.harvest) return
  const query = { ...route.query }
  delete query.harvest
  delete query.view
  delete query.draftId
  void router.replace({ query })
}

const harvestBatch = computed(() => items.value.find((item) => item.id === harvestBatchId.value))
function updateHarvestBatch(batch: BatchItem) {
  const index = items.value.findIndex((item) => item.id === batch.id)
  if (index >= 0) items.value[index] = batch
}

const query = ref(''); const filterStatus = ref(''); const listPage = ref(1); const listPageSize = 9
const filteredItems = computed(() => items.value.filter((item) => (!filterStatus.value || item.status === filterStatus.value) && (!filterSpecies.value || item.species === filterSpecies.value) && `${item.batch_code} ${SPECIES_LABELS[item.species]} ${item.seed_source ?? ''}`.toLocaleLowerCase('vi').includes(query.value.trim().toLocaleLowerCase('vi'))))
const filterSpecies = ref('')
const visibleItems = computed(() => filteredItems.value.slice((listPage.value - 1) * listPageSize, listPage.value * listPageSize))
watch([query, filterStatus, filterSpecies], () => { listPage.value = 1 })
watch(() => filteredItems.value.length, (length) => { listPage.value = Math.min(listPage.value, Math.max(1, Math.ceil(length / listPageSize))) })

let contextVersion = 0; let historyVersion = 0
let correctionVersion = 0
const correctionLots = ref<HarvestLot[] | null>(null)
const checkingHarvest = ref(false)

const form = reactive({ species: 'SHRIMP' as Species, seedSource: '', seedQuantity: '' as string | number, stockingDate: '', expectedHarvestDate: '', actualHarvestDate: '', yieldQuantity: '' as string | number, status: 'GROWING' as BatchStatusCode, note: '' })

// Chuyển đổi options cho Vuestic Select
const statusOptions = Object.entries(STATUS_LABELS).map(([value, label]) => ({ value: value as BatchStatusCode, label }))
const statusCounts = computed(() => {
  const counts: Record<string, number> = { '': items.value.length }
  for (const item of items.value) counts[item.status] = (counts[item.status] ?? 0) + 1
  return counts
})
const metrics = computed(() => [
  { label: 'Tất cả vụ nuôi', value: items.value.length, icon: 'calendar_month' },
  { label: 'Đang nuôi', value: statusCounts.value.GROWING ?? 0, icon: 'waves', tone: 'blue' },
  { label: 'Sẵn sàng thu hoạch', value: statusCounts.value.READY_FOR_HARVEST ?? 0, icon: 'task_alt', tone: 'green' },
])
const createStatusOptions = statusOptions.filter(({ value }) => value === 'PREPARING' || value === 'GROWING')
const speciesOptions = Object.entries(SPECIES_LABELS).map(([value, label]) => ({ value: value as Species, label }))
const terminalStatuses = new Set<BatchStatusCode>(['HARVESTED', 'COMPLETED'])
const occupyingBatch = computed(() => items.value.find(({ status }) => status === 'PREPARING' || harvestableStatuses.has(status)))
const needsEmptyConfirmation = computed(() => form.status === 'CANCELLED'
  && editingBatch.value && harvestableStatuses.has(editingBatch.value.status))
const correctionStatusOptions = computed(() => {
  const batch = editingBatch.value
  if (!batch) return []
  const lots = correctionLots.value
  if (!lots || batch.status === 'CANCELLED') return statusOptions.filter(option => option.value === batch.status)
  if (batch.status === 'PREPARING') return statusOptions.filter(option =>
    option.value === 'PREPARING' || (!lots.length && option.value === 'CANCELLED'))
  const terminal = terminalStatuses.has(batch.status)
  const finalLot = batch.actual_harvest_date && lots.some(lot =>
    lot.batch_id === batch.id && lot.harvest.is_final
    && Date.parse(lot.harvest.harvest_date) === Date.parse(batch.actual_harvest_date!)
    && Number(lot.quantity) === Number(lot.harvest.quantity),
  )
  return statusOptions.filter(({ value }) => value === batch.status || (terminal
    ? Boolean(finalLot && terminalStatuses.has(value))
    : harvestableStatuses.has(value) || (!lots.length && value === 'CANCELLED')))
})

// Helper màu sắc cho Badge trạng thái
const statusColors: Record<string, string> = {
  PREPARING: 'info',
  GROWING: 'primary',
  READY_FOR_HARVEST: 'warning',
  HARVESTED: 'success',
  COMPLETED: 'success',
  CANCELLED: 'danger',
}

const canEnterHarvest = computed(() => Boolean(editingId.value) && terminalStatuses.has(form.status))
const numeric = (value: string | number) => value === '' ? null : Number(value)
const dateOnly = (value: string | null | undefined) => vietnamDay(value ?? null)
const today = ref(vietnamDay())
const submitted = ref(false)
const stockingMax = computed(() => harvestableStatuses.has(form.status) ? today.value : undefined)
const expectedMin = computed(() => shiftDay(form.stockingDate, 1))
const pondPeriods = computed(() => items.value.flatMap(item => {
  if (item.id === editingId.value || item.status === 'PREPARING') return []
  const start = dateOnly(item.stocking_date)
  const end = item.status === 'CANCELLED' ? dateOnly(item.cancelled_end_date) : dateOnly(item.actual_harvest_date)
  return start && (end || harvestableStatuses.has(item.status)) ? [{ start, end }] : []
}))
const overlaps = (start: string, end: string) => pondPeriods.value.some(period =>
  period.start <= end && (!period.end || period.end >= start))
const stockingMin = computed(() => {
  if (form.status === 'PREPARING') return today.value
  if (!harvestableStatuses.has(form.status)) return undefined
  const last = pondPeriods.value.map(period => period.end).sort().at(-1)
  return last ? shiftDay(last, 1) : undefined
})
const expectedMax = computed(() => {
  if (!form.stockingDate) return undefined
  const next = pondPeriods.value.filter(period => period.start > form.stockingDate)
    .map(period => period.start).sort()[0]
  return next ? shiftDay(next, -1) : undefined
})
const stockingError = computed(() => {
  if (!form.stockingDate) return submitted.value ? 'Chọn ngày thả giống' : ''
  if (form.status === 'PREPARING' && form.stockingDate < today.value &&
    form.stockingDate !== dateOnly(editingBatch.value?.stocking_date)) return 'Ngày dự kiến thả giống phải từ hôm nay trở đi'
  if (stockingMax.value && form.stockingDate > stockingMax.value) return 'Ngày thả giống không được sau hôm nay'
  if (harvestableStatuses.has(form.status) && pondPeriods.value.some(period => !period.end || period.end >= form.stockingDate)) {
    return 'Kỳ nuôi thực tế chồng lấn với vụ khác trong ao'
  }
  return ''
})
const expectedError = computed(() => {
  if (!form.stockingDate || !form.expectedHarvestDate) return ''
  if (form.expectedHarvestDate < expectedMin.value) return 'Ngày dự kiến thu hoạch phải sau ngày thả giống'
  return overlaps(form.stockingDate, form.expectedHarvestDate) ? 'Kỳ nuôi dự kiến chồng lấn với vụ khác trong ao' : ''
})
const cancellationError = computed(() => {
  if (!needsEmptyConfirmation.value) return ''
  const date = cancellation.cancelledEndDate
  if (!date) return submitted.value ? 'Chọn ngày ao trống' : ''
  return date < form.stockingDate || date > today.value ? 'Ngày ao trống phải từ ngày thả giống đến hôm nay' : ''
})

function reset() { ++correctionVersion; correctionLots.value = null; checkingHarvest.value = false; correctionReason.value = ''; expectedVersion.value = 1; editingId.value = null; starting.value = false; Object.assign(form, { species: 'SHRIMP', seedSource: '', seedQuantity: '', stockingDate: '', expectedHarvestDate: '', actualHarvestDate: '', yieldQuantity: '', status: 'GROWING', note: '' }); Object.assign(cancellation, { pondEmptyConfirmed: false, cancelledEndDate: '' }); formError.value = ''; today.value = vietnamDay(); submitted.value = false }
function openCreate() { if (!canCreateBatch.value || occupyingBatch.value || loadError.value || saving.value || loading.value) return; reset(); showForm.value = true }
function openStart(item: BatchItem) {
  if (!canEditBatch.value || saving.value || loading.value || item.status !== 'PREPARING') return
  reset()
  starting.value = true
  editingId.value = item.id
  expectedVersion.value = item.current_version
  form.stockingDate = today.value
  form.expectedHarvestDate = dateOnly(item.expected_harvest_date)
  showForm.value = true
}
async function openEdit(item: BatchItem) {
  if (!canEditBatch.value || saving.value || loading.value) return
  reset()
  const version = correctionVersion
  expectedVersion.value = item.current_version
  editingId.value = item.id
  Object.assign(form, { species: item.species, seedSource: item.seed_source ?? '', seedQuantity: item.seed_quantity, stockingDate: dateOnly(item.stocking_date), expectedHarvestDate: dateOnly(item.expected_harvest_date), actualHarvestDate: dateOnly(item.actual_harvest_date), yieldQuantity: item.yield_quantity ?? '', status: item.status, note: item.note ?? '' })
  showForm.value = true
  checkingHarvest.value = true
  try {
    const response = await api.get<{ items: HarvestLot[] }>(`/farms/${farmId.value}/ponds/${pondId.value}/batches/${item.id}/harvests`)
    if (version === correctionVersion) correctionLots.value = response.items
  } catch {
    // Keep the existing status until harvest data can be checked.
  } finally {
    if (version === correctionVersion) checkingHarvest.value = false
  }
}
const formDismiss = draftDismiss(() => [form, correctionReason.value, cancellation], () => saving.value, {
  opened: showForm,
  context: () => [{ label: 'Biểu mẫu', value: starting.value ? 'Bắt đầu nuôi' : editingId.value ? 'Đính chính vụ nuôi' : 'Tạo vụ nuôi mới' }],
}).dismiss
function close() { showForm.value = false; reset() }

function openHarvestFromCorrection() {
  const batchId = editingId.value
  if (!batchId) return
  formDismiss(() => {
    close()
    harvestBatchId.value = batchId
  })
}

async function submit() {
  if (!(editingId.value ? canEditBatch.value : canCreateBatch.value) || saving.value || loading.value) return
  if (!editingId.value && (occupyingBatch.value || loadError.value)) return
  const version = contextVersion
  formError.value = ''
  submitted.value = true
  if (stockingError.value || expectedError.value) return
  if (!starting.value && numeric(form.seedQuantity) === null) { formError.value = 'Vui lòng nhập số lượng giống.'; return }
  if (!starting.value && editingId.value && !correctionStatusOptions.value.some(option => option.value === form.status)) {
    formError.value = 'Chọn trạng thái phù hợp với dữ liệu thu hoạch.'
    return
  }

  if (needsEmptyConfirmation.value && (!cancellation.pondEmptyConfirmed || !cancellation.cancelledEndDate)) {
    formError.value = 'Nhập ngày ao trống và xác nhận ao đã trống.'
    return
  }
  if (cancellationError.value) return
  const current = editingBatch.value
  const payload: BatchInput = { species: form.species, seedSource: form.seedSource.trim() || null, seedQuantity: Number(form.seedQuantity),
    stockingDate: current && dateOnly(current.stocking_date) === form.stockingDate ? current.stocking_date : form.stockingDate,
    expectedHarvestDate: current && dateOnly(current.expected_harvest_date) === form.expectedHarvestDate ? current.expected_harvest_date : form.expectedHarvestDate || null,
    status: form.status, note: form.note.trim() || null }

  if (!starting.value && editingId.value && correctionReason.value.trim().length < 3) {
    formError.value = 'Vui lòng nhập lý do đính chính (ít nhất 3 ký tự).'
    return
  }

  try {
    const editing = Boolean(editingId.value)
    const result = editingId.value
      ? await store.update(farmId.value, pondId.value, editingId.value, {
          ...(starting.value ? { status: 'GROWING', stockingDate: form.stockingDate, expectedHarvestDate: payload.expectedHarvestDate } : payload),
          ...(needsEmptyConfirmation.value ? cancellation : {}),
          correctionReason: starting.value ? 'Xác nhận ngày thả giống thực tế khi bắt đầu nuôi' : correctionReason.value.trim(),
          expectedVersion: expectedVersion.value,
        })
      : await store.create(farmId.value, pondId.value, payload)
    if (version !== contextVersion) return
    const action = starting.value ? 'bắt đầu nuôi' : editing ? 'đính chính' : 'tạo'
    if (result.blockchain.status === 'SUCCESS') {
      notify('success', `Đã ${action} vụ nuôi và ghi blockchain thành công.`)
    } else {
      notify('warning', result.blockchain.status === 'UNKNOWN'
        ? `Đã lưu ${action} vụ nuôi, nhưng chưa xác định được kết quả ghi blockchain. Không cần gửi lại.`
        : `Đã lưu ${action} vụ nuôi, nhưng chưa ghi blockchain thành công. Không cần gửi lại.`)
    }
    close()
  } catch (e) {
    if (version === contextVersion) {
      const message = error.value || 'Không thể lưu vụ nuôi.'
      formError.value = message
      if (!editingId.value || (e instanceof ApiError && e.status === 409)) notify('error', message)
      if (e instanceof ApiError && e.status === 409) {
        await store.load(farmId.value, pondId.value)
        if (version !== contextVersion) return
        loadError.value = error.value
        if (!editingId.value && occupyingBatch.value) close()
      }
    }
  }
}

async function openHistory(item: BatchItem) {
  const version = ++historyVersion
  historyTitle.value = item.batch_code
  historyBatchId.value = item.id
  historyItems.value = []
  historyLoading.value = true
  try {
    const result = await store.history(farmId.value, pondId.value, item.id)
    if (version === historyVersion) historyItems.value = result
  } catch {
    if (version !== historyVersion) return
    historyTitle.value = ''
    notify('warning', 'Không thể tải lịch sử vụ nuôi. Vui lòng thử lại.')
  } finally {
    if (version === historyVersion) historyLoading.value = false
  }
}

function toggleHistory(value: boolean) {
  if (!value) { ++historyVersion; historyTitle.value = ''; historyLoading.value = false }
}

async function remove(item: BatchItem) {
  if (!canRemoveBatch.value || saving.value || loading.value) return
  const version = contextVersion
  await askConfirmation({
    title: 'Xóa vụ nuôi?',
    message: 'Xóa vụ nuôi có thể làm mất các nhật ký liên quan.',
    variant: 'danger',
    icon: 'delete_outline',
    context: [{ label: 'Mã vụ nuôi', value: item.batch_code, code: true }],
    confirmLabel: 'Xóa vụ nuôi',
    async onConfirm() {
      if (version !== contextVersion || !canRemoveBatch.value || saving.value || loading.value) return
      try {
        await store.remove(farmId.value, pondId.value, item.id)
        if (version !== contextVersion) return
        notify('success', { title: 'Đã xóa vụ nuôi', description: `Vụ ${item.batch_code} đã được xóa khỏi hệ thống.` })
      } catch { if (version === contextVersion) notify('error', error.value || 'Không thể xóa vụ nuôi.') }
    },
  })
}

async function loadContext() {
  const version = ++contextVersion; ++historyVersion
  loadError.value = ''
  const farm = farmId.value; const pond = pondId.value
  detailId.value = ''; showForm.value = false; reset(); historyTitle.value = ''; historyItems.value = []; historyLoading.value = false; harvestBatchId.value = null; query.value = ''; filterStatus.value = ''; filterSpecies.value = ''
  await Promise.all([store.load(farm, pond), pondsStore.load(farm)])
  if (version === contextVersion) loadError.value = error.value
}
watch(() => `${farmId.value}/${pondId.value}`, loadContext, { immediate: true })

onUnmounted(() => { ++contextVersion; ++historyVersion })
</script>

<template>
  <main class="page-container" :class="{ 'farmer-v2-page': farmer }" :aria-busy="loading">

    <FarmerHero v-if="farmer" title="Vụ nuôi" :context="[farmName, pondName].filter(Boolean).join(' · ')"
      description="Theo dõi vụ nuôi, nhật ký và thu hoạch.">
      <template #actions>
        <va-button v-if="canCreateBatch" icon="add" :disabled="loading || saving || Boolean(occupyingBatch) || Boolean(loadError)"
          :aria-describedby="occupyingBatch ? 'pond-occupancy' : undefined" @click="openCreate">Thêm vụ nuôi</va-button>
      </template>
    </FarmerHero>
    <PageHeader v-else title="Vụ nuôi" :context="pondName" description="Theo dõi vụ nuôi, nhật ký chăm sóc và các lô thu hoạch.">
      <template #actions>
        <div v-if="canCreateBatch" class="create-controls">
          <va-button icon="add" :disabled="loading || saving || Boolean(occupyingBatch) || Boolean(loadError)"
            :aria-describedby="occupyingBatch ? 'pond-occupancy' : undefined" @click="openCreate">Tạo vụ nuôi mới</va-button>
          <div v-if="occupyingBatch" id="pond-occupancy" class="pond-occupancy" role="status">
            <va-icon name="water" aria-hidden="true" />
            <div>
              <strong>Ao đang có vụ {{ occupyingBatch.batch_code }}</strong>
              <span>{{ STATUS_LABELS[occupyingBatch.status] }} · Thêm vụ sau khi vụ này thu cuối hoặc được hủy.</span>
            </div>
          </div>
        </div>
      </template>
    </PageHeader>

    <aside v-if="farmer && occupyingBatch" id="pond-occupancy" class="farmer-occupancy" role="status">
      <VaIcon name="info_outline" aria-hidden="true" />
      <div>
        <strong>Ao đang có vụ nuôi</strong>
        <div class="farmer-occupancy-batch">
          <span class="farmer-code" :title="occupyingBatch.batch_code">{{ occupyingBatch.batch_code }}</span>
          <span class="farmer-visually-hidden"> · </span>
          <span class="farmer-status" :data-status="occupyingBatch.status">{{ STATUS_LABELS[occupyingBatch.status] }}</span>
        </div>
        <p v-if="canCreateBatch">Thêm vụ sau thu hoạch cuối hoặc hủy vụ.</p>
      </div>
    </aside>

    <!-- Alerts -->
    <va-alert v-if="loadError" color="danger" class="mb-4" icon="warning" outline closeable role="alert">
      {{ loadError }} <va-button preset="secondary" size="small" @click="loadContext()">Thử lại</va-button>
    </va-alert>

    <FarmerMetrics v-if="farmer && !loading && !loadError" :metrics="metrics" aria-label="Tóm tắt vụ nuôi" />
    <CollectionToolbar :board="farmer" :farmer="farmer" :status-counts="farmer && !loading && !loadError ? statusCounts : undefined" v-model:query="query" v-model:status="filterStatus" v-model:page="listPage"
      class="batch-toolbar" :statuses="statusOptions" :total="filteredItems.length" :page-size="listPageSize"
      :loading="loading" :extra-filters-active="Boolean(filterSpecies)"
      :search-placeholder="farmer ? 'Mã vụ, loài nuôi…' : undefined"
      label="vụ nuôi" @clear="filterSpecies = ''">
      <template v-if="farmer" #filters>
        <label class="species-filter">Loài nuôi
          <select v-model="filterSpecies" aria-label="Loài nuôi">
            <option value="">Tất cả loài</option>
            <option v-for="species in speciesOptions" :key="species.value" :value="species.value">{{ species.label }}</option>
          </select>
        </label>
      </template>
    <div v-if="loading && farmer" class="farmer-records" role="status">
      <span class="farmer-visually-hidden">Đang tải vụ nuôi</span>
      <div v-for="index in 3" :key="index" class="farmer-record farmer-skeleton" aria-hidden="true"><span /><span /><span /></div>
    </div>
    <LoadingState v-else-if="loading" />
    <template v-else>
      <!-- Empty State -->
      <EmptyState v-if="!loading && !loadError && !items.length" title="Chưa có vụ nuôi nào" :description="canCreateBatch ? 'Tạo vụ nuôi đầu tiên để theo dõi quá trình nuôi trong ao này.' : undefined" icon="set_meal">
        <va-button v-if="canCreateBatch" icon="add" @click="openCreate">Tạo vụ nuôi mới</va-button>
      </EmptyState>
      <EmptyState v-else-if="!loading && !loadError && !filteredItems.length" title="Không có vụ nuôi phù hợp" description="Thử đổi từ khóa hoặc trạng thái." />

      <ul v-else-if="farmer && visibleItems.length" class="farmer-records" aria-label="Danh sách vụ nuôi">
        <li v-for="item in visibleItems" :key="item.id" class="farmer-record farmer-record--batch">
          <div class="farmer-record-art" :data-species="item.species" aria-hidden="true" />
          <div class="farmer-record-body">
            <div class="farmer-record-heading">
              <h2>{{ SPECIES_LABELS[item.species] }}</h2>
              <span class="farmer-status" :data-status="item.status">{{ STATUS_LABELS[item.status] }}</span>
            </div>
            <p class="farmer-record-meta"><VaIcon name="tag" aria-hidden="true" /><span class="farmer-code" :title="item.batch_code">{{ item.batch_code }}</span></p>
            <dl class="farmer-record-facts">
              <div><dt><VaIcon name="event" aria-hidden="true" />{{ item.status === 'PREPARING' ? 'Dự kiến thả giống' : 'Ngày thả giống' }}</dt><dd><span class="farmer-date">{{ displayDate(item.stocking_date) }}</span></dd></div>
              <div><dt><VaIcon name="layers" aria-hidden="true" />Số lượng giống</dt><dd>{{ item.seed_quantity.toLocaleString('vi-VN') }} con</dd></div>
              <div><dt><VaIcon name="event_available" aria-hidden="true" />Dự kiến thu hoạch</dt><dd><span class="farmer-date">{{ displayDate(item.expected_harvest_date) }}</span></dd></div>
            </dl>
          </div>
          <div class="farmer-record-actions" :class="{ 'farmer-record-actions--operating': harvestableStatuses.has(item.status) }">
            <va-button v-if="canEditBatch && item.status === 'PREPARING'" icon="play_arrow"
              :disabled="saving" @click="openStart(item)">Bắt đầu nuôi</va-button>
            <template v-else-if="harvestableStatuses.has(item.status)">
              <va-button preset="secondary" icon="edit_note"
                :to="{ name: 'farming-logs', params: { farmId, pondId, batchId: item.id } }">Nhật ký</va-button>
              <va-button icon="agriculture" @click="harvestBatchId = item.id">Thu hoạch &amp; Lô</va-button>
            </template>
            <va-button v-else preset="secondary" icon="info_outline" @click="openDetail(item)">Chi tiết</va-button>
            <details class="farmer-record-menu" name="batch-actions" @keydown.esc.stop="chooseAction($event)">
              <summary :aria-label="'Thao tác khác cho vụ ' + item.batch_code"><va-icon name="more_horiz" aria-hidden="true" /></summary>
              <div class="farmer-menu-items">
                <button v-if="harvestableStatuses.has(item.status) || (canEditBatch && item.status === 'PREPARING')"
                  type="button" @click="chooseAction($event, () => openDetail(item))">Xem chi tiết</button>
                <template v-if="!harvestableStatuses.has(item.status)">
                  <RouterLink :to="{ name: 'farming-logs', params: { farmId, pondId, batchId: item.id } }">Xem nhật ký</RouterLink>
                  <button type="button" @click="chooseAction($event, () => harvestBatchId = item.id)">Xem thu hoạch &amp; Lô</button>
                </template>
                <button type="button" @click="chooseAction($event, () => openDetail(item, 'history'))">Lịch sử phiên bản</button>
                <button v-if="canEditBatch" type="button" :disabled="saving" @click="chooseAction($event, () => openEdit(item))">Đính chính</button>
                <button v-if="canRemoveBatch" type="button" :disabled="saving" class="is-danger" @click="chooseAction($event, () => remove(item))">Xóa vụ nuôi</button>
              </div>
            </details>
          </div>
          <p v-if="item.status === 'PREPARING'" class="farmer-batch-hint"><VaIcon name="info_outline" aria-hidden="true" />
            {{ canEditBatch ? 'Bắt đầu nuôi trước khi ghi nhật ký mới hoặc thu hoạch.' : startRecordingHint(false) }}
          </p>
        </li>
      </ul>

      <!-- Lưới Card -->
      <div v-else-if="!farmer && visibleItems.length" class="batch-grid">
        <va-card v-for="item in visibleItems" :key="item.id" class="batch-card hover-elevation">
          <va-card-content>
            <div class="card-top">
              <div class="batch-code-badge">
                <va-icon name="tag" size="small" class="mr-1" />
                <strong>{{ item.batch_code }}</strong>
              </div>
              <va-badge :color="statusColors[item.status] || 'primary'" class="status-badge" :text="STATUS_LABELS[item.status]" />
            </div>

            <h2 class="species-title">
              <va-icon name="pets" size="small" color="secondary" class="mr-1" />
              {{ SPECIES_LABELS[item.species] }}
            </h2>

            <div class="stats-grid">
              <div class="stat-item">
                <span class="stat-label">{{ item.status === 'PREPARING' ? 'Ngày dự kiến thả giống' : 'Ngày thả giống' }}</span>
                <span class="stat-value">{{ displayDate(item.stocking_date) }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">Số lượng giống</span>
                <span class="stat-value">{{ item.seed_quantity.toLocaleString('vi-VN') }}</span>
              </div>
              <div class="stat-item full-width mt-2">
                <span class="stat-label">Dự kiến thu hoạch</span>
                <span class="stat-value highlight">
                  <va-icon name="event" size="small" class="mr-1 text-info" />
                  {{ displayDate(item.expected_harvest_date) }}
                </span>
              </div>
            </div>
          </va-card-content>

          <!-- Footer Actions -->
          <div class="card-actions batch-actions">
            <va-button v-if="canEditBatch && item.status === 'PREPARING'" icon="play_arrow"
              :disabled="saving" @click="openStart(item)">Bắt đầu nuôi</va-button>
            <va-button preset="primary" icon="edit_document" class="flex-1"
              @click="router.push({ name: 'farming-logs', params: { farmId, pondId, batchId: item.id } })">
              Nhật ký
            </va-button>
            <va-button preset="secondary" icon="agriculture" aria-label="Thu hoạch và lô hàng" @click="harvestBatchId = item.id">Thu hoạch và lô</va-button>
            <div class="batch-secondary-actions">
              <va-button v-if="canEditBatch" preset="plain" size="small" icon="edit" color="secondary" @click="openEdit(item)">Đính chính</va-button>
              <va-button preset="plain" size="small" icon="history" color="secondary" @click="openHistory(item)">Lịch sử</va-button>
              <va-button v-if="canRemoveBatch" preset="plain" size="small" icon="delete" color="danger" aria-label="Xóa vụ nuôi" @click="remove(item)" />
            </div>
            <small v-if="item.status === 'PREPARING'" class="row-hint">{{ startRecordingHint(canEditBatch) }}</small>
          </div>
        </va-card>
      </div>
    </template>

    </CollectionToolbar>

    <BatchDetailDrawer v-if="detailBatch" :key="detailBatch.id" :batch="detailBatch"
      :farm-id="farmId" :pond-id="pondId" :pond="pond" :initial-section="detailSection"
      :badge-color="statusColors[detailBatch.status] ?? 'primary'"
      @close="detailId = ''"
      @edit="openEdit(detailBatch); detailId = ''"
      @start="openStart(detailBatch); detailId = ''"
      @harvest="harvestBatchId = detailBatch.id; detailId = ''" />

    <HarvestModal v-if="harvestBatch" :key="harvestBatch.id" :batch="harvestBatch" :farm-id="farmId" :pond-id="pondId"
      :permissions="permissions" :initial-section="route.query.view === 'lots' ? 'lots' : 'harvest'" @close="closeHarvest" @updated="updateHarvestBatch" />

    <!-- Modal Form -->
    <va-modal :class="{ 'farmer-modal farmer-v2-modal': farmer, 'farmer-start-sheet': farmer && starting }" title="batch-form-title" :model-value="showForm" @update:model-value="(open: boolean) => { if (!open) close() }"
      :size="starting ? 'small' : undefined" :mobile-fullscreen="farmer && !starting" :before-close="formDismiss"
      close-button aria-close-label="Đóng biểu mẫu" :no-dismiss="saving" hide-default-actions overlay-opacity="0.5">
      <template #header>
        <h2 id="batch-form-title" class="modal-title">{{ starting ? 'Bắt đầu nuôi' : editingId ? 'Đính chính vụ nuôi' : 'Tạo vụ nuôi mới' }}</h2>
      </template>

      <form @submit.prevent="submit" class="modern-form">
        <div v-if="editingBatch" class="generated-code col-span-2"><span>Mã vụ nuôi</span><strong>{{ editingBatch.batch_code }}</strong><small v-if="starting">Ngày dự kiến thả giống {{ displayDate(editingBatch.stocking_date) }}</small><small v-else>Mã vụ được hệ thống tạo tự động và không thể sửa.</small></div>
        <p v-else class="generated-code-hint col-span-2">Mã vụ nuôi sẽ được tạo tự động khi lưu.</p>

        <template v-if="!starting">
        <h3 class="form-section-heading">Con giống và kế hoạch nuôi</h3>
        <va-select v-model="form.species" :options="speciesOptions" value-by="value" text-by="label" label="Loài nuôi *"
          class="col-span-1" />

        <va-input v-model="form.seedSource" label="Nguồn giống" placeholder="Tên trại giống..." class="col-span-1" />

        <va-input v-model="form.seedQuantity" type="number" label="Số lượng con giống *" min="1" step="1"
          class="col-span-1" />

        <va-select v-model="form.status" :options="editingId ? correctionStatusOptions : createStatusOptions" value-by="value" text-by="label"
          label="Trạng thái" class="col-span-2" />
        <p v-if="editingBatch?.status === 'PREPARING'" class="row-hint col-span-2">{{ startRecordingHint(canEditBatch) }}</p>
        </template>
        <p v-else class="row-hint col-span-2">Xác nhận ngày đã thả giống để chuyển vụ sang Đang nuôi và mở ghi nhật ký, thu hoạch.</p>
        <h3 v-if="!starting" class="form-section-heading">Lịch thả giống và thu hoạch</h3>
        <VietnamDateField v-model="form.stockingDate" required :min="stockingMin" :max="stockingMax" :error="stockingError"
          :label="starting ? 'Ngày thả giống thực tế *' : form.status === 'PREPARING' ? 'Ngày dự kiến thả giống *' : 'Ngày thả giống *'" class="col-span-1" />

        <VietnamDateField v-model="form.expectedHarvestDate" label="Ngày dự kiến thu hoạch" class="col-span-1"
          :min="expectedMin" :max="expectedMax" :allowed-days="day => !form.stockingDate || !overlaps(form.stockingDate, day)"
          :error="expectedError" />

        <template v-if="!starting">
        <template v-if="needsEmptyConfirmation">
          <h3 class="form-section-heading">Xác nhận hủy vụ</h3>
          <VietnamDateField v-model="cancellation.cancelledEndDate" label="Ngày ao trống *" required
            :min="form.stockingDate" :max="today" :error="cancellationError" class="col-span-1" />
          <va-checkbox v-model="cancellation.pondEmptyConfirmed" label="Xác nhận ao đã trống" class="col-span-1" />
        </template>
        <p v-if="editingBatch?.cancelled_end_date" class="col-span-2">
          Ngày ao trống {{ displayDate(editingBatch.cancelled_end_date) }}
        </p>
        <div v-if="editingId" class="harvest-section col-span-2">
          <p v-if="checkingHarvest" role="status">Đang kiểm tra các đợt thu hoạch…</p>
          <p v-else-if="!correctionLots" role="status">Chưa kiểm tra được các đợt thu hoạch. Trạng thái vụ được giữ nguyên.</p>
          <p v-if="editingBatch?.status !== 'PREPARING'">Để ghi ngày và sản lượng thực tế, dùng Thu hoạch &amp; Lô.</p>
          <va-button type="button" preset="secondary" :disabled="saving" @click="openHarvestFromCorrection">Mở Thu hoạch &amp; Lô</va-button>
        </div>

        <template v-if="canEnterHarvest">
          <div class="harvest-section col-span-2">
            <h3 class="section-title">Thông tin thu hoạch thực tế</h3>
            <div class="harvest-grid">
              <VietnamDateField v-model="form.actualHarvestDate" label="Ngày kết thúc thu hoạch" readonly />
              <DecimalField v-model="form.yieldQuantity" label="Sản lượng thu hoạch (kg)" readonly />
            </div>
          </div>
        </template>

        <h3 class="form-section-heading">Thông tin bổ sung</h3>
        <va-textarea v-model="form.note" label="Ghi chú" placeholder="Thông tin thêm..." class="col-span-2" />

        <va-textarea v-if="editingId" v-model="correctionReason" label="Lý do đính chính *"
          placeholder="Ví dụ: Nhập sai số lượng con giống" minlength="3" maxlength="1000" class="col-span-2" />
        </template>

        <p v-if="formError" class="form-feedback col-span-2" role="alert"><va-icon name="info" size="small" aria-hidden="true" /> {{ formError }}</p>

        <div class="form-actions col-span-2">
          <va-button preset="secondary" type="button" color="secondary" :disabled="saving" @click="formDismiss(close)">
            Hủy
          </va-button>
          <va-button type="submit" :loading="saving" :disabled="saving" color="primary">
            {{ starting ? 'Xác nhận bắt đầu nuôi' : editingId ? 'Đính chính và ghi blockchain' : 'Tạo và ghi blockchain' }}
          </va-button>
        </div>
      </form>
    </va-modal>

    <va-modal :class="{ 'farmer-modal': farmer }" title="batch-history-title" :mobile-fullscreen="false" :model-value="Boolean(historyTitle)" hide-default-actions size="large"
      @update:model-value="toggleHistory">
      <template #header>
        <h2 id="batch-history-title" class="modal-title">Lịch sử vụ {{ historyTitle }}</h2>
      </template>
      <va-inner-loading :loading="historyLoading">
        <BatchVersionList v-if="historyTitle" :key="historyBatchId" :versions="historyItems" :loading="historyLoading"
          :verify="() => store.history(farmId, pondId, historyBatchId, true)" />
      </va-inner-loading>
      <div class="form-actions">
        <va-button preset="secondary" @click="historyTitle = ''">Đóng</va-button>
      </div>
    </va-modal>
  </main>
</template>

<style scoped>
.create-controls { display: grid; justify-items: end; gap: var(--app-space-2); min-width: 0; }
.pond-occupancy {
  display: flex; align-items: flex-start; gap: var(--app-space-2); max-width: 390px;
  padding: var(--app-space-2) var(--app-space-3); color: var(--app-primary-dark);
  background: var(--app-primary-soft); border-radius: var(--app-radius); overflow-wrap: anywhere;
}
.pond-occupancy strong, .pond-occupancy span { display: block; }
.pond-occupancy span, .row-hint { color: var(--app-muted); font-size: .875rem; line-height: 1.45; }
.row-hint { flex-basis: 100%; }
.form-feedback {
  display: flex; align-items: baseline; gap: var(--app-space-2); margin: 0;
  padding: var(--app-space-2) var(--app-space-3); border-radius: var(--app-radius);
  background: var(--app-warning-soft); color: var(--app-warning);
}
@media (max-width: 640px) {
  .create-controls { justify-items: start; }
}
.species-filter select { width: 100%; }
.farmer-skeleton { grid-template-columns: repeat(3, minmax(0, 1fr)); min-height: 82px; }
.farmer-skeleton span { height: 16px; border-radius: 8px; background: var(--app-canvas); }
.batch-secondary-actions { width: 100%; display: flex; gap: 4px; align-items: center; border-top: 1px solid var(--app-line); padding-top: 8px; margin-top: 4px; flex-wrap: wrap; }
.batch-secondary-actions :last-child { margin-left: auto; }

.page-container {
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
.batch-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 1.5rem;
}

/* Cards */
.batch-card {
  border-radius: 16px;
  border: 1px solid var(--app-line);
  box-shadow: none;
  transition: border-color var(--app-motion);
  display: flex;
  flex-direction: column;
}

.batch-card:hover {
  transform: none;
  box-shadow: none;
  border-color: #cbd5e1;
}

.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1rem;
}

.batch-code-badge {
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

.species-title {
  display: flex;
  align-items: center;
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

.stat-value.highlight {
  display: flex;
  align-items: center;
  color: #0284c7;
}

/* Card Actions */
.card-actions {
  display: flex;
  flex-wrap: wrap;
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





.harvest-section {
  background: var(--app-canvas);
  border: 1px dashed #cbd5e1;
  padding: 1.25rem;
  border-radius: 12px;
}

.section-title {
  margin: 0 0 1rem;
  font-size: 1rem;
  font-weight: 700;
  color: var(--app-primary);
}

.harvest-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1.25rem;
}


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

  .batch-grid {
    grid-template-columns: 1fr;
  }

  .harvest-grid,
  .version-list {
    grid-template-columns: 1fr;
    min-width: 100%;
  }

}
</style>
