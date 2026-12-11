<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate, vietnamDateTime } from '../../utils/vietnam-date'
import { notify } from '../../components/feedback'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { VaButton, VaInput, VaTextarea, VaSelect, VaAlert, VaCard, VaCardContent, VaBadge } from 'vuestic-ui'
import { draftDismiss } from '../../components/overlay-dismiss'
import DecimalField from '../../components/DecimalField.vue'
import ReceiptSummary from '../transports/ReceiptSummary.vue'
import { api } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import type { HarvestLot, LotTransport, TransportEvent, TransportRecipient } from '../../types'
const props = defineProps<{ farmId: string; pondId: string; batchId: string; lot: HarvestLot; permissions: string[]; canCreateTransport: boolean }>()
const emit = defineEmits<{ back: []; busy: [value: boolean] }>()
const auth = useAuthStore()
const canCreateTransport = computed(() => props.canCreateTransport)
const base = `/farms/${props.farmId}/ponds/${props.pondId}/batches/${props.batchId}/harvests`
const canAssignRecipient = (trip: LotTransport) => {
  const actor = auth.user
  return actor?.role === 'ADMIN' || (actor?.role === 'FARMER' && actor.id === trip.created_by && props.permissions.includes('TRANSPORT_CREATE'))
}
const tripFilter = ref('')
const transportStatuses = { PLANNING: 'Chờ nhận chuyến', IN_TRANSIT: 'Đang vận chuyển', PENDING: 'Chờ xác nhận', DELIVERED: 'Đã nhận hàng', REJECTED: 'Đã từ chối nhận', CANCELLED: 'Đã hủy' }
function tripStatus(trip: LotTransport) {
  return trip.status === 'IN_TRANSIT' && trip.delivery_reported_at ? 'PENDING' : trip.status
}
const transportLot = ref<HarvestLot | null>(null)
const transports = ref<LotTransport[]>([])
const visibleTransports = computed(() => transports.value.filter((trip) => !tripFilter.value || tripStatus(trip) === tripFilter.value))
const recipients = ref<TransportRecipient[]>([])
const recipientAssignments = ref<Record<string, string>>({})
const transportSaving = ref(false)
watch(transportSaving, value => emit('busy', value))
const transportDataLoaded = ref(false)
const transportLoading = ref(false); const transportError = ref('')
let transportVersion = 0
let active = true
onUnmounted(() => { active = false; ++transportVersion })
function closeTransport() { if (transportSaving.value) return; ++transportVersion; transportLot.value = null; transportLoading.value = false; emit('back') }
const remainingTransportQuantity = computed(() => {
  if (!transportLot.value) return 0
  const lotCents = Math.round(Number(transportLot.value.quantity) * 100)
  const shippedCents = transports.value
    .filter((trip) => trip.status !== 'CANCELLED')
    .reduce((total, trip) => total + Math.round(Number(trip.quantity) * 100), 0)
  return Math.max(0, lotCents - shippedCents) / 100
})
const localDateTime = () => vietnamDateTime()
const transportRequestId = ref(crypto.randomUUID())
const transportForm = reactive({ transportDate: localDateTime(), quantity: '' as string | number, fromLocation: '', toLocation: '', recipientOrganizationId: '', note: '' })
const transportDismiss = draftDismiss(() => transportForm, () => transportSaving.value, {
  context: () => [{ label: 'Biểu mẫu', value: 'Tạo chuyến vận chuyển' }, { label: 'Mã lô', value: props.lot.lot_code, code: true }],
})
const transportEventLabels: Record<string, string> = { REQUESTED: 'Tạo yêu cầu', CLAIMED: 'Người vận chuyển nhận chuyến', IN_TRANSIT: 'Bắt đầu vận chuyển', CHECKPOINT: 'Điểm kiểm tra', DELIVERY_REPORTED: 'Người vận chuyển báo giao', RECIPIENT_ASSIGNED: 'Gán nhà phân phối nhận', TRACKING_UPDATE: 'Cập nhật hành trình', DELIVERED: 'Nhà phân phối xác nhận đã nhận', REJECTED: 'Nhà phân phối từ chối nhận', CANCELLED: 'Hủy chuyến' }
const blockchainStatusLabels: Record<string, string> = { SUCCESS: 'Đã xác nhận trên blockchain', PENDING: 'Đang chờ blockchain', FAILED: 'Sẽ tự động thử lại' }
const eventTime = (value: string) => formatVietnamDate(value, true)
function transportEventSummary(event: TransportEvent) {
  const payload = event.payload
  const value = (key: string) => payload[key] == null ? '' : String(payload[key])
  if (event.event_type === 'REQUESTED') return `${value('quantity')} kg · ${value('fromLocation')} → ${value('toLocation')}`
  if (event.event_type === 'IN_TRANSIT') return [value('vehicle'), value('driver'), value('temperature') && `${value('temperature')} °C`].filter(Boolean).join(' · ')
  if (event.event_type === 'CHECKPOINT') return [value('temperature') && `${value('temperature')} °C`, value('location'), value('note')].filter(Boolean).join(' · ')
  if (event.event_type === 'TRACKING_UPDATE') {
    const labels: Record<string, string> = {
      PICKED_UP: 'Đã lấy hàng', IN_TRANSIT: 'Đang trên đường', AT_SORTING_FACILITY: 'Đã đến điểm trung chuyển',
      DEPARTED_FACILITY: 'Đã rời điểm trung chuyển', OUT_FOR_DELIVERY: 'Đang giao tới người nhận',
      DELIVERY_ATTEMPT_FAILED: 'Giao hàng chưa thành công', DELIVERED_REPORTED: 'Giao hàng thành công · chờ nhà phân phối xác nhận', OTHER: 'Cập nhật khác',
    }
    return [labels[value('trackingStatus')] ?? value('trackingStatus'), value('location'), value('temperature') && `${value('temperature')} °C`, value('note')].filter(Boolean).join(' · ')
  }
  const report = payload.deliveryReport && typeof payload.deliveryReport === 'object' ? payload.deliveryReport as Record<string, unknown> : {}
  if (event.event_type === 'DELIVERY_REPORTED' || event.event_type === 'DELIVERED') {
    return [report.recipientName && `Người nhận: ${String(report.recipientName)}`, report.receiptReference && `Phiếu: ${String(report.receiptReference)}`].filter(Boolean).join(' · ')
  }
  return ''
}
function transportDeliveryProof(event: TransportEvent) {
  const report = event.payload.deliveryReport
  return report && typeof report === 'object' && typeof (report as Record<string, unknown>).proofImageUrl === 'string'
    ? String((report as Record<string, unknown>).proofImageUrl)
    : ''
}

