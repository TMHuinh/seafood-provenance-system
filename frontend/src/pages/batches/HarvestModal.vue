<script setup lang="ts">
import { recordingStatuses, startRecordingHint } from './batch-lifecycle'
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate as harvestDay, vietnamDay } from '../../utils/vietnam-date'
import { notify } from '../../components/feedback'
import { draftDismiss } from '../../components/overlay-dismiss'
import { useFeedbackDialog } from '../../components/feedback'
import DecimalField from '../../components/DecimalField.vue'
import EmptyState from '../../components/EmptyState.vue'
import FarmerHero from '../../components/farming/FarmerHero.vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import { computed, onMounted, onUnmounted, reactive, ref, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaModal, VaButton, VaTextarea, VaSelect, VaAlert, VaInnerLoading, VaCard, VaCardContent, VaBadge, VaIcon } from 'vuestic-ui'
import { api, ApiError } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import { usePondsStore } from '../../stores/ponds.store'
import LotTransportPanel from './LotTransportPanel.vue'
import LotQrPanel from '../../components/LotQrPanel.vue'
import { SPECIES_LABELS, STATUS_LABELS, type BatchItem, type HarvestDraft, type HarvestLot, type HarvestCreateResponse } from '../../types'
import { lotStatusLabels, quantity } from '../lots/lot-utils'
import type { LotReportResponse } from '../../types/lots'
import type { VerificationStatus } from '../../types/trace'

const props = defineProps<{ batch: BatchItem; farmId: string; pondId: string; permissions: string[]; initialSection?: 'harvest' | 'lots' }>()
const emit = defineEmits<{ close: []; updated: [batch: BatchItem] }>()
const auth = useAuthStore()
const ponds = usePondsStore()
const { askConfirmation } = useFeedbackDialog()
const farmer = computed(() => auth.user?.role === 'FARMER')
const route = useRoute(); const router = useRouter()
const selectedDraftId = ref('')
const lots = ref<HarvestLot[]>([])
const drafts = ref<HarvestDraft[]>([])
const canCreate = computed(() => props.permissions.includes('HARVEST_CREATE'))
const canEdit = computed(() => props.permissions.includes('HARVEST_EDIT'))
const canConfirm = computed(() => props.permissions.includes('HARVEST_CONFIRM'))
const canCreateTransport = ref(false)
const harvestable = computed(() => recordingStatuses.has(props.batch.status))
const harvestLockedHint = computed(() => props.batch.status === 'PREPARING'
  ? startRecordingHint(props.permissions.includes('BATCH_EDIT')) : 'Vụ đã kết thúc. Bạn vẫn có thể xem các đợt thu hoạch và lô đã lưu.')
const section = ref<'harvest' | 'lots'>(props.initialSection ?? 'harvest')
const loading = ref(false); const saving = ref(false); const error = ref('')
const formError = ref('')
const savedLot = ref<HarvestLot | null>(null)
const editingDraft = ref<HarvestDraft | null>(null)
const confirmTarget = ref<HarvestDraft | null>(null)
const conflict = ref(false); const currentDraft = ref<HarvestDraft | null>(null)
const today = vietnamDay()
const form = reactive({ harvestDate: today, quantity: '' as string | number, isFinal: false, note: '' })
const requestId = ref(crypto.randomUUID())
const transportLot = ref<HarvestLot | null>(null)
const selectedLotId = ref('')
const transportSaving = ref(false)
const transportPanel = ref<InstanceType<typeof LotTransportPanel> | null>(null)
const pondName = computed(() => props.batch.pond?.pond_name
  || (ponds.scope === props.farmId && ponds.items.find(pond => pond.id === props.pondId)?.pond_name)
  || lots.value[0]?.provenance.pond.name)
const harvestMetrics = computed(() => [
  { label: 'Vụ nuôi', value: props.batch.batch_code, icon: 'event', tone: 'blue' },
  { label: 'Loài nuôi', value: SPECIES_LABELS[props.batch.species], icon: 'set_meal', tone: 'green' },
  { label: 'Đã ghi nhận', value: `${quantity(props.batch.yield_quantity ?? 0)} kg`, icon: 'scale' },
  { label: 'Trạng thái vụ', value: STATUS_LABELS[props.batch.status], icon: 'layers', tone: 'amber' },
])
const lotMetrics = computed(() => [
  { label: 'Tổng số lô của vụ', value: lots.value.length, icon: 'inventory_2', tone: 'blue' },
  { label: 'Đã ghi Blockchain', value: lots.value.filter(lot => lot.blockchain?.status === 'SUCCESS').length, icon: 'link', tone: 'green' },
])
let active = true
onUnmounted(() => { active = false })
async function viewHarvestLot(lot: HarvestLot) {
  selectedLotId.value = lot.id
  section.value = 'lots'
  await nextTick()
  document.getElementById('harvest-lot-' + lot.id)?.focus()
}
async function openTransport(lot: HarvestLot) {
  selectedLotId.value = lot.id
  transportLot.value = lot
  if (farmer.value) {
    await nextTick()
    document.getElementById('lot-transport-hero')?.focus()
  }
}
async function closeTransport() {
  transportLot.value = null
  if (farmer.value) {
    section.value = 'lots'
    await nextTick()
    document.getElementById('lot-transport-trigger-' + selectedLotId.value)?.focus()
  }
}
const harvestDismiss = draftDismiss(() => form, () => saving.value || transportSaving.value, {
  context: () => [{ label: 'Biểu mẫu', value: 'Thu hoạch' }, { label: 'Mã vụ nuôi', value: props.batch.batch_code, code: true }],
})
function closeHarvest() { emit('close') }
function beforeClose(close: () => void) { if (farmer.value && transportLot.value) { transportPanel.value?.requestBack(); return } harvestDismiss.dismiss(close) }

