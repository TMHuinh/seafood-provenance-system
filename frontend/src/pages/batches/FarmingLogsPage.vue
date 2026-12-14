<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate, vietnamDateTime as toDatetimeLocal, vietnamDay } from '../../utils/vietnam-date'
import { notify } from '../../components/feedback'
import { draftDismiss, dismissOnBackdrop } from '../../components/overlay-dismiss'
import { detailsRows } from './farming-log-details'
import { canEditFarmingLog } from './farming-log-permissions'
import { recordingStatuses, startRecordingHint } from './batch-lifecycle'
import LoadingState from '../../components/LoadingState.vue'
import DecimalField from '../../components/DecimalField.vue'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import IntegrityRefreshAction from '../../components/IntegrityRefreshAction.vue'
import IntegrityStatus from '../../components/IntegrityStatus.vue'
import IntegritySummary from '../../components/IntegritySummary.vue'
import { integrityState } from '../../components/integrity-status'
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import { computed, reactive, ref, watch, onUnmounted, nextTick } from 'vue'
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'
import {
  VaButton, VaModal, VaInput, VaSelect,
  VaAlert, VaCard, VaCardContent, VaBadge, VaIcon, VaTextarea
} from 'vuestic-ui'
import { useAuthStore } from '../../stores/auth.store'
import { usePondsStore } from '../../stores/ponds.store'
import { usePondBatchesStore } from '../../stores/pond-batches.store'
import { useFarmingLogsStore } from '../../stores/farming-logs.store'
import { api, ApiError } from '../../api/client'
import { FARMING_LOG_TYPE_LABELS, SPECIES_LABELS, STATUS_LABELS, type BatchItem, type FarmResponse, type FarmingLog, type FarmingLogHistoryResponse, type FarmingLogInput, type FarmingLogType, type FarmingLogVerifyResponse } from '../../types'

const auth = useAuthStore()
const farmer = computed(() => auth.user?.role === 'FARMER')
const router = useRouter()
const route = useRoute(); const logStore = useFarmingLogsStore(); const pondsStore = usePondsStore(); const batchesStore = usePondBatchesStore()
const { items, loading, saving, verifying } = storeToRefs(logStore)
const farmId = computed(() => String(route.params.farmId)); const pondId = computed(() => String(route.params.pondId)); const batchId = computed(() => String(route.params.batchId))
const farmName = ref(''); const pondName = ref(''); const batchInfo = ref<BatchItem | null>(null); const error = ref('')
const permissions = ref<string[]>([])
const canCreateLog = computed(() => permissions.value.includes('LOG_CREATE'))
const canRecordLog = computed(() => canCreateLog.value && recordingStatuses.has(batchInfo.value?.status ?? ''))
const preparingHint = computed(() => startRecordingHint(permissions.value.includes('BATCH_EDIT')))
const logRecordingHint = computed(() => {
  const batch = batchInfo.value
  if (!batch || recordingStatuses.has(batch.status)) return ''
  return batch.status === 'PREPARING' ? preparingHint.value : 'Vụ đã kết thúc. Có thể xem và xử lý nhật ký đã lưu.'
})
const canConfirmLog = computed(() => permissions.value.includes('LOG_CONFIRM'))
const managesPond = computed(() => auth.user?.role === 'ADMIN' || permissions.value.includes('MANAGE'))
const canRevokeLog = computed(() => managesPond.value && canConfirmLog.value)
const canEditLog = (log: FarmingLog) => batchInfo.value?.status !== 'PREPARING' && canEditFarmingLog(log.lifecycle_status, permissions.value, {
  managesPond: managesPond.value,
  isAuthor: log.created_by === auth.user?.id,
})
const confirmationIssue = (log: FarmingLog) => log.validation_issue || (batchInfo.value?.status === 'PREPARING' ? preparingHint.value : '')
const logIssueHint = (log: FarmingLog) => batchInfo.value?.status === 'PREPARING' ? preparingHint.value
  : log.lifecycle_status === 'DRAFT'
    ? (canEditLog(log) ? 'Chỉnh sửa bản nháp trước khi xác nhận.' : 'Nhờ người phụ trách chỉnh sửa bản nháp.')
    : 'Đối chiếu thời gian và nội dung trước khi đính chính hoặc thu hồi.'
let contextVersion = 0; let historyVersion = 0; let verifyVersion = 0
const showForm = ref(false); const formError = ref('')
const formConflict = ref(false); const conflictReloading = ref(false); const reloadedLog = ref<FarmingLog | null>(null)
const confirmTarget = ref<FarmingLog | null>(null)
const confirmBlocked = computed(() => {
  if (!confirmTarget.value) return ''
  const current = items.value.find(log => log.id === confirmTarget.value?.id)
  return current?.lifecycle_status === 'DRAFT'
    ? confirmationIssue(current) : 'Nhật ký đã thay đổi. Quay lại danh sách để kiểm tra.'
})
const imageUploading = ref(false); const imageError = ref('')
const editingId = ref<string | null>(null)
const editingMode = ref<'DRAFT' | 'CORRECTION'>('DRAFT'); const historyResult = ref<FarmingLogHistoryResponse | null>(null)
const historyTarget = ref(''); const historyChecking = ref(false)
const verifyResults = ref<FarmingLogVerifyResponse | null>(null); const verifyError = ref('')
const verifiedChecks = ref<Record<string, FarmingLogVerifyResponse['details'][number]>>({})
function logCheckStatuses(item: FarmingLogVerifyResponse['details'][number]) {
  return [item.currentIntegrity, item.versionIntegrity, item.revocationIntegrity]
    .flatMap(check => check ? [check.verificationStatus] : [])
}
const scopeStatuses = computed(() => verifyResults.value?.details.filter(item => item.status !== 'DRAFT').flatMap(logCheckStatuses) ?? [])

const showHistoryModal = computed({ get: () => !!historyResult.value, set: (val) => {
  if (!val) { ++historyVersion; historyResult.value = null; historyChecking.value = false }
} })
const showVerifyModal = computed({ get: () => !!verifyResults.value, set: (val) => {
  if (!val) { ++verifyVersion; verifyResults.value = null }
} })

const activityIcons: Record<FarmingLogType, string> = {
  WATER_QUALITY: 'water_drop', ENVIRONMENT: 'waves', FEEDING: 'rice_bowl',
  MEDICINE: 'medication', CARE: 'favorite_border', MORTALITY: 'monitor_heart', OTHER: 'edit_note',
}
const logTypes = Object.entries(FARMING_LOG_TYPE_LABELS).map(([value, label]) => ({ value: value as FarmingLogType, label }))
const form = reactive({ logType: 'FEEDING' as FarmingLogType, logDate: '', feedType: '', feedAmount: '' as string | number, temperature: '' as string | number, salinity: '' as string | number, ph: '' as string | number, dissolvedOxygen: '' as string | number, medicineName: '', dose: '', mortalityCount: '' as string | number, cause: '', description: '', imageUrl: '', correctionReason: '' })
const formTitle = computed(() => editingId.value
  ? (editingMode.value === 'CORRECTION' ? 'Đính chính nhật ký' : 'Chỉnh sửa bản nháp')
  : 'Ghi nhật ký nuôi')
const logContext = computed(() => [farmName.value, pondName.value, batchInfo.value?.batch_code].filter(Boolean).join(' · '))
const contextMetrics = computed(() => {
  const batch = batchInfo.value
  return batch ? [
    { label: 'Ao nuôi', value: pondName.value, icon: 'waves', tone: 'blue' },
    { label: 'Vụ nuôi', value: batch.batch_code, icon: 'event', tone: 'blue' },
    { label: 'Loài nuôi', value: SPECIES_LABELS[batch.species], icon: 'set_meal', tone: 'green' },
    { label: 'Trạng thái vụ', value: STATUS_LABELS[batch.status], icon: 'layers', tone: 'amber' },
  ] : []
})
const numeric = (value: string | number) => value === '' ? null : Number(value)

const query = ref(''); const filterStatus = ref(''); const listPage = ref(1); const listPageSize = 12
const filterType = ref('')
const fromDate = ref('')
const toDate = ref('')
const logDay = vietnamDay
const filterOptions = [{ value: 'DRAFT', label: 'Bản nháp' }, { value: 'CONFIRMED', label: 'Đã xác nhận' }, { value: 'REVOKED', label: 'Đã thu hồi' }]
const filteredLogs = computed(() => items.value.filter((log) => {
  if (filterType.value && log.log_type !== filterType.value) return false
  if (filterStatus.value && log.lifecycle_status !== filterStatus.value) return false
  if (fromDate.value || toDate.value) {
    const date = logDay(new Date(log.log_date))
    if ((fromDate.value && date < fromDate.value) || (toDate.value && date > toDate.value)) return false
  }
  const text = `${FARMING_LOG_TYPE_LABELS[log.log_type]} ${Object.values(log.details ?? {}).join(' ')}${farmer.value ? ' ' + log.id : ''}`
  return text.toLocaleLowerCase('vi').includes(query.value.trim().toLocaleLowerCase('vi'))
}))
watch([query, filterStatus, filterType, fromDate, toDate], () => { listPage.value = 1 })
watch(() => filteredLogs.value.length, (length) => { listPage.value = Math.min(listPage.value, Math.max(1, Math.ceil(length / listPageSize))) })
// ponytail: The batch endpoint returns the full list. Switch to server pagination when available.
const visibleLogs = computed(() => [...filteredLogs.value]
  .sort((a, b) => Date.parse(b.log_date) - Date.parse(a.log_date))
  .slice((listPage.value - 1) * listPageSize, listPage.value * listPageSize))