async function openTransport(lot: HarvestLot) {
  if (transportSaving.value) return
  const version = ++transportVersion
  const sameLot = transportLot.value?.id === lot.id
  transportLoading.value = true; transportError.value = ''
  if (!sameLot) {
    tripFilter.value = ''
    transportRequestId.value = crypto.randomUUID()
    Object.assign(transportForm, { transportDate: localDateTime(), quantity: '', fromLocation: '', toLocation: '', recipientOrganizationId: '', note: '' })
  }
  if (!sameLot) transportDismiss.markClean()
  transportLot.value = lot; transports.value = []; recipients.value = []; recipientAssignments.value = {}; transportDataLoaded.value = false
  try {
    const [transportResult, recipientResult] = await Promise.all([
      api.get<{ items: LotTransport[] }>(`${base.replace('/harvests', `/lots/${lot.id}/transports`)}`),
      api.get<{ items: TransportRecipient[] }>('/transports/recipients'),
    ])
    if (!active || version !== transportVersion) return
    transports.value = transportResult.items
    recipients.value = recipientResult.items
    recipientAssignments.value = Object.fromEntries(transportResult.items.map((trip) => [trip.id, '']))
    transportDataLoaded.value = true
  } catch (e) { if (active && version === transportVersion) transportError.value = e instanceof Error ? e.message : 'Không tải được chuyến vận chuyển' }
  finally { if (active && version === transportVersion) transportLoading.value = false }
}
function chooseRecipient(id: string) {
  transportForm.recipientOrganizationId = id
  const recipient = recipients.value.find((item) => item.id === id)
  if (recipient?.address) transportForm.toLocation = recipient.address
}
function recipientName(trip: LotTransport) {
  return recipients.value.find((recipient) => recipient.id === trip.recipient_organization_id)?.name ?? 'Đã gán nhà phân phối'
}
async function assignTripRecipient(trip: LotTransport) {
  const recipientOrganizationId = recipientAssignments.value[trip.id]
  if (!canAssignRecipient(trip) || !recipientOrganizationId || transportSaving.value || !transportLot.value) return
  transportSaving.value = true; transportError.value = ''
  try {
    const path = base.replace('/harvests', `/lots/${transportLot.value.id}/transports`)
    await api.patch(`/transports/${trip.id}/recipient`, { recipientOrganizationId })
    const result = await api.get<{ items: LotTransport[] }>(path)
    if (!active) return
    transports.value = result.items
    recipientAssignments.value = Object.fromEntries(transports.value.map((item) => [item.id, '']))
    notify('success', `Đã gán nhà phân phối nhận chuyến ${trip.transport_code}.`)
  } catch (e) { notify('error', e instanceof Error ? e.message : 'Không gán được nhà phân phối cho chuyến') }
  finally { transportSaving.value = false }
}
async function saveTransport() {
  if (!canCreateTransport.value || !transportLot.value || transportSaving.value || !transportDataLoaded.value || transportLoading.value) return
  transportError.value = ''
  const qty = Number(transportForm.quantity)
  if (!transportForm.transportDate || Number.isNaN(new Date(transportForm.transportDate + '+07:00').getTime())) { transportError.value = 'Thời gian vận chuyển không hợp lệ.'; return }
  if (!transportForm.fromLocation.trim() || transportForm.fromLocation.trim().length > 500) { transportError.value = 'Điểm đi là bắt buộc và tối đa 500 ký tự.'; return }
  if (!transportForm.toLocation.trim() || transportForm.toLocation.trim().length > 500) { transportError.value = 'Điểm đến là bắt buộc và tối đa 500 ký tự.'; return }
  if (transportForm.fromLocation.trim().toLocaleLowerCase('vi') === transportForm.toLocation.trim().toLocaleLowerCase('vi')) { transportError.value = 'Điểm đi và điểm đến phải khác nhau.'; return }
  if (!transportForm.recipientOrganizationId) { transportError.value = 'Chọn nhà phân phối nhận hàng.'; return }
  if (!Number.isFinite(qty) || qty <= 0 || qty > remainingTransportQuantity.value || Math.abs(qty * 100 - Math.round(qty * 100)) > 0.001) { transportError.value = 'Khối lượng phải lớn hơn 0, không vượt khối lượng còn lại và tối đa 2 chữ số thập phân.'; return }
  if (transportForm.note.trim().length > 5000) { transportError.value = 'Ghi chú không được vượt quá 5000 ký tự.'; return }
  transportSaving.value = true
  try {
    const path = base.replace('/harvests', `/lots/${transportLot.value.id}/transports`)
    const result = await api.post<{ transport: LotTransport; replayed: boolean }>(path, {
      transportDate: new Date(transportForm.transportDate + '+07:00').toISOString(),
      quantity: qty, fromLocation: transportForm.fromLocation.trim(), toLocation: transportForm.toLocation.trim(),
      recipientOrganizationId: transportForm.recipientOrganizationId, note: transportForm.note.trim(), requestId: transportRequestId.value,
    })
    if (!active) return
    transports.value = [result.transport, ...transports.value]
    notify('success', `Đã tạo chuyến ${result.transport.transport_code}.`)
    transportRequestId.value = crypto.randomUUID()
    Object.assign(transportForm, { transportDate: localDateTime(), quantity: '', fromLocation: '', toLocation: '', recipientOrganizationId: '', note: '' })
    transportDismiss.markClean()
  } catch (e) { notify('error', e instanceof Error ? e.message : 'Không lưu được chuyến vận chuyển') }
  finally { transportSaving.value = false }
}
onMounted(() => openTransport(props.lot))
function requestBack() { transportDismiss.dismiss(closeTransport) }
defineExpose({ requestBack })
</script>
<template>
  <section v-if="transportLot" aria-labelledby="lot-transport-title">
    <h2 id="lot-transport-title" tabindex="-1">{{ canCreateTransport ? 'Vận chuyển' : 'Lịch sử vận chuyển' }} {{ lot.lot_code }}</h2>
      <div v-if="auth.user?.role === 'FARMER'" class="transport-context">
        <div><span>Lô thu hoạch</span><strong>{{ lot.lot_code }}</strong></div>
        <div><span>Khối lượng lô</span><strong>{{ transportLot.quantity.toLocaleString('vi-VN') }} kg</strong></div>
        <div v-if="transportDataLoaded && canCreateTransport"><span>Còn có thể vận chuyển</span><strong>{{ remainingTransportQuantity.toLocaleString('vi-VN') }} kg</strong></div>
      </div>
      <p v-else>Khối lượng lô: {{ transportLot.quantity }} kg</p>
      <p v-if="canCreateTransport">Chọn nhà phân phối nhận lô. Người vận chuyển cập nhật tiến độ, nhà phân phối xác nhận đã nhận hàng.</p>
      <va-alert v-if="canCreateTransport && transportDataLoaded && !recipients.length" color="warning" class="message">Chưa có nhà phân phối liên kết với tài khoản đang hoạt động.</va-alert>
      <va-alert v-if="transportError" color="danger" class="message" role="alert">{{ transportError }} <va-button v-if="!transportDataLoaded" preset="secondary" size="small" @click="openTransport(transportLot)">Thử lại</va-button></va-alert>
      <p v-if="transportLoading" role="status">Đang tải lịch sử để tính khối lượng còn lại…</p>
      <template v-if="transportDataLoaded && canCreateTransport">
        <p v-if="auth.user?.role !== 'FARMER'">Khối lượng còn có thể vận chuyển: <strong>{{ remainingTransportQuantity.toLocaleString('vi-VN') }} kg</strong></p>
        <va-alert v-if="remainingTransportQuantity === 0" color="success" class="message" role="status">Lô này đã vận chuyển đủ {{ transportLot.quantity.toLocaleString('vi-VN') }} kg. Không thể tạo thêm chuyến.</va-alert>
        <form v-else class="harvest-form" @submit.prevent="saveTransport">
          <p class="generated-code-hint wide">Mã chuyến sẽ được tạo tự động khi lưu.</p>
          <h3 class="form-section-heading">Kế hoạch vận chuyển</h3>
          <VietnamDateField :disabled="transportSaving" v-model="transportForm.transportDate" datetime required label="Thời gian vận chuyển *" />
          <DecimalField :disabled="transportSaving" v-model="transportForm.quantity" label="Khối lượng vận chuyển (kg) *" />
          <h3 class="form-section-heading">Điểm giao nhận</h3>
          <va-input :disabled="transportSaving" v-model="transportForm.fromLocation" label="Điểm đi *" maxlength="500" />
          <va-input :disabled="transportSaving" v-model="transportForm.toLocation" label="Điểm đến *" maxlength="500" />
          <va-select :disabled="transportSaving" :model-value="transportForm.recipientOrganizationId" :options="recipients" value-by="id" text-by="name" label="Nhà phân phối nhận hàng *" @update:model-value="chooseRecipient(String($event ?? ''))" />
          <va-textarea :disabled="transportSaving" v-model="transportForm.note" label="Ghi chú" maxlength="5000" class="wide" />
          <div class="form-actions">
            <va-button type="button" preset="secondary" color="secondary" :disabled="transportSaving" @click="transportDismiss.dismiss(closeTransport)">Hủy</va-button>
            <va-button type="submit" :loading="transportSaving" :disabled="!recipients.length || transportSaving || !transportDataLoaded">Tạo chuyến</va-button>
          </div>
        </form>
      </template>
      <h3>Lịch sử vận chuyển</h3>
      <label v-if="transports.length" class="transport-filter">Trạng thái chuyến
        <select v-model="tripFilter" aria-label="Trạng thái chuyến">
          <option value="">Tất cả trạng thái</option>
          <option v-for="(label, status) in transportStatuses" :key="status" :value="status">{{ label }}</option>
        </select>
      </label>
      <va-card v-for="trip in visibleTransports" :key="trip.id" class="trip-card"><va-card-content>
        <div class="trip-heading">
          <strong>{{ trip.transport_code }}</strong>
          <span v-if="auth.user?.role === 'FARMER'" class="trip-status" :data-status="tripStatus(trip)">{{ transportStatuses[tripStatus(trip)] }}</span>
          <span>{{ trip.quantity }} kg</span>
        </div>
        <p>{{ trip.from_location }} → {{ trip.to_location }} · {{ trip.vehicle || 'Chưa có phương tiện' }} · {{ trip.temperature ?? '—' }} °C</p>
        <p v-if="trip.recipient_organization_id">Nhà phân phối nhận: {{ recipientName(trip) }}</p>
        <div v-else-if="canAssignRecipient(trip) && !['DELIVERED', 'REJECTED', 'CANCELLED'].includes(trip.status)" class="recipient-assignment">
          <va-select v-model="recipientAssignments[trip.id]" :options="recipients" value-by="id" text-by="name" label="Gán nhà phân phối nhận chuyến cũ *" />
          <va-button size="small" preset="secondary" :loading="transportSaving" :disabled="!recipientAssignments[trip.id] || transportSaving" @click="assignTripRecipient(trip)">Gán nhà phân phối</va-button>
        </div>
        <div class="trip-actions">
          <span v-if="auth.user?.role !== 'FARMER'">{{ transportStatuses[tripStatus(trip)] }}</span>
          <va-badge v-if="trip.blockchain" :color="trip.blockchain.status === 'SUCCESS' ? 'success' : trip.blockchain.status === 'FAILED' ? 'danger' : 'warning'" :text="blockchainStatusLabels[trip.blockchain.status] || trip.blockchain.status" />
        </div>
        <ReceiptSummary :trip="trip" />
        <details v-if="trip.events?.length" class="transport-event-history" :class="{ 'trip-timeline': auth.user?.role === 'FARMER' }">
          <summary>{{ auth.user?.role === 'FARMER' ? 'Hành trình và xác thực' : 'Lịch sử xác thực' }} · {{ trip.events.length }} mốc</summary>
          <ol>
            <li v-for="event in trip.events" :key="event.id">
              <strong>{{ transportEventLabels[event.event_type] || event.event_type }}</strong>
              <small>{{ eventTime(event.occurred_at) }} · {{ blockchainStatusLabels[event.blockchain_status] || event.blockchain_status }}</small>
              <small v-if="transportEventSummary(event)">{{ transportEventSummary(event) }}</small>
              <a v-if="transportDeliveryProof(event)" :href="transportDeliveryProof(event)" target="_blank" rel="noopener noreferrer">Xem ảnh bằng chứng giao hàng</a>
              <code v-if="event.data_hash">Hash dữ liệu: {{ event.data_hash }}</code>
              <code v-if="event.previous_hash">Hash mốc trước: {{ event.previous_hash }}</code>
              <code v-if="event.transaction_hash">Giao dịch: {{ event.transaction_hash }}</code>
              <small v-if="event.last_error && event.blockchain_status === 'FAILED'">{{ event.last_error }}</small>
            </li>
          </ol>
        </details>
        <p v-else class="legacy-event-note">Chuyến này chưa có timeline sự kiện. Các chuyến được tạo sau khi bật lịch sử blockchain sẽ hiển thị từng mốc tại đây.</p>
      </va-card-content></va-card>
      <p v-if="transportDataLoaded && !visibleTransports.length">{{ transports.length ? 'Không có chuyến phù hợp.' : 'Chưa có chuyến vận chuyển cho lô này.' }}</p>
      <va-button preset="secondary" :disabled="transportSaving" @click="transportDismiss.dismiss(closeTransport)">Quay lại lô hàng</va-button>
  </section>
