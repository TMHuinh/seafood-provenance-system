<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import ReceiptForm from '../transports/ReceiptForm.vue'
import ReceiptSummary from '../transports/ReceiptSummary.vue'
import PackagingForm from '../transports/PackagingForm.vue'
import LotQrPanel from '../../components/LotQrPanel.vue'
import { api, ApiError } from '../../api/client'
import { SPECIES_LABELS, type ReceiptInput } from '../../types'
import { date, errorMessage, kg, labels, type DistributorTrip } from './workspace'

const route = useRoute()
const router = useRouter()
const trip = ref<DistributorTrip>()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const receiptError = ref('')
const notice = ref('')
let version = 0
const id = computed(() => String(route.params.transportId))
const tabs = [
  { key: 'overview', label: 'Tổng quan' }, { key: 'lots', label: 'Danh sách lô hàng' },
  { key: 'packaging', label: 'Đóng gói & kiểm định' }, { key: 'qr', label: 'Mã QR truy xuất' },
  { key: 'journey', label: 'Hành trình giao hàng' },
]
const tab = computed(() => tabs.find(item => item.key === route.query.tab)?.key ?? 'overview')
const back = computed(() => {
  const { tab: _tab, source, ...query } = route.query
  return { name: source === 'packaging' ? 'distributor-packaging' : 'receipts', query }
})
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
  } catch (cause) { if (current === version) { trip.value = undefined; error.value = errorMessage(cause) } }
  finally { if (current === version) loading.value = false }
}
async function confirm(input: ReceiptInput) {
  if (saving.value) return
  saving.value = true; receiptError.value = ''; notice.value = ''
  const transport = id.value
  try {
    await api.post(`/transports/${transport}/confirm-delivery`, input)
    if (id.value === transport) { notice.value = 'Đã lưu phiếu thực nhận.'; await load() }
  } catch (cause) {
    if (id.value !== transport) return
    if (cause instanceof ApiError && cause.status === 409) await load()
    receiptError.value = errorMessage(cause)
  } finally { saving.value = false }
}
watch(id, () => { trip.value = undefined; notice.value = ''; receiptError.value = ''; void load() }, { immediate: true })
onScopeDispose(() => { version++ })
</script>

