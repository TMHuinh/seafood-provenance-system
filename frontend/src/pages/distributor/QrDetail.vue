<script setup lang="ts">
import { notify, useFeedbackDialog } from '../../components/feedback'
import { computed, inject, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaButton, VaTextarea } from 'vuestic-ui'
import QRCode from 'qrcode'
import { api, ApiError } from '../../api/client'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import { dismissOnBackdrop } from '../../components/overlay-dismiss'
import { distributorAndroid, saveAndroidDocument } from './android-documents'
import CopyCode from './CopyCode.vue'
import PublicationFields from './PublicationFields.vue'
import SectionHeading from './SectionHeading.vue'
import { date, errorMessage, isQrPublic, kg, labels, liveQrStatus, loadError, publicQrStates, qrTimeLeft, shortCode, useClock, type DistributorQr } from './workspace'
import { SPECIES_LABELS } from '../../types'
import type { LotQrResponse } from '../../types/trace'

interface Audit { id: string; created_at: string; actor: string | null; old_data: { expiresAt: string | null } | null; new_data: { operation: string; expiresAt: string | null } }
interface Detail { qr: DistributorQr & { publicUrl: string }; history: Audit[] }
type Action = 'SET' | 'EXTEND' | 'CLOSE' | 'REOPEN' | 'REVOKE' | 'REISSUE'
const actionLabels = { SET: 'Thiết lập thời hạn', EXTEND: 'Gia hạn', CLOSE: 'Đóng mã QR', REOPEN: 'Mở lại', ISSUE: 'Phát hành', REVOKE: 'Thu hồi QR', REISSUE: 'Phát hành mã mới' }
const mobile = inject('distributorMobile', ref(false))
const feedback = useFeedbackDialog()
const route = useRoute()
const router = useRouter()
const code = computed(() => String(route.params.traceCode))
const data = ref<Detail>()
const receiving = ref<LotQrResponse>()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const downloading = ref(false)
const image = ref('')
const dialog = ref<HTMLDialogElement>()
const action = ref<Action>('SET')
const reason = ref('')
const validReason = computed(() => reason.value.trim().length >= 3 && reason.value.trim().length <= 500)
const keep = ref(false)
const policy = ref<{ mode: string; vietnamTime?: string }>({ mode: 'UNLIMITED' })
let version = 0
const now = useClock()
const qr = computed(() => {
  const row = data.value?.qr
  return row && { ...row, display_status: liveQrStatus(row, now.value) }
})
const url = computed(() => qr.value?.publicUrl ?? '')
const canRevoke = computed(() => receiving.value?.qr?.trace_code === code.value && receiving.value?.canRevoke === true)
const canReissue = computed(() => receiving.value?.qr?.trace_code === code.value && receiving.value?.canReissue === true)
const publishedFrom = computed(() => data.value?.history.find(item => item.new_data.operation === 'REOPEN')?.created_at || qr.value?.created_at)
const expiryProgress = computed(() => {
  const row = qr.value
  if (!row || !row.public_expires_at || !publishedFrom.value) return undefined
  if (row.display_status === 'EXPIRED') return 0
  if (!publicQrStates.includes(row.display_status)) return undefined
  const end = Date.parse(row.public_expires_at)
  const duration = end - Date.parse(publishedFrom.value)
  if (!(duration > 0)) return undefined
  return Math.ceil(Math.max(0, Math.min(1, (end - now.value) / duration)) * 100)
})
const canKeep = computed(() => qr.value?.display_status === 'CLOSED' && (!qr.value.public_expires_at || Date.parse(qr.value.public_expires_at) > Date.now()))

