<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate, vietnamDateTime } from '../../utils/vietnam-date'
import { notify } from '../../components/feedback'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { VaButton, VaInput, VaTextarea, VaSelect, VaAlert, VaCard, VaCardContent, VaBadge, VaIcon } from 'vuestic-ui'
import { draftDismiss } from '../../components/overlay-dismiss'
import DecimalField from '../../components/DecimalField.vue'
import ReceiptSummary from '../transports/ReceiptSummary.vue'
import CopyCode from '../distributor/CopyCode.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import TransportIntegrityCheck from '../../components/TransportIntegrityCheck.vue'
import type { TransportIntegrity } from '../../types/integrity'
import { quantity } from '../lots/lot-utils'
import { api } from '../../api/client'
import { useAuthStore } from '../../stores/auth.store'
import type { HarvestLot, LotTransport, TransportEvent, TransportRecipient } from '../../types'
const props = defineProps<{ farmId: string; pondId: string; batchId: string; lot: HarvestLot; permissions: string[]; canCreateTransport: boolean }>()
const emit = defineEmits<{ back: []; busy: [value: boolean] }>()
const auth = useAuthStore()
const farmer = computed(() => auth.user?.role === 'FARMER')
const tripIntegrity = reactive<Record<string, TransportIntegrity | undefined>>({})
function verificationPath(id: string) {
  return `/farms/${props.farmId}/ponds/${props.pondId}/batches/${props.batchId}/lots/${props.lot.id}/transports/${id}/verification`
}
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
const transportRecordStates = {
  SUCCESS: { label: 'Đã ghi Blockchain', icon: 'check_circle' },
  PENDING: { label: 'Chưa ghi Blockchain', icon: 'schedule' },
  FAILED: { label: 'Ghi Blockchain thất bại', icon: 'error_outline' },
}
const transportEventIcons: Record<TransportEvent['event_type'], string> = {
  REQUESTED: 'assignment', CLAIMED: 'how_to_reg', IN_TRANSIT: 'local_shipping',
  CHECKPOINT: 'place', DELIVERY_REPORTED: 'inventory_2', RECIPIENT_ASSIGNED: 'business',
  TRACKING_UPDATE: 'route', DELIVERED: 'task_alt', REJECTED: 'remove_circle_outline', CANCELLED: 'cancel',
}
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
  <section v-if="transportLot" :class="{ 'farmer-lot-transport': farmer }" :aria-labelledby="farmer ? 'harvest-dialog-title' : 'lot-transport-title'" :aria-busy="transportLoading">
    <h2 v-if="!farmer" id="lot-transport-title" tabindex="-1">{{ canCreateTransport ? 'Vận chuyển' : 'Lịch sử vận chuyển' }} {{ lot.lot_code }}</h2>
      <dl v-if="farmer" class="farmer-metrics production-context transport-context" aria-label="Thông tin lô thu hoạch">
        <div data-tone="blue">
          <span class="farmer-metric-icon"><VaIcon name="inventory_2" aria-hidden="true" /></span>
          <dt>Lô thu hoạch</dt><dd><CopyCode :code="lot.lot_code" /></dd>
        </div>
        <div data-tone="blue">
          <span class="farmer-metric-icon"><VaIcon name="scale" aria-hidden="true" /></span>
          <dt>Khối lượng lô</dt><dd>{{ quantity(transportLot.quantity) }} kg</dd>
        </div>
        <div class="transport-remaining" data-tone="green">
          <span class="farmer-metric-icon"><VaIcon name="local_shipping" aria-hidden="true" /></span>
          <dt>Còn có thể vận chuyển</dt>
          <dd>{{ transportDataLoaded ? `${quantity(remainingTransportQuantity)} kg` : transportLoading ? 'Đang tải…' : 'Chưa xác định' }}</dd>
        </div>
      </dl>
      <p v-else>Khối lượng lô: {{ transportLot.quantity }} kg</p>
      <p v-if="canCreateTransport && !farmer">Chọn nhà phân phối nhận lô. Người vận chuyển cập nhật tiến độ, nhà phân phối xác nhận đã nhận hàng.</p>
      <va-alert v-if="canCreateTransport && transportDataLoaded && !recipients.length" color="warning" class="message">Chưa có nhà phân phối liên kết với tài khoản đang hoạt động.</va-alert>
      <va-alert v-if="transportError && (!farmer || !transportDataLoaded)" color="danger" class="message" role="alert">{{ transportError }} <va-button v-if="!transportDataLoaded" preset="secondary" size="small" @click="openTransport(transportLot)">Thử lại</va-button></va-alert>
      <p v-if="transportLoading" role="status">{{ farmer ? 'Đang tải lịch sử vận chuyển…' : 'Đang tải lịch sử để tính khối lượng còn lại…' }}</p>
      <template v-if="transportDataLoaded && canCreateTransport">
        <p v-if="auth.user?.role !== 'FARMER'">Khối lượng còn có thể vận chuyển: <strong>{{ remainingTransportQuantity.toLocaleString('vi-VN') }} kg</strong></p>
        <va-alert v-if="remainingTransportQuantity === 0" color="success" class="message" role="status">Lô này đã vận chuyển đủ {{ transportLot.quantity.toLocaleString('vi-VN') }} kg. Không thể tạo thêm chuyến.</va-alert>
        <form v-else class="harvest-form" :class="{ 'production-panel transport-form': farmer }" @submit.prevent="saveTransport">
          <p v-if="!farmer" class="generated-code-hint wide">Mã chuyến sẽ được tạo tự động khi lưu.</p>
          <h3 class="form-section-heading production-section-heading"><VaIcon v-if="farmer" name="event" aria-hidden="true" /> Kế hoạch vận chuyển</h3>
          <VietnamDateField :disabled="transportSaving" v-model="transportForm.transportDate" datetime required label="Thời gian vận chuyển *" />
          <DecimalField :disabled="transportSaving" v-model="transportForm.quantity" label="Khối lượng vận chuyển (kg) *" />
          <h3 class="form-section-heading production-section-heading"><VaIcon v-if="farmer" name="place" aria-hidden="true" /> Điểm giao nhận</h3>
          <va-input :disabled="transportSaving" v-model="transportForm.fromLocation" label="Điểm đi *" maxlength="500" />
          <va-input :disabled="transportSaving" v-model="transportForm.toLocation" label="Điểm đến *" maxlength="500" />
          <h3 v-if="farmer" class="form-section-heading production-section-heading"><VaIcon name="groups" aria-hidden="true" /> Bên nhận hàng</h3>
          <va-select :class="{ wide: farmer }" :disabled="transportSaving" :model-value="transportForm.recipientOrganizationId" :options="recipients" value-by="id" text-by="name" label="Nhà phân phối nhận hàng *" @update:model-value="chooseRecipient(String($event ?? ''))" />
          <h3 v-if="farmer" class="form-section-heading production-section-heading"><VaIcon name="notes" aria-hidden="true" /> Thông tin bổ sung</h3>
          <va-textarea :disabled="transportSaving" v-model="transportForm.note" label="Ghi chú" maxlength="5000" class="wide" />
          <p v-if="farmer" class="production-note wide"><VaIcon name="info_outline" aria-hidden="true" /> Mã chuyến sẽ được tạo tự động khi lưu.</p>
          <VaAlert v-if="farmer && transportError" color="danger" outline class="wide" role="alert">{{ transportError }}</VaAlert>
          <div class="form-actions">
            <va-button type="button" preset="secondary" color="secondary" :disabled="transportSaving" @click="transportDismiss.dismiss(closeTransport)">Hủy</va-button>
            <va-button type="submit" :loading="transportSaving" :disabled="!recipients.length || transportSaving || !transportDataLoaded">Tạo chuyến</va-button>
          </div>
        </form>
      </template>
      <section :class="{ 'production-panel transport-history': farmer }" aria-labelledby="transport-history-title">
      <div :class="{ 'transport-history-heading': farmer }">
      <h3 id="transport-history-title" :class="{ 'production-section-heading': farmer }"><VaIcon v-if="farmer" name="history" aria-hidden="true" /> Lịch sử vận chuyển</h3>
      <label v-if="transports.length" class="transport-filter">Trạng thái chuyến
        <select v-model="tripFilter" aria-label="Trạng thái chuyến">
          <option value="">Tất cả trạng thái</option>
          <option v-for="(label, status) in transportStatuses" :key="status" :value="status">{{ label }}</option>
        </select>
      </label>
      </div>
      <va-card v-for="trip in visibleTransports" :key="trip.id" class="trip-card"><va-card-content>
        <div class="trip-heading">
          <div v-if="farmer" class="trip-identity">
            <span class="production-icon"><VaIcon name="local_shipping" aria-hidden="true" /></span>
            <div><span class="trip-label">Mã chuyến</span><CopyCode :code="trip.transport_code" /></div>
          </div>
          <strong v-else>{{ trip.transport_code }}</strong>
          <span v-if="farmer" class="trip-status" :data-status="tripStatus(trip)">{{ transportStatuses[tripStatus(trip)] }}</span>
          <span v-if="!farmer">{{ trip.quantity }} kg</span>
        </div>
        <dl v-if="farmer" class="trip-route">
          <div class="trip-stop"><dt><VaIcon name="trip_origin" aria-hidden="true" /> Điểm đi</dt><dd>{{ trip.from_location }}</dd></div>
          <div class="trip-route-center">
            <dt class="farmer-visually-hidden">Khối lượng vận chuyển</dt>
            <dd>
              <span class="trip-route-track" aria-hidden="true"><VaIcon name="local_shipping" /></span>
              <strong class="trip-weight">{{ quantity(trip.quantity) }} kg</strong>
            </dd>
          </div>
          <div class="trip-stop trip-stop-end"><dt><VaIcon name="place" aria-hidden="true" /> Điểm đến</dt><dd>{{ trip.to_location }}</dd></div>
        </dl>
        <dl v-if="farmer" class="trip-facts">
          <div><dt>Thời gian vận chuyển</dt><dd>{{ eventTime(trip.transport_date) }}</dd></div>
          <div><dt>Phương tiện</dt><dd>{{ trip.vehicle || 'Chưa có phương tiện' }}</dd></div>
          <div v-if="trip.recipient_organization_id"><dt>Nhà phân phối nhận</dt><dd>{{ recipientName(trip) }}</dd></div>
          <div v-if="trip.temperature != null"><dt>Nhiệt độ</dt><dd>{{ trip.temperature }} °C</dd></div>
        </dl>
        <p v-else>{{ trip.from_location }} → {{ trip.to_location }} · {{ trip.vehicle || 'Chưa có phương tiện' }} · {{ trip.temperature ?? '—' }} °C</p>
        <p v-if="!farmer && trip.recipient_organization_id">Nhà phân phối nhận: {{ recipientName(trip) }}</p>
        <div v-if="!trip.recipient_organization_id && canAssignRecipient(trip) && !['DELIVERED', 'REJECTED', 'CANCELLED'].includes(trip.status)" class="recipient-assignment">
          <va-select v-model="recipientAssignments[trip.id]" :options="recipients" value-by="id" text-by="name" label="Gán nhà phân phối nhận chuyến cũ *" />
          <va-button size="small" preset="secondary" :loading="transportSaving" :disabled="!recipientAssignments[trip.id] || transportSaving" @click="assignTripRecipient(trip)">Gán nhà phân phối</va-button>
        </div>
        <div v-if="!farmer || (trip.blockchain && !trip.events?.length)" class="trip-actions">
          <span v-if="!farmer">{{ transportStatuses[tripStatus(trip)] }}</span>
          <template v-if="trip.blockchain">
            <span v-if="farmer" class="trip-status trip-proof" :data-status="trip.blockchain.status">
              <VaIcon :name="transportRecordStates[trip.blockchain.status].icon" aria-hidden="true" />
              {{ transportRecordStates[trip.blockchain.status].label }}
            </span>
            <va-badge v-else :color="trip.blockchain.status === 'SUCCESS' ? 'success' : trip.blockchain.status === 'FAILED' ? 'danger' : 'warning'" :text="blockchainStatusLabels[trip.blockchain.status] || trip.blockchain.status" />
          </template>
        </div>
        <ReceiptSummary :trip="trip" />
        <details v-if="trip.events?.length" class="transport-event-history" :class="{ 'trip-timeline': farmer }">
          <summary>
            <VaIcon v-if="farmer" name="route" aria-hidden="true" />
            <span>{{ farmer ? 'Hành trình và xác thực' : 'Lịch sử xác thực' }} · {{ trip.events.length }} mốc</span>
            <VaIcon v-if="farmer" class="trip-timeline-chevron" name="expand_more" aria-hidden="true" />
          </summary>
          <TransportIntegrityCheck :path="verificationPath(trip.id)" :subject="trip" @checked="tripIntegrity[trip.id] = $event" />
          <ol>
            <li v-for="event in trip.events" :key="event.id">
              <span v-if="farmer" class="timeline-marker">
                <VaIcon :name="transportEventIcons[event.event_type] || 'event_note'" aria-hidden="true" />
              </span>
              <div :class="farmer ? 'timeline-content' : 'legacy-timeline-content'">
              <div :class="farmer ? 'timeline-heading' : 'legacy-timeline-content'">
                <strong>{{ transportEventLabels[event.event_type] || event.event_type }}</strong>
                <BlockchainIntegrity :check="tripIntegrity[trip.id]?.events.find(check => check.eventId === event.event_id)?.integrity" />
              </div>
              <div v-if="farmer" class="timeline-meta">
                <time :datetime="event.occurred_at">{{ eventTime(event.occurred_at) }}</time>
                <small class="timeline-record" :data-status="event.blockchain_status">
                  <VaIcon :name="transportRecordStates[event.blockchain_status].icon" aria-hidden="true" />
                  {{ transportRecordStates[event.blockchain_status].label }}
                </small>
              </div>
              <small v-else>{{ eventTime(event.occurred_at) }} · {{ blockchainStatusLabels[event.blockchain_status] || event.blockchain_status }}</small>
              <small v-if="transportEventSummary(event)">{{ transportEventSummary(event) }}</small>
              <a v-if="transportDeliveryProof(event)" :href="transportDeliveryProof(event)" target="_blank" rel="noopener noreferrer">Xem ảnh bằng chứng giao hàng</a>
              <template v-if="!farmer">
                <code v-if="event.data_hash">Hash dữ liệu: {{ event.data_hash }}</code>
                <code v-if="event.previous_hash">Hash mốc trước: {{ event.previous_hash }}</code>
                <code v-if="event.transaction_hash">Giao dịch: {{ event.transaction_hash }}</code>
                <small v-if="event.last_error && event.blockchain_status === 'FAILED'">{{ event.last_error }}</small>
              </template>
              </div>
            </li>
          </ol>
        </details>
        <div v-else>
          <p class="legacy-event-note">Chuyến này chưa có mốc hành trình.</p>
          <TransportIntegrityCheck :path="verificationPath(trip.id)" :subject="trip" />
        </div>
      </va-card-content></va-card>
      <p v-if="transportDataLoaded && !visibleTransports.length" :class="{ 'transport-empty': farmer }">{{ transports.length ? 'Không có chuyến phù hợp.' : 'Chưa có chuyến vận chuyển cho lô này.' }}</p>
      </section>
      <va-button preset="secondary" :disabled="transportSaving" @click="transportDismiss.dismiss(closeTransport)">Quay lại lô hàng</va-button>
  </section>