<template>
  <main class="dist">
    <RouterLink class="dist-link back" :to="back">← {{ back.name === 'receipts' ? 'Hàng nhận' : 'Đóng gói & kiểm định' }}</RouterLink>
    <PageHeader :title="trip?.transport_code || 'Chi tiết chuyến hàng'" :description="trip?.lot?.lot_code">
      <template #actions><span v-if="trip" class="dist-badge" :data-state="outcomes">{{ labels[outcomes] }}</span></template>
    </PageHeader>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <p v-if="error" class="dist-error" role="alert">{{ error }} <va-button preset="secondary" @click="load">Thử lại</va-button></p>
    <LoadingState v-else-if="loading && !trip" />
    <div v-if="trip" class="dist-stack" :aria-busy="loading">
      <ol class="dist-card dist-pad steps" aria-label="Tiến độ chuyến hàng">
        <li v-for="(step, index) in stepLabels" :key="step" :class="{ reached: index <= progress }" :aria-current="index === progress ? 'step' : undefined">
          <span aria-hidden="true">{{ index < progress ? '✓' : index + 1 }}</span>{{ step }}
        </li>
      </ol>
      <p v-if="['CANCELLED','REJECTED'].includes(trip.status)" class="dist-error">Chuyến đã kết thúc · {{ labels[trip.status] }}</p>
      <section class="dist-card detail-panel">
        <div class="dist-tabs" role="tablist" aria-label="Thông tin chuyến">
          <button v-for="(item, index) in tabs" :id="'receipt-tab-' + item.key" :key="item.key" role="tab" type="button"
            :aria-selected="item.key === tab" :tabindex="item.key === tab ? 0 : -1" aria-controls="receipt-tab-panel" @click="select(item.key)" @keydown="move($event, index)">{{ item.label }}</button>
        </div>
        <div id="receipt-tab-panel" role="tabpanel" :aria-labelledby="'receipt-tab-' + tab" class="dist-pad dist-stack">
          <template v-if="tab === 'overview'">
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
            <ReceiptForm v-if="trip.display_status === 'PENDING'" :key="trip.id" :trip="trip" :busy="saving" :error="receiptError" @confirm="confirm" />
            <p v-else-if="receiptError" class="dist-error" role="alert">{{ receiptError }}</p>
          </template>
          <template v-else-if="tab === 'lots'">
            <dl v-if="trip.lot" class="facts">
              <div><dt>Mã lô thu hoạch</dt><dd>{{ trip.lot.lot_code }}</dd></div>
              <div><dt>Loại thủy sản</dt><dd>{{ SPECIES_LABELS[trip.lot.provenance.batch.species] || '—' }}</dd></div>
              <div><dt>Cơ sở nuôi</dt><dd>{{ trip.lot.provenance.farm.name }}</dd></div>
              <div><dt>Mã vụ nuôi</dt><dd>{{ trip.lot.provenance.batch.batch_code }}</dd></div>
              <div><dt>Ngày thu hoạch</dt><dd>{{ date(trip.lot.provenance.harvest?.harvest_date) }}</dd></div>
              <div><dt>Khối lượng lô</dt><dd>{{ kg.format(trip.lot.quantity) }} kg</dd></div>
            </dl>
            <EmptyState v-else title="Chưa có lô thu hoạch" />
          </template>
          <template v-else-if="tab === 'packaging'">
            <PackagingForm v-if="trip.has_receipt && trip.lot" :key="trip.id" :transport-id="trip.id" :received-quantity="Number(trip.received_quantity ?? trip.quantity)" @confirmed="load" />
            <EmptyState v-else title="Chưa có phiếu thực nhận hợp lệ" />
          </template>
          <template v-else-if="tab === 'qr'">
            <template v-if="trip.packaging && trip.lot">
              <RouterLink v-if="qr" class="dist-primary" :to="{ name: 'distributor-qr-detail', params: { traceCode: qr } }">Quản lý mã QR</RouterLink>
              <LotQrPanel v-else :key="trip.id" :api-path="`/transports/${trip.id}/qr`" :lot-code="trip.lot.lot_code" publication @issued="load" />
            </template>
            <EmptyState v-else title="Chờ đóng gói & kiểm định" description="Xác nhận hồ sơ đóng gói để phát hành mã QR." />
          </template>
          <template v-else>
            <section v-if="trip.delivery_reported_at" class="delivery">
              <h2>Báo giao hàng</h2><p>{{ date(trip.delivery_reported_at, true) }} · {{ delivery.location || trip.to_location }}</p>
              <p v-if="delivery.temperature != null">Nhiệt độ tại điểm giao {{ delivery.temperature }} °C</p>
              <p v-if="delivery.note">{{ delivery.note }}</p>
              <a v-if="proofImage" :href="proofImage" target="_blank" rel="noopener noreferrer"><img :src="proofImage" alt="Ảnh bằng chứng giao hàng" loading="lazy" /></a>
            </section>
            <ol v-if="trip.events?.length" class="timeline">
              <li v-for="event in trip.events" :key="event.id">
                <time :datetime="event.occurred_at">{{ date(event.occurred_at, true) }}</time>
                <strong>{{ tracking[String(event.payload.trackingStatus)] || eventLabels[event.event_type] || event.event_type }}</strong>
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
.back { margin-bottom: 6px; }
.notice { border-radius: 9px; padding: 12px 15px; background: var(--app-success-soft); color: var(--app-success); margin-bottom: 14px; }
.steps { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 10px; list-style: none; margin: 0; }
.steps li { display: grid; justify-items: center; text-align: center; gap: 8px; color: var(--app-muted); font-size: .82rem; position: relative; }
.steps li + li::before { content: ''; position: absolute; height: 2px; background: var(--app-line); width: calc(100% - 26px); top: 16px; right: calc(50% + 18px); }
.steps li.reached::before { background: var(--app-primary); }
.steps span { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--app-canvas); border: 1px solid var(--app-line); font-weight: 700; }
.steps .reached span { background: var(--app-primary); color: white; border-color: var(--app-primary); }
.dist-tabs { display: flex; flex-wrap: wrap; gap: 4px 15px; padding-inline: 16px; border-bottom: 1px solid var(--app-line); }
.dist-tabs button { border: 0; border-bottom: 2px solid transparent; padding: 10px 4px; min-height: 44px; color: var(--app-muted); background: none; font: inherit; cursor: pointer; }
.dist-tabs button[aria-selected=true] { border-color: var(--app-primary); color: var(--app-primary-dark); font-weight: 700; }
.facts { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); gap: 16px; margin: 0; }
.facts div { background: var(--app-canvas); border-radius: 9px; padding: 11px 13px; overflow-wrap: anywhere; }
dt,time { color: var(--app-muted); font-size: .82rem; }
dd { margin: 4px 0 0; font-weight: 650; }
.timeline { list-style: none; margin: 0; padding-left: 12px; }
.timeline li { display: grid; gap: 4px; border-left: 2px solid var(--app-line); padding: 0 0 18px 17px; position: relative; }
.timeline li::before { content: ''; position: absolute; left: -6px; top: 3px; width: 10px; height: 10px; border-radius: 50%; background: var(--app-primary); }
.delivery { display: grid; gap: 6px; }
.delivery img { max-width: min(100%,360px); max-height: 240px; border-radius: 8px; }
@media(max-width:520px) { .steps { gap: 4px; padding-inline: 8px; } .steps li { font-size: .67rem; } }
</style>