const detailDialog = ref<HTMLDialogElement | null>(null)
const selectedId = ref('')
const selectedLog = computed(() => items.value.find((log) => log.id === selectedId.value))
async function openDetail(log: FarmingLog) {
  selectedId.value = log.id
  await nextTick()
  if (selectedId.value === log.id && !detailDialog.value?.open) detailDialog.value?.showModal()
}
function closeDetail() {
  detailDialog.value?.close()
  selectedId.value = ''
}
function runAction(event: Event, action?: () => void) {
  const menu = (event.currentTarget as HTMLElement).closest('details')
  if (menu) {
    menu.open = false
    menu.querySelector('summary')?.focus()
  }
  action?.()
}
function actOnDetail(action: (log: FarmingLog) => void) {
  const log = selectedLog.value
  closeDetail()
  if (log) action(log)
}
function logSummary(log: FarmingLog) {
  return detailsRows(log).map((row) => row.value).join(' · ')
}

const groupedHistoryItems = computed(() => {
  if (!historyResult.value) return []
  const sorted = [...historyResult.value.items].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const groups: { date: string, items: typeof sorted }[] = []
  sorted.forEach(item => {
    const dateStr = formatVietnamDate(item.created_at)
    let group = groups.find(g => g.date === dateStr)
    if (!group) { group = { date: dateStr, items: [] }; groups.push(group) }
    group.items.push(item)
  })
  return groups
})

const groupedVerifyDetails = computed(() => {
  if (!verifyResults.value) return []
  const sorted = [...verifyResults.value.details].sort((a, b) => new Date(b.logDate).getTime() - new Date(a.logDate).getTime())
  const groups: { date: string, items: typeof sorted }[] = []
  sorted.forEach(item => {
    const dateStr = formatVietnamDate(item.logDate)
    let group = groups.find(g => g.date === dateStr)
    if (!group) { group = { date: dateStr, items: [] }; groups.push(group) }
    group.items.push(item)
  })
  return groups
})

// --------------------------------------------------

const formatDateTime = (value: string) => formatVietnamDate(value, true)

function reset() { formConflict.value = false; reloadedLog.value = null; Object.assign(form, { logType: 'FEEDING', logDate: '', feedType: '', feedAmount: '', temperature: '', salinity: '', ph: '', dissolvedOxygen: '', medicineName: '', dose: '', mortalityCount: '', cause: '', description: '', imageUrl: '', correctionReason: '' }); formError.value = ''; imageError.value = ''; imageUploading.value = false }

function chooseImage(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void uploadImage(file)
}

async function uploadImage(file: File) {
  if (imageUploading.value || saving.value) return
  imageError.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    imageError.value = 'Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP'
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    imageError.value = 'Ảnh không được lớn hơn 10 MB'
    return
  }

  const context = contextVersion
  const payload = new FormData()
  payload.append('image', file)
  imageUploading.value = true
  try {
    const result = await api.upload<{ success: boolean; imageUrl: string }>(`/farming-logs/batch/${batchId.value}/images`, payload)
    if (context === contextVersion) form.imageUrl = result.imageUrl
  } catch (error) {
    if (context === contextVersion) {
      const message = error instanceof ApiError ? error.message : 'Không thể tải ảnh lên. Vui lòng thử lại.'
      if (farmer.value) imageError.value = message
      else notify('error', message)
    }
  } finally {
    if (context === contextVersion) imageUploading.value = false
  }
}

function openCreate() { if (!canRecordLog.value || saving.value || loading.value) return; editingId.value = null; reset(); showForm.value = true }
function openEdit(log: FarmingLog) {
  if (!canEditLog(log) || saving.value || loading.value) return
  reset()
  editingId.value = log.id
  editingMode.value = log.lifecycle_status === 'DRAFT' ? 'DRAFT' : 'CORRECTION'
  const details = log.details ?? {}
  Object.assign(form, {
    logType: log.log_type,
    logDate: toDatetimeLocal(log.log_date),
    feedType: String(details.feedType ?? ''),
    feedAmount: (details.feedAmount ?? '') as string | number,
    temperature: (details.temperature ?? '') as string | number,
    salinity: (details.salinity ?? '') as string | number,
    ph: (details.ph ?? '') as string | number,
    dissolvedOxygen: (details.dissolvedOxygen ?? '') as string | number,
    medicineName: String(details.medicineName ?? ''),
    dose: String(details.dose ?? ''),
    mortalityCount: (details.mortalityCount ?? '') as string | number,
    cause: String(details.cause ?? ''),
    description: String(details.description ?? details.note ?? ''),
    imageUrl: log.image_url ?? '',
    correctionReason: '',
  })
  showForm.value = true
}
const formDismiss = draftDismiss(() => form, () => saving.value || imageUploading.value || conflictReloading.value, {
  opened: showForm,
  context: () => [{ label: 'Biểu mẫu', value: editingMode.value === 'CORRECTION' ? 'Đính chính nhật ký' : 'Nhật ký nuôi' }],
}).dismiss
function close() { showForm.value = false; editingId.value = null; editingMode.value = 'DRAFT'; reset() }

function buildDetails(): Record<string, unknown> {
  switch (form.logType) {
    case 'FEEDING': return { feedType: form.feedType.trim(), feedAmount: numeric(form.feedAmount), note: form.description.trim() || null }
    case 'WATER_QUALITY': return { temperature: numeric(form.temperature), salinity: numeric(form.salinity), ph: numeric(form.ph), dissolvedOxygen: numeric(form.dissolvedOxygen), note: form.description.trim() || null }
    case 'MEDICINE': return { medicineName: form.medicineName.trim(), dose: form.dose.trim() || null, note: form.description.trim() || null }
    case 'MORTALITY': return { mortalityCount: numeric(form.mortalityCount), cause: form.cause.trim() || null, note: form.description.trim() || null }
    default: return { description: form.description.trim() }
  }
}

function validate(): string {
  if (form.logType === 'FEEDING' && !form.feedType.trim()) return 'Vui lòng nhập loại thức ăn'
  if (form.logType === 'MEDICINE' && !form.medicineName.trim()) return 'Vui lòng nhập tên thuốc / hoá chất'
  if (form.logType === 'MORTALITY' && numeric(form.mortalityCount) === null) return 'Vui lòng nhập số con chết'
  if ((form.logType === 'CARE' || form.logType === 'ENVIRONMENT' || form.logType === 'OTHER') && !form.description.trim()) return 'Vui lòng nhập mô tả'
  return ''
}

async function submit() {
  if (saving.value || loading.value || imageUploading.value || formConflict.value) return
  const editing = items.value.find(item => item.id === editingId.value)
  if (editingId.value ? !editing || !canEditLog(editing) : !canRecordLog.value) return
  const version = contextVersion
  formError.value = ''
  if (!form.logDate) { formError.value = 'Vui lòng chọn thời gian ghi nhật ký'; return }
  const required = validate()
  if (required) { formError.value = required; return }
  if (editingId.value && editingMode.value === 'CORRECTION' && form.correctionReason.trim().length < 3) { formError.value = 'Vui lòng nhập lý do đính chính (tối thiểu 3 ký tự)'; return }

  const parsedDate = new Date(form.logDate + '+07:00')
  if (Number.isNaN(parsedDate.getTime())) { formError.value = 'Thời gian nhật ký không hợp lệ'; return }
  const isoLogDate = parsedDate.toISOString()

  const input: FarmingLogInput = { 
    batchId: batchId.value, 
    logType: form.logType, 
    logDate: isoLogDate, 
    details: buildDetails(), 
    imageUrl: form.imageUrl.trim() || null, 
    correctionReason: editingId.value ? form.correctionReason.trim() : undefined 
  }
  
  try {
    if (editingId.value) {
      const current = items.value.find((item) => item.id === editingId.value)
      if (editingMode.value === 'CORRECTION' && current) await logStore.correct(editingId.value, { ...input, expectedVersion: current.current_version })
      else await logStore.update(editingId.value, input)
      if (version !== contextVersion) return
      verifiedChecks.value = {}
      notify('success', editingMode.value === 'CORRECTION' ? 'Đã lưu phiên bản đính chính. Bằng chứng Blockchain được xử lý riêng và tự thử lại khi cần.' : 'Đã lưu thay đổi bản nháp')
    } else {
      await logStore.create(input)
      if (version !== contextVersion) return
      notify('success', 'Đã lưu bản nháp')
    }
    close()
  } catch (cause) { if (version === contextVersion) {
    const message = logStore.error || 'Không lưu được nhật ký.'
    if (farmer.value && editingId.value && cause instanceof ApiError && cause.status === 409) {
      formError.value = message
      formConflict.value = true
    } else notify('error', message)
  } }
}
async function reloadLogForConflict() {
  if (conflictReloading.value || !editingId.value) return
  const version = contextVersion; const id = editingId.value
  conflictReloading.value = true
  await logStore.load(batchId.value)
  if (version === contextVersion) {
    const current = items.value.find(item => item.id === id)
    if (logStore.error) formError.value = logStore.error
    else if (!current || !canEditLog(current)) formError.value = 'Nhật ký không còn có thể chỉnh sửa trong phạm vi hiện tại. Bản nhập vẫn được giữ để bạn sao chép.'
    else {
      reloadedLog.value = current
      editingMode.value = current.lifecycle_status === 'CONFIRMED' ? 'CORRECTION' : 'DRAFT'
      formConflict.value = false
      formError.value = 'Đã tải phiên bản hiện hành. Hãy so sánh trước khi lưu bản nhập của bạn.'
    }
    conflictReloading.value = false
  }
}

