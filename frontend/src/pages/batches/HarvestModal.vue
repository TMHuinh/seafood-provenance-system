<script setup lang="ts">
import { recordingStatuses, startRecordingHint } from './batch-lifecycle'
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate as harvestDay, vietnamDay } from '../../utils/vietnam-date'
import { notify } from '../../components/feedback'
import { draftDismiss } from '../../components/overlay-dismiss'
import { useFeedbackDialog } from '../../components/feedback'
import DecimalField from '../../components/DecimalField.vue'
import EmptyState from '../../components/EmptyState.vue'
import { computed, onMounted, onUnmounted, reactive, ref, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaModal, VaButton, VaTextarea, VaSelect, VaAlert, VaInnerLoading, VaCard, VaCardContent, VaBadge } from 'vuestic-ui'
import { api, ApiError } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import LotTransportPanel from './LotTransportPanel.vue'
import LotQrPanel from '../../components/LotQrPanel.vue'
import { SPECIES_LABELS, type BatchItem, type HarvestDraft, type HarvestLot, type HarvestCreateResponse,  } from '../../types'

const props = defineProps<{ batch: BatchItem; farmId: string; pondId: string; permissions: string[]; initialSection?: 'harvest' | 'lots' }>()
const emit = defineEmits<{ close: []; updated: [batch: BatchItem] }>()
const auth = useAuthStore()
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
let active = true
onUnmounted(() => { active = false })
async function openTransport(lot: HarvestLot) {
  selectedLotId.value = lot.id
  transportLot.value = lot
  if (farmer.value) {
    await nextTick()
    document.getElementById('lot-transport-title')?.focus()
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
        const { draftId: _requested, ...query } = route.query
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
    Object.assign(form, { harvestDate: draft.harvest_date, quantity: draft.quantity, isFinal: draft.is_final, note: draft.note ?? '' })
    harvestDismiss.markClean()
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
  error.value = ''; savedLot.value = null
  if (!form.harvestDate || !Number.isFinite(Number(form.quantity)) || Number(form.quantity) <= 0) {
    error.value = 'Vui lòng nhập ngày thu hoạch và khối lượng lớn hơn 0.'; return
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
  <va-modal :class="{ 'farmer-modal': farmer }" title="harvest-dialog-title" :mobile-fullscreen="farmer" :before-close="beforeClose" :model-value="true" hide-default-actions size="large" :no-dismiss="saving || transportSaving"
    @update:model-value="(value: boolean) => { if (!value && !saving && !transportSaving) emit('close') }">
    <template #header><h2 id="harvest-dialog-title">Thu hoạch và lô hàng — {{ batch.batch_code }}</h2></template>
    <template v-if="!transportLot || !farmer">
    <div v-if="farmer" class="harvest-context">
      <div><span>Vụ nuôi</span><strong>{{ batch.batch_code }}</strong></div>
      <div><span>Loài nuôi</span><strong>{{ SPECIES_LABELS[batch.species] }}</strong></div>
      <div><span>Sản lượng đã ghi nhận</span><strong>{{ Number(batch.yield_quantity ?? 0).toLocaleString('vi-VN') }} kg</strong></div>
    </div>
    <p>Mỗi lần thu hoạch được xác nhận tạo một lô riêng<span v-if="!farmer">. Tổng sản lượng: {{ batch.yield_quantity ?? 0 }} kg</span>.</p>
    <va-alert v-if="error" color="danger" class="message" role="alert">{{ error }}</va-alert>
    <va-button v-if="error && !saving" preset="secondary" size="small" :loading="loading" @click="conflict ? reloadConflict() : load()">{{ conflict ? 'Tải phiên bản hiện hành' : 'Tải lại danh sách' }}</va-button>
    <p v-if="currentDraft">Bản hiện hành: {{ harvestDay(currentDraft.harvest_date) }} · {{ Number(currentDraft.quantity).toLocaleString('vi-VN') }} kg · {{ currentDraft.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }} · {{ currentDraft.note || 'Không có ghi chú' }}</p>
    <div class="harvest-tabs" role="group" aria-label="Thu hoạch và lô hàng">
      <va-button preset="secondary" :aria-pressed="section === 'harvest'" :disabled="saving" @click="section = 'harvest'">Thu hoạch</va-button>
      <va-button preset="secondary" :aria-pressed="section === 'lots'" :disabled="saving" @click="section = 'lots'">Lô hàng</va-button>
    </div>
    <template v-if="section === 'harvest'">
    <div v-if="savedLot" class="saved-lot">
      <p><strong>Lô {{ savedLot.lot_code }}</strong>
        <span>{{ savedLot.quantity.toLocaleString('vi-VN') }} kg · {{ labels[savedLot.blockchain?.status ?? 'UNKNOWN'] }}</span>
      </p>
      <va-button v-if="canCreateTransport" type="button" icon="local_shipping" @click="openTransport(savedLot)">Tạo yêu cầu vận chuyển</va-button>
    </div>
    <div v-if="harvestable && (editingDraft ? canEdit : canCreate)" class="harvest-entry" :class="{ 'farmer-harvest-entry': farmer }">
    <form class="harvest-form" @submit.prevent="submit(false)">
      <h3 class="form-section-heading">{{ editingDraft ? 'Chỉnh sửa bản nháp' : 'Ghi nhận lần thu hoạch' }}</h3>
      <VietnamDateField v-model="form.harvestDate" required label="Ngày thu hoạch *" :min="vietnamDay(batch.stocking_date)" :max="today" :disabled="saving" />
      <DecimalField v-model="form.quantity" label="Khối lượng (kg) *" :disabled="saving" />
      <va-select v-model="form.isFinal" :options="options" value-by="value" text-by="label" label="Loại thu hoạch" :disabled="saving" />
      <va-textarea v-model="form.note" label="Ghi chú" maxlength="5000" class="wide" :disabled="saving" />
      <div class="form-actions">
        <va-button type="submit" :loading="saving" :disabled="saving || loading || conflict">{{ editingDraft ? 'Lưu thay đổi' : 'Lưu bản nháp' }}</va-button>
        <va-button v-if="editingDraft" type="button" preset="secondary" :disabled="saving" @click="harvestDismiss.dismiss(resetHarvestForm)">Hủy chỉnh sửa</va-button>
        <va-button v-else-if="canConfirm" type="button" preset="secondary" :disabled="saving || loading || conflict" @click="submit(true)">Lưu thu hoạch và tạo lô</va-button>
      </div>
    </form>
    <aside v-if="farmer" class="harvest-preview" aria-label="Tóm tắt thông tin thu hoạch">
      <header class="harvest-preview-heading">
        <h3><VaIcon name="fact_check" aria-hidden="true" /> Tóm tắt thu hoạch</h3>
        <p>Kiểm tra thông tin trước khi lưu.</p>
      </header>
      <dl>
        <div><dt>Vụ nuôi</dt><dd>{{ batch.batch_code }}</dd></div>
        <div><dt>Loài nuôi</dt><dd>{{ SPECIES_LABELS[batch.species] }}</dd></div>
        <div><dt>Ngày thu hoạch</dt><dd>{{ form.harvestDate ? harvestDay(form.harvestDate) : 'Chưa nhập' }}</dd></div>
        <div><dt>Khối lượng</dt><dd>{{ form.quantity ? `${form.quantity} kg` : 'Chưa nhập' }}</dd></div>
        <div><dt>Loại thu hoạch</dt><dd>{{ form.isFinal ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</dd></div>
        <div v-if="form.note"><dt>Ghi chú</dt><dd>{{ form.note }}</dd></div>
      </dl>
    </aside>
    </div>
    <p v-else-if="!harvestable" class="harvest-hint" role="status">
      <va-icon name="info" size="small" aria-hidden="true" /> {{ harvestLockedHint }}
    </p>
    <p v-else-if="!canCreate && !editingDraft" class="harvest-hint">Người có quyền ghi thu hoạch có thể tạo bản nháp mới.</p>
    <template v-if="drafts.length">
      <h3 class="harvest-section-title">Thu hoạch chờ xác nhận</h3>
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
    </template>
    <section v-if="confirmTarget" class="confirmation-panel" aria-labelledby="confirm-harvest-title">
      <h3 id="confirm-harvest-title">Xác nhận thu hoạch và tạo lô?</h3>
      <p id="confirm-harvest-description">{{ harvestDay(confirmTarget.harvest_date) }} · {{ Number(confirmTarget.quantity).toLocaleString('vi-VN') }} kg. Dữ liệu sẽ được đưa vào hồ sơ lô.</p>
      <div class="draft-actions"><va-button id="cancel-harvest-confirmation" preset="secondary" :disabled="saving" @click="confirmTarget = null">Hủy</va-button><va-button :loading="saving" :disabled="saving || loading" @click="confirmHarvest(confirmTarget)">Xác nhận và tạo lô</va-button></div>
    </section>
    <h3 class="harvest-section-title">Lịch sử thu hoạch</h3>
    <va-inner-loading :loading="loading">
      <ul v-if="lots.length" class="harvest-history">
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
    </template>
    <template v-else>
    <h3 class="harvest-section-title">Các lô đã tạo</h3>
    <va-inner-loading :loading="loading">
      <div class="lot-list">
        <va-card v-for="lot in lots" :key="lot.id" :class="{ 'selected-lot': farmer && lot.id === selectedLotId }">
          <va-card-content>
            <div class="lot-heading"><div><span class="lot-label">Lô thu hoạch</span><strong class="hash">{{ lot.lot_code }}</strong></div><strong class="lot-weight">{{ lot.quantity.toLocaleString('vi-VN') }} <small>kg</small></strong></div>
            <p>{{ harvestDay(lot.harvest.harvest_date) }} · {{ lot.harvest.is_final ? 'Kết thúc thu hoạch' : 'Thu một phần' }}</p>
            <details class="technical-disclosure">
              <summary>Chuỗi nguồn gốc</summary>
              <ol class="lot-origin">
                <li><span>Cơ sở nuôi</span><strong>{{ lot.provenance.farm.name }}</strong></li>
                <li><span>Ao nuôi</span><strong>{{ lot.provenance.pond.name }}</strong></li>
                <li><span>Vụ nuôi</span><strong>{{ lot.provenance.batch.batch_code }}</strong></li>
                <li><span>Thu hoạch</span><strong>{{ harvestDay(lot.harvest.harvest_date) }}</strong></li>
              </ol>
              <RouterLink :to="{ name: 'farming-logs', params: { farmId, pondId, batchId: batch.id } }">Mở nhật ký của vụ</RouterLink>
            </details>
            <p>{{ SPECIES_LABELS[lot.provenance.batch.species] }} · Giống: {{ lot.provenance.batch.seed_source || 'Chưa ghi nguồn giống' }}</p>
            <p v-if="lot.harvest.note">{{ lot.harvest.note }}</p>
            <va-badge :color="lot.blockchain?.status === 'SUCCESS' ? 'success' : 'warning'" :text="labels[lot.blockchain?.status ?? 'UNKNOWN']" />
            <details class="technical-disclosure"><summary>Thông tin xác thực Blockchain</summary>
            <p class="hash">Sự kiện: {{ lot.blockchain_event_id }}</p>
            <p v-if="lot.blockchain" class="hash">Hash dữ liệu: {{ lot.blockchain.data_hash }}</p>
            <p v-if="lot.blockchain?.transaction_hash" class="hash">Giao dịch: {{ lot.blockchain.transaction_hash }}</p>
            </details>
            <va-button :id="'lot-transport-trigger-' + lot.id" size="small" preset="secondary" icon="local_shipping" @click="openTransport(lot)">{{ canCreateTransport ? 'Vận chuyển lô' : 'Lịch sử vận chuyển' }}</va-button>
            <p><RouterLink :to="{ name: 'lot-report', params: { lotId: lot.id } }">Báo cáo kết quả truy xuất →</RouterLink></p>
            <details class="technical-disclosure"><summary>QR truy xuất nguồn gốc</summary>
            <LotQrPanel :api-path="`/farms/${farmId}/ponds/${pondId}/batches/${batch.id}/lots/${lot.id}/qr`" :lot-code="lot.lot_code" />
            </details>
          </va-card-content>
        </va-card>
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
    <va-button v-if="!transportLot || !farmer" preset="secondary" :disabled="saving || transportSaving" @click="harvestDismiss.dismiss(closeHarvest)">Đóng</va-button>
  </va-modal>
</template>

<style scoped>
.harvest-hint { color: var(--app-muted); font-size: .875rem; line-height: 1.45; }
.harvest-context { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding: 16px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); box-shadow: var(--app-shadow); }
.harvest-context div { display: grid; align-content: start; gap: 5px; min-width: 0; }
.harvest-context div + div { padding-inline-start: 12px; border-inline-start: 1px solid var(--app-line); }
.harvest-context span { color: var(--app-muted); font-size: .8rem; }
.harvest-context strong { color: var(--app-ink); font-size: .9rem; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.farmer-harvest-entry { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(220px, .8fr); gap: 16px; align-items: start; margin: 16px 0; }
.farmer-harvest-entry .harvest-form { margin: 0; background: var(--app-surface); }
.harvest-preview { padding: 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.harvest-preview-heading {
  margin: -20px -20px 12px;
  padding: 16px 20px;
  border-radius: calc(var(--app-radius) - 1px) calc(var(--app-radius) - 1px) 0 0;
  background: var(--app-primary-soft);
}
.harvest-preview h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1rem; }
.harvest-preview h3 .va-icon { color: var(--app-primary-dark); }
.harvest-preview p { margin: 6px 0 0; color: var(--app-muted); font-size: .85rem; }
.harvest-preview dl { margin: 0; }
.harvest-preview dl > div { display: grid; grid-template-columns: minmax(90px, 1fr) minmax(0, 1.4fr); gap: 12px; padding: 9px 0; border-top: 1px solid var(--app-line); }
.harvest-preview dt { color: var(--app-muted); font-size: .85rem; }
.harvest-preview dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
@media (max-width: 767px) { .farmer-harvest-entry { grid-template-columns: 1fr; } }
@media (max-width: 600px) { .harvest-context { grid-template-columns: 1fr 1fr; padding: 12px; } .harvest-context div:first-child { grid-column: 1 / -1; }.harvest-context div:nth-child(2) { padding-inline-start: 0; border-inline-start: 0; } }
.confirmation-panel { padding: 16px; margin: 16px 0; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-surface); }
.selected-lot, .selected-draft { outline: 2px solid var(--app-primary); outline-offset: 3px; }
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
</style>