</template>
<style scoped>
.transport-filter { display: grid; max-width: 260px; gap: 6px; }
.transport-filter select { min-height: 44px; width: 100%; padding: 6px 12px; border: 1px solid var(--app-control-line); border-radius: var(--app-control-radius); background: var(--app-surface); color: var(--app-ink); font: inherit; }
.trip-heading { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; color: var(--app-primary-dark); }
.trip-status { padding: 4px 8px; border-radius: var(--app-pill-radius); color: var(--app-muted); background: var(--app-canvas); font-size: var(--app-text-xs); font-weight: 650; }
.trip-status[data-status="IN_TRANSIT"] { color: var(--app-info); background: var(--app-info-soft); }
.trip-status[data-status="PENDING"] { color: var(--app-warning); background: var(--app-warning-soft); }
.trip-status[data-status="DELIVERED"] { color: var(--app-success); background: var(--app-success-soft); }
.trip-status:is([data-status="REJECTED"], [data-status="CANCELLED"]) { color: var(--app-danger); background: var(--app-danger-soft); }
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
.legacy-timeline-content { display: contents; }
.transport-event-history small { color: var(--app-muted); font-size: .72rem; }
.transport-event-history code { overflow-wrap: anywhere; color: var(--app-muted); font-size: .68rem; white-space: normal; }
.legacy-event-note { color: var(--app-muted); font-size: .75rem; }
.generated-code-hint { padding: .4rem 0; color: var(--app-muted); font-size: .8rem; }
.wide { grid-column: 1 / -1; }
.harvest-form { padding: 20px; border: 1px solid var(--app-line); border-radius: var(--app-radius); background: var(--app-canvas); }