const options = [{ value: false, label: 'Thu hoạch một phần, tiếp tục nuôi' }, { value: true, label: 'Kết thúc thu hoạch vụ này' }]
const base = `/farms/${props.farmId}/ponds/${props.pondId}/batches/${props.batch.id}/harvests`
const labels: Record<string, string> = { SUCCESS: 'Đã ghi blockchain', PENDING: 'Chưa gửi blockchain', FAILED: 'Ghi blockchain thất bại', UNKNOWN: 'Chưa xác định kết quả' }
const blockchainStates = {
  SUCCESS: { label: 'Đã ghi Blockchain', icon: 'check_circle', tone: 'success' },
  PENDING: { label: 'Đang chờ ghi Blockchain', icon: 'schedule', tone: 'warning' },
  FAILED: { label: 'Ghi Blockchain thất bại', icon: 'error_outline', tone: 'danger' },
  UNKNOWN: { label: 'Chưa có kết quả ghi', icon: 'help_outline', tone: 'neutral' },
}
const verificationStates = {
  MATCH: { label: 'Khớp dữ liệu', icon: 'check_circle', tone: 'success', description: 'Hồ sơ thu hoạch khớp với bằng chứng trên Blockchain.' },
  MISMATCH: { label: 'Sai lệch dữ liệu', icon: 'error_outline', tone: 'danger', description: 'Hồ sơ thu hoạch khác với bằng chứng trên Blockchain.' },
  PENDING: { label: 'Chưa ghi Blockchain', icon: 'schedule', tone: 'warning', description: 'Chưa có bản ghi thu hoạch đã xác nhận trên Blockchain để đối chiếu.' },
  UNAVAILABLE: { label: 'Không thể xác thực', icon: 'warning_amber', tone: 'warning', description: 'Chưa lấy được kết quả đối chiếu. Bạn có thể kiểm tra lại.' },
  UNCHECKED: { label: 'Chưa xác thực', icon: 'help_outline', tone: 'neutral', description: 'Kiểm tra để đối chiếu hồ sơ thu hoạch với Blockchain.' },
}
const verificationByLot = reactive<Record<string, {
  status: VerificationStatus; checkedAt: string | null
}>>({})
const verifyingLots = reactive(new Set<string>())

function verificationState(lotId: string) {
  return verificationStates[verificationByLot[lotId]?.status ?? 'UNCHECKED']
}

