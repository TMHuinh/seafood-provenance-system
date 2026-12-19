<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { formatVietnamDate } from '../../utils/vietnam-date'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { VaAlert, VaButton } from 'vuestic-ui'
import { notify } from '../../components/feedback'
import LotPackagingDetails from '../../components/LotPackagingDetails.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import IntegrityStatus from '../../components/IntegrityStatus.vue'
import IntegritySummary from '../../components/IntegritySummary.vue'
import TraceReceiptDetails from '../../components/TraceReceiptDetails.vue'
import { traceWeight } from '../../utils/trace-weight'
import { integrityState } from '../../components/integrity-status'
import { api, ApiError } from '../../api/client'
import { FARMING_LOG_TYPE_LABELS, SPECIES_LABELS } from '../../types'
import { unavailableQrLabels, type PublicTraceResponse, type PublicTraceStatus } from '../../types/trace'
import TraceImage from './TraceImage.vue'
import TraceAssistant from './TraceAssistant.vue'
import TraceIcon from './TraceIcon.vue'
import TraceHeroArt from './TraceHeroArt.vue'
import TraceLogVersions from './TraceLogVersions.vue'
import { traceReceiptId, traceSourceId, traceSourceTarget, type TraceAnswerObservation, type TraceReference } from './trace-sources'
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import { summarizeLogs, filterLogs } from './trace-logs'
import { finishVerification, refreshVerification } from './trace-verification'
import { traceIntegritySummary, traceLogStatuses } from './trace-integrity-summary'