</template>
<style scoped>
.transport-filter { display: grid; max-width: 260px; gap: 6px; }
.transport-filter select { min-height: 44px; width: 100%; padding: 6px 12px; border: 1px solid var(--app-control-line); border-radius: var(--app-control-radius); background: var(--app-surface); color: var(--app-ink); font: inherit; }
.trip-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; color: var(--app-primary-dark); }
.transport-context { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding: 16px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-primary-soft); }
.transport-context div { display: grid; gap: 5px; min-width: 0; }
.transport-context span { color: var(--app-muted); font-size: .8rem; }
.transport-context strong { overflow-wrap: anywhere; font-size: .9rem; font-variant-numeric: tabular-nums; }
@media (max-width: 600px) { .transport-context { grid-template-columns: 1fr 1fr; padding: 12px; } .transport-context div:first-child { grid-column: 1 / -1; } }
.trip-status { padding: 4px 8px; border-radius: var(--app-pill-radius); color: var(--app-muted); background: var(--app-canvas); font-size: var(--app-text-xs); font-weight: 650; }
.trip-status[data-status="IN_TRANSIT"] { color: var(--app-info); background: var(--app-info-soft); }
.trip-status[data-status="PENDING"] { color: var(--app-warning); background: var(--app-warning-soft); }
.trip-status[data-status="DELIVERED"] { color: var(--app-success); background: var(--app-success-soft); }
.trip-status:is([data-status="REJECTED"], [data-status="CANCELLED"]) { color: var(--app-danger); background: var(--app-danger-soft); }
.trip-timeline ol { margin-inline-start: 5px; padding-inline-start: 14px; border-inline-start: 1px solid var(--app-line); }
.trip-timeline li { position: relative; }
.trip-timeline li::before { content: ''; position: absolute; inset: 6px auto auto -18px; width: 7px; height: 7px; border-radius: 50%; background: var(--app-primary); }

.harvest-form { display: grid; gap: 1rem; margin: 1rem 0; }
.hash { overflow-wrap: anywhere; }
.message { margin: 1rem 0; }
.trip-card { margin: .75rem 0; }
.recipient-assignment { flex-wrap:wrap; display: flex; align-items: end; gap: .75rem; margin: .6rem 0; }
.trip-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
.transport-event-history { margin-top: .8rem; border-top: 1px solid #e8efed; color: #31565a; }
.transport-event-history summary { padding: .7rem 0 .2rem; color: var(--app-primary); font-size: .8rem; font-weight: 700; cursor: pointer; }
.transport-event-history ol { display: grid; gap: .6rem; padding-left: 1.2rem; }
.transport-event-history li { display: grid; gap: .2rem; }
.transport-event-history small { color: var(--app-muted); font-size: .72rem; }
.transport-event-history code { overflow-wrap: anywhere; color: var(--app-muted); font-size: .68rem; white-space: normal; }
.legacy-event-note { color: var(--app-muted); font-size: .75rem; }
.generated-code-hint { padding: .4rem 0; color: var(--app-muted); font-size: .8rem; }
.wide { grid-column: 1 / -1; }
.harvest-form { padding: 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-canvas); }
</style>