function requestLogConfirmation(log: FarmingLog) {
  if (!canConfirmLog.value || log.lifecycle_status !== 'DRAFT' || confirmationIssue(log) || saving.value || loading.value) return
  if (!farmer.value) {
    void confirmLog(log)
    return
  }
  confirmTarget.value = log
}

async function confirmLog(log: FarmingLog) {
  const current = items.value.find(item => item.id === log.id)
  if (!canConfirmLog.value || !current || current.lifecycle_status !== 'DRAFT' || confirmationIssue(current) || saving.value || loading.value) return
  const version = contextVersion
  try {
    await logStore.confirm(log.id)
    if (version === contextVersion) {
      confirmTarget.value = null
      verifiedChecks.value = {}
      notify('success', 'Đã xác nhận nhật ký. Bằng chứng Blockchain được xử lý riêng và tự thử lại khi cần.')
    }
  }
  catch {
    if (version === contextVersion) {
      notify('error', logStore.error || 'Không xác nhận được nhật ký.')
    }
  }
}
const showRevoke = ref(false)
const revokeTarget = ref('')
const revokeReason = ref('')
function openRevoke(log: FarmingLog) {
  if (!canRevokeLog.value || log.lifecycle_status !== 'CONFIRMED') return
  revokeTarget.value = log.id
  revokeReason.value = ''
  showRevoke.value = true
}
async function revokeLog() {
  const reason = revokeReason.value.trim()
  if (!canRevokeLog.value || saving.value || loading.value || !reason) return
  const version = contextVersion
  try {
    await logStore.revoke(revokeTarget.value, reason)
    if (version !== contextVersion) return
    verifiedChecks.value = {}
    showRevoke.value = false
    notify('success', 'Đã thu hồi nhật ký')
  } catch {
    if (version === contextVersion) {
      showRevoke.value = false
      notify('error', logStore.error || 'Không thu hồi được nhật ký.')
    }
  }
}
function showHistory(log: FarmingLog) { return loadHistory(log.id) }
async function loadHistory(id: string, verify = false) {
  if (verify && historyChecking.value) return
  const context = contextVersion; const version = ++historyVersion
  historyChecking.value = verify
  try {
    const result = await logStore.history(id, verify)
    if (context === contextVersion && version === historyVersion) {
      historyTarget.value = id
      historyResult.value = result
    }
  }
  catch { if (context === contextVersion && version === historyVersion) notify('error', logStore.error || 'Không tải được lịch sử nhật ký.') }
  finally { if (context === contextVersion && version === historyVersion) historyChecking.value = false }
}
async function checkSync() {
  if (loading.value || verifying.value || !batchInfo.value) return
  const context = contextVersion; const version = ++verifyVersion
  verifyError.value = ''
  try {
    const result = await logStore.verify(batchId.value)
    if (context !== contextVersion || version !== verifyVersion) return
    verifyResults.value = result
    verifiedChecks.value = Object.fromEntries(result.details.map(item => [item.id, item]))
  } catch {
    if (context === contextVersion && version === verifyVersion) {
      verifyError.value = logStore.error
      if (!verifyResults.value) notify('error', verifyError.value || 'Không thể xác thực nhật ký.')
    }
  }
}
async function loadContext() {
  const version = ++contextVersion; ++historyVersion; ++verifyVersion
  const farm = farmId.value; const pond = pondId.value; const batch = batchId.value
  showForm.value = false; editingId.value = null; editingMode.value = 'DRAFT'; reset()
  closeDetail()
  showRevoke.value = false
  confirmTarget.value = null
  conflictReloading.value = false
  query.value = ''; filterStatus.value = ''; filterType.value = ''; fromDate.value = ''; toDate.value = ''; listPage.value = 1
  farmName.value = ''; pondName.value = ''; batchInfo.value = null; historyResult.value = null; historyChecking.value = false
  verifyResults.value = null; verifiedChecks.value = {}; verifyError.value = ''; error.value = ''
  permissions.value = []
  // Hide and invalidate old logs while validating the complete parent chain.
  logStore.requestVersion++; logStore.items = []; logStore.scope = ''; logStore.loading = true
  try {
    await pondsStore.load(farm)
    if (version !== contextVersion) return
    const selectedPond = pondsStore.items.find((item) => item.id === pond)
    if (pondsStore.error || !selectedPond) throw new Error(pondsStore.error || 'Ao nuôi không thuộc cơ sở trong đường dẫn')
    pondName.value = selectedPond.pond_name
    permissions.value = selectedPond.permissions ?? []
    await batchesStore.load(farm, pond)
    if (version !== contextVersion) return
    const selectedBatch = batchesStore.items.find((item) => item.id === batch)
    if (batchesStore.error || !selectedBatch) throw new Error(batchesStore.error || 'Vụ nuôi không thuộc ao trong đường dẫn')
    batchInfo.value = selectedBatch
    const [farmResult] = await Promise.allSettled([
      api.get<FarmResponse>(`/farms/${farm}`),
      logStore.load(batch),
    ])
    if (version === contextVersion && farmResult.status === 'fulfilled') farmName.value = farmResult.value.farm.farm_name
    if (version === contextVersion) error.value = logStore.error
  } catch (cause) {
    if (version === contextVersion) {
      logStore.items = []; logStore.scope = ''
      error.value = cause instanceof Error ? cause.message : 'Không tải được thông tin vụ nuôi'
    }
  } finally { if (version === contextVersion) logStore.loading = false }

}
watch(() => `${farmId.value}/${pondId.value}/${batchId.value}`, loadContext, { immediate: true })
watch([() => route.query.create, batchInfo, loading, canCreateLog], ([create, batch, pending, mayCreate]) => {
  if (create !== 'log' || !batch || pending || error.value) return
  if (mayCreate) openCreate()
  const { create: requested, ...query } = route.query
  if (requested) void router.replace({ query })
})

watch([() => route.query.logId, batchInfo, loading], ([requested, batch, pending]) => {
  if (typeof requested !== 'string' || !batch || pending || error.value) return
  const log = items.value.find(item => item.id === requested)
  if (log) void openDetail(log)
  else notify('warning', 'Không tìm thấy nhật ký trong vụ nuôi này.')
  const query = { ...route.query }
  delete query.logId
  void router.replace({ query })
})

// Helpers màu sắc
const lifecycleColors: Record<string, string> = { DRAFT: 'secondary', CONFIRMED: 'success', REVOKED: 'danger' }
const lifecycleLabels: Record<string, string> = { DRAFT: 'Bản nháp', CONFIRMED: 'Đã xác nhận', REVOKED: 'Đã thu hồi' }

// Fix lỗi số 1 và số 2 (Undefined Index Type)
onUnmounted(() => { ++contextVersion; ++historyVersion; ++verifyVersion })
</script>

