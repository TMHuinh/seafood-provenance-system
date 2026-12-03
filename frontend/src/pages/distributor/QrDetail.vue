<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VaButton } from 'vuestic-ui'
import QRCode from 'qrcode'
import { api, ApiError } from '../../api/client'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LoadingState from '../../components/LoadingState.vue'
import { dismissOnBackdrop } from '../../components/overlay-dismiss'
import CopyCode from './CopyCode.vue'
import PublicationFields from './PublicationFields.vue'
import { date, errorMessage, kg, labels, type DistributorQr } from './workspace'
import { SPECIES_LABELS } from '../../types'

interface Audit { id: string; created_at: string; actor: string | null; old_data: { expiresAt: string | null } | null; new_data: { operation: string; expiresAt: string | null } }
interface Detail { qr: DistributorQr; history: Audit[] }
type Action = 'SET' | 'EXTEND' | 'CLOSE' | 'REOPEN'
const actionLabels = { SET: 'Thiết lập thời hạn', EXTEND: 'Gia hạn', CLOSE: 'Đóng mã QR', REOPEN: 'Mở lại', ISSUE: 'Phát hành' }
const route = useRoute()
const router = useRouter()
const code = computed(() => String(route.params.traceCode))
const data = ref<Detail>()
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const feedback = ref('')
const actionError = ref('')
const image = ref('')
const dialog = ref<HTMLDialogElement>()
const action = ref<Action>('SET')
const keep = ref(false)
const policy = ref<{ mode: string; vietnamTime?: string }>({ mode: 'UNLIMITED' })
const url = computed(() => new URL(router.resolve({ name: 'trace', params: { traceCode: code.value } }).href, window.location.origin).href)
let version = 0
const qr = computed(() => data.value?.qr)
const canKeep = computed(() => qr.value?.display_status === 'CLOSED' && (!qr.value.public_expires_at || Date.parse(qr.value.public_expires_at) > Date.now()))