const route = useRoute()
const result = shallowRef<(PublicTraceResponse & { status: 'ACTIVE' }) | null>(null)
const publication = shallowRef<PublicTraceStatus | null>(null)
const loading = ref(false)
const error = ref('')
const lastCheckedAt = ref<string>()
const refreshFailed = ref(false)
const statusFailed = ref(false)
const dossierChanged = ref(false)
const checking = ref(false)
const verifyAfter = ref(0)
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let statusTimer: ReturnType<typeof setTimeout> | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
let pageRequest: AbortController | undefined
let verificationRequest: AbortController | undefined
let statusRequest: Promise<boolean> | undefined
let nextStatusAt = 0
let statusBackoff = 30_000
let evidenceChanges = 0
const filters = reactive({ type: '', query: '', from: '', to: '' })
const logPage = ref(1)
const accordionRoot = ref<HTMLElement | null>(null)
const sheet = ref<HTMLDialogElement | null>(null)
const mobile = ref(false)
const expanded = ref(false)
const copyLabel = ref('Sao chép')
let viewport: MediaQueryList | undefined
const trace = computed(() => result.value?.trace ?? null)
const logs = computed(() => trace.value?.logs ?? [])
const summary = computed(() => summarizeLogs(logs.value))
const mismatchedLogs = computed(
  () => logs.value.filter(log => log.verificationStatus === 'MISMATCH' ||
    log.currentIntegrity?.verificationStatus === 'MISMATCH' ||
    log.history?.versions.some(version => version.verificationStatus === 'MISMATCH')).length,
)
const traceChecks = computed(() => trace.value && traceIntegritySummary(trace.value))
const productSections = computed(() => [
  {
    id: 'feeding',
    title: 'Thức ăn đã ghi nhận',
    empty: 'Chưa có ghi nhận thức ăn trong hồ sơ công khai.',
    ...summary.value.feeding,
  },
  {
    id: 'medicine',
    title: 'Thuốc và hóa chất đã ghi nhận',
    empty:
      'Chưa có ghi nhận sử dụng thuốc hoặc hóa chất. Điều này không có nghĩa là không sử dụng.',
    ...summary.value.medicine,
  },
])
const filteredLogs = computed(() => filterLogs(logs.value, filters))
const visibleLogs = computed(() =>
  filteredLogs.value.slice((logPage.value - 1) * 20, logPage.value * 20),
)
watch(
  filters,
  () => {
    logPage.value = 1
  },
  { flush: 'sync' },
)
let sourceVersion = 0
function compactDate(value: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? formatVietnamDate(value)
    : 'Chưa ghi nhận'
}
const date = (value: string | null | undefined) => {
  return value && Number.isFinite(Date.parse(value)) ? formatVietnamDate(value) : 'Chưa có thông tin'
}
const time = (value: string | null | undefined) => {
  return value && Number.isFinite(Date.parse(value)) ? formatVietnamDate(value, true) : 'Chưa có thông tin'
}
const labels: Record<string, string> = {
  ...FARMING_LOG_TYPE_LABELS,
  ...SPECIES_LABELS,
  PLANNING: 'Đang chờ vận chuyển',
  IN_TRANSIT: 'Đang vận chuyển',
  DELIVERED: 'Đã xác nhận nhận hàng',
  CANCELLED: 'Đã hủy',
  REJECTED: 'Đã từ chối nhận',
  REQUESTED: 'Tạo yêu cầu vận chuyển',
  CLAIMED: 'Tiếp nhận chuyến',
  CHECKPOINT: 'Điểm kiểm tra',
  DELIVERY_REPORTED: 'Báo giao hàng · chờ xác nhận nhận hàng',
  RECIPIENT_ASSIGNED: 'Gán đơn vị nhận',
  TRACKING_UPDATE: 'Cập nhật hành trình',
  PICKED_UP: 'Đã lấy hàng',
  AT_SORTING_FACILITY: 'Tại điểm trung chuyển',
  DEPARTED_FACILITY: 'Rời điểm trung chuyển',
  OUT_FOR_DELIVERY: 'Đang giao tới người nhận',
  DELIVERY_ATTEMPT_FAILED: 'Giao hàng chưa thành công',
  DELIVERED_REPORTED: 'Báo giao thành công · chờ xác nhận',
}
const proofLabels = {
  MATCH: 'Hồ sơ tại thời điểm thu hoạch khớp bằng chứng Blockchain.',
  MISMATCH: 'Thông tin thu hoạch có sai lệch so với hồ sơ đã lưu. Vui lòng hỏi nhà phân phối.',
  PENDING: 'Thông tin thu hoạch chưa ghi Blockchain.',
  VERIFYING: 'Đang đối soát thông tin thu hoạch.',
  UNAVAILABLE: 'Tạm thời chưa thể kiểm tra thông tin thu hoạch. Vui lòng thử lại sau.',
}
function transportLabel(trip: NonNullable<typeof trace.value>['transports'][number]) {
  if (trip.status === 'DELIVERED' && trip.receiptConfirmed === false) {
    return 'Đã ghi nhận giao hàng, chưa có xác nhận của bên nhận'
  }
  return labels[trip.status] || trip.status
}
const transportSummary = computed(() => {
  const trips = trace.value?.transports ?? []
  if (trips.length > 1)
    return `${trips.length} chuyến · ${trips.filter((trip) => trip.status === 'DELIVERED' && trip.receiptConfirmed !== false).length} đã xác nhận nhận hàng`
  return trips[0] ? transportLabel(trips[0]) : 'Chưa có thông tin vận chuyển'
})
const packagingSummary = computed(() => {
  const items = trace.value?.packaging ?? []
  if (items.length > 1) return `${items.length} hồ sơ đóng gói và kiểm định`
  const item = items[0]
  return item
    ? [item.distributorName, item.specification, item.inspectionResult]
        .filter(Boolean)
        .join(' · ') || 'Xem hồ sơ đóng gói'
    : 'Chưa có hồ sơ đóng gói'
})
const detailLabels: Record<string, string> = {
  feedType: 'Loại thức ăn',
  feedAmount: 'Lượng thức ăn (kg)',
  medicineName: 'Tên thuốc',
  dose: 'Liều lượng',
  temperature: 'Nhiệt độ (°C)',
  salinity: 'Độ mặn (‰)',
  ph: 'pH',
  dissolvedOxygen: 'Oxy hòa tan (mg/L)',
  mortalityCount: 'Số lượng chết',
}
function technicalDetails(details: Record<string, unknown> | null | undefined) {
  return Object.entries(detailLabels).flatMap(([key, label]) => {
    const value = details?.[key]
    return (typeof value === 'string' || typeof value === 'number') && value !== ''
      ? [{ key, label, value }]
      : []
  })
}
function resetSource() {
  sourceVersion++
}
function expiryReached(expiresAt?: string) {
  return expiresAt !== undefined && Date.parse(expiresAt) <= Date.now()
}
function tracePath() {
  return '/public/trace/' + encodeURIComponent(String(route.params.traceCode ?? ''))
}
function stopTraceRequests() {
  clearTimeout(expiryTimer)
  clearTimeout(statusTimer)
  clearTimeout(retryTimer)
  statusTimer = undefined
  pageRequest?.abort()
  verificationRequest?.abort()
  verificationRequest = undefined
  statusRequest = undefined
  checking.value = false
}
function missingQr() {
  stopTraceRequests()
  resetSource()
  sheet.value?.close()
  publication.value = null
  result.value = null
  error.value = 'Không tìm thấy mã truy xuất. Vui lòng kiểm tra lại QR hoặc đường dẫn.'
}
function applyPublication(next: PublicTraceStatus, fromVerification = false) {
  const previous = publication.value
  if (previous?.status === 'REVOKED') return false
  if ((next.publicationVersion ?? -1) < (previous?.publicationVersion ?? -1) && next.status !== 'REVOKED') return false
  if (next.status === 'ACTIVE' && expiryReached(next.expiresAt)) next = { ...next, status: 'EXPIRED' }
  if (next.status === 'ACTIVE' && next.publicationVersion === previous?.publicationVersion &&
      (previous?.status === 'CLOSED' || previous?.status === 'EXPIRED')) return false

  publication.value = { status: next.status, publicationVersion: next.publicationVersion, expiresAt: next.expiresAt }
  if (next.status !== 'ACTIVE' || (result.value && result.value.publicationVersion !== next.publicationVersion)) {
    if (!fromVerification) verificationRequest?.abort()
    result.value = null
    lastCheckedAt.value = undefined
    resetSource()
    sheet.value?.close()
  }
  clearTimeout(expiryTimer)
  if (next.status === 'REVOKED') stopTraceRequests()
  if (next.status === 'ACTIVE' && next.expiresAt) {
    expiryTimer = setTimeout(checkExpiry, Math.min(Date.parse(next.expiresAt) - Date.now(), 2147483647))
  }
  return next.status === 'ACTIVE'
}
function checkExpiry() {
  clearTimeout(expiryTimer)
  const current = publication.value
  if (current?.status !== 'ACTIVE' || !current.expiresAt) return
  if (expiryReached(current.expiresAt)) {
    applyPublication({ ...current, status: 'EXPIRED' })
    if (!document.hidden) void checkStatus()
  } else {
    expiryTimer = setTimeout(checkExpiry, Math.min(Date.parse(current.expiresAt) - Date.now(), 2147483647))
  }
}
function scheduleStatus() {
  clearTimeout(statusTimer)
  statusTimer = undefined
  if (pageRequest?.signal.aborted || document.hidden || !publication.value) return
  statusTimer = setTimeout(() => {
    statusTimer = undefined
    void checkStatus()
  }, Math.max(0, nextStatusAt - Date.now()))
}
function checkStatus(): Promise<boolean> {
  if (statusRequest) return statusRequest
  const signal = pageRequest?.signal
  if (!signal || signal.aborted || !publication.value) return Promise.resolve(false)
  if (Date.now() < nextStatusAt) {
    scheduleStatus()
    return Promise.resolve(!statusFailed.value)
  }
  const pending = api.get<PublicTraceStatus>(tracePath() + '/status', false,
    AbortSignal.any([signal, AbortSignal.timeout(5000)]))
    .then(response => {
      if (signal.aborted) return false
      applyPublication(response)
      statusFailed.value = false
      statusBackoff = 30_000
      nextStatusAt = Date.now() + statusBackoff + Math.random() * 3000
      return true
    })
    .catch((failure: ApiError) => {
      if (signal.aborted) return false
      if (failure.status === 404) missingQr()
      else {
        statusFailed.value = true
        statusBackoff = Math.min(statusBackoff * 2, 120_000)
        nextStatusAt = Date.now() + Math.max(statusBackoff + Math.random() * 3000, failure.retryAfter ?? 0)
      }
      return false
    })
    .finally(() => {
      if (statusRequest !== pending) return
      statusRequest = undefined
      scheduleStatus()
    })
  statusRequest = pending
  return pending
}
function showSnapshot(response: PublicTraceResponse & { status: 'ACTIVE' }) {
  const anchor = result.value && window.scrollY > 0
    ? sections().find(section => section.getBoundingClientRect().bottom > window.innerHeight / 4)
    : undefined
  const position = anchor?.getBoundingClientRect().top
  result.value = response
  if (anchor && position !== undefined) void nextTick(() => {
    if (result.value !== response || !anchor.isConnected) return
    const offset = anchor.getBoundingClientRect().top - position
    if (Math.abs(offset) >= 1) window.scrollBy({ top: offset, behavior: 'instant' })
  })
}
async function verify() {
  if (checking.value || !pageRequest || pageRequest.signal.aborted || verifyAfter.value) return
  const page = pageRequest
  const request = new AbortController()
  verificationRequest = request
  const { signal } = request
  const path = tracePath()
  const read = (mode: 'progressive' | 'poll') => api.get<PublicTraceResponse>(
    path + '?verification=' + mode, false, AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  )
  const previous = result.value
  const observedChanges = evidenceChanges
  let complete = false
  checking.value = true
  refreshFailed.value = false
  error.value = ''
  function accept(response: PublicTraceResponse) {
    if (signal.aborted) return
    const active = applyPublication(response, true)
    if (!publication.value) return
    if (!statusRequest && !statusTimer) {
      nextStatusAt = Date.now() + statusBackoff + Math.random() * 3000
      scheduleStatus()
    }
    if (!active || response.status !== 'ACTIVE') return
    complete = !response.trace.verificationPending
    if (complete || !previous || previous.publicationVersion !== response.publicationVersion) showSnapshot(response)
    if (complete) {
      if (observedChanges === evidenceChanges) dossierChanged.value = false
      lastCheckedAt.value = response.trace.verificationCheckedAt ?? response.trace.verificationFinishedAt
    }
  }
  try {
    const response = await read('progressive')
    accept(response)
    if (page === pageRequest) loading.value = false
    if (!signal.aborted && response.status === 'ACTIVE' && response.trace.verificationPending) {
      await refreshVerification(() => read('poll'), accept, signal, undefined,
        () => publication.value?.status === 'ACTIVE' && publication.value.publicationVersion === response.publicationVersion)
    }
  } catch (failure) {
    if (signal.aborted) return
    if (failure instanceof ApiError && failure.status === 404) missingQr()
    else {
      const retryAfter = failure instanceof ApiError ? failure.retryAfter : undefined
      if (retryAfter) {
        verifyAfter.value = Date.now() + retryAfter
        retryTimer = setTimeout(() => { verifyAfter.value = 0 }, retryAfter)
      }
      if (!publication.value) error.value = 'Không tải được hồ sơ truy xuất. Vui lòng thử lại.'
    }
  } finally {
    if (page === pageRequest) loading.value = false
    if (verificationRequest === request) {
      verificationRequest = undefined
      checking.value = false
      if (!signal.aborted && !complete && publication.value?.status === 'ACTIVE') {
        refreshFailed.value = true
        if (result.value?.trace.verificationPending) {
          showSnapshot({ ...result.value, trace: finishVerification(result.value.trace) })
        }
      }
    }
  }
}
function load() {
  stopTraceRequests()
  pageRequest = new AbortController()
  resetSource()
  sheet.value?.close()
  expanded.value = false
  copyLabel.value = 'Sao chép'
  publication.value = null
  result.value = null
  lastCheckedAt.value = undefined
  dossierChanged.value = false
  evidenceChanges = 0
  statusFailed.value = false
  statusBackoff = 30_000
  nextStatusAt = 0
  verifyAfter.value = 0
  Object.assign(filters, { type: '', query: '', from: '', to: '' })
  logPage.value = 1
  error.value = ''
  loading.value = true
  void verify()
}
function observeAnswer(answer: TraceAnswerObservation) {
  if (answer.status !== 'ACTIVE') {
    applyPublication(answer)
    return false
  }
  if (answer.publicationVersion != null && publication.value?.publicationVersion !== answer.publicationVersion) {
    if (answer.publicationVersion > (publication.value?.publicationVersion ?? -1)) applyPublication(answer)
    return false
  }
  if (expiryReached(publication.value?.expiresAt) || expiryReached(answer.expiresAt)) {
    checkExpiry()
    return false
  }
  if (answer.dossierChanged || (answer.snapshotKey && answer.snapshotKey !== trace.value?.snapshotKey) ||
      (answer.historySnapshotKey && answer.historySnapshotKey !== trace.value?.historySnapshotKey) ||
      answer.references?.some(source => (source.sourceKeys?.length || source.dossierKey) &&
        trace.value && !traceSourceTarget(trace.value, source))) {
    evidenceChanges++
    dossierChanged.value = true
  }
  return publication.value?.status === 'ACTIVE'
}
watch(() => route.params.traceCode, load, { immediate: true, flush: 'sync' })
function checkVisibility() {
  if (document.hidden) clearTimeout(statusTimer)
  else {
    checkExpiry()
    void checkStatus()
  }
}
function restore(event: PageTransitionEvent) {
  if (event.persisted) checkVisibility()
}
function sections() {
  return [
    ...(accordionRoot.value?.querySelectorAll<HTMLDetailsElement>('details[data-section]') ?? []),
  ]
}
function syncExpanded() {
  expanded.value = sections().every((section) => section.open)
}
function toggleAll() {
  const open = !expanded.value
  for (const section of sections()) section.open = open
  syncExpanded()
}
function logId(log: (typeof logs.value)[number]) {
  return traceSourceId(log.sourceKey) ?? `log-${logs.value.indexOf(log)}`
}
function updateViewport() {
  mobile.value = viewport?.matches ?? false
  if (!mobile.value) sheet.value?.close()
}
function openAssistant() {
  if (mobile.value && sheet.value && !sheet.value.open) sheet.value.showModal()
}
async function showSource(source: TraceReference) {
  if (!trace.value) return
  resetSource()
  const version = sourceVersion
  const stillCurrent = () => version === sourceVersion
  checkExpiry()
  const current = await checkStatus()
  if (!stillCurrent() || !trace.value) return
  if (!current) {
    notify('error', 'Chưa thể kiểm tra nguồn tham chiếu. Vui lòng thử lại.')
    return
  }
  const snapshot = trace.value
  const target = traceSourceTarget(snapshot, source)
  if (target?.log) {
    Object.assign(filters, { type: '', query: '', from: '', to: '' })
    logPage.value = Math.floor(filteredLogs.value.indexOf(target.log) / 20) + 1
  }
  if ((!target || !(await reveal(target.id, () => stillCurrent() && trace.value === snapshot))) && stillCurrent()) {
    notify('warning', 'Nguồn tham chiếu chưa khớp hồ sơ đang hiển thị. Bấm Kiểm tra lại để cập nhật hồ sơ.')
  }
}
async function reveal(id: string, stillCurrent = () => true) {
  await nextTick()
  if (!stillCurrent()) return false
  const target = document.getElementById(id)
  if (!target) return false
  sheet.value?.close()
  for (
    let parent = target.closest('details');
    parent;
    parent = parent.parentElement?.closest('details') ?? null
  ) {
    parent.open = true
  }
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
  return true
}
watch([() => Boolean(trace.value), () => route.hash], ([active, hash]) => {
  if (!active) return
  if (hash === '#harvest' || hash === '#verification') void reveal('harvest')
  else if (hash.startsWith('#harvest-receipt-') && trace.value?.transports.some(trip => traceReceiptId(trip.sourceKey) === hash.slice(1))) {
    void reveal(hash.slice(1))
  }
}, { flush: 'post' })
async function copyLot() {
  if (!trace.value?.lotCode) return
  try {
    await navigator.clipboard.writeText(trace.value.lotCode)
    copyLabel.value = 'Đã sao chép'
  } catch {
    const code = document.getElementById('trace-lot-code')
    const selection = window.getSelection()
    if (!code || !selection) return
    const range = document.createRange()
    range.selectNodeContents(code)
    selection.removeAllRanges()
    selection.addRange(range)
    copyLabel.value = 'Chọn mã để sao chép'
  }
}
onMounted(() => {
  viewport = window.matchMedia('(max-width: 800px)')
  updateViewport()
  viewport.addEventListener('change', updateViewport)
  document.addEventListener('visibilitychange', checkVisibility)
  window.addEventListener('pageshow', restore)
  window.addEventListener('online', checkVisibility)
})
onBeforeUnmount(() => {
  sourceVersion++
  stopTraceRequests()
  viewport?.removeEventListener('change', updateViewport)
  document.removeEventListener('visibilitychange', checkVisibility)
  window.removeEventListener('pageshow', restore)
  window.removeEventListener('online', checkVisibility)
})
</script>