<template>
  <main class="page-container" :class="{ 'farmer-logs farmer-v2-page farmer-production-page': farmer }" :aria-busy="loading">

    <nav v-if="batchInfo && !farmer" class="log-breadcrumb" aria-label="Đường dẫn nhật ký">
      <RouterLink :to="{ name: 'farms' }">{{ farmName || 'Cơ sở nuôi' }}</RouterLink>
      <span aria-hidden="true">/</span>
      <RouterLink :to="{ name: 'ponds', params: { farmId } }">{{ pondName }}</RouterLink>
      <span aria-hidden="true">/</span>
      <RouterLink :to="{ name: 'pond-batches', params: { farmId, pondId } }">{{ batchInfo.batch_code }}</RouterLink>
      <span aria-hidden="true">/</span><span aria-current="page">Nhật ký nuôi</span>
    </nav>
    <component :is="farmer ? FarmerHero : PageHeader"
      :context="batchInfo ? (farmer ? logContext : SPECIES_LABELS[batchInfo.species]) : undefined"
      title="Nhật ký nuôi" description="Theo dõi và ghi nhận các hoạt động trong quá trình nuôi trồng.">
      <template #actions>
        <va-button preset="secondary" :class="{ 'log-verify-button': farmer }" :icon="farmer ? 'link' : 'sync'" :loading="verifying" :disabled="loading || !batchInfo" @click="checkSync">Kiểm tra Blockchain</va-button>
        <div v-if="canCreateLog" class="log-record-control">
          <va-button icon="add" :disabled="loading || saving || !canRecordLog"
            :aria-describedby="logRecordingHint ? 'log-recording-hint' : undefined" @click="openCreate">Ghi nhật ký</va-button>
          <small v-if="!farmer && logRecordingHint" id="log-recording-hint">{{ logRecordingHint }}</small>
        </div>
      </template>
    </component>

    <FarmerMetrics v-if="farmer && batchInfo" class="production-context" :metrics="contextMetrics" aria-label="Vụ nuôi đang xem" />
    <p v-if="farmer && canCreateLog && logRecordingHint" id="log-recording-hint" class="production-note" role="status">
      <VaIcon name="info_outline" aria-hidden="true" /> {{ logRecordingHint }}
    </p>

    <va-alert v-if="error" color="danger" class="mb-4" icon="warning" outline closeable role="alert">{{ error }} <va-button size="small" preset="secondary" @click="loadContext">Thử lại</va-button></va-alert>

    <CollectionToolbar :board="farmer" :farmer="farmer" v-model:query="query" v-model:status="filterStatus" v-model:page="listPage"
      :statuses="filterOptions" :search-placeholder="farmer ? 'Tìm theo nội dung, mã hoặc loại nhật ký…' : 'Loại nhật ký hoặc nội dung…'" :total="filteredLogs.length"
      :page-size="listPageSize" :loading="loading" label="nhật ký"
      :extra-filters-active="Boolean(filterType || fromDate || toDate)"
      @clear="filterType = ''; fromDate = ''; toDate = ''">
      <template #filters>
        <label class="log-filter">Loại hoạt động
          <select v-model="filterType">
            <option value="">Tất cả hoạt động</option>
            <option v-for="type in logTypes" :key="type.value" :value="type.value">{{ type.label }}</option>
          </select>
        </label>
        <fieldset class="log-range">
          <legend>Khoảng ngày ghi nhận</legend>
          <div>
            <VietnamDateField v-model="fromDate" label="Từ ngày" :max="toDate || undefined" />
            <span aria-hidden="true">–</span>
            <VietnamDateField v-model="toDate" label="Đến ngày" :min="fromDate || undefined" />
          </div>
        </fieldset>
      </template>
    <LoadingState v-if="loading" />
    <EmptyState v-else-if="!error && !items.length" title="Chưa có nhật ký nuôi"
      :description="canRecordLog ? 'Hãy ghi lại hoạt động đầu tiên cho vụ nuôi này.' : !canCreateLog ? logRecordingHint || undefined : undefined" icon="edit_document">
      <va-button v-if="canRecordLog" icon="add" @click="openCreate">Ghi nhật ký</va-button>
    </EmptyState>
    <EmptyState v-else-if="!error && !filteredLogs.length" title="Không có nhật ký phù hợp" description="Thử đổi từ khóa hoặc bộ lọc." />

    <div v-else-if="visibleLogs.length" class="log-table-frame">
      <table class="log-table" aria-label="Danh sách nhật ký nuôi" role="table">
        <thead>
          <tr><th scope="col">Ngày ghi nhận</th><th scope="col">Loại nhật ký</th><th scope="col">Nội dung</th><th scope="col">Hình ảnh</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr>
        </thead>
        <tbody role="rowgroup">
          <template v-for="(log, index) in visibleLogs" :key="log.id">
          <tr v-if="farmer && (index === 0 || logDay(new Date(log.log_date)) !== logDay(new Date(visibleLogs[index - 1]!.log_date)))" class="log-day-row"><th colspan="6" scope="colgroup">{{ formatVietnamDate(log.log_date) }}</th></tr>
          <tr role="row" :class="{ 'log-needs-review': log.lifecycle_status !== 'REVOKED' && confirmationIssue(log) }">
            <td class="record-time" role="cell"><VaIcon v-if="farmer" name="event" aria-hidden="true" /><time :datetime="log.log_date">{{ formatDateTime(log.log_date) }}</time></td>
            <td class="record-type" role="cell"><span v-if="farmer" class="production-icon activity-icon" :data-activity="log.log_type"><VaIcon :name="activityIcons[log.log_type] || 'edit_note'" aria-hidden="true" /></span><strong>{{ FARMING_LOG_TYPE_LABELS[log.log_type] }}</strong></td>
            <td class="record-content" role="cell">
              <span class="record-summary" :title="logSummary(log)">{{ logSummary(log) || '—' }}</span>
              <small v-if="log.lifecycle_status !== 'REVOKED' && confirmationIssue(log)" :id="`log-issue-${log.id}`" class="log-issue">
                <va-icon name="info" size="small" aria-hidden="true" />
                <span><strong>{{ log.validation_issue || 'Vụ chưa bắt đầu nuôi.' }}</strong> {{ logIssueHint(log) }}</span>
              </small>
            </td>
            <td class="record-image" role="cell"><span v-if="farmer || log.image_url"><va-icon name="image" size="small" aria-hidden="true" /> {{ log.image_url ? 1 : 0 }} ảnh</span><span v-else aria-label="Không có ảnh">—</span></td>
            <td class="record-status" role="cell">
              <span v-if="farmer" class="farmer-status log-status" :data-status="log.lifecycle_status">{{ lifecycleLabels[log.lifecycle_status] }}</span>
              <va-badge v-else :color="lifecycleColors[log.lifecycle_status]" :text="lifecycleLabels[log.lifecycle_status]" />
              <IntegrityStatus v-if="log.lifecycle_status !== 'DRAFT' && verifiedChecks[log.id]"
                class="record-integrity" :status="integrityState(logCheckStatuses(verifiedChecks[log.id]!))" />
            </td>
            <td class="record-actions" role="cell">
              <div class="log-actions">
                <va-button size="small" preset="secondary" @click="openDetail(log)">Xem</va-button>
                <details v-if="log.current_version_id || canEditLog(log) || (canConfirmLog && log.lifecycle_status === 'DRAFT') || (canRevokeLog && log.lifecycle_status === 'CONFIRMED')"
                  class="log-actions-menu" :class="{ 'farmer-record-menu': farmer }" name="log-actions" @keydown.esc.stop="runAction($event)">
                  <summary aria-label="Thao tác nhật ký" title="Thao tác nhật ký"><va-icon name="more_horiz" aria-hidden="true" /></summary>
                  <div class="log-menu-panel">
                    <template v-if="log.lifecycle_status === 'DRAFT'">
                      <button v-if="canEditLog(log)" type="button" :disabled="saving" @click="runAction($event, () => openEdit(log))">Chỉnh sửa</button>
                      <button v-if="canConfirmLog" type="button" :disabled="saving || Boolean(confirmationIssue(log))"
                        :aria-describedby="confirmationIssue(log) ? `log-issue-${log.id}` : undefined"
                        @click="runAction($event, () => requestLogConfirmation(log))">Xác nhận</button>
                    </template>
                    <template v-if="log.lifecycle_status === 'CONFIRMED'">
                      <button v-if="canEditLog(log)" type="button" :disabled="saving" @click="runAction($event, () => openEdit(log))">Đính chính</button>
                      <button v-if="canRevokeLog" type="button" class="danger-action" :disabled="saving" @click="runAction($event, () => openRevoke(log))">Thu hồi</button>
                    </template>
                    <button v-if="log.current_version_id" type="button" @click="runAction($event, () => showHistory(log))">Lịch sử</button>
                  </div>
                </details>
              </div>
            </td>
          </tr>
          </template>
        </tbody>
      </table>
    </div>

    </CollectionToolbar>

    <dialog ref="detailDialog" class="log-drawer" aria-labelledby="log-detail-title" @cancel.prevent="closeDetail" @click="dismissOnBackdrop($event, closeDetail)">
      <template v-if="selectedLog">
        <header class="log-drawer-header">
          <div>
            <p>{{ formatDateTime(selectedLog.log_date) }}</p>
            <h2 id="log-detail-title">{{ FARMING_LOG_TYPE_LABELS[selectedLog.log_type] }}</h2>
            <va-badge :color="lifecycleColors[selectedLog.lifecycle_status]" :text="lifecycleLabels[selectedLog.lifecycle_status]" />
          </div>
          <va-button preset="secondary" icon="close" @click="closeDetail">Đóng</va-button>
        </header>
        <div class="log-drawer-body">
          <section>
            <h3>Thông tin ghi nhận</h3>
            <dl class="drawer-facts">
              <div><dt>Cơ sở nuôi</dt><dd>{{ farmName || '—' }}</dd></div>
              <div><dt>Ao nuôi</dt><dd>{{ pondName }}</dd></div>
              <div><dt>Ngày ghi nhận</dt><dd>{{ formatDateTime(selectedLog.log_date) }}</dd></div>
              <div><dt>Người ghi</dt><dd>{{ selectedLog.author_name || '—' }}</dd></div>
              <div v-if="selectedLog.confirmed_by"><dt>Người xác nhận phiên bản hiện tại</dt><dd>{{ selectedLog.confirmer_name || '—' }}</dd></div>
              <div v-if="selectedLog.confirmed_at"><dt>Thời điểm xác nhận</dt><dd>{{ formatDateTime(selectedLog.confirmed_at) }}</dd></div>
            </dl>
          </section>
          <section>
            <h3>Nội dung nhật ký</h3>
            <dl class="drawer-facts">
              <div v-for="row in detailsRows(selectedLog)" :key="row.label"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
            </dl>
          </section>
          <section v-if="selectedLog.image_url">
            <h3>Hình ảnh</h3>
            <a class="log-image-link" :href="selectedLog.image_url" target="_blank" rel="noopener noreferrer">
              <img class="log-image" :src="selectedLog.image_url" alt="Ảnh minh họa nhật ký nuôi" />
              <span>Mở ảnh kích thước đầy đủ</span>
            </a>
          </section>
          <section>
            <h3>Đối soát Blockchain</h3>
            <template v-if="selectedLog.lifecycle_status !== 'DRAFT'">
              <BlockchainIntegrity :check="verifiedChecks[selectedLog.id]?.currentIntegrity" label="Dòng hiện hành" />
              <BlockchainIntegrity v-if="verifiedChecks[selectedLog.id]?.versionIntegrity"
                :check="verifiedChecks[selectedLog.id]?.versionIntegrity" label="Nội dung phiên bản" show-recording />
              <BlockchainIntegrity v-if="verifiedChecks[selectedLog.id]?.revocationIntegrity"
                :check="verifiedChecks[selectedLog.id]?.revocationIntegrity" label="Bằng chứng thu hồi" show-recording />
            </template>
            <p v-else class="log-date">Bản nháp</p>
          </section>
        </div>
        <footer class="log-drawer-actions">
          <small v-if="selectedLog.lifecycle_status !== 'REVOKED' && confirmationIssue(selectedLog)"
            id="selected-log-issue" class="log-issue">
            <va-icon name="info" size="small" aria-hidden="true" />
            <span><strong>{{ selectedLog.validation_issue || 'Vụ chưa bắt đầu nuôi.' }}</strong> {{ logIssueHint(selectedLog) }}</span>
          </small>
          <va-button v-if="canEditLog(selectedLog)" :disabled="saving" @click="actOnDetail(openEdit)">{{ selectedLog.lifecycle_status === 'DRAFT' ? 'Chỉnh sửa' : 'Đính chính' }}</va-button>
          <va-button v-if="canConfirmLog && selectedLog.lifecycle_status === 'DRAFT'" preset="secondary" color="success"
            :disabled="saving || Boolean(confirmationIssue(selectedLog))"
            :aria-describedby="confirmationIssue(selectedLog) ? 'selected-log-issue' : undefined"
            @click="actOnDetail(requestLogConfirmation)">Xác nhận</va-button>
          <va-button v-if="selectedLog.current_version_id" preset="secondary" icon="history" @click="actOnDetail(showHistory)">Lịch sử</va-button>
          <va-button v-if="canRevokeLog && selectedLog.lifecycle_status === 'CONFIRMED'" preset="secondary" color="danger" :disabled="saving" @click="actOnDetail(openRevoke)">Thu hồi</va-button>
        </footer>
      </template>
    </dialog>

    <FarmingDialog v-if="farmer" :model-value="Boolean(confirmTarget)" title="Xác nhận nhật ký" :busy="saving"
      @update:model-value="open => { if (!open) confirmTarget = null }">
      <template v-if="confirmTarget">
        <p><strong>{{ FARMING_LOG_TYPE_LABELS[confirmTarget.log_type] }}</strong> · {{ formatDateTime(confirmTarget.log_date) }}</p>
        <p v-if="confirmBlocked" id="log-confirm-blocked" class="log-issue">{{ confirmBlocked }}</p>
        <p v-else>Nhật ký này sẽ được ghi nhận là đã xác nhận. Bằng chứng Blockchain được xử lý riêng.</p>
      </template>
      <template #actions>
        <VaButton preset="secondary" :disabled="saving" autofocus @click="confirmTarget = null">Quay lại</VaButton>
        <VaButton :loading="saving" :disabled="saving || !confirmTarget || Boolean(confirmBlocked)"
          :aria-describedby="confirmBlocked ? 'log-confirm-blocked' : undefined"
          @click="confirmTarget && confirmLog(confirmTarget)">Xác nhận nhật ký</VaButton>
      </template>
    </FarmingDialog>

    <va-modal :class="{ 'farmer-modal': farmer }" v-model="showRevoke" title="revoke-log-title" no-outside-dismiss no-esc-dismiss size="small" overlay-opacity="0.5" hide-default-actions :no-dismiss="saving">
      <template #header><h2 id="revoke-log-title">Thu hồi nhật ký</h2></template>
      <form class="modern-form" @submit.prevent="revokeLog">
        <p class="col-span-2">Nhập lý do để xác nhận thu hồi nhật ký này.</p>
        <va-textarea v-model="revokeReason" label="Lý do thu hồi" class="col-span-2" required />
        <div class="form-actions">
          <va-button type="button" preset="secondary" :disabled="saving" @click="showRevoke = false">Hủy</va-button>
          <va-button type="submit" color="danger" :loading="saving" :disabled="!revokeReason.trim()">Thu hồi nhật ký</va-button>
        </div>
      </form>
    </va-modal>

    <!-- Modal: Ghi Nhật Ký -->
    <va-modal :class="{ 'farmer-modal farmer-v2-modal farmer-production-modal': farmer }" title="log-form-title" :model-value="showForm" @update:model-value="(open: boolean) => { if (!open) close() }" :mobile-fullscreen="farmer" :size="farmer ? 'large' : 'medium'" :max-width="farmer ? '1060px' : undefined" :before-close="formDismiss" close-button aria-close-label="Đóng biểu mẫu" :no-dismiss="saving || imageUploading || conflictReloading" hide-default-actions overlay-opacity="0.5">
      <template #header>
        <FarmerHero v-if="farmer" heading-id="log-form-title" :title="formTitle" :context="logContext"
          description="Ghi nhận hoạt động và thông số của vụ nuôi." />
        <h2 v-else id="log-form-title" class="modal-title">{{ formTitle }}</h2>
      </template>

      <div v-if="farmer" class="production-tabs log-type-tabs" role="group" aria-label="Chọn loại nhật ký">
        <button v-for="type in logTypes" :key="type.value" type="button" :aria-pressed="form.logType === type.value"
          :disabled="saving" @click="form.logType = type.value">
          <VaIcon :name="activityIcons[type.value]" aria-hidden="true" /> {{ type.label }}
        </button>
      </div>
      <form @submit.prevent="submit" class="modern-form" :class="{ 'farmer-log-form': farmer }">
        <div :class="{ 'production-panel log-form-fields': farmer }" class="log-form-body">
        <section class="log-form-group" aria-labelledby="log-general-heading">
        <h3 id="log-general-heading" class="form-section-heading production-section-heading"><VaIcon v-if="farmer" name="edit_note" aria-hidden="true" /> Thông tin nhật ký</h3>
        <p v-if="!farmer && batchInfo" class="form-context col-span-2">{{ [farmName, pondName, batchInfo.batch_code].filter(Boolean).join(' / ') }}</p>
        <VietnamDateField v-if="farmer" v-model="form.logDate" datetime required label="Ngày ghi nhận *" :max="toDatetimeLocal(new Date())" class="col-span-1" />
        <va-select v-model="form.logType" :options="logTypes" value-by="value" text-by="label" label="Loại nhật ký *" class="col-span-1" />
        <VietnamDateField v-if="!farmer" v-model="form.logDate" datetime required label="Thời gian ghi (Ngày & Giờ) *" :max="toDatetimeLocal(new Date())" class="col-span-1" />
        </section>

        <section class="log-form-group log-activity-fields" :class="{ 'water-fields': form.logType === 'WATER_QUALITY' }" aria-labelledby="log-content-heading">
        <h3 id="log-content-heading" class="form-section-heading production-section-heading">
          <VaIcon v-if="farmer" :name="activityIcons[form.logType]" aria-hidden="true" />
          {{ farmer && form.logType === 'WATER_QUALITY' ? 'Chỉ số chất lượng nước' : 'Nội dung nhật ký' }}
        </h3>
        <template v-if="form.logType === 'FEEDING'">
          <va-input v-model="form.feedType" label="Loại thức ăn *" placeholder="VD: Thức ăn viên 40%" class="col-span-1" />
          <DecimalField v-model="form.feedAmount" label="Số lượng (kg)" class="col-span-1 feeding-amount" />
        </template>
        <template v-else-if="form.logType === 'WATER_QUALITY'">
          <DecimalField v-model="form.temperature" label="Nhiệt độ (°C)" class="col-span-1" />
          <DecimalField v-model="form.salinity" label="Độ mặn (‰)" class="col-span-1" />
          <DecimalField v-model="form.ph" label="pH" class="col-span-1" />
          <DecimalField v-model="form.dissolvedOxygen" label="Oxy hòa tan (mg/L)" class="col-span-1" />
        </template>
        <template v-else-if="form.logType === 'MEDICINE'">
          <va-input v-model="form.medicineName" label="Tên thuốc / hoá chất *" class="col-span-1" />
          <va-input v-model="form.dose" label="Liều lượng" class="col-span-1" />
        </template>
        <template v-else-if="form.logType === 'MORTALITY'">
          <va-input v-model="form.mortalityCount" type="number" label="Số con chết *" min="0" step="1" class="col-span-1" />
          <va-input v-model="form.cause" label="Nguyên nhân" class="col-span-1" />
        </template>
        <template v-else>
          <va-textarea v-model="form.description" label="Mô tả *" placeholder="Mô tả chi tiết hoạt động..." class="col-span-2" />
        </template>

        <template v-if="['FEEDING', 'WATER_QUALITY', 'MEDICINE', 'MORTALITY'].includes(form.logType)">
          <va-textarea v-model="form.description" label="Ghi chú" class="col-span-2" />
        </template>
        </section>

        <h3 class="form-section-heading production-section-heading"><VaIcon v-if="farmer" name="image" aria-hidden="true" /> Hình ảnh và thông tin bổ sung</h3>
        <div class="image-upload-field col-span-2">
          <label for="farming-log-image" :class="{ 'log-file-picker': farmer }">
            <VaIcon v-if="farmer" name="add_photo_alternate" aria-hidden="true" />
            <span>{{ farmer ? (form.imageUrl ? 'Thay ảnh' : 'Thêm ảnh') : 'Hình ảnh (tải từ máy)' }}</span>
          </label>
          <input id="farming-log-image" type="file" :class="{ 'farmer-visually-hidden': farmer }"
            aria-describedby="log-image-hint" accept="image/jpeg,image/png,image/webp"
            :disabled="imageUploading || saving" @change="chooseImage" />
          <p id="log-image-hint" class="image-upload-hint">{{ farmer ? '1 ảnh JPG, PNG hoặc WebP, tối đa 10 MB.' : 'JPG, PNG hoặc WebP; tối đa 10 MB.' }}</p>
          <p v-if="imageUploading" class="image-upload-hint" role="status">Đang tải ảnh lên…</p>
          <va-alert v-if="imageError" color="danger" outline size="small" role="alert">{{ imageError }}</va-alert>
          <div v-if="form.imageUrl" class="image-preview-wrap">
            <img class="image-preview" :src="form.imageUrl" alt="Ảnh đã tải lên cho nhật ký" />
            <va-button preset="secondary" size="small" type="button" :disabled="imageUploading || saving" @click="form.imageUrl = ''; imageError = ''">Gỡ ảnh</va-button>
          </div>
        </div>
        <va-textarea v-if="editingId && editingMode === 'CORRECTION'" v-model="form.correctionReason" label="Lý do đính chính *" placeholder="Ví dụ: Nhập nhầm số lượng thức ăn" class="col-span-2" required />

        <va-alert v-if="formError" color="danger" outline size="small" class="col-span-2 mt-2" role="alert">{{ formError }}
          <va-button v-if="formConflict" type="button" preset="secondary" :loading="conflictReloading" :disabled="conflictReloading" @click="reloadLogForConflict">Tải phiên bản hiện hành</va-button>
        </va-alert>
        <section v-if="reloadedLog" class="col-span-2" aria-label="Phiên bản hiện hành">
          <h3>Phiên bản hiện hành · {{ formatDateTime(reloadedLog.log_date) }}</h3>
          <p>{{ FARMING_LOG_TYPE_LABELS[reloadedLog.log_type] }} · {{ logSummary(reloadedLog) || '—' }}</p>
        </section>
        </div>

        <aside v-if="farmer && batchInfo" class="production-panel log-form-summary" aria-label="Thông tin vụ nuôi">
          <h3 class="production-section-heading"><VaIcon name="assignment" aria-hidden="true" /> Thông tin vụ nuôi</h3>
          <dl class="production-facts">
            <div v-if="farmName"><dt>Cơ sở nuôi</dt><dd>{{ farmName }}</dd></div>
            <div><dt>Ao nuôi</dt><dd>{{ pondName }}</dd></div>
            <div><dt>Vụ nuôi</dt><dd>{{ batchInfo.batch_code }}</dd></div>
            <div><dt>Loài nuôi</dt><dd>{{ SPECIES_LABELS[batchInfo.species] }}</dd></div>
            <div><dt>Loại nhật ký</dt><dd>{{ FARMING_LOG_TYPE_LABELS[form.logType] }}</dd></div>
          </dl>
          <p class="production-note"><VaIcon name="info_outline" aria-hidden="true" />
            {{ editingMode === 'CORRECTION' ? 'Đính chính tạo phiên bản mới và giữ lịch sử của nhật ký.' : 'Nhật ký được lưu dưới dạng bản nháp. Người có quyền xác nhận có thể xác nhận từ danh sách.' }}
          </p>
        </aside>

        <div class="form-actions col-span-2">
          <va-button preset="secondary" type="button" color="secondary" :disabled="saving || imageUploading || conflictReloading" @click="formDismiss(close)">Hủy</va-button>
          <va-button type="submit" :loading="saving" :disabled="imageUploading || saving || formConflict || conflictReloading" color="primary">{{ editingId ? 'Lưu thay đổi' : 'Lưu bản nháp' }}</va-button>
        </div>
      </form>
    </va-modal>

    <!-- Modal: Lịch sử phiên bản (Có gom nhóm theo ngày) -->
    <va-modal :class="{ 'farmer-modal': farmer }" title="log-history-title" :mobile-fullscreen="false" v-model="showHistoryModal" close-button aria-close-label="Đóng lịch sử" hide-default-actions size="large" overlay-opacity="0.5">
      <template #header><h2 id="log-history-title" class="modal-title">Lịch sử phiên bản</h2></template>
      <div v-if="historyResult" class="history-list">
        <IntegrityRefreshAction class="mb-3" :checked="Boolean(historyResult.currentIntegrity)"
          :loading="historyChecking" @refresh="loadHistory(historyTarget, true)" />
        <div v-if="historyResult.currentIntegrity" aria-live="polite" class="mb-3">
          <BlockchainIntegrity :check="historyResult.currentIntegrity" label="Dòng hiện hành" />
          <BlockchainIntegrity v-if="historyResult.revocationIntegrity" :check="historyResult.revocationIntegrity" label="Bằng chứng thu hồi" show-recording />
          <p class="log-date">Bằng chứng nội dung gồm loại, ngày và chi tiết nhật ký theo vụ nuôi.</p>
        </div>
        <div v-for="group in groupedHistoryItems" :key="group.date" class="date-group-small mb-4">
          <h4 class="date-header-small">Ngày {{ group.date }}</h4>
          
          <va-card v-for="version in group.items" :key="version.id" outlined class="mb-3">
            <va-card-content>
              <div class="v-top">
                <strong>Phiên bản {{ version.version_number }}</strong>
                
                <!-- Fix lỗi số 3 (Đổi 'VALID' thành 'ACTIVE') -->
                <va-badge :color="version.status === 'ACTIVE' ? 'success' : 'secondary'" :text="version.status" />
              </div>
              <BlockchainIntegrity :check="version.integrity" label="Nội dung phiên bản" show-recording compact />
              <p v-if="version.correction_reason" class="correction-reason"><strong>Lý do:</strong> {{ version.correction_reason }}</p>
              <p class="log-date"><va-icon name="schedule" size="small" class="mr-1" />{{ formatDateTime(version.created_at) }}</p>
              
            </va-card-content>
          </va-card>
        </div>
      </div>
    </va-modal>

    <!-- Modal: Kết quả Verify (Có gom nhóm theo ngày) -->
    <va-modal :class="{ 'farmer-modal': farmer }" title="log-verification-title" :mobile-fullscreen="false" v-model="showVerifyModal" close-button aria-close-label="Đóng kết quả đối soát" hide-default-actions size="large" overlay-opacity="0.5">
      <template #header><h2 id="log-verification-title" class="modal-title">Đối soát Blockchain</h2></template>
      <div v-if="verifyResults" :aria-busy="verifying">
        <va-alert v-if="verifyError" color="danger" outline class="mb-4" role="alert">{{ verifyError }}</va-alert>
        <div class="verify-summary mb-4">
          <div class="verify-heading">
            <div>
              <p>Phạm vi đối soát nhật ký nuôi</p>
              <small>Lần kiểm tra gần nhất {{ formatDateTime(verifyResults.checkedAt) }}</small>
            </div>
            <IntegrityRefreshAction checked :loading="verifying" @refresh="checkSync" />
          </div>
          <IntegritySummary v-if="scopeStatuses.length" :statuses="scopeStatuses" />
          <p>{{ verifyResults.summary.total }} nhật ký · {{ verifyResults.summary.drafts }} bản nháp · {{ verifyResults.summary.revoked }} đã thu hồi</p>
        </div>

        <div class="history-list">
          <div v-for="group in groupedVerifyDetails" :key="group.date" class="date-group-small mb-4">
            <h4 class="date-header-small">Ngày {{ group.date }}</h4>
            
            <div v-for="item in group.items" :key="item.id" class="verify-entry">
              <div class="verify-heading">
                <div>
                  <strong>{{ FARMING_LOG_TYPE_LABELS[item.logType] }}</strong>
                  <small>{{ formatDateTime(item.logDate) }}<template v-if="item.status === 'REVOKED'"> · Đã thu hồi</template></small>
                </div>
                <span v-if="item.status === 'DRAFT'" class="log-date">Bản nháp</span>
              </div>
              <template v-if="item.status !== 'DRAFT'">
                <BlockchainIntegrity :check="item.currentIntegrity" label="Dòng hiện hành" compact />
                <BlockchainIntegrity v-if="item.versionIntegrity" :check="item.versionIntegrity" label="Nội dung phiên bản" show-recording compact />
                <BlockchainIntegrity v-if="item.revocationIntegrity" :check="item.revocationIntegrity" label="Bằng chứng thu hồi" show-recording compact />
              </template>
            </div>
          </div>
        </div>
      </div>
    </va-modal>
  </main>
