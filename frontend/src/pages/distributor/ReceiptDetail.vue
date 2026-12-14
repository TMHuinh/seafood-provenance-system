<script setup lang="ts">
import { notify } from '../../components/feedback'
import { computed, inject, onScopeDispose, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import TransportIntegrityCheck from '../../components/TransportIntegrityCheck.vue'
import type { TransportIntegrity } from '../../types/integrity'
import ReceiptForm from '../transports/ReceiptForm.vue'
import ReceiptSummary from '../transports/ReceiptSummary.vue'
import PackagingForm from '../transports/PackagingForm.vue'
import LotQrPanel from '../../components/LotQrPanel.vue'
import CopyCode from './CopyCode.vue'
import SectionHeading from './SectionHeading.vue'
import { api, ApiError } from '../../api/client'
import { SPECIES_LABELS, type ReceiptInput } from '../../types'
import { date, errorMessage, kg, labels, loadError, type DistributorTrip } from './workspace'

const mobile = inject('distributorMobile', ref(false))
const route = useRoute()
const router = useRouter()
const trip = ref<DistributorTrip>()
const integrity = ref<TransportIntegrity>()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
let version = 0
const id = computed(() => String(route.params.transportId))
const tabs = [
  { key: 'overview', label: 'Tổng quan' }, { key: 'lots', label: 'Danh sách lô hàng' },
  { key: 'packaging', label: 'Đóng gói & kiểm định' }, { key: 'qr', label: 'Mã QR truy xuất' },
  { key: 'journey', label: 'Hành trình giao hàng' },
]
const tab = computed(() => tabs.find(item => item.key === route.query.tab)?.key ?? 'overview')
const back = computed(() => {
  const query = { ...route.query }
  delete query.tab
  delete query.source
  return { name: route.query.source === 'packaging' ? 'distributor-packaging' : 'receipts', query }
})
function restoreList(event: MouseEvent) {
  if (!mobile.value || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (window.history.state?.back !== router.resolve(back.value).fullPath) return
  event.preventDefault()
  router.back()
}
const stepLabels = ['Vận chuyển', 'Báo giao', 'Xác nhận', 'Đóng gói', 'Phát hành QR']
const qr = ref<string>()
const progress = computed(() => qr.value ? 4 : trip.value?.packaging ? 3
  : trip.value?.has_receipt ? 2 : trip.value?.delivery_reported_at ? 1 : 0)
const outcomes = computed(() => trip.value?.receipt_outcome || trip.value?.display_status || '')
const eventLabels: Record<string, string> = {
  REQUESTED: 'Tạo yêu cầu', CLAIMED: 'Nhận chuyến', IN_TRANSIT: 'Khởi hành',
  CHECKPOINT: 'Điểm kiểm tra', RECIPIENT_ASSIGNED: 'Gán tổ chức nhận', TRACKING_UPDATE: 'Cập nhật hành trình',
  DELIVERY_REPORTED: 'Báo giao', DELIVERED: 'Xác nhận nhận hàng', CANCELLED: 'Hủy chuyến', REJECTED: 'Từ chối nhận',
}
const tracking: Record<string, string> = {
  PICKED_UP: 'Đã lấy hàng', IN_TRANSIT: 'Đang trên đường', AT_SORTING_FACILITY: 'Đến trung chuyển',
  DEPARTED_FACILITY: 'Rời trung chuyển', OUT_FOR_DELIVERY: 'Đang giao',
  DELIVERY_ATTEMPT_FAILED: 'Giao chưa thành công', DELIVERED_REPORTED: 'Báo giao thành công',
}
const delivery = computed(() => trip.value?.delivery_report || {})
const proofImage = computed(() => typeof delivery.value.proofImageUrl === 'string' && delivery.value.proofImageUrl.startsWith('https://res.cloudinary.com/') ? delivery.value.proofImageUrl : '')

function select(key: string) { void router.replace({ query: { ...route.query, tab: key === 'overview' ? undefined : key } }) }
function move(event: KeyboardEvent, index: number) {
  const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: tabs.length - index - 1 }
  const offset = offsets[event.key]
  if (offset === undefined) return
  event.preventDefault()
  const item = tabs[(index + offset + tabs.length) % tabs.length]
  if (item) { select(item.key); document.getElementById('receipt-tab-' + item.key)?.focus() }
}
async function load() {
  const current = ++version
  loading.value = true; error.value = ''; qr.value = undefined
  try {
    const { trip: result } = await api.get<{ trip: DistributorTrip }>(`/distributor/receipts/${encodeURIComponent(id.value)}`)
    if (current === version) { trip.value = result; qr.value = result.trace_code }
  } catch (cause) { if (current === version) { trip.value = undefined; error.value = loadError(cause) } }
  finally { if (current === version) loading.value = false }
}
async function confirm(input: ReceiptInput) {
  if (saving.value) return
  saving.value = true
  const transport = id.value
  try {
    await api.post(`/transports/${transport}/confirm-delivery`, input)
    if (id.value === transport) { notify('success', 'Đã lưu phiếu thực nhận.'); await load() }
  } catch (cause) {
    if (id.value !== transport) return
    if (cause instanceof ApiError && cause.status === 409) await load()
    notify('error', errorMessage(cause))
  } finally { saving.value = false }
}
watch(id, () => { trip.value = undefined; void load() }, { immediate: true })
onScopeDispose(() => { version++ })
</script>

<template>
  <main class="dist dist-receipt-detail" :aria-busy="loading">
    <PageHeader title="Chi tiết chuyến hàng" :description="trip ? mobile ? date(trip.transport_date) : `${trip.lot?.lot_code || 'Chưa gắn mã lô'} · ${date(trip.transport_date)}` : undefined">
      <template #actions><RouterLink class="dist-button" :to="back" @click.capture="restoreList"><span class="material-icons" aria-hidden="true">arrow_back</span>{{ back.name === 'receipts' ? 'Hàng nhận' : 'Đóng gói & kiểm định' }}</RouterLink><CopyCode v-if="trip" :code="trip.transport_code" /><span v-if="trip" class="dist-badge" :data-state="outcomes">{{ labels[outcomes] }}</span></template>
    </PageHeader>
    <va-button v-if="error" preset="secondary" @click="load">Tải lại chuyến hàng</va-button>
    <LoadingState v-else-if="loading && !trip" />
    <div v-if="trip" class="dist-stack" :aria-busy="loading">
      <ol class="dist-card dist-pad steps" aria-label="Tiến độ chuyến hàng">
        <li v-for="(step, index) in stepLabels" :key="step" :class="{ reached: index <= progress }" :aria-current="index === progress ? 'step' : undefined">
          <span class="step-number" aria-hidden="true">{{ index < progress ? '✓' : index + 1 }}</span><span class="step-label">{{ step }}</span>
        </li>
      </ol>
      <p v-if="['CANCELLED','REJECTED'].includes(trip.status)" class="dist-error">Chuyến đã kết thúc · {{ labels[trip.status] }}</p>
      <section class="dist-card detail-panel">
        <div class="dist-tabs" role="tablist" aria-label="Thông tin chuyến">
          <button v-for="(item, index) in tabs" :id="'receipt-tab-' + item.key" :key="item.key" role="tab" type="button"
            :aria-selected="item.key === tab" :tabindex="item.key === tab ? 0 : -1" aria-controls="receipt-tab-panel" @click="select(item.key)" @keydown="move($event, index)">{{ item.label }}</button>
        </div>
        <div id="receipt-tab-panel" role="tabpanel" :aria-labelledby="'receipt-tab-' + tab" class="dist-pad dist-stack">
          <TransportIntegrityCheck v-show="['overview', 'journey', 'packaging'].includes(tab)" :key="trip.id"
            :path="`/transports/${trip.id}/verification`" :subject="trip" @checked="integrity = $event" />
          <template v-if="tab === 'overview'">
            <SectionHeading icon="local_shipping" title="Thông tin giao nhận" />
            <dl class="facts">
              <div><dt>Nguồn gửi</dt><dd>{{ trip.lot?.provenance.farm.name || trip.from_location }}</dd></div>
              <div><dt>Điểm lấy hàng</dt><dd>{{ trip.from_location || '—' }}</dd></div>
              <div><dt>Điểm nhận</dt><dd>{{ trip.to_location || '—' }}</dd></div>
              <div><dt>Đơn vị vận chuyển</dt><dd>{{ trip.carrier_name || 'Chưa có thông tin' }}</dd></div>
              <div><dt>Người vận chuyển / tài xế</dt><dd>{{ [trip.handler_name, trip.driver].filter(Boolean).join(' · ') || '—' }}</dd></div>
              <div><dt>Phương tiện</dt><dd>{{ trip.vehicle || '—' }}</dd></div>
              <div><dt>Ngày chuyến</dt><dd>{{ date(trip.transport_date, true) }}</dd></div>
              <div><dt>Khối lượng gửi</dt><dd>{{ kg.format(trip.quantity) }} kg</dd></div>
            </dl>
            <ReceiptSummary :trip="trip" />
            <ReceiptForm v-if="trip.display_status === 'PENDING'" :key="trip.id" :trip="trip" :busy="saving" @confirm="confirm" />
          </template>
          <template v-else-if="tab === 'lots'">
            <SectionHeading icon="inventory_2" title="Thông tin lô thu hoạch" />
            <dl v-if="trip.lot" class="facts">
              <div><dt>Mã lô thu hoạch</dt><dd><CopyCode v-if="mobile" :code="trip.lot.lot_code" /><template v-else>{{ trip.lot.lot_code }}</template></dd></div>
              <div><dt>Loại thủy sản</dt><dd>{{ SPECIES_LABELS[trip.lot.provenance.batch.species] || '—' }}</dd></div>
              <div><dt>Cơ sở nuôi</dt><dd>{{ trip.lot.provenance.farm.name }}</dd></div>
              <div><dt>Mã vụ nuôi</dt><dd>{{ trip.lot.provenance.batch.batch_code }}</dd></div>
              <div><dt>Ngày thu hoạch</dt><dd>{{ date(trip.lot.provenance.harvest?.harvest_date) }}</dd></div>
              <div><dt>Khối lượng lô</dt><dd>{{ kg.format(trip.lot.quantity) }} kg</dd></div>
            </dl>
            <EmptyState v-else title="Chưa có lô thu hoạch" />
          </template>
          <template v-else-if="tab === 'packaging'">
            <SectionHeading icon="fact_check" title="Hồ sơ đóng gói và kiểm định" />
            <PackagingForm v-if="trip.has_receipt && trip.lot" :key="trip.id" :transport-id="trip.id" :received-quantity="Number(trip.received_quantity ?? trip.quantity)" @confirmed="load" />
            <EmptyState v-else title="Chưa có phiếu thực nhận hợp lệ" />
          </template>
          <template v-else-if="tab === 'qr'">
            <SectionHeading icon="qr_code_2" title="Mã QR truy xuất" />
            <template v-if="trip.packaging && trip.lot">
              <RouterLink v-if="qr" class="dist-primary" :to="{ name: 'distributor-qr-detail', params: { traceCode: qr } }">Quản lý mã QR</RouterLink>
              <LotQrPanel v-else :key="trip.id" :api-path="`/transports/${trip.id}/qr`" :lot-code="trip.lot.lot_code" publication @issued="load" />
            </template>
            <EmptyState v-else title="Chờ đóng gói & kiểm định" description="Xác nhận hồ sơ đóng gói để phát hành mã QR." />
          </template>
          <template v-else>
            <SectionHeading icon="route" title="Hành trình giao hàng" />
            <section v-if="trip.delivery_reported_at" class="delivery">
              <h2>Báo giao hàng</h2><p>{{ date(trip.delivery_reported_at, true) }} · {{ delivery.location || trip.to_location }}</p>
              <p v-if="delivery.temperature != null">Nhiệt độ tại điểm giao {{ delivery.temperature }} °C</p>
              <p v-if="delivery.note">{{ delivery.note }}</p>
              <a v-if="proofImage" :href="proofImage" target="_blank" rel="noopener noreferrer"><img :src="proofImage" alt="Ảnh bằng chứng giao hàng" loading="lazy" /></a>
            </section>
            <ol v-if="trip.events?.length" class="timeline">
              <li v-for="event in trip.events" :key="event.id">
                <time :datetime="event.occurred_at">{{ date(event.occurred_at, true) }}</time>
                <div class="event-heading">
                  <strong>{{ tracking[String(event.payload.trackingStatus)] || eventLabels[event.event_type] || event.event_type }}</strong>
                  <BlockchainIntegrity :check="integrity?.events.find(check => check.eventId === event.event_id)?.integrity"
                    :recording-status="event.blockchain_status" show-recording compact />
                </div>
                <p v-if="event.payload.location">{{ event.payload.location }}</p>
                <p v-if="event.payload.temperature != null">{{ event.payload.temperature }} °C</p>
                <p v-if="event.payload.note">{{ event.payload.note }}</p>
              </li>
            </ol>
            <EmptyState v-else title="Chưa có mốc hành trình" />
          </template>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.steps { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; list-style: none; margin: 0; overflow: hidden; }
.steps li { position: relative; display: grid; justify-items: center; align-content: start; gap: 8px; min-width: 0; color: var(--app-muted); text-align: center; font-size: 11px; }
.steps li + li::before { position: absolute; top: 15px; right: calc(50% + 19px); width: calc(100% - 30px); height: 2px; background: var(--app-line); content: ''; }
.steps li.reached::before { background: #62b9aa; }
.step-number { z-index: 1; display: grid; place-items: center; width: 32px; height: 32px; border: 1px solid var(--app-line); border-radius: 50%; color: var(--app-muted); background: #f6f9fa; font-size: 12px; font-weight: 700; }
.steps .reached .step-number { border-color: var(--app-primary); color: #fff; background: var(--app-primary); }
.steps li[aria-current=step] .step-number { box-shadow: 0 0 0 4px #d9f1ed; }
.step-label { max-width: 17ch; line-height: 1.35; }
.detail-panel { overflow: hidden; }
.dist-tabs { display: flex; flex-wrap: nowrap; gap: 4px; padding-inline: 14px; border-bottom: 1px solid var(--app-line); overflow-x: auto; scrollbar-width: thin; }
.dist-tabs button { flex: 0 0 auto; min-height: 48px; border: 0; border-bottom: 2px solid transparent; border-radius: 7px 7px 0 0; padding: 0 11px; color: var(--app-muted); background: transparent; font: inherit; font-size: 12px; cursor: pointer; }
.dist-tabs button:hover { color: var(--app-primary-dark); background: #f4faf9; }
.dist-tabs button[aria-selected=true] { border-color: var(--app-primary); color: var(--app-primary-dark); background: #f1faf8; font-weight: 700; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr)); gap: 10px; margin: 0; }
.facts div { min-width: 0; padding: 13px 14px; border: 1px solid #e7edf0; border-radius: 10px; background: #fbfcfd; overflow-wrap: anywhere; }
dt,time { color: var(--app-muted); font-size: 11px; }
dd { margin: 5px 0 0; color: var(--app-ink); font-size: 13px; font-weight: 650; }
.timeline { display: grid; list-style: none; margin: 0; padding: 0; }
.timeline li { position: relative; display: grid; gap: 4px; padding: 0 0 18px 22px; border-left: 1px solid var(--app-line); }
.timeline li::before { position: absolute; top: 4px; left: -5px; width: 9px; height: 9px; border: 2px solid #fff; border-radius: 50%; background: var(--app-primary); box-shadow: 0 0 0 1px var(--app-primary); content: ''; }
.event-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 .75rem; }
.timeline li:last-child { border-left-color: transparent; }
.timeline strong { font-size: 13px; }
.timeline p,.delivery p { color: var(--app-muted); font-size: 12px; }
.delivery { display: grid; gap: 8px; padding: 16px; border: 1px solid var(--app-line); border-radius: 10px; background: #fbfcfd; }
.delivery h2 { font-size: 16px; }
.delivery img { max-width: min(100%, 420px); max-height: 260px; border: 1px solid var(--app-line); border-radius: 9px; object-fit: contain; }
@media(max-width: 700px) {
  .steps { grid-template-columns: 1fr; gap: 0; padding: 14px 16px; }
  .steps li { grid-template-columns: 32px minmax(0, 1fr); justify-items: start; align-items: center; text-align: left; padding-bottom: 11px; }
  .steps li:last-child { padding-bottom: 0; }
  .steps li + li::before { top: -8px; left: 15px; right: auto; width: 2px; height: 8px; }
  .step-label { max-width: none; }
}
</style>