async function verifyLot(lotId: string) {
  if (!farmer.value || verifyingLots.has(lotId)) return
  verifyingLots.add(lotId)
  delete verificationByLot[lotId]
  try {
    const { trace: { proof } } = await api.get<LotReportResponse>(`/lots/${encodeURIComponent(lotId)}/report`)
    if (active) verificationByLot[lotId] = { status: proof.status, checkedAt: proof.checkedAt }
  } catch {
    if (active) verificationByLot[lotId] = { status: 'UNAVAILABLE', checkedAt: null }
  } finally {
    verifyingLots.delete(lotId)
  }
}
async function load() {
  loading.value = true; error.value = ''; canCreateTransport.value = false
  try {
    const result = await api.get<{ items: HarvestLot[]; drafts?: HarvestDraft[]; can_create_transport?: boolean }>(base)
    if (active) {
      lots.value = result.items
      drafts.value = result.drafts ?? []
      canCreateTransport.value = result.can_create_transport === true
      const requested = route.query.draftId
      if (farmer.value && typeof requested === 'string') {
        const draft = drafts.value.find(item => item.id === requested)
        if (draft) {
          section.value = 'harvest'
          selectedDraftId.value = draft.id
          await nextTick()
          document.getElementById('selected-harvest-draft')?.scrollIntoView({ block: 'nearest' })
        } else notify('warning', 'Không tìm thấy bản nháp trong vụ nuôi này.')
        const query = { ...route.query }
        delete query.draftId
        void router.replace({ query })
      }
    }
  }
  catch (e) { error.value = e instanceof Error ? e.message : 'Không tải được các lô thu hoạch' }
  finally { loading.value = false }
}
function resetHarvestForm() {
  editingDraft.value = null
  conflict.value = false; currentDraft.value = null
  formError.value = ''
  Object.assign(form, { harvestDate: today, quantity: '', isFinal: false, note: '' })
  harvestDismiss.markClean()
}
function editHarvestDraft(draft: HarvestDraft) {
  if (!canEdit.value || !harvestable.value || saving.value || loading.value) return
  harvestDismiss.dismiss(() => {
    editingDraft.value = draft
    conflict.value = false
    currentDraft.value = null
    error.value = ''
    formError.value = ''
    Object.assign(form, { harvestDate: draft.harvest_date, quantity: draft.quantity, isFinal: draft.is_final, note: draft.note ?? '' })
    harvestDismiss.markClean()
    if (farmer.value) void nextTick(() => document.getElementById('harvest-form-heading')?.focus())
  })
}
function confirmed(result: HarvestCreateResponse) {
  emit('updated', result.batch)
  const lot: HarvestLot = { ...result.lot, harvest: result.harvest,
    blockchain: result.blockchain.status === 'UNKNOWN' ? null : {
      status: result.blockchain.status, transaction_hash: result.blockchain.transactionHash, data_hash: result.blockchain.dataHash,
    } }
  lots.value = [lot, ...lots.value.filter((item) => item.id !== lot.id)]
  savedLot.value = lot
  notify('success', `Đã tạo lô ${lot.lot_code}.`)
}
async function submit(immediate: boolean) {
  const editing = editingDraft.value
  if (saving.value || loading.value || conflict.value || !harvestable.value || (editing ? !canEdit.value || immediate : !canCreate.value)) return
  if (immediate && !canConfirm.value) return
  error.value = ''; formError.value = ''; savedLot.value = null
  if (!form.harvestDate || !Number.isFinite(Number(form.quantity)) || Number(form.quantity) <= 0) {
    const message = 'Vui lòng nhập ngày thu hoạch và khối lượng lớn hơn 0.'
    if (farmer.value) formError.value = message
    else error.value = message
    return
  }
  saving.value = true
  try {
    const payload = { ...form, quantity: Number(form.quantity) }
    if (immediate) {
      const result = await api.post<HarvestCreateResponse>(base, { ...payload, requestId: requestId.value })
      if (!active) return
      confirmed(result)
      await load()
    } else {
      const result = editing
        ? await api.patch<{ draft: HarvestDraft }>(`${base}/drafts/${editing.id}`, { ...payload, expectedVersion: editing.version })
        : await api.post<{ draft: HarvestDraft }>(`${base}/drafts`, { ...payload, requestId: requestId.value })
      if (!active) return
      const draft = { ...editing, ...result.draft }
      drafts.value = [draft, ...drafts.value.filter(item => item.id !== draft.id)]
      notify('success', editing ? 'Đã cập nhật bản nháp thu hoạch.' : 'Đã lưu bản nháp thu hoạch để chờ xác nhận.')
    }
    if (!editing) requestId.value = crypto.randomUUID()
    resetHarvestForm()
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Không lưu được thu hoạch'
    if (farmer.value && e instanceof ApiError && e.status === 409) {
      conflict.value = true
      error.value = message
    } else notify('error', message)
  }
  finally { saving.value = false }
}
async function requestHarvestConfirmation(draft: HarvestDraft) {
  if (!canConfirm.value || !harvestable.value || saving.value || loading.value || editingDraft.value) return
  if (!farmer.value) {
    await askConfirmation({
      title: 'Xác nhận thu hoạch?',
      message: 'Xác nhận sẽ tạo lô truy xuất và đưa dữ liệu thu hoạch vào hồ sơ lô.',
      icon: 'agriculture',
      context: [
        { label: 'Mã vụ nuôi', value: props.batch.batch_code, code: true },
        { label: 'Ngày thu hoạch', value: harvestDay(draft.harvest_date) },
        { label: 'Khối lượng', value: `${Number(draft.quantity).toLocaleString('vi-VN')} kg` },
      ],
      confirmLabel: 'Xác nhận thu hoạch',
      onConfirm: () => confirmHarvest(draft),
    })
    return
  }
  confirmTarget.value = draft
  await nextTick()
  document.getElementById('cancel-harvest-confirmation')?.focus()
}
async function confirmHarvest(draft: HarvestDraft) {
  if (!canConfirm.value || !harvestable.value || saving.value || loading.value || editingDraft.value) return
  confirmTarget.value = null
  saving.value = true
  error.value = ''; savedLot.value = null
  try {
    const result = await api.post<HarvestCreateResponse>(`${base}/drafts/${draft.id}/confirm`, { expectedVersion: draft.version })
    if (!active) return
    drafts.value = drafts.value.filter(item => item.id !== draft.id)
    confirmed(result)
    await load()
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Không xác nhận được thu hoạch'
    notify('error', e instanceof ApiError && e.status === 409
      ? message + ' Vui lòng tải lại danh sách trước khi xác nhận.'
      : message)
  }
  finally { saving.value = false }
}
async function reloadConflict() {
  const id = editingDraft.value?.id
  await load()
  if (!active || error.value) return
  if (id) {
    const latest = drafts.value.find(draft => draft.id === id)
    if (!latest) { error.value = 'Bản nháp không còn trong vụ này. Bản nhập vẫn được giữ để bạn sao chép.'; return }
    editingDraft.value = latest; currentDraft.value = latest
  }
  conflict.value = false
  notify('info', 'Đã tải dữ liệu hiện hành. Hãy so sánh trước khi lưu bản nhập của bạn.')
}
onMounted(load)
</script>