</template>

<style scoped>
.farmer-logs { color: var(--app-ink); }
.log-form-body, .log-form-group { display: contents; }
.modern-form.farmer-log-form { grid-template-columns: minmax(0, 2fr) minmax(235px, 1fr); align-items: start; }
.log-form-fields, .farmer-log-form .log-form-group { display: grid; gap: 12px; min-width: 0; }
.farmer-log-form .log-form-group { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.farmer-log-form .water-fields { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.log-form-summary .production-note { margin-top: 10px; }
.log-type-tabs { flex-wrap: wrap; }
.farmer-log-form .image-upload-field {
  position: relative;
  justify-items: center;
  padding: 6px 12px 12px;
  border: 1px dashed var(--app-primary);
  border-radius: var(--app-control-radius);
  background: var(--app-primary-soft);
}
.image-upload-field > .log-file-picker {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 48px;
  color: var(--app-primary-dark);
  cursor: pointer;
}
.image-upload-field:has(input:focus-visible) { outline: 2px solid var(--app-primary); outline-offset: 3px; }
.image-upload-field:has(input:disabled) .log-file-picker { cursor: default; opacity: .65; }
.farmer-log-form .form-actions { margin-top: 0; padding-top: 10px; }
@media (max-width: 900px) {
  .modern-form.farmer-log-form { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 700px) {
  .farmer-log-form .log-form-group:not(.water-fields) { grid-template-columns: minmax(0, 1fr); }
  .farmer-log-form .water-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .log-type-tabs {
    overflow-x: auto;
    flex-wrap: nowrap;
    padding: 3px 3px 8px;
    scrollbar-width: thin;
    scrollbar-color: #93c9c1 transparent;
  }
  .log-type-tabs button { flex: none; }
  .farmer-log-form:has(input:not([readonly]):focus, textarea:focus) .form-actions { position: static; }
}

.feeding-amount { gap: 0; }
.feeding-amount :deep(span) {
  font-size: 12px;
  line-height: 19px;
}
.feeding-amount :deep(input) { border-color: var(--app-control-line); }
.feeding-amount :deep(input:focus) { border-color: var(--va-primary); }
.log-breadcrumb { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; color: var(--app-muted); font-size: .85rem; }
.log-breadcrumb a { color: var(--app-primary-dark); text-decoration: underline; text-underline-offset: 3px; }
.log-filter, .log-range { display: grid; gap: 8px; min-width: 0; font-size: 12px; font-weight: 500; }
.log-filter { flex: 1; min-width: 150px; }
.log-range { border: 0; padding: 0; margin: 0; }
.log-range legend { padding: 0; margin-bottom: 8px; }
.log-range > div { display: flex; align-items: center; gap: 6px; }
.farmer-logs .log-range > div { display: grid; grid-template-columns: minmax(120px, 1fr) auto minmax(120px, 1fr); }
.farmer-logs .log-range :deep(.va-date-input__anchor) { min-width: 0; }
.log-filter select, .log-range input { box-sizing: border-box; min-width: 0; min-height: 44px; padding: 6px 10px; border: 1px solid var(--app-control-line); border-radius: var(--app-control-radius); background: var(--app-surface); color: var(--app-ink); font: inherit; font-size: 14px; }

.log-table-frame { container-type: inline-size; }
.log-table { width: 100%; border-spacing: 0; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); font-size: .875rem; }
.log-table th, .log-table td { padding: 10px 14px; text-align: start; }
.log-table th { color: var(--app-muted); font-size: .8rem; font-weight: 650; }
.log-table td { border-top: 1px solid var(--app-line); height: 64px; box-sizing: border-box; }
.log-table tbody tr:hover, .log-table tbody tr:focus-within { background: var(--app-primary-soft); }
.record-time, .record-image, .record-status { white-space: nowrap; }
.record-time, .record-image { color: var(--app-muted); }
.record-content { width: 36%; overflow-wrap: anywhere; }
.record-summary { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.farmer-logs .log-table { box-shadow: var(--app-shadow); }
.farmer-logs .log-table th, .farmer-logs .log-table td { padding-inline: clamp(8px, 1vw, 14px); }
.farmer-logs .log-table th { color: var(--app-ink); }
.farmer-logs .log-table td { height: 52px; }
.farmer-logs .log-day-row th { padding-block: 6px; color: var(--app-primary-dark); background: var(--app-primary-soft); }
.farmer-logs .record-time, .farmer-logs .record-image { font-variant-numeric: tabular-nums; }
.farmer-logs .record-time .va-icon { display: none; }
.farmer-logs .record-image span { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border-radius: 999px; background: var(--app-primary-soft); color: var(--app-primary-dark); }
.activity-icon { width: 28px; height: 28px; font-size: 18px; margin-inline-end: 7px; vertical-align: middle; }
.activity-icon[data-activity='FEEDING'] { background: #fff0d5; color: #84500a; }
.activity-icon[data-activity='MEDICINE'] { background: #e4f1fb; color: #0a5e82; }
.activity-icon[data-activity='MORTALITY'] { background: #fcebe9; color: #9c3530; }
.log-status[data-status='DRAFT'] { background: #fff0d5; color: #84500a; }
.log-status[data-status='CONFIRMED'] { background: #e0f6ed; color: #09694e; }
.log-status[data-status='REVOKED'] { background: #fcebe9; color: #9c3530; }
.farmer-logs .farmer-hero .log-record-control { order: 1; }
.farmer-logs .log-verify-button:not(:disabled, .va-button--disabled) {
  background: #ecfff8 !important;
  border-color: #a3e5d4;
  color: #064f47 !important;
  box-shadow: 0 3px 12px rgb(6 51 57 / 36%);
}
.farmer-logs .log-verify-button :deep(.va-icon) { color: inherit !important; }
.farmer-logs .log-verify-button:hover:not(:disabled, .va-button--disabled) { background: #d4f6eb !important; }
.farmer-logs .log-verify-button:focus-visible { outline: 2px solid white; outline-offset: 3px; }
.log-record-control { display: grid; justify-items: start; gap: var(--app-space-2); max-width: 320px; }
.log-record-control small { color: var(--app-muted); line-height: 1.45; }
.log-table tbody tr.log-needs-review { background: color-mix(in srgb, var(--app-warning-soft) 46%, var(--app-surface)); }
.log-issue {
  display: flex; align-items: baseline; gap: var(--app-space-2); margin-top: 4px;
  font-size: .875rem; line-height: 1.45; color: var(--app-warning); overflow-wrap: anywhere;
}
.log-drawer-actions .log-issue { flex-basis: 100%; }
.log-actions { display: flex; align-items: center; gap: 6px; }
.log-actions-menu { position: relative; }
.log-actions-menu summary { display: grid; place-items: center; width: 36px; height: 36px; cursor: pointer; border: 1px solid var(--app-line); border-radius: var(--app-control-radius); }
.log-actions-menu summary::-webkit-details-marker { display: none; }
.log-menu-panel { position: absolute; inset: calc(100% + 4px) 0 auto auto; z-index: 4; min-width: 142px; padding: 4px; background: var(--app-surface); border: 1px solid var(--app-line); border-radius: var(--app-control-radius); box-shadow: 0 6px 18px rgb(0 0 0 / 12%); }
.log-menu-panel button { display: block; width: 100%; min-height: 44px; padding: 4px 10px; text-align: start; font: inherit; color: var(--app-ink); border: 0; background: transparent; cursor: pointer; }
.log-menu-panel button:hover, .log-actions-menu summary:hover { background: var(--app-primary-soft); }
.log-menu-panel button:disabled { opacity: .55; cursor: default; }
.log-menu-panel .danger-action { color: var(--va-danger); }
.farmer-logs tr:nth-last-child(-n + 2):not(:nth-child(-n + 3)) .log-menu-panel { inset: auto 0 calc(100% + 4px) auto; }

.log-drawer { position: fixed; inset: 0 0 0 auto; margin: 0; padding: 0; width: min(100%, 640px); max-width: none; height: 100dvh; max-height: none; border: 0; background: var(--app-canvas); color: var(--app-ink); }
.log-drawer[open] { display: flex; flex-direction: column; }
.log-drawer::backdrop { background: rgb(7 28 36 / 45%); }
.log-drawer-header, .log-drawer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 14px 20px; background: var(--app-surface); }
.log-drawer-header { justify-content: space-between; border-bottom: 1px solid var(--app-line); }
.log-drawer-header h2 { margin: 4px 0 8px; font-size: 1.4rem; }
.log-drawer-header p, .drawer-facts dt { margin: 0; color: var(--app-muted); font-size: .82rem; }
.log-drawer-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px 20px; }
.log-drawer-body section { padding: 14px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.log-drawer-body section + section { margin-top: 12px; }
.log-drawer-body h3 { margin: 0 0 10px; font-size: 1rem; }
.drawer-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 0; }
.drawer-facts dd { margin: 4px 0 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.log-drawer-actions { border-top: 1px solid var(--app-line); }
.log-drawer .log-image { width: 132px; aspect-ratio: 4 / 3; }

@container (max-width: 720px) {
  .log-table, .log-table tbody { display: block; }
  .log-table { border: 0; background: transparent; }
  .log-table thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
  .log-table tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 10px; padding: 12px; margin-bottom: 8px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
  .log-table td { height: auto; border: 0; padding: 0; }
  .record-type { grid-area: 1 / 1; }
  .record-status { grid-area: 1 / 2; text-align: end; }
  .record-time { grid-area: 2 / 1 / 2 / -1; white-space: normal; }
  .record-content { grid-area: 3 / 1 / 3 / -1; width: auto; }
  .record-image { align-self: center; }
  .record-actions { justify-self: end; }
  .log-actions-menu summary, .log-actions :deep(.va-button) { min-width: 44px; min-height: 44px; }
  .farmer-logs .log-table { box-shadow: none; }
  .farmer-logs .log-table tr:not(.log-day-row) {
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 7px 8px;
    padding: 12px;
    margin-bottom: 10px;
    background: var(--app-surface);
    box-shadow: var(--app-shadow);
  }
  .farmer-logs .log-table tr.log-needs-review { border-color: #e8c686; }
  .farmer-logs .log-table td { height: auto; min-width: 0; padding: 0; }
  .farmer-logs .record-time { grid-area: 3 / 1; font-size: 13px; }
  .farmer-logs .record-time .va-icon { display: inline-flex; margin-inline-end: 4px; font-size: 16px; }
  .farmer-logs .record-type { display: flex; align-items: center; gap: 8px; font-size: 15px; line-height: 1.25; }
  .farmer-logs .activity-icon { width: 34px; height: 34px; margin: 0; }
  .farmer-logs .record-status { grid-area: 1 / 2 / 2 / -1; }
  .farmer-logs .record-content { grid-area: 2 / 1 / 3 / -1; }
  .farmer-logs .record-summary { -webkit-line-clamp: 3; }
  .farmer-logs .record-image { grid-area: 3 / 2; }
  .farmer-logs .record-actions { grid-area: 3 / 3; }
  .farmer-logs .log-actions { gap: 4px; }
  .farmer-logs .log-actions-menu summary, .farmer-logs .log-actions :deep(.va-button) { min-width: 48px; min-height: 48px; }
  .farmer-logs .log-day-row {
    display: block;
    margin: 8px 0 5px;
    padding: 0;
    border: 0;
    background: transparent;
  }
  .farmer-logs .log-day-row th { display: block; border-radius: 8px; }
}
@media (max-width: 700px) {
  .farmer-logs :deep(.farmer-hero) { grid-template-columns: minmax(0, 1fr); }
  .farmer-logs :deep(.farmer-hero-actions) { grid-area: 4 / 1; justify-content: flex-start; }
  .farmer-logs .log-drawer-header { padding-top: max(14px, env(safe-area-inset-top)); }
  .farmer-logs .log-drawer-actions { padding-bottom: max(14px, env(safe-area-inset-bottom)); }
}
@media (max-width: 600px) {
  .log-filter select, .log-range input { font-size: 16px; }
  .log-range input { flex: 1 1 0; width: 0; }
  .farmer-logs .log-range > div { display: grid; grid-template-columns: minmax(0, 1fr); }
  .farmer-logs .log-range > div > span { display: none; }
  .log-drawer-header, .log-drawer-body, .log-drawer-actions { padding-inline: 14px; }
}

.page-container { width: min(1180px, calc(100% - 2rem)); margin: 0 auto; padding: 1.5rem 0 4rem; font-family: inherit; }
.back-btn { margin-bottom: 1rem; margin-left: -0.5rem; }

/* Header */

/* Empty State */

.date-group-small { margin-bottom: 1.5rem; }
.date-header-small {
  font-size: 0.95rem; 
  font-weight: 700; 
  color: var(--app-muted);
  margin: 0 0 0.75rem 0; 
  text-transform: uppercase; 
  letter-spacing: 0.05em;
  border-left: 3px solid #cbd5e1;
  padding-left: 0.5rem;
}

/* Modals & Forms */

/* History & Verify UI */
.history-list { padding-right: 0.5rem; }
.v-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
.correction-reason { font-size: 0.9rem; color: #334155; margin-bottom: 0.5rem; background: #f1f5f9; padding: 0.5rem; border-radius: 6px; }

.record-integrity { display: flex; margin-top: 4px; }
.verify-summary { display: grid; gap: .75rem; padding: .875rem; border: 1px solid var(--app-line); border-radius: 12px; background: var(--app-surface); }
.verify-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .25rem .75rem; }
.verify-heading small { display: block; }
.verify-summary p, .verify-heading small { margin: 0; color: var(--app-muted); font-size: .8125rem; }
.verify-entry { padding: .5rem 0; border-bottom: 1px solid var(--app-line); }

.image-upload-field { display: grid; gap: 0.5rem; }
.image-upload-field > label { color: var(--app-muted); font-size: 0.9rem; font-weight: 600; }
.image-upload-field input[type="file"] { max-width: 100%; padding: 0.5rem; border: 1px solid #cbd5e1; border-radius: 8px; }
.image-upload-hint { margin: 0; color: var(--app-muted); font-size: 0.82rem; }
.image-preview-wrap { display: flex; align-items: flex-start; gap: 0.75rem; }
.image-preview { width: 132px; height: 96px; border-radius: 8px; object-fit: cover; border: 1px solid var(--app-line); }
.log-image-link { display: inline-flex; flex-direction: column; gap: 0.35rem; margin: 0.25rem 0 1rem; color: var(--va-primary); font-size: 0.82rem; }
.log-image { width: 100%; max-width: 280px; max-height: 180px; border-radius: 8px; object-fit: cover; }


/* Utilities */
.mr-1 { margin-right: 0.35rem; }
.mr-2 { margin-right: 0.75rem; }
.mb-3 { margin-bottom: 0.75rem; }
.mb-4 { margin-bottom: 1rem; }
.mt-2 { margin-top: 0.5rem; }
.mt-4 { margin-top: 1rem; }

/* Responsive */
@media (max-width: 768px) {
}

</style>