<template>
  <main class="trace-page" :aria-busy="loading">
    <header class="trace-header wrap">
      <RouterLink class="trace-brand" to="/" aria-label="Thủy sản Xanh — Trang chủ">
        <img src="/logo.png" alt="" width="39" height="39" />
        <span>Thủy sản Xanh<small>Truy xuất nguồn gốc</small></span>
      </RouterLink>
      <span class="public-label"><TraceIcon name="globe" /> Hồ sơ công khai</span>
    </header>
    <div class="wrap">
      <p class="intro">Hồ sơ sản phẩm <span aria-hidden="true">/</span> <b>Kết quả quét QR</b></p>
      <section v-if="loading" class="trace-card state" role="status">
        <span class="state-symbol" aria-hidden="true">≈</span>
        <h2>Đang mở hồ sơ nguồn gốc</h2>
        <p>Vui lòng chờ trong giây lát…</p>
      </section>
      <section v-else-if="error" class="trace-card state" role="alert">
        <span class="state-symbol" aria-hidden="true">!</span>
        <h2>Chưa thể mở hồ sơ</h2>
        <p>{{ error }}</p>
        <va-button :disabled="checking || !!verifyAfter" @click="pageRequest?.signal.aborted ? load() : verify()">Thử lại</va-button>
      </section>
      <section
        v-else-if="publication && publication.status !== 'ACTIVE'"
        class="trace-card state revoked-state"
        role="status"
      >
        <span class="state-symbol" aria-hidden="true">!</span>
        <h2>{{ unavailableQrLabels[publication.status] }}</h2>
        <p>
          Hồ sơ lô hàng không còn được công khai. Vui lòng liên hệ đơn vị cung cấp để biết thêm
          thông tin.
        </p>
        <p v-if="statusFailed">Chưa kiểm tra lại được trạng thái QR. Vui lòng kiểm tra kết nối.</p>
      </section>
      <section v-else-if="publication && !trace" class="trace-card state" role="status">
        <h2>QR đang công khai</h2>
        <p>Phiên bản công bố cần được tải và đối soát.</p>
        <p v-if="refreshFailed">Chưa tải được hồ sơ. Vui lòng thử lại.</p>
        <va-button :disabled="checking || !!verifyAfter" @click="verify">Kiểm tra lại</va-button>
      </section>
      <template v-else-if="trace">
        <section class="hero" aria-labelledby="lot-title">
          <div class="hero-content">
            <p class="eyebrow">Hộ chiếu nguồn gốc · Lô thu hoạch</p>
            <h1 id="lot-title" tabindex="-1">
              {{ labels[trace.species] || trace.species || 'Thủy sản' }}<span>.</span>
            </h1>
            <p class="location">
              <TraceIcon name="pin" />
              <span>{{
                [trace.farm.address, trace.farm.name].filter(Boolean).join(' / ') ||
                'Chưa có thông tin cơ sở'
              }}</span>
            </p>
            <dl class="metrics">
              <div>
                <dt>Khối lượng lô</dt>
                <dd>
                  {{
                    trace.quantity == null
                      ? 'Chưa ghi nhận'
                      : Number(trace.quantity).toLocaleString('vi-VN')
                  }}
                  <small v-if="trace.quantity != null">kg</small>
                </dd>
              </div>
              <div>
                <dt>Ngày thu hoạch</dt>
                <dd>{{ compactDate(trace.harvestDate) }}</dd>
              </div>
              <div>
                <dt>Ngày thả giống</dt>
                <dd>{{ compactDate(trace.batch.stockingDate) }}</dd>
              </div>
            </dl>
          </div>
          <div class="art" aria-hidden="true">
            <span v-if="trace.species === 'SHRIMP'" class="art-label">Minh họa sản phẩm</span>
            <TraceHeroArt v-if="trace.species === 'SHRIMP'" />
            <TraceIcon v-else class="art-placeholder" name="water" />
            <span class="art-brand">Thủy sản Xanh</span>
          </div>
        </section>

        <div class="lot-code">
          <div>
            <span class="eyebrow">Mã lô</span><code id="trace-lot-code">{{ trace.lotCode }}</code>
          </div>
          <button type="button" :aria-label="copyLabel + ' mã lô'" @click="copyLot">
            <TraceIcon name="copy" /><span>{{ copyLabel }}</span>
          </button>
        </div>
        <details v-if="traceChecks" id="integrity-overview" class="trust-summary" tabindex="-1" open>
          <summary>
            <span class="trust-icon"><TraceIcon name="shield" /></span>
            <span>
              <b>Đối soát Blockchain</b>
              <small v-if="lastCheckedAt">Kết quả lượt đối soát gần nhất <time :datetime="lastCheckedAt">{{ time(lastCheckedAt) }}</time></small>
              <small v-else>Chưa có thời điểm đối soát</small>
              <small v-if="refreshFailed && lastCheckedAt" role="status">Cập nhật chưa hoàn tất. Đang hiển thị kết quả cũ.</small>
              <small v-else-if="refreshFailed" role="status">Lượt đối soát chưa hoàn tất. Vui lòng thử lại.</small>
              <small v-if="checking" role="status">Đang đối soát hồ sơ…</small>
              <small v-if="statusFailed" role="status">Chưa kiểm tra lại được trạng thái QR.</small>
              <small v-if="dossierChanged" role="status">Hồ sơ cần cập nhật theo bằng chứng trợ lý vừa kiểm tra.</small>
            </span>
            <TraceIcon class="chevron" name="chevron" />
          </summary>
          <div class="trust-body">
            <va-button :disabled="checking || !!verifyAfter" @click="verify">Kiểm tra lại</va-button>
            <IntegritySummary :statuses="traceChecks.statuses" :pending="trace.verificationPending" progress />
            <ul class="trust-groups">
              <li v-for="group in traceChecks.groups" :key="group.target">
                <a :href="'#' + group.target" @click.prevent="reveal(group.target)">
                  <span class="group-icon"><TraceIcon :name="group.icon" /></span>
                  <b>{{ group.label }}</b>
                  <IntegrityStatus :status="integrityState(group.statuses)" />
                </a>
              </li>
            </ul>
            <p class="trust-note">
              <span class="material-icons" aria-hidden="true">info_outline</span>
              Đối soát Blockchain giúp phát hiện sai lệch so với hồ sơ đã ghi nhận. Chất lượng và an toàn thực phẩm cần được kiểm định riêng.
            </p>
          </div>
        </details>

        <dialog ref="sheet" class="ai-sheet" aria-label="Hỏi AI về sản phẩm" @click.self="sheet?.close()">
          <div class="sheet-top">
            <strong>Hỏi AI về sản phẩm</strong>
            <button type="button" aria-label="Đóng trợ lý AI" @click="sheet?.close()">×</button>
          </div>
          <div id="trace-ai-content" class="sheet-content"></div>
        </dialog>
        <div class="trace-layout">
          <div ref="accordionRoot" class="trace-content">
            <div class="compact-title">
              <div>
                <p class="eyebrow">Hồ sơ theo lô</p>
                <h2 id="trace-journey" tabindex="-1">Hành trình của sản phẩm</h2>
              </div>
              <button type="button" class="expand-all" @click="toggleAll">
                {{ expanded ? 'Thu gọn tất cả' : 'Mở tất cả' }}
              </button>
            </div>
            <details
              id="origin"
              class="trace-item"
              data-section
              tabindex="-1"
              @toggle="syncExpanded"
            >
              <summary>
                <span class="item-icon"><TraceIcon name="water" /></span>
                <span class="item-title"
                  ><b>Vùng nuôi</b
                  ><small>{{
                    [trace.farm.address, trace.pond.name].filter(Boolean).join(' · ') ||
                    'Chưa có thông tin vùng nuôi'
                  }}</small></span
                >
                <TraceIcon class="chevron" name="chevron" />
              </summary>
              <div class="trace-body origin">
                <BlockchainIntegrity v-if="trace.originIntegrity" :check="trace.originIntegrity" show-scope compact />
                <BlockchainIntegrity v-if="trace.batchIntegrity" :check="trace.batchIntegrity" label="Phiên bản vụ nuôi lúc thu hoạch" compact />
                <div class="place">
                  <TraceIcon name="pin" />
                  <div>
                    <strong>{{ trace.farm.address || 'Chưa có thông tin' }}</strong
                    ><small>Địa chỉ cơ sở nuôi</small>
                  </div>
                </div>
                <dl class="facts">
                  <div>
                    <dt>Cơ sở nuôi</dt>
                    <dd>{{ trace.farm.name || 'Chưa có thông tin' }}</dd>
                  </div>
                  <div>
                    <dt>Ao nuôi</dt>
                    <dd>
                      {{ trace.pond.name }}<small>{{ trace.pond.code }}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Nguồn giống</dt>
                    <dd>{{ trace.batch.seedSource || 'Chưa có thông tin' }}</dd>
                  </div>
                  <div>
                    <dt>Vụ nuôi</dt>
                    <dd>{{ trace.batch.code }}</dd>
                  </div>
                  <div>
                    <dt>Ngày thả giống</dt>
                    <dd>{{ date(trace.batch.stockingDate) }}</dd>
                  </div>
                </dl>
              </div>
            </details>

            <details id="care" class="trace-item" data-section tabindex="-1" @toggle="syncExpanded">
              <summary>
                <span class="item-icon"><TraceIcon name="leaf" /></span>
                <span class="item-title"
                  ><b>Chăm sóc &amp; nhật ký</b
                  ><small>{{ logs.length }} bản ghi · Thức ăn, chăm sóc</small></span
                >
                <TraceIcon class="chevron" name="chevron" />
              </summary>
              <div class="trace-body">
                <va-alert v-if="mismatchedLogs" color="danger"
                  >Có {{ mismatchedLogs }} nhật ký có sai lệch so với hồ sơ đã xác nhận.</va-alert
                >
                <div class="care-grid">
                  <section v-for="section in productSections" :key="section.id" class="care-card">
                    <div class="care-card-heading">
                      <TraceIcon :name="section.id === 'feeding' ? 'leaf' : 'water'" /><span
                        class="tag"
                        >{{ section.recordCount }} nhật ký</span
                      >
                    </div>
                    <h3>{{ section.title }}</h3>
                    <ul v-if="section.products.length" class="product-list">
                      <li v-for="product in section.products" :key="product.name">
                        <strong>{{ product.name }}</strong>
                        <p>
                          {{ product.count }} lần · {{ date(product.firstUsed)
                          }}<template v-if="product.firstUsed !== product.lastUsed">
                            → {{ date(product.lastUsed) }}</template
                          >
                        </p>
                        <p v-if="product.mismatchCount" class="product-mismatch">
                          Có sai lệch · {{ product.mismatchCount }}/{{ product.count }} bản ghi
                        </p>
                      </li>
                    </ul>
                    <p v-if="section.unnamedCount">
                      Có {{ section.unnamedCount }} nhật ký chưa ghi rõ tên sản phẩm.
                    </p>
                    <p v-if="!section.recordCount">{{ section.empty }}</p>
                  </section>
                </div>
                <p class="muted note">
                  Tổng hợp từ nhật ký đã xác nhận đến hết ngày thu hoạch theo giờ Việt Nam. Khoảng
                  ngày ghi nhận không có nghĩa là sử dụng liên tục. Kết quả không thay thế kiểm
                  nghiệm an toàn hoặc tồn dư thuốc.
                </p>
                <details id="journal" class="journal" tabindex="-1">
                  <summary>
                    <TraceIcon name="book" /><span class="item-title"
                      ><b>Nhật ký vụ nuôi</b
                      ><small>{{ logs.length }} bản ghi · Xem chi tiết</small></span
                    ><TraceIcon name="chevron" />
                  </summary>
                  <div class="journal-body">
                    <p class="muted">
                      Các nhật ký đã xác nhận của vụ nuôi liên quan đến lô, đến hết ngày thu hoạch
                      theo giờ Việt Nam.
                    </p>
                    <div class="log-filters">
                      <label
                        >Loại nhật ký<select v-model="filters.type">
                          <option value="">Tất cả loại nhật ký</option>
                          <option
                            v-for="(label, value) in FARMING_LOG_TYPE_LABELS"
                            :key="value"
                            :value="value"
                          >
                            {{ label }}
                          </option>
                        </select></label
                      >
                      <VietnamDateField v-model="filters.from" label="Từ ngày (giờ Việt Nam)"
                        :max="filters.to || undefined" />
                      <VietnamDateField v-model="filters.to" label="Đến ngày (giờ Việt Nam)"
                        :min="filters.from || undefined" />
                    </div>
                    <CollectionToolbar
                      v-model:query="filters.query"
                      v-model:page="logPage"
                      :total="filteredLogs.length"
                      :page-size="20"
                      label="nhật ký"
                    />
                    <ol v-if="visibleLogs.length" class="timeline">
                      <li
                        v-for="log in visibleLogs"
                        :id="logId(log)"
                        :key="log.rowKey ?? logId(log)"
                        tabindex="-1"
                      >
                        <div class="event-heading">
                          <div><h3>{{ labels[log.type] || log.type }}</h3><time :datetime="log.date">{{ time(log.date) }}</time></div>
                          <IntegrityStatus :status="integrityState(traceLogStatuses(log))" />
                        </div>
                        <dl class="facts">
                          <div v-for="detail in technicalDetails(log.details)" :key="detail.key">
                            <dt>{{ detail.label }}</dt>
                            <dd>{{ detail.value }}</dd>
                        </div>
                        </dl>
                        <TraceImage
                          v-if="log.imageUrl"
                          :src="log.imageUrl"
                          :alt="`Ảnh nhật ký ${labels[log.type] || log.type} ngày ${date(log.date)}`"
                          caption="Ảnh nhật ký nuôi"
                        />
                        <p v-if="!technicalDetails(log.details).length" class="muted">
                          Chưa có chỉ số kỹ thuật công khai.
                        </p>
                        <div class="log-actions">
                          <details v-if="log.history" class="version-history" :id="`${logId(log)}-history`">
                            <summary>Lịch sử phiên bản</summary>
                            <TraceLogVersions :history="log.history" :anchor="logId(log)" />
                          </details>
                          <details v-if="log.integrity || log.currentIntegrity" class="version-history log-proof">
                            <summary>Chi tiết đối soát</summary>
                            <BlockchainIntegrity v-if="log.integrity" :check="log.integrity" show-scope show-recording inline compact />
                            <BlockchainIntegrity v-if="log.currentIntegrity" :check="log.currentIntegrity" show-scope inline compact />
                          </details>
                        </div>
                      </li>
                    </ol>
                    <p v-else>
                      {{
                        logs.length
                          ? 'Không có nhật ký phù hợp với bộ lọc.'
                          : 'Chưa có nhật ký công khai cho lô này.'
                      }}
                    </p>
                  </div>
                </details>
              </div>
            </details>

            <details
              id="harvest"
              class="trace-item"
              data-section
              tabindex="-1"
              @toggle="syncExpanded"
            >
              <summary>
                <span class="item-icon"><TraceIcon name="box" /></span>
                <span class="item-title">
                  <b>Thu hoạch</b>
                  <small>{{ traceWeight(trace.quantity) }} · {{ compactDate(trace.harvestDate) }}</small>
                </span>
                <TraceIcon class="chevron" name="chevron" />
              </summary>
              <div class="trace-body harvest">
                <dl class="facts">
                  <div><dt>Mã lô</dt><dd>{{ trace.lotCode || 'Chưa ghi nhận' }}</dd></div>
                  <div><dt>Loài thủy sản</dt><dd>{{ labels[trace.species] || trace.species || 'Chưa ghi nhận' }}</dd></div>
                  <div><dt>Ngày thu hoạch</dt><dd>{{ compactDate(trace.harvestDate) }}</dd></div>
                  <div><dt>Khối lượng thu hoạch</dt><dd>{{ traceWeight(trace.quantity) }}</dd></div>
                </dl>
                <div>
                  <p v-if="!trace.harvestIntegrity || trace.proof.status === 'MISMATCH'" class="muted">{{ proofLabels[trace.proof.status] }}</p>
                  <BlockchainIntegrity v-if="trace.harvestIntegrity" :check="trace.harvestIntegrity" show-scope show-recording />
                  <BlockchainIntegrity v-if="trace.harvestCurrentIntegrity" :check="trace.harvestCurrentIntegrity" show-scope />
                  <p v-else-if="trace.proof.checkedAt">Thời điểm kiểm tra: {{ time(trace.proof.checkedAt) }}</p>
                </div>
                <section aria-labelledby="harvest-receipts-title">
                  <h3 id="harvest-receipts-title">Thông tin giao nhận</h3>
                  <article v-for="(trip, index) in trace.transports" :id="traceReceiptId(trip.sourceKey)"
                    :key="trip.rowKey ?? index" class="trip" tabindex="-1">
                    <h4 v-if="trip.code">{{ trip.code }}</h4>
                    <TraceReceiptDetails :trip="trip" />
                  </article>
                  <p v-if="!trace.transports.length" class="muted">Chưa có thông tin giao nhận công khai.</p>
                </section>
              </div>
            </details>

            <details
              id="journey"
              class="trace-item"
              data-section
              tabindex="-1"
              @toggle="syncExpanded"
            >
              <summary>
                <span class="item-icon"><TraceIcon name="truck" /></span>
                <span class="item-title"
                  ><b>Vận chuyển</b><small>{{ transportSummary }}</small></span
                >
                <TraceIcon class="chevron" name="chevron" />
              </summary>
              <div class="trace-body">
                <article
                  v-for="(trip, index) in trace.transports"
                  :id="traceSourceId(trip.sourceKey)"
                  :key="trip.rowKey ?? index"
                  tabindex="-1"
                  class="trip"
                >
                  <div class="trip-heading">
                    <h3>{{ trip.code }}</h3>
                    <span class="trip-status">{{ transportLabel(trip) }}</span>
                  </div>
                  <p>{{ date(trip.date) }}</p>
                  <p v-if="trip.quantity != null">
                    Khối lượng gửi
                    <strong>{{ Number(trip.quantity).toLocaleString('vi-VN') }} kg</strong>
                  </p>
                  <p v-if="trip.receivedQuantity != null">
                    Khối lượng thực nhận
                    <strong>{{ Number(trip.receivedQuantity).toLocaleString('vi-VN') }} kg</strong>
                    <span v-if="trip.receiptOutcome === 'PARTIAL'"> · Nhận một phần</span>
                  </p>
                  <p v-else-if="trip.status === 'DELIVERED'" class="muted">
                    Chưa ghi khối lượng thực nhận.
                  </p>
                  <p v-if="trip.recipientName">
                    {{
                      trip.status === 'DELIVERED' && trip.receiptConfirmed !== false
                        ? 'Đơn vị đã xác nhận nhận hàng'
                        : 'Đơn vị nhận dự kiến'
                    }}: {{ trip.recipientName }}
                  </p>
                  <BlockchainIntegrity v-if="trip.currentIntegrity" :check="trip.currentIntegrity" show-scope compact />
                  <BlockchainIntegrity v-if="trip.chainIntegrity" :check="trip.chainIntegrity" show-scope compact />
                  <BlockchainIntegrity v-if="trip.receiptIntegrity" :check="trip.receiptIntegrity" show-scope compact />
                  <BlockchainIntegrity v-if="trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'"
                    :check="trip.receiptConfirmationIntegrity" show-scope compact />
                  <ol v-if="trip.events?.length" class="timeline">
                    <li
                      v-for="(event, eventIndex) in trip.events"
                      :id="traceSourceId(event.sourceKey)"
                      :key="eventIndex"
                      tabindex="-1"
                    >
                      <div class="event-heading">
                        <div>
                          <time :datetime="event.date">{{ time(event.date) }}</time>
                          <h4>{{ labels[event.trackingStatus || event.type] || event.trackingStatus || event.type }}</h4>
                        </div>
                        <BlockchainIntegrity :check="event.integrity" :recording-status="event.blockchainStatus" show-recording compact />
                      </div>
                      <p v-if="event.trackingStatus">{{ labels[event.type] || event.type }}</p>
                      <TraceImage
                        v-if="event.imageUrl"
                        :src="event.imageUrl"
                        :alt="`Ảnh bằng chứng giao hàng của chuyến ${trip.code}`"
                        caption="Ảnh giao hàng · bằng chứng chỉ chứa đường dẫn"
                      />
                      <p v-if="event.temperature != null">Nhiệt độ: {{ event.temperature }} °C</p>
                    </li>
                  </ol>
                  <p v-else class="muted">Chưa có mốc hành trình công khai.</p>
                </article>
                <p v-if="!trace.transports.length">Chưa có thông tin vận chuyển cho lô này.</p>
              </div>
            </details>

            <details
              id="packaging-title"
              class="trace-item"
              data-section
              tabindex="-1"
              @toggle="syncExpanded"
            >
              <summary>
                <span class="item-icon"><TraceIcon name="box" /></span>
                <span class="item-title"
                  ><b>Đóng gói &amp; kiểm định</b><small>{{ packagingSummary }}</small></span
                >
                <TraceIcon class="chevron" name="chevron" />
              </summary>
              <div class="trace-body packaging">
                <template v-if="trace.packaging?.length">
                  <div
                    v-for="(item, index) in trace.packaging"
                    :id="traceSourceId(item.sourceKey)"
                    :key="index"
                    tabindex="-1"
                  >
                    <LotPackagingDetails :items="[item]" public-view />
                  </div>
                </template>
                <LotPackagingDetails v-else :items="[]" public-view />
              </div>
            </details>

          </div>
          <aside class="trace-sidebar">
            <Teleport to="#trace-ai-content" :disabled="!mobile">
              <TraceAssistant
                :key="String(route.params.traceCode)"
                :trace-code="String(route.params.traceCode)"
                :accept-answer="observeAnswer"
                @asking="resetSource"
                @source="showSource"
              />
            </Teleport>
          </aside>
        </div>
        <footer class="trace-footer">
          <span class="trace-brand"
            ><img src="/logo.png" alt="" width="30" height="30" />Thủy sản Xanh</span
          >
          <p>
            Thông tin theo lô · Cập nhật từ hồ sơ đã ghi nhận.<br />QR có thể được sao chép và không
            chứng minh tính xác thực của từng gói sản phẩm.
          </p>
        </footer>
        <div class="mobilebar">
          <a href="#trace-journey" @click.prevent="reveal('trace-journey')"
            ><TraceIcon name="up" /> Xem hành trình</a
          >
          <button type="button" aria-haspopup="dialog" @click="openAssistant">
            <TraceIcon name="spark" /> Hỏi AI về sản phẩm
          </button>
        </div>
      </template>
    </div>
  </main>
</template>

<style scoped src="./trace-page.css"></style>