<template>
  <va-modal :class="{ 'farmer-modal farmer-v2-modal farmer-production-modal': farmer }" title="harvest-dialog-title" :mobile-fullscreen="farmer" :before-close="beforeClose" :model-value="true" hide-default-actions size="large"
    :max-width="farmer ? '1100px' : undefined" :close-button="farmer" :aria-close-label="transportLot && farmer ? 'Quay lại lô thu hoạch' : 'Đóng thu hoạch và lô hàng'" :no-dismiss="saving || transportSaving"
    @update:model-value="(value: boolean) => { if (!value && !saving && !transportSaving) emit('close') }">
    <template #header>
      <FarmerHero v-if="farmer && transportLot" id="lot-transport-hero" class="lot-transport-hero" tabindex="-1" heading-id="harvest-dialog-title"
        :title="canCreateTransport ? 'Vận chuyển lô' : 'Lịch sử vận chuyển'"
        :context="'Lô ' + transportLot.lot_code"
        :description="canCreateTransport ? 'Lập kế hoạch giao hàng và theo dõi các chuyến của lô.' : 'Theo dõi lịch sử giao nhận của lô thu hoạch.'" />
      <FarmerHero v-else-if="farmer" heading-id="harvest-dialog-title"
        :title="section === 'harvest' ? 'Thu hoạch' : 'Lô thu hoạch'"
        :description="section === 'harvest' ? 'Ghi nhận sản lượng và tạo lô cho từng lần thu hoạch.' : 'Xem nguồn gốc, vận chuyển và hồ sơ truy xuất của từng lô.'"
        :context="[pondName, batch.batch_code].filter(Boolean).join(' · ')" />
      <h2 v-else id="harvest-dialog-title">Thu hoạch và lô hàng — {{ batch.batch_code }}</h2>
    </template>
    <template v-if="!transportLot || !farmer">
    <p v-if="!farmer">Mỗi lần thu hoạch được xác nhận tạo một lô riêng. Tổng sản lượng: {{ batch.yield_quantity ?? 0 }} kg.</p>
    <va-alert v-if="error" color="danger" class="message" role="alert">{{ error }}</va-alert>
    <va-button v-if="error && !saving" preset="secondary" size="small" :loading="loading" @click="conflict ? reloadConflict() : load()">{{ conflict ? 'Tải phiên bản hiện hành' : 'Tải lại danh sách' }}</va-button>
    <p v-if="currentDraft">Bản hiện hành: {{ harvestDay(currentDraft.harvest_date) }} · {{ Number(currentDraft.quantity).toLocaleString('vi-VN') }} kg · {{ currentDraft.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }} · {{ currentDraft.note || 'Không có ghi chú' }}</p>
    <div v-if="farmer" class="production-tabs harvest-production-tabs" role="group" aria-label="Thu hoạch và lô hàng">
      <button type="button" :aria-pressed="section === 'harvest'" :disabled="saving" @click="section = 'harvest'"><VaIcon name="agriculture" aria-hidden="true" /> Thu hoạch</button>
      <button type="button" :aria-pressed="section === 'lots'" :disabled="saving" @click="section = 'lots'"><VaIcon name="inventory_2" aria-hidden="true" /> Lô hàng</button>
    </div>
    <div v-else class="harvest-tabs" role="group" aria-label="Thu hoạch và lô hàng">
      <va-button preset="secondary" :aria-pressed="section === 'harvest'" :disabled="saving" @click="section = 'harvest'">Thu hoạch</va-button>
      <va-button preset="secondary" :aria-pressed="section === 'lots'" :disabled="saving" @click="section = 'lots'">Lô hàng</va-button>
    </div>
    <template v-if="section === 'harvest'">
    <FarmerMetrics v-if="farmer" class="production-context harvest-metrics" :metrics="harvestMetrics" aria-label="Thông tin vụ nuôi" />
    <div v-if="savedLot" class="saved-lot">
      <p><strong>Lô {{ savedLot.lot_code }}</strong>
        <span>{{ savedLot.quantity.toLocaleString('vi-VN') }} kg · {{ labels[savedLot.blockchain?.status ?? 'UNKNOWN'] }}</span>
      </p>
      <va-button v-if="canCreateTransport" type="button" icon="local_shipping" @click="openTransport(savedLot)">Tạo yêu cầu vận chuyển</va-button>
    </div>
    <div v-if="harvestable && (editingDraft ? canEdit : canCreate)" class="harvest-entry" :class="{ 'farmer-harvest-entry': farmer }">
    <form class="harvest-form" :class="{ 'production-panel': farmer }" @submit.prevent="submit(false)">
      <h3 id="harvest-form-heading" class="form-section-heading production-section-heading" tabindex="-1"><VaIcon v-if="farmer" name="edit_note" aria-hidden="true" /> {{ editingDraft ? 'Chỉnh sửa bản nháp' : 'Ghi nhận lần thu hoạch' }}</h3>
      <VietnamDateField v-model="form.harvestDate" required label="Ngày thu hoạch *" :min="vietnamDay(batch.stocking_date)" :max="today" :disabled="saving" />
      <DecimalField v-model="form.quantity" label="Khối lượng (kg) *" :disabled="saving" />
      <va-select v-model="form.isFinal" :options="options" value-by="value" text-by="label" label="Loại thu hoạch" :class="{ wide: farmer }" :disabled="saving" />
      <va-textarea v-model="form.note" label="Ghi chú" maxlength="5000" class="wide" :disabled="saving" />
      <p v-if="farmer" class="production-note wide"><VaIcon name="info_outline" aria-hidden="true" /> Mỗi lần thu hoạch được xác nhận tạo một lô riêng.</p>
      <VaAlert v-if="formError" class="wide" color="danger" outline role="alert">{{ formError }}</VaAlert>
      <div class="form-actions">
        <va-button type="submit" :preset="farmer && canConfirm && !editingDraft ? 'secondary' : undefined" :loading="saving" :disabled="saving || loading || conflict">{{ editingDraft ? 'Lưu thay đổi' : 'Lưu bản nháp' }}</va-button>
        <va-button v-if="editingDraft" type="button" preset="secondary" :disabled="saving" @click="harvestDismiss.dismiss(resetHarvestForm)">Hủy chỉnh sửa</va-button>
        <va-button v-else-if="canConfirm" type="button" :preset="farmer ? undefined : 'secondary'" :icon="farmer ? 'check' : undefined" :disabled="saving || loading || conflict" @click="submit(true)">Lưu thu hoạch và tạo lô</va-button>
      </div>
    </form>
    <aside v-if="farmer" class="production-panel harvest-preview" aria-label="Tóm tắt thông tin thu hoạch">
      <h3 class="production-section-heading"><VaIcon name="fact_check" aria-hidden="true" /> Tóm tắt thu hoạch</h3>
      <dl class="production-facts">
        <div><dt>Vụ nuôi</dt><dd>{{ batch.batch_code }}</dd></div>
        <div><dt>Loài nuôi</dt><dd>{{ SPECIES_LABELS[batch.species] }}</dd></div>
        <div><dt>Ngày thu hoạch</dt><dd>{{ form.harvestDate ? harvestDay(form.harvestDate) : 'Chưa nhập' }}</dd></div>
        <div><dt>Khối lượng</dt><dd>{{ form.quantity === '' ? 'Chưa nhập' : `${quantity(Number(form.quantity))} kg` }}</dd></div>
        <div><dt>Loại thu hoạch</dt><dd>{{ form.isFinal ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</dd></div>
        <div v-if="form.note"><dt>Ghi chú</dt><dd>{{ form.note }}</dd></div>
      </dl>
    </aside>
    </div>
    <p v-else-if="!harvestable" class="harvest-hint" role="status">
      <va-icon name="info" size="small" aria-hidden="true" /> {{ harvestLockedHint }}
    </p>
    <p v-else-if="!canCreate && !editingDraft" class="harvest-hint">Người có quyền ghi thu hoạch có thể tạo bản nháp mới.</p>
    <section v-if="drafts.length" :class="{ 'production-panel harvest-history-panel': farmer }">
      <h3 class="harvest-section-title" :class="{ 'production-section-heading': farmer }"><VaIcon v-if="farmer" name="pending_actions" aria-hidden="true" /> Thu hoạch chờ xác nhận</h3>
      <ul class="harvest-history">
        <li v-for="draft in drafts" :id="draft.id === selectedDraftId ? 'selected-harvest-draft' : undefined" :key="draft.id" :class="{ 'selected-draft': draft.id === selectedDraftId }">
          <div>
            <strong>{{ harvestDay(draft.harvest_date) }} · {{ Number(draft.quantity).toLocaleString('vi-VN') }} kg</strong>
            <span>{{ draft.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</span>
            <span v-if="draft.author_name">Người ghi: {{ draft.author_name }}</span>
            <span v-if="draft.note">{{ draft.note }}</span>
          </div>
          <div v-if="harvestable" class="draft-actions">
            <va-button v-if="canEdit" size="small" preset="secondary" :disabled="saving || loading" @click="editHarvestDraft(draft)">Chỉnh sửa</va-button>
            <va-button v-if="canConfirm" size="small" :disabled="saving || loading || Boolean(editingDraft)"
              :aria-describedby="editingDraft ? `harvest-edit-hint-${draft.id}` : undefined"
              @click="requestHarvestConfirmation(draft)">Xác nhận và tạo lô</va-button>
            <small v-if="canConfirm && editingDraft" :id="`harvest-edit-hint-${draft.id}`" class="harvest-hint">Lưu hoặc hủy chỉnh sửa trước khi xác nhận.</small>
          </div>
        </li>
      </ul>
    </section>
    <section v-if="confirmTarget" class="confirmation-panel" aria-labelledby="confirm-harvest-title">
      <h3 id="confirm-harvest-title">Xác nhận thu hoạch và tạo lô?</h3>
      <p id="confirm-harvest-description">{{ harvestDay(confirmTarget.harvest_date) }} · {{ Number(confirmTarget.quantity).toLocaleString('vi-VN') }} kg. Dữ liệu sẽ được đưa vào hồ sơ lô.</p>
      <div class="draft-actions"><va-button id="cancel-harvest-confirmation" preset="secondary" :disabled="saving" @click="confirmTarget = null">Hủy</va-button><va-button :loading="saving" :disabled="saving || loading" @click="confirmHarvest(confirmTarget)">Xác nhận và tạo lô</va-button></div>
    </section>
    <section :class="{ 'production-panel harvest-history-panel': farmer }">
    <h3 class="harvest-section-title" :class="{ 'production-section-heading': farmer }"><VaIcon v-if="farmer" name="history" aria-hidden="true" /> Lịch sử thu hoạch</h3>
    <va-inner-loading :loading="loading">
      <table v-if="farmer && lots.length" class="harvest-ledger" role="table" aria-label="Các lần thu hoạch đã xác nhận">
        <thead role="rowgroup"><tr role="row">
          <th scope="col">Ngày thu hoạch</th><th scope="col">Khối lượng</th><th scope="col">Loại thu hoạch</th><th scope="col">Lô thu hoạch</th><th scope="col">Thao tác</th>
        </tr></thead>
        <tbody role="rowgroup">
          <tr v-for="lot in lots" :key="lot.id" role="row">
            <td role="cell" class="ledger-date">
              <span class="harvest-ledger-date"><VaIcon name="event" aria-hidden="true" /> <time :datetime="lot.harvest.harvest_date">{{ harvestDay(lot.harvest.harvest_date) }}</time></span>
              <small v-if="lot.harvest.author_name">Người ghi: {{ lot.harvest.author_name }}</small>
              <small v-if="lot.harvest.confirmer_name">Người xác nhận: {{ lot.harvest.confirmer_name }}</small>
            </td>
            <td role="cell" class="ledger-quantity"><strong>{{ quantity(lot.harvest.quantity) }} kg</strong></td>
            <td role="cell" class="ledger-type">
              <span class="farmer-status" :data-status="lot.harvest.is_final ? 'READY_FOR_HARVEST' : 'COMPLETED'">{{ lot.harvest.is_final ? 'Thu cuối vụ' : 'Thu một phần' }}</span>
            </td>
            <td role="cell" class="ledger-code"><code class="hash">{{ lot.lot_code }}</code></td>
            <td role="cell" class="ledger-action"><VaButton preset="secondary" size="small" icon="chevron_right" :aria-label="'Xem lô ' + lot.lot_code" @click="viewHarvestLot(lot)">Xem</VaButton></td>
          </tr>
        </tbody>
      </table>
      <ul v-else-if="lots.length" class="harvest-history">
        <li v-for="lot in lots" :key="lot.id">
          <div><strong>{{ harvestDay(lot.harvest.harvest_date) }}</strong><span>{{ lot.harvest.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</span>
            <span v-if="lot.harvest.author_name">Người ghi: {{ lot.harvest.author_name }}</span>
            <span v-if="lot.harvest.confirmer_name">Người xác nhận: {{ lot.harvest.confirmer_name }}</span>
          </div>
          <div><strong>{{ lot.quantity.toLocaleString('vi-VN') }} kg</strong><span class="hash">{{ lot.lot_code }}</span></div>
        </li>
      </ul>
      <EmptyState v-else-if="!loading && !error" heading="h3" title="Chưa ghi nhận thu hoạch" />
    </va-inner-loading>
    </section>
    </template>
    <template v-else>
    <FarmerMetrics v-if="farmer && !loading && !error" class="harvest-metrics" :metrics="lotMetrics" aria-label="Số lô của vụ" />
    <h3 v-if="!farmer" class="harvest-section-title">Các lô đã tạo</h3>
    <va-inner-loading :loading="loading">
      <div class="lot-list" :class="{ 'farmer-harvest-lots': farmer }">
        <component :is="farmer ? 'details' : VaCard" v-for="lot in lots" :key="lot.id"
          :class="{ 'production-panel harvest-lot': farmer }" :open="farmer && lot.id === selectedLotId ? true : undefined">
          <summary v-if="farmer" :id="'harvest-lot-' + lot.id" class="harvest-lot-summary">
            <span class="harvest-lot-code"><span class="production-icon"><VaIcon name="inventory_2" aria-hidden="true" /></span><strong>{{ lot.lot_code }}</strong></span>
            <span class="harvest-lot-date"><VaIcon name="event" aria-hidden="true" /> <time :datetime="lot.harvest.harvest_date">{{ harvestDay(lot.harvest.harvest_date) }}</time></span>
            <span class="harvest-lot-type"><VaIcon :name="lot.harvest.is_final ? 'layers' : 'pie_chart_outline'" aria-hidden="true" /> {{ lot.harvest.is_final ? 'Thu cuối vụ' : 'Thu một phần' }}</span>
            <strong class="harvest-lot-weight">{{ quantity(lot.quantity) }} kg</strong>
            <span class="farmer-status harvest-lot-status" :data-tone="blockchainStates[lot.blockchain?.status ?? 'UNKNOWN'].tone">
              <VaIcon :name="blockchainStates[lot.blockchain?.status ?? 'UNKNOWN'].icon" aria-hidden="true" />
              {{ blockchainStates[lot.blockchain?.status ?? 'UNKNOWN'].label }}
            </span>
            <VaIcon class="harvest-lot-chevron" name="expand_more" aria-hidden="true" />
          </summary>
          <component :is="farmer ? 'div' : VaCardContent" :class="{ 'harvest-lot-body': farmer }">
            <template v-if="!farmer">
            <div class="lot-heading"><div><span class="lot-label">Lô thu hoạch</span><strong class="hash">{{ lot.lot_code }}</strong></div><strong class="lot-weight">{{ lot.quantity.toLocaleString('vi-VN') }} <small>kg</small></strong></div>
            <p>{{ harvestDay(lot.harvest.harvest_date) }} · {{ lot.harvest.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</p>
            </template>
            <p v-else class="harvest-lot-meta"><span class="farmer-status" :data-status="lot.status">{{ lotStatusLabels[lot.status] || lot.status }}</span><code class="hash">{{ lot.lot_code }}</code></p>
            <details class="technical-disclosure">
              <summary><VaIcon v-if="farmer" name="account_tree" aria-hidden="true" /> Chuỗi nguồn gốc</summary>
              <ol class="lot-origin">
                <li><span>Cơ sở nuôi</span><strong>{{ lot.provenance.farm.name }}</strong></li>
                <li><span>Ao nuôi</span><strong>{{ lot.provenance.pond.name }}</strong></li>
                <li><span>Vụ nuôi</span><strong class="hash">{{ lot.provenance.batch.batch_code }}</strong></li>
                <li><span>Thu hoạch</span><strong>{{ harvestDay(lot.harvest.harvest_date) }}</strong></li>
                <li v-if="farmer"><span>Loài và nguồn giống</span><strong>{{ SPECIES_LABELS[lot.provenance.batch.species] }} · {{ lot.provenance.batch.seed_source || 'Chưa ghi nguồn giống' }}</strong></li>
              </ol>
              <RouterLink :to="{ name: 'farming-logs', params: { farmId, pondId, batchId: batch.id } }">Mở nhật ký của vụ</RouterLink>
            </details>
            <p v-if="!farmer">{{ SPECIES_LABELS[lot.provenance.batch.species] }} · Giống: {{ lot.provenance.batch.seed_source || 'Chưa ghi nguồn giống' }}</p>
            <p v-if="lot.harvest.note">{{ lot.harvest.note }}</p>
            <va-badge v-if="!farmer" :color="lot.blockchain?.status === 'SUCCESS' ? 'success' : 'warning'" :text="labels[lot.blockchain?.status ?? 'UNKNOWN']" />
            <details class="technical-disclosure"><summary><VaIcon v-if="farmer" name="link" aria-hidden="true" /> Thông tin xác thực Blockchain</summary>
              <div v-if="farmer" class="blockchain-result">
                <div role="status">
                  <span v-if="verifyingLots.has(lot.id)">Đang đối chiếu dữ liệu…</span>
                  <template v-else>
                    <span class="farmer-status" :data-tone="verificationState(lot.id).tone">
                      <VaIcon :name="verificationState(lot.id).icon" aria-hidden="true" />
                      {{ verificationState(lot.id).label }}
                    </span>
                    <p>{{ verificationState(lot.id).description }}</p>
                    <small v-if="verificationByLot[lot.id]?.checkedAt">Kiểm tra lúc {{ harvestDay(verificationByLot[lot.id]?.checkedAt, true) }}</small>
                  </template>
                </div>
                <VaButton preset="secondary" icon="sync" :loading="verifyingLots.has(lot.id)" :disabled="verifyingLots.has(lot.id)" @click="verifyLot(lot.id)">
                  {{ verificationByLot[lot.id] ? 'Kiểm tra lại' : 'Kiểm tra Blockchain' }}
                </VaButton>
              </div>
              <template v-else>
                <p class="hash">Sự kiện: {{ lot.blockchain_event_id }}</p>
                <p v-if="lot.blockchain" class="hash">Hash dữ liệu: {{ lot.blockchain.data_hash }}</p>
                <p v-if="lot.blockchain?.transaction_hash" class="hash">Giao dịch: {{ lot.blockchain.transaction_hash }}</p>
              </template>
            </details>
            <div :class="farmer ? 'harvest-lot-actions' : 'legacy-lot-actions'">
            <va-button :id="'lot-transport-trigger-' + lot.id" :size="farmer ? undefined : 'small'" preset="secondary" icon="local_shipping" @click="openTransport(lot)">{{ canCreateTransport ? 'Vận chuyển lô' : 'Lịch sử vận chuyển' }}</va-button>
            <VaButton v-if="farmer" preset="secondary" icon="description" :to="{ name: 'lot-report', params: { lotId: lot.id } }">Báo cáo truy xuất</VaButton>
            <p v-else><RouterLink :to="{ name: 'lot-report', params: { lotId: lot.id } }">Báo cáo kết quả truy xuất →</RouterLink></p>
            </div>
            <details v-if="!farmer" class="technical-disclosure"><summary>QR truy xuất nguồn gốc</summary>
            <LotQrPanel :api-path="`/farms/${farmId}/ponds/${pondId}/batches/${batch.id}/lots/${lot.id}/qr`" :lot-code="lot.lot_code" />
            </details>
          </component>
        </component>
        <EmptyState v-if="!loading && !error && !lots.length" heading="h3" title="Chưa có lô hàng từ thu hoạch" />
      </div>
    </va-inner-loading>
    </template>
    </template>
    <LotTransportPanel v-if="transportLot && farmer" ref="transportPanel" :farm-id="farmId" :pond-id="pondId" :batch-id="batch.id" :lot="transportLot" :permissions="permissions" :can-create-transport="canCreateTransport" @back="closeTransport" @busy="transportSaving = $event" />
    <va-modal :class="{ 'farmer-modal': farmer }" v-if="transportLot && !farmer" title="lot-transport-title" :model-value="true" :mobile-fullscreen="false" hide-default-actions
      overlay-opacity="0.5" :no-dismiss="transportSaving" :before-close="() => transportPanel?.requestBack()">
      <LotTransportPanel ref="transportPanel" :farm-id="farmId" :pond-id="pondId" :batch-id="batch.id" :lot="transportLot" :permissions="permissions" :can-create-transport="canCreateTransport" @back="closeTransport" @busy="transportSaving = $event" />
    </va-modal>
    <va-button v-if="!farmer" preset="secondary" :disabled="saving || transportSaving" @click="harvestDismiss.dismiss(closeHarvest)">Đóng</va-button>
  </va-modal>
</template>

<style scoped>
.harvest-hint { color: var(--app-muted); font-size: .875rem; line-height: 1.45; }
.harvest-metrics { margin-bottom: 12px; }
.farmer-harvest-entry {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  margin: 12px 0;
}
.farmer-harvest-entry .harvest-form { margin: 0; padding: 14px; gap: 12px; background: var(--app-surface); }
.farmer-harvest-entry .form-actions { gap: 8px; padding-top: 10px; }
.harvest-history-panel { margin: 12px 0; }
.harvest-history-panel .harvest-section-title { margin: 0 0 8px; }
.harvest-ledger { width: 100%; border-collapse: collapse; }
.harvest-ledger :is(th, td) { padding: 8px 10px; text-align: start; vertical-align: top; }
.harvest-ledger th { color: var(--app-muted); font-size: 12px; font-weight: 700; }
.harvest-ledger td { border-top: 1px solid var(--app-line); }
.harvest-ledger .ledger-action { width: 1%; }
.harvest-ledger-date, .harvest-lot-date, .harvest-lot-type { display: inline-flex; align-items: center; gap: 5px; }
.harvest-ledger-date .va-icon, .harvest-lot-date .va-icon, .harvest-lot-type .va-icon { color: var(--app-primary-dark); font-size: 17px; }
.harvest-ledger-date, .ledger-quantity, .harvest-lot-weight { white-space: nowrap; font-variant-numeric: tabular-nums; }
.ledger-date small { display: block; margin-top: 3px; color: var(--app-muted); overflow-wrap: anywhere; }
.ledger-code .hash { font-size: 12px; user-select: all; }
.confirmation-panel { padding: 16px; margin: 16px 0; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.selected-draft { outline: 2px solid var(--app-primary); outline-offset: 3px; }
.harvest-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.harvest-tabs [aria-pressed="true"] { background: var(--app-primary-soft); color: var(--app-primary-dark); }
.saved-lot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 16px; border-radius: var(--app-radius); background: var(--app-success-soft); }
.saved-lot p { display: grid; gap: 4px; margin: 0; overflow-wrap: anywhere; }
.saved-lot span { color: var(--app-muted); font-size: .875rem; }
.harvest-history, .lot-origin { margin: 0; padding: 0; list-style: none; }
.harvest-history li { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--app-line); }
.harvest-history span, .lot-origin span { display: block; color: var(--app-muted); font-size: .8rem; }
.draft-actions { display: flex; flex-wrap: wrap; align-items: start; gap: var(--app-space-2); }
.lot-origin { display: grid; gap: 8px; padding-left: 12px; margin: 0 0 10px; border-left: 2px solid var(--app-line); }
.technical-disclosure a { color: var(--app-primary-dark); text-decoration: underline; }

.lot-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 12px; flex-wrap: wrap; }
.lot-heading > div { display: grid; gap: 6px; }
.lot-label { color: var(--app-muted); font-size: 12px; }
.lot-weight { color: var(--app-primary-dark); font-size: 24px; font-variant-numeric: tabular-nums; }
.lot-weight small { font-size: 13px; font-weight: 400; }
.harvest-section-title { margin: 24px 0 12px; padding-top: 16px; border-top: 1px solid var(--app-line); font-size: 17px; font-weight: 650; }
.harvest-form, .lot-list { display: grid; gap: 1rem; margin: 1rem 0; }
.hash { overflow-wrap: anywhere; }
.message { margin: 1rem 0; }
.wide { grid-column: 1 / -1; }
.technical-disclosure { margin: 16px 0; border-top: 1px solid var(--app-line); }
.technical-disclosure summary { min-height: 44px; padding: 12px 0; cursor: pointer; color: var(--app-primary-dark); font-size: 13px; font-weight: 600; }
.lot-list > :deep(.va-card) { border: 1px solid var(--app-line); border-radius: var(--app-radius); }
.harvest-form { padding: 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-canvas); }
.farmer-harvest-lots { gap: 8px; margin: 0; }
.harvest-lot { padding: 0; }
.harvest-lot-summary {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) auto auto auto minmax(130px, 1fr) auto;
  align-items: center;
  gap: 10px 14px;
  padding: 12px;
  border-radius: inherit;
  cursor: pointer;
  list-style: none;
}
.harvest-lot-summary::-webkit-details-marker, .harvest-lot-body summary::-webkit-details-marker { display: none; }
.harvest-lot-summary:hover, .harvest-lot[open] > summary { background: var(--app-primary-soft); }
.harvest-lot[open] > summary { border-end-start-radius: 0; border-end-end-radius: 0; }
.harvest-lot-code { display: flex; align-items: center; gap: 8px; overflow-wrap: anywhere; }
.harvest-lot-status { justify-self: start; }
.harvest-lot-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.farmer-harvest-lots .farmer-status[data-tone]::before { content: none; }
.farmer-harvest-lots .farmer-status[data-tone='success'] { background: var(--app-success-soft); color: var(--app-success); }
.farmer-harvest-lots .farmer-status[data-tone='warning'] { background: var(--app-warning-soft); color: var(--app-warning); }
.farmer-harvest-lots .farmer-status[data-tone='danger'] { background: var(--app-danger-soft); color: var(--app-danger); }
.harvest-lot-chevron { color: var(--app-primary-dark); }
.harvest-lot[open] .harvest-lot-chevron { transform: rotate(180deg); }
.harvest-lot-body { display: grid; min-width: 0; gap: 8px; padding: 12px; }
.harvest-lot-body > p { margin: 0; }
.harvest-lot-body .technical-disclosure { margin: 0; border: 0; }
.harvest-lot-body .technical-disclosure > summary, .harvest-lot-actions :deep(.va-button) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 12px;
  border: 1px solid var(--app-line);
  border-radius: var(--app-control-radius);
  background: var(--app-canvas);
  color: var(--app-primary-dark);
  font-size: 14px;
  font-weight: 650;
}
.harvest-lot-body .technical-disclosure > summary:hover, .harvest-lot-actions :deep(.va-button:hover) { background: var(--app-primary-soft); }
.harvest-lot-actions :deep(.va-button__content) { padding: 0; font-size: inherit; }
.harvest-lot-body .technical-disclosure > summary::after { content: '+'; margin-inline-start: auto; font-size: 18px; }
.harvest-lot-body .technical-disclosure[open] > summary::after { content: '−'; }
.harvest-lot-body .technical-disclosure[open] { padding-bottom: 8px; }
.harvest-lot-body .lot-origin { grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr)); margin-top: 10px; overflow-wrap: anywhere; }
.harvest-lot-body .blockchain-result { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; margin: 8px 12px 0; }
.blockchain-result p { margin: 4px 0; color: var(--app-muted); }
.blockchain-result small { color: var(--app-muted); }
.blockchain-result :deep(.va-button) { min-height: 48px; }
.lot-transport-hero :deep(.farmer-hero-context) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.harvest-lot-meta .hash { user-select: all; }
.harvest-lot-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.harvest-lot-summary:focus-visible, .harvest-lot-body summary:focus-visible {
  outline: 2px solid var(--app-primary);
  outline-offset: -2px;
}
@media (max-width: 700px) {
  .lot-transport-hero { min-height: 92px; }
  .harvest-production-tabs button { flex: 1; }
  .farmer-harvest-entry { grid-template-columns: minmax(0, 1fr); }
  .farmer-harvest-entry .harvest-form { padding: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .farmer-harvest-entry .form-actions > :deep(.va-button) { flex: 1 1 auto; min-height: 48px; }
  .harvest-ledger, .harvest-ledger tbody { display: block; }
  .harvest-ledger thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .harvest-ledger tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--app-line);
    border-radius: var(--app-control-radius);
  }
  .harvest-ledger tr + tr { margin-top: 8px; }
  .harvest-ledger td { min-width: 0; padding: 0; border: 0; }
  .harvest-ledger .ledger-type { grid-column: 1 / -1; }
  .harvest-ledger .ledger-code { align-self: center; }
  .harvest-ledger .ledger-action { width: auto; }
  .ledger-action :deep(.va-button), .draft-actions :deep(.va-button) { min-height: 48px; }
  .harvest-history-panel .harvest-history li { grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
  .harvest-lot-summary { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px; }
  .harvest-lot-code { grid-area: 1 / 1 / 2 / 3; }
  .harvest-lot-chevron { grid-area: 1 / 3; justify-self: end; }
  .harvest-lot-status { grid-column: 1 / -1; }
  .harvest-lot-date, .harvest-lot-type { font-size: 12px; }
  .harvest-lot-actions { grid-template-columns: minmax(0, 1fr); }
}
</style>