.farmer-lot-transport {
  display: grid;
  min-width: 0;
  gap: 12px;
  padding-block: 12px max(4px, env(safe-area-inset-bottom));
}
.farmer-lot-transport > p, .farmer-lot-transport > .message { margin: 0; }
.farmer-lot-transport > :deep(.va-button) { justify-self: start; min-height: 48px; }
.transport-context { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.transport-context > div { min-height: 76px; overflow: visible; }
.transport-context > div::after { border-end-end-radius: inherit; }
.transport-context .transport-remaining { border-color: #b8d9c3; background: var(--app-success-soft); }
.transport-context .transport-remaining dd { color: var(--app-success); }
.transport-context dd { min-width: 0; }
.transport-context :deep(.code summary) { display: flex; align-items: center; min-height: 44px; max-width: 100%; font-size: clamp(14px, 1.6vw, 18px); }
.transport-context :deep(.code summary::after) { flex: none; content: '+'; margin-inline-start: 8px; }
.transport-context :deep(.code[open] summary::after) { content: '−'; }
.transport-context :deep(.code button) { min-height: 48px; font-size: 14px; }
.transport-context :deep(.code code) { white-space: normal; font-size: 13px; }
.farmer-lot-transport .transport-form {
  gap: 12px;
  margin: 0;
  padding: 14px;
  background: var(--app-surface);
  align-items: end;
}
.transport-form > * { min-width: 0; }
.transport-form :deep(.decimal-field input) { border-color: var(--app-control-line); }
.farmer-lot-transport .transport-form .form-actions { margin: 0; gap: 8px; padding-block: 10px max(4px, env(safe-area-inset-bottom)); }
.transport-form .form-actions :deep(.va-button) { min-height: 48px; min-width: 100px; }
.transport-history-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(180px, 240px);
  gap: 12px;
  align-items: end;
  margin-bottom: 10px;
}
.transport-history-heading:not(:has(.transport-filter)) { grid-template-columns: 1fr; }
.transport-history-heading .production-section-heading { min-height: 44px; }
.transport-history .transport-filter { color: var(--app-muted); font-size: 13px; font-weight: 650; max-width: none; }
.transport-history .trip-card { margin: 0; overflow-wrap: anywhere; box-shadow: var(--app-shadow); }
.transport-history .trip-card + .trip-card { margin-top: 12px; }
.transport-history .trip-card :deep(.va-card__content) { padding: 12px; }
.transport-history .trip-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  padding: 6px 10px;
  background: var(--app-primary-soft);
  border-radius: var(--app-control-radius);
}
.trip-identity { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: start; min-width: 0; }
.trip-identity > .production-icon { margin-top: 4px; }
.trip-label { display: block; color: var(--app-muted); font-size: 12px; }
.trip-identity :deep(.code summary) { display: flex; align-items: center; gap: 6px; min-height: 44px; max-width: 100%; font-size: 15px; }
.trip-identity :deep(.code summary::after) { content: '+'; flex: none; }
.trip-identity :deep(.code[open] summary::after) { content: '−'; }
.trip-identity :deep(.code button) { min-height: 48px; }
.trip-weight { color: var(--app-primary-dark); font-size: clamp(14px, 2vw, 20px); font-weight: 700; font-variant-numeric: tabular-nums; }
.trip-route {
  --route-gap: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(105px, .8fr) minmax(0, 1fr);
  gap: var(--route-gap);
  margin: 10px 0;
  padding: 12px 14px;
  border: 1px solid var(--app-line);
  border-radius: var(--app-control-radius);
  background: var(--app-primary-soft);
}
.trip-stop-end { text-align: end; }
.trip-stop dt { display: flex; flex-direction: row-reverse; justify-content: space-between; align-items: center; gap: 6px; color: var(--app-muted); font-size: 12px; font-weight: 650; }
.trip-stop-end dt { flex-direction: row; }
.trip-stop dt .va-icon, .trip-route-track .va-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--app-surface);
  color: var(--app-primary-dark);
  font-size: 19px;
}
.trip-stop dd { margin: 4px 0 0; color: var(--app-ink); font-weight: 700; overflow-wrap: anywhere; }
.trip-route-center dd { display: grid; gap: 4px; margin: 0; text-align: center; overflow-wrap: anywhere; }
.trip-route-track { display: flex; align-items: center; margin-inline: calc(-1 * var(--route-gap)); color: var(--app-primary); }
.trip-route-track::before, .trip-route-track::after { content: ''; flex: 1; border-top: 1px solid currentColor; }
.trip-route-track .va-icon { box-shadow: inset 0 0 0 1px currentColor; }
.trip-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 8px 12px;
  margin: 10px 0;
}
.trip-facts dt { color: var(--app-muted); font-size: 12px; }
.trip-facts dd { margin: 2px 0 0; overflow-wrap: anywhere; }
.transport-history .recipient-assignment > :deep(.va-select) { flex: 1 1 240px; min-width: 0; }
.transport-history .recipient-assignment :deep(.va-button) { min-height: 48px; }
.trip-proof { display: inline-flex; align-items: center; gap: 4px; width: fit-content; }
.trip-proof[data-status='SUCCESS'] { color: var(--app-success); background: var(--app-success-soft); }
.trip-proof[data-status='FAILED'] { color: var(--app-danger); background: var(--app-danger-soft); }
.trip-proof .va-icon { flex: none; font-size: 16px; }
.transport-history .trip-timeline { margin-top: 8px; border: 1px solid var(--app-line); border-radius: var(--app-control-radius); }
.transport-history .trip-timeline > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 10px;
  border-radius: inherit;
  background: var(--app-canvas);
  color: var(--app-primary-dark);
  font-size: 14px;
}
.trip-timeline > summary::-webkit-details-marker { display: none; }
.transport-history .trip-timeline > summary:hover { background: var(--app-primary-soft); }
.trip-timeline-chevron { margin-inline-start: auto; }
.trip-timeline[open] .trip-timeline-chevron { transform: rotate(180deg); }
.transport-history :is(summary, select, a):focus-visible { outline: 2px solid var(--app-primary); outline-offset: 2px; }
.transport-history .trip-timeline > ol { gap: 0; margin: 0; padding: 8px 10px 10px; list-style: none; }
.transport-history .trip-timeline li { position: relative; grid-template-columns: 30px minmax(0, 1fr); gap: 10px; }
.trip-timeline li:not(:last-child)::before { position: absolute; inset: 15px auto -15px 14px; content: ''; border-inline-start: 1px solid var(--app-control-line); }
.timeline-marker { z-index: 1; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--app-primary-soft); color: var(--app-primary-dark); }
.timeline-marker .va-icon { font-size: 17px; }
.timeline-content { display: grid; justify-items: start; min-width: 0; gap: 4px; padding: 4px 0 12px; color: var(--app-ink); text-align: start; }
.trip-timeline li:last-child .timeline-content { padding-bottom: 0; }
.timeline-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.transport-history .timeline-content :is(time, small) { color: var(--app-muted); font-size: 13px; }
.timeline-meta, .timeline-record { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.timeline-record .va-icon { font-size: 15px; }
.transport-history .timeline-record[data-status='SUCCESS'] { color: var(--app-success); }
.transport-history .timeline-record[data-status='FAILED'] { color: var(--app-danger); }
.timeline-content a { display: inline-flex; align-items: center; min-height: 48px; color: var(--app-primary-dark); text-decoration: underline; }
.transport-empty { margin: 8px 0 0; padding: 14px; border-radius: var(--app-control-radius); background: var(--app-canvas); color: var(--app-muted); }
@media (max-width: 700px) {
  .transport-context { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .transport-context > div:first-child { grid-column: 1 / -1; }
  .transport-context > div { min-height: 60px; }
  .farmer-lot-transport .transport-form, .transport-history-heading { grid-template-columns: minmax(0, 1fr); }
  .transport-history .transport-filter { max-width: none; }
  .transport-history .transport-filter select, .transport-form :deep(.decimal-field input) { min-height: 48px; font-size: 16px; }
  .transport-form .form-actions :deep(.va-button) { flex: 1; }
  .transport-history .trip-status { justify-self: start; }
  .trip-route { --route-gap: 6px; grid-template-columns: minmax(0, 1fr) minmax(58px, .65fr) minmax(0, 1fr); padding: 8px; }
  .trip-stop dt { gap: 4px; }
  .trip-stop dt .va-icon, .trip-route-track .va-icon { width: 26px; height: 26px; font-size: 16px; }
  .trip-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .timeline-heading { display: grid; justify-items: start; }
}
</style>