async function load() {
  const current = ++version
  loading.value = true; error.value = ''
  receiving.value = undefined
  try {
    const result = await api.get<Detail>(`/distributor/qr/${encodeURIComponent(code.value)}`)
    if (current !== version) return
    data.value = result
    const capabilities = await api.get<LotQrResponse>(`/transports/${result.qr.transport_id}/qr`)
    if (current === version) receiving.value = capabilities
  } catch (cause) { if (current === version) error.value = loadError(cause) }
  finally { if (current === version) loading.value = false }
}
watch(code, () => { data.value = undefined; dialog.value?.close(); void load() }, { immediate: true })
watch(url, async (value, _, cleanup) => {
  let current = true
  cleanup(() => { current = false; if (image.value) URL.revokeObjectURL(image.value); image.value = '' })
  if (!value) return
  try {
    const svg = await QRCode.toString(value, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' })
    if (current) image.value = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  } catch { if (current) notify('error', 'Không tạo được ảnh QR.') }
}, { immediate: true })
onScopeDispose(() => { version++ })
async function downloadAndroid() {
  if (!image.value || !qr.value || downloading.value) return
  const name = 'qr-' + qr.value.trace_code + '.svg'
  downloading.value = true
  try {
    const response = await fetch(image.value)
    if (!response.ok) throw new Error('Không đọc được ảnh QR.')
    if (await saveAndroidDocument(await response.blob(), name)) notify('success', 'Đã lưu ảnh QR.')
  } catch (cause) { notify('error', errorMessage(cause)) }
  finally { downloading.value = false }
}
async function copy() {
  try { await navigator.clipboard.writeText(url.value); notify('success', 'Đã sao chép đường dẫn truy xuất.') }
  catch { notify('info', 'Hãy chọn và sao chép đường dẫn hiển thị bên dưới.') }
}
async function open(which: Action) {
  action.value = which; keep.value = which === 'REOPEN' && canKeep.value
  policy.value = { mode: which === 'EXTEND' ? '7' : 'UNLIMITED' }
  reason.value = ''
  if (qr.value && (which === 'CLOSE' || which === 'REISSUE')) {
    await feedback.askConfirmation({
      title: actionLabels[which],
      message: which === 'CLOSE' ? 'Hồ sơ sẽ ngừng công khai ngay. Có thể mở lại bằng cùng đường dẫn.'
        : 'Mã mới sẽ có đường dẫn công khai mới. Mã cũ vẫn ở trạng thái thu hồi.',
      variant: which === 'CLOSE' ? 'danger' : 'default',
      context: [{ label: 'Mã QR', value: qr.value.trace_code, code: true }],
      confirmLabel: which === 'CLOSE' ? 'Xác nhận đóng' : 'Xác nhận phát hành',
      onConfirm: () => save(true),
    })
    return
  }
  await nextTick()
  dialog.value?.showModal()
}
function close() { if (!saving.value) dialog.value?.close() }
async function save(inFeedback = false) {
  if (!qr.value || saving.value || (action.value === 'REVOKE' && (!canRevoke.value || !validReason.value)) ||
    (action.value === 'REISSUE' && !canReissue.value)) return
  const current = code.value
  const path = `/transports/${qr.value.transport_id}/qr`
  saving.value = true
  try {
    if (action.value === 'REVOKE') {
      await api.post(`${path}/revoke`, { traceCode: current, reason: reason.value.trim() })
      if (current === code.value) {
        dialog.value?.close()
        notify('success', 'Đã thu hồi mã QR.')
        await load()
      }
      return
    }
    if (action.value === 'REISSUE') {
      const result = await api.post<LotQrResponse>(`${path}/reissue`, { traceCode: current })
      if (current === code.value && result.qr) {
        dialog.value?.close()
        await router.push({ name: 'distributor-qr-detail', params: { traceCode: result.qr.trace_code } })
        notify('success', 'Đã phát hành mã QR mới.')
      }
      return
    }
    const result = await api.post<Detail>(`/distributor/qr/${current}/publication`, {
      action: action.value, version: qr.value.publication_version, transportId: qr.value.transport_id,
      ...(action.value === 'CLOSE' || keep.value ? {} : { policy: policy.value }),
    })
    if (current === code.value) {
      data.value = result
      dialog.value?.close()
      const messages = { CLOSE: 'Đã đóng mã QR.', REOPEN: 'Đã mở lại mã QR.', EXTEND: 'Đã gia hạn mã QR.', SET: 'Đã cập nhật thời hạn công khai.' }
      notify('success', messages[action.value])
    }
  } catch (cause) {
    if (current !== code.value) return
    if (cause instanceof ApiError && cause.status === 409) await load()
    if (inFeedback) throw cause
    notify('error', errorMessage(cause))
  } finally { saving.value = false }
}
</script>

<template>
  <main class="dist dist-qr-detail" :aria-busy="loading">
    <PageHeader title="Chi tiết mã QR" :description="qr && !mobile ? 'Lô ' + qr.lot_code + ' · Chuyến ' + qr.transport_code : undefined">
      <template #actions><CopyCode v-if="qr && !mobile" :code="qr.trace_code" /><span v-if="qr" class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span></template>
    </PageHeader>
    <va-button v-if="error" preset="secondary" @click="load">Tải lại mã QR</va-button>
    <LoadingState v-else-if="loading && !qr" />
    <div v-if="qr" class="dist-stack">
      <div class="qr-grid">
        <section class="dist-card dist-pad dist-stack qr-image">
          <SectionHeading icon="qr_code_2" title="Mã truy xuất công khai" description="Quét mã để mở hồ sơ truy xuất của chuyến." />
          <figure class="qr-figure">
            <img v-if="image" :src="image" width="236" height="236" alt="Mã QR truy xuất của chuyến" />
            <figcaption>{{ mobile ? shortCode(qr.trace_code) : qr.trace_code }}</figcaption>
          </figure>
          <div class="qr-actions">
            <a class="dist-primary" :href="url" target="_blank" rel="noopener noreferrer"><span class="material-icons" aria-hidden="true">open_in_new</span> Mở trang truy xuất</a>
            <va-button preset="secondary" icon="content_copy" @click="copy">Sao chép liên kết</va-button>
            <va-button v-if="image && distributorAndroid" preset="secondary" icon="download" :loading="downloading" :disabled="downloading" @click="downloadAndroid">Tải QR SVG</va-button>
            <a v-else-if="image" class="dist-button" :href="image" :download="'qr-' + qr.trace_code + '.svg'"><span class="material-icons" aria-hidden="true">download</span>Tải QR SVG</a>
          </div>
          <p class="url"><span class="material-icons" aria-hidden="true">link</span>{{ url }}</p>
        </section>
        <section class="dist-card dist-pad dist-stack">
          <SectionHeading icon="sell" title="Thời hạn và thông tin nhãn" description="Thông tin phát hành, công khai và quy cách đóng gói." />
          <dl class="qr-facts">
            <div><dt>Mã QR</dt><dd><CopyCode :code="qr.trace_code" /></dd></div>
            <div v-if="mobile"><dt>Mã lô</dt><dd><CopyCode :code="qr.lot_code" /></dd></div>
            <div v-if="mobile"><dt>Mã chuyến</dt><dd><CopyCode :code="qr.transport_code" /></dd></div>
            <div><dt>Phát hành</dt><dd>{{ date(qr.created_at, true) }}</dd></div>
            <div><dt>Hạn công khai (giờ Việt Nam)</dt><dd>{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}</dd></div>
            <div><dt>Nguồn nuôi</dt><dd>{{ qr.origin || '—' }}</dd></div>
            <div><dt>Sản phẩm</dt><dd>{{ SPECIES_LABELS[qr.species] || '—' }}</dd></div>
            <div v-if="qr.packaging"><dt>Khối lượng đóng gói</dt><dd>{{ kg.format(qr.packaging.quantity) }} kg · {{ qr.packaging.specification }}</dd></div>
          </dl>
          <p v-if="qr.revocation_reason" class="dist-muted">{{ qr.revocation_reason }}</p>
          <div class="dist-row qr-management-actions">
            <template v-if="qr.status === 'ACTIVE'">
              <va-button v-if="qr.public_expires_at" icon="update" @click="open('EXTEND')">Gia hạn</va-button>
              <va-button preset="secondary" icon="schedule" @click="open('SET')">Thiết lập thời hạn</va-button>
              <va-button v-if="['CLOSED','EXPIRED'].includes(qr.display_status)" preset="secondary" icon="lock_open" @click="open('REOPEN')">Mở lại</va-button>
              <va-button v-if="qr.display_status !== 'CLOSED'" preset="secondary" color="danger" icon="lock" @click="open('CLOSE')">Đóng QR</va-button>
            </template>
            <va-button v-if="canRevoke" preset="secondary" color="danger" icon="block" @click="open('REVOKE')">Thu hồi QR</va-button>
            <va-button v-if="canReissue" preset="secondary" icon="qr_code_2" @click="open('REISSUE')">Phát hành mã mới</va-button>
            <RouterLink v-if="qr.packaging && isQrPublic(qr, now)" class="dist-button" :to="{ name: 'distributor-labels', query: { qr: qr.trace_code } }"><span class="material-icons" aria-hidden="true">print</span>In nhãn sản phẩm</RouterLink>
            <RouterLink class="dist-button" :to="{ name: 'receipt-detail', params: { transportId: qr.transport_id } }"><span class="material-icons" aria-hidden="true">local_shipping</span>Xem chuyến</RouterLink>
          </div>
        </section>
      </div>
      <div class="qr-grid qr-grid--secondary">
      <section class="dist-card dist-pad dist-stack">
        <SectionHeading icon="history" title="Lịch sử hoạt động" description="Các thay đổi công khai đã được ghi nhận.">
          <span class="dist-count">{{ kg.format(data?.history.length || 0) }}</span>
        </SectionHeading>
        <EmptyState v-if="!data?.history.length" title="Chưa có thay đổi được ghi nhận" />
        <ol v-else class="audit-timeline">
          <li v-for="record in data.history" :key="record.id">
            <span class="audit-dot" aria-hidden="true"></span>
            <div class="audit-event">
              <div class="dist-row dist-between audit-event-heading">
                <strong>{{ actionLabels[record.new_data.operation as keyof typeof actionLabels] || record.new_data.operation }}</strong>
                <time :datetime="record.created_at">{{ date(record.created_at, true) }}</time>
              </div>
              <p>Thời hạn <strong>{{ record.old_data ? (record.old_data.expiresAt ? date(record.old_data.expiresAt, true) : 'Không giới hạn') + ' → ' : '' }}{{ record.new_data.expiresAt ? date(record.new_data.expiresAt, true) : 'Không giới hạn' }}</strong></p>
              <small v-if="record.actor">Người thực hiện · {{ record.actor }}</small>
            </div>
          </li>
        </ol>
      </section>
      <section class="dist-card dist-pad dist-stack">
        <SectionHeading icon="monitor_heart" title="Trạng thái công khai" description="Thời gian có thể truy xuất bằng mã QR này." />
        <div class="lifecycle">
          <div v-if="expiryProgress !== undefined" class="lifecycle-ring" :style="{ '--remaining': expiryProgress + '%' }"
            role="img" :aria-label="`Còn ${expiryProgress}% thời hạn công khai`"><div><strong>{{ expiryProgress }}%</strong><small>Thời hạn còn lại</small></div></div>
          <span v-else class="material-icons dist-icon" aria-hidden="true">{{ publicQrStates.includes(qr.display_status) ? 'visibility' : 'visibility_off' }}</span>
          <dl class="lifecycle-facts">
            <div><dt>Trạng thái</dt><dd><span class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span></dd></div>
            <div v-if="publicQrStates.includes(qr.display_status)"><dt>Thời gian còn lại</dt><dd>{{ qrTimeLeft(qr, now) }}</dd></div>
            <div><dt>Bắt đầu công khai</dt><dd>{{ date(publishedFrom, true) }}</dd></div>
            <div><dt>Hạn công khai</dt><dd>{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}</dd></div>
            <div v-if="qr.display_status === 'CLOSED' && qr.public_closed_at"><dt>Đã đóng</dt><dd>{{ date(qr.public_closed_at, true) }}</dd></div>
            <div v-if="qr.display_status === 'REVOKED' && qr.revoked_at"><dt>Đã thu hồi</dt><dd>{{ date(qr.revoked_at, true) }}</dd></div>
          </dl>
        </div>
      </section>
      </div>
    </div>
    <dialog ref="dialog" class="dist-card publication-dialog" aria-labelledby="publication-title" @cancel.prevent="close" @click="dismissOnBackdrop($event, close)">
      <form class="dist-pad dist-stack" @submit.prevent="save()"
        @invalid.capture.prevent="notify('error', 'Kiểm tra thời hạn công khai.')">
        <h2 id="publication-title">{{ actionLabels[action] }}</h2>
        <template v-if="action === 'REVOKE'">
          <p>Thu hồi vô hiệu hóa vĩnh viễn đường dẫn này. Tem đã in sẽ báo mã đã thu hồi khi quét.</p>
          <va-textarea v-model="reason" label="Lý do thu hồi (3–500 ký tự)" input-aria-label="Lý do thu hồi" maxlength="500" :error="!!reason && !validReason" :disabled="saving" />
        </template>
        <template v-else>
          <p v-if="action === 'EXTEND'">Số ngày cộng từ hạn hiện tại nếu hạn còn hiệu lực. Nếu đã hết hạn, tính từ lúc gia hạn.</p>
          <label v-if="action === 'REOPEN' && canKeep"><input v-model="keep" type="checkbox" /> Giữ thời hạn hiện tại</label>
          <PublicationFields v-if="!keep" v-model="policy" inline-picker :anchor="action === 'EXTEND' ? qr?.public_expires_at : undefined" />
        </template>
        <div class="dist-row"><va-button type="button" preset="secondary" :disabled="saving" @click="close">Hủy</va-button><va-button type="submit" :color="['CLOSE', 'REVOKE'].includes(action) ? 'danger' : 'primary'" :loading="saving" :disabled="action === 'REVOKE' && (!validReason || !canRevoke)">{{ action === 'REVOKE' ? 'Xác nhận thu hồi' : 'Lưu thay đổi' }}</va-button></div>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.qr-grid { display: grid; grid-template-columns: minmax(275px, .82fr) minmax(0, 1.5fr); gap: 16px; }
.qr-grid > section { align-content: start; }
.qr-grid--secondary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.qr-image { justify-items: center; align-content: start; text-align: center; }
.qr-image > :is(div, header) { width: 100%; text-align: left; }
.qr-figure { display: grid; justify-items: center; gap: 10px; width: min(100%, 290px); margin: 0; padding: 10px; }
.qr-figure img { display: block; width: min(100%, 236px); height: auto; aspect-ratio: 1; padding: 10px; border: 1px solid #e5ecef; border-radius: 10px; background: #fff; image-rendering: pixelated; }
.qr-figure figcaption { max-width: 100%; color: var(--app-primary-dark); font-size: 11px; font-weight: 650; overflow-wrap: anywhere; }
.qr-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
.qr-actions > .dist-primary { grid-column: 1 / -1; }
.qr-actions :deep(.va-button__content) { white-space: normal; }
.url { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border: 1px solid var(--app-line); border-radius: 8px; max-width: 100%; color: var(--app-muted); background: var(--app-surface-muted); font-size: 12px; overflow-wrap: anywhere; }
.url span { font-size: 17px; }
.qr-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 185px), 1fr)); gap: 10px; margin: 0; }
.qr-facts div { min-width: 0; padding: 12px; border: 1px solid #e7edf0; border-radius: 10px; background: #fbfcfd; overflow-wrap: anywhere; }
dt { color: var(--app-muted); font-size: 11px; }
dd { margin: 5px 0 0; color: var(--app-ink); font-size: 13px; font-weight: 650; }
.qr-management-actions { padding-top: 14px; border-top: 1px solid var(--app-line); }
.lifecycle { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; }
.lifecycle-ring { display: grid; place-items: center; width: 130px; height: 130px; border-radius: 50%; background: conic-gradient(var(--app-primary-dark) var(--remaining), var(--app-line) 0); }
.lifecycle-ring > div { display: grid; place-content: center; width: 102px; height: 102px; border-radius: 50%; background: var(--app-surface); text-align: center; }
.lifecycle-ring strong { font-size: 25px; }
.lifecycle-ring small { font-size: 11px; color: var(--app-muted); }
.lifecycle-facts { display: grid; flex: 1 1 170px; gap: 8px; margin: 0; }
.lifecycle-facts > div { padding: 5px 8px; border-bottom: 1px solid var(--app-line); }
.audit-timeline { display: grid; gap: 0; padding: 0; margin: 0; list-style: none; }
.audit-timeline li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; min-width: 0; }
.audit-timeline li:not(:last-child) .audit-dot::after { position: absolute; top: 13px; bottom: -10px; left: 5px; width: 1px; background: var(--app-line); content: ''; }
.audit-dot { position: relative; display: block; width: 11px; height: 11px; margin: 4px auto 0; border: 2px solid var(--app-primary); border-radius: 50%; background: #fff; }
.audit-event { min-width: 0; padding: 0 0 18px; }
.audit-event-heading { gap: 8px; }
.audit-event-heading strong { font-size: 13px; }
.audit-event time,.audit-event small,.audit-event p { color: var(--app-muted); font-size: 11px; }
.audit-event p { margin-top: 5px; }
.audit-event p strong { color: var(--app-ink); font-weight: 600; }
.publication-dialog { padding: 0; width: min(480px, calc(100% - 26px)); max-height: calc(100dvh - 28px); color: var(--app-ink); }
.publication-dialog form { padding: 22px; }
.publication-dialog :is(h2,p) { margin: 0; }
.publication-dialog::backdrop { background: rgb(10 33 40 / 56%); }
@media(max-width: 780px) { .qr-grid { grid-template-columns: minmax(0, 1fr); } .qr-image { justify-items: stretch; } .qr-figure { justify-self: center; } }
</style>