async function load() {
  const current = ++version
  loading.value = true; error.value = ''
  try {
    const result = await api.get<Detail>(`/distributor/qr/${encodeURIComponent(code.value)}`)
    if (current === version) data.value = result
  } catch (cause) { if (current === version) { data.value = undefined; error.value = errorMessage(cause) } }
  finally { if (current === version) loading.value = false }
}
watch(code, () => { data.value = undefined; feedback.value = ''; dialog.value?.close(); void load() }, { immediate: true })
watch([url, qr], async ([value, row], _, cleanup) => {
  let current = true
  cleanup(() => { current = false; if (image.value) URL.revokeObjectURL(image.value); image.value = '' })
  if (!row) return
  try {
    const svg = await QRCode.toString(value, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' })
    if (current) image.value = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  } catch { if (current) feedback.value = 'Không tạo được ảnh QR.' }
}, { immediate: true })
onScopeDispose(() => { version++ })
async function copy() {
  try { await navigator.clipboard.writeText(url.value); feedback.value = 'Đã sao chép đường dẫn truy xuất.' }
  catch { feedback.value = 'Hãy chọn và sao chép đường dẫn hiển thị bên dưới.' }
}
async function open(which: Action) {
  action.value = which; keep.value = which === 'REOPEN' && canKeep.value
  policy.value = { mode: which === 'EXTEND' ? '7' : 'UNLIMITED' }
  actionError.value = ''
  await nextTick()
  dialog.value?.showModal()
}
function close() { if (!saving.value) dialog.value?.close() }
async function save() {
  if (!qr.value || saving.value) return
  const current = code.value
  saving.value = true; actionError.value = ''
  try {
    const result = await api.post<Detail>(`/distributor/qr/${current}/publication`, {
      action: action.value, version: qr.value.publication_version, transportId: qr.value.transport_id,
      ...(action.value === 'CLOSE' || keep.value ? {} : { policy: policy.value }),
    })
    if (current === code.value) { data.value = result; dialog.value?.close(); feedback.value = 'Đã cập nhật thời hạn và trạng thái công khai.' }
  } catch (cause) {
    if (current !== code.value) return
    actionError.value = errorMessage(cause)
    if (cause instanceof ApiError && cause.status === 409) await load()
  } finally { saving.value = false }
}
</script>

<template>
  <main class="dist">
    <RouterLink class="dist-link" :to="{ name: 'distributor-qr' }">← Danh sách mã QR</RouterLink>
    <PageHeader title="Chi tiết mã QR" :description="qr ? qr.lot_code + ' · ' + qr.transport_code : undefined">
      <template #actions><span v-if="qr" class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span></template>
    </PageHeader>
    <p v-if="error" class="dist-error" role="alert">{{ error }} <va-button preset="secondary" @click="load">Thử lại</va-button></p>
    <LoadingState v-else-if="loading && !qr" />
    <div v-if="qr" class="dist-stack">
      <p v-if="feedback" class="dist-card dist-pad" role="status">{{ feedback }}</p>
      <div class="qr-grid">
        <section class="dist-card dist-pad dist-stack qr-image">
          <h2>Truy xuất công khai</h2>
          <img v-if="image" :src="image" width="210" height="210" alt="Mã QR truy xuất của chuyến" />
          <a class="dist-link url" :href="url" target="_blank" rel="noopener noreferrer">{{ url }}</a>
          <div class="dist-row">
            <va-button preset="secondary" icon="content_copy" @click="copy">Sao chép đường dẫn</va-button>
            <a v-if="image" class="dist-link" :href="image" :download="'qr-' + qr.trace_code + '.svg'">Tải QR SVG</a>
          </div>
        </section>
        <section class="dist-card dist-pad dist-stack">
          <h2>Thời hạn và thông tin nhãn</h2>
          <dl class="qr-facts">
            <div><dt>Mã QR</dt><dd><CopyCode :code="qr.trace_code" /></dd></div>
            <div><dt>Phát hành</dt><dd>{{ date(qr.created_at, true) }}</dd></div>
            <div><dt>Hạn công khai (giờ Việt Nam)</dt><dd>{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}</dd></div>
            <div><dt>Nguồn nuôi</dt><dd>{{ qr.origin || '—' }}</dd></div>
            <div><dt>Sản phẩm</dt><dd>{{ SPECIES_LABELS[qr.species] || '—' }}</dd></div>
            <div v-if="qr.packaging"><dt>Khối lượng đóng gói</dt><dd>{{ kg.format(qr.packaging.quantity) }} kg · {{ qr.packaging.specification }}</dd></div>
          </dl>
          <p v-if="qr.revocation_reason" class="dist-muted">{{ qr.revocation_reason }}</p>
          <div class="dist-row">
            <template v-if="qr.status === 'ACTIVE'">
              <va-button v-if="qr.public_expires_at" icon="update" @click="open('EXTEND')">Gia hạn</va-button>
              <va-button preset="secondary" icon="schedule" @click="open('SET')">Thiết lập thời hạn</va-button>
              <va-button v-if="['CLOSED','EXPIRED'].includes(qr.display_status)" preset="secondary" icon="lock_open" @click="open('REOPEN')">Mở lại</va-button>
              <va-button v-if="qr.display_status !== 'CLOSED'" preset="secondary" color="danger" icon="lock" @click="open('CLOSE')">Đóng QR</va-button>
            </template>
            <RouterLink v-if="qr.packaging" class="dist-link" :to="{ name: 'distributor-labels', query: { qr: qr.trace_code } }">In nhãn sản phẩm →</RouterLink>
            <RouterLink class="dist-link" :to="{ name: 'receipt-detail', params: { transportId: qr.transport_id } }">Xem chuyến</RouterLink>
          </div>
        </section>
      </div>
      <section class="dist-card dist-pad dist-stack">
        <h2>Lịch sử công khai</h2>
        <EmptyState v-if="!data?.history.length" title="Chưa có thay đổi được ghi nhận" />
        <div v-else class="dist-table-wrap"><table class="dist-table dist-responsive">
          <thead><tr><th scope="col">Thời gian</th><th scope="col">Thao tác</th><th scope="col">Người thực hiện</th><th scope="col">Thời hạn trước và sau</th></tr></thead>
          <tbody><tr v-for="record in data.history" :key="record.id">
            <td data-label="Thời gian">{{ date(record.created_at, true) }}</td>
            <td data-label="Thao tác">{{ actionLabels[record.new_data.operation as keyof typeof actionLabels] || record.new_data.operation }}</td>
            <td data-label="Người thực hiện">{{ record.actor || '—' }}</td>
            <td data-label="Thời hạn"><span>{{ record.old_data ? (record.old_data.expiresAt ? date(record.old_data.expiresAt, true) : 'Không giới hạn') + ' → ' : '' }}{{ record.new_data.expiresAt ? date(record.new_data.expiresAt, true) : 'Không giới hạn' }}</span></td>
          </tr></tbody>
        </table></div>
      </section>
    </div>
    <dialog ref="dialog" class="dist-card publication-dialog" aria-labelledby="publication-title" @cancel.prevent="close" @click="dismissOnBackdrop($event, close)">
      <form class="dist-pad dist-stack" @submit.prevent="save">
        <h2 id="publication-title">{{ actionLabels[action] }}</h2>
        <p v-if="action === 'CLOSE'">Hồ sơ sẽ ngừng công khai ngay. Có thể mở lại bằng cùng đường dẫn.</p>
        <template v-else>
          <p v-if="action === 'EXTEND'">Số ngày cộng từ hạn hiện tại nếu hạn còn hiệu lực. Nếu đã hết hạn, tính từ lúc gia hạn.</p>
          <label v-if="action === 'REOPEN' && canKeep"><input v-model="keep" type="checkbox" /> Giữ thời hạn hiện tại</label>
          <PublicationFields v-if="!keep" v-model="policy" :anchor="action === 'EXTEND' ? qr?.public_expires_at : undefined" />
        </template>
        <p v-if="actionError" role="alert" class="dist-error">{{ actionError }}</p>
        <div class="dist-row"><va-button type="submit" :loading="saving">{{ action === 'CLOSE' ? 'Xác nhận đóng' : 'Lưu thay đổi' }}</va-button><va-button type="button" preset="secondary" :disabled="saving" @click="close">Hủy</va-button></div>
      </form>
    </dialog>
  </main>
</template>

<style scoped>
.qr-grid { display: grid; grid-template-columns: minmax(275px,.85fr) minmax(0,1.4fr); gap: 18px; }
.qr-image { justify-items: start; align-content: start; }
.qr-image img { border: 1px solid var(--app-line); border-radius: 10px; max-width: 100%; height: auto; image-rendering: pixelated; }
.url { overflow-wrap: anywhere; word-break: break-word; }
.qr-facts { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,170px),1fr)); gap: 13px; margin: 0; }
.qr-facts div { background: var(--app-canvas); border-radius: 8px; padding: 10px; overflow-wrap: anywhere; }
dt { color: var(--app-muted); font-size: .82rem; }
dd { margin: 4px 0 0; font-weight: 650; }
.publication-dialog { padding: 0; width: min(480px, calc(100% - 26px)); color: var(--app-ink); }
.publication-dialog::backdrop { background: rgb(10 33 40 / 56%); }
@media(max-width: 780px) { .qr-grid { grid-template-columns: 1fr; } }
</style>
