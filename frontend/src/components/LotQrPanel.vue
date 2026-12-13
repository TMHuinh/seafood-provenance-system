<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import QRCode from 'qrcode'
import { VaAlert, VaButton, VaTextarea } from 'vuestic-ui'
import { api } from '../api/client'
import { notify } from './feedback'
import type { LotQr, LotQrResponse } from '../types/trace'
import PublicationFields from '../pages/distributor/PublicationFields.vue'

const props = defineProps<{ apiPath: string; lotCode: string; publication?: boolean }>()
const emit = defineEmits<{ issued: [] }>()
const policy = ref<{ mode: string; vietnamTime?: string }>({ mode: 'UNLIMITED' })
const qr = ref<LotQr | null>(null)
const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const error = ref('')
const imageError = ref('')
const reason = ref('')
const imageUrl = ref('')
const canIssue = ref(false)
const canRevoke = ref(false)
const canReissue = ref<boolean>()
let requestVersion = 0
let imageVersion = 0
const path = computed(() => props.apiPath)
const publicUrl = computed(() => qr.value?.publicUrl ?? '')
const localHost = computed(() => publicUrl.value &&
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(publicUrl.value).hostname))

function clearImage() {
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = ''
}
async function generateImage() {
  const version = ++imageVersion
  clearImage()
  imageError.value = ''
  if (!publicUrl.value || qr.value?.status !== 'ACTIVE') return
  try {
    const svg = await QRCode.toString(publicUrl.value, {
      type: 'svg',
      margin: 4,
      errorCorrectionLevel: 'M',
      width: 320,
    })
    if (version === imageVersion)
      imageUrl.value = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  } catch {
    if (version === imageVersion) {
      imageError.value = 'Không tạo được ảnh QR. Vui lòng thử lại.'
      if (props.publication) notify('error', imageError.value)
    }
  }
}
watch([publicUrl, () => qr.value?.status], generateImage)
async function load() {
  const version = ++requestVersion
  loading.value = true
  loaded.value = false
  error.value = ''
  qr.value = null
  reason.value = ''
  canIssue.value = false
  canRevoke.value = false
  canReissue.value = undefined
  try {
    const result = await api.get<LotQrResponse>(path.value)
    if (version === requestVersion) {
      applyResult(result)
      loaded.value = true
    }
  } catch (e) {
    if (version === requestVersion) {
      error.value = e instanceof Error ? e.message : 'Không tải được QR.'
      if (props.publication) notify('error', error.value)
    }
  } finally {
    if (version === requestVersion) loading.value = false
  }
}
async function update(action: 'issue' | 'revoke' | 'reissue' = 'issue') {
  const allowed = { issue: canIssue.value, revoke: canRevoke.value, reissue: canReissue.value }
  const traceCode = qr.value?.trace_code
  const note = reason.value.trim()
  if (
    saving.value ||
    !loaded.value ||
    !allowed[action] ||
    (action !== 'issue' && !traceCode) ||
    (action === 'revoke' && (note.length < 3 || note.length > 500))
  )
    return
  saving.value = true
  error.value = ''
  const version = requestVersion
  // Legacy QR endpoints omit canReissue and accept just the revocation reason.
  const body = action === 'reissue' ? { traceCode }
    : action === 'revoke'
      ? { reason: note, ...(canReissue.value !== undefined ? { traceCode } : {}) }
      : props.publication ? { policy: policy.value } : undefined
  try {
    const result = await api.post<LotQrResponse>(
      action === 'issue' ? path.value : `${path.value}/${action}`,
      body,
    )
    if (version === requestVersion) {
      applyResult(result)
      reason.value = ''
      notify('success', action === 'revoke' ? 'Đã thu hồi mã QR.' : action === 'reissue' ? 'Đã phát hành mã QR mới.' : 'Đã phát hành mã QR.')
      if (action === 'issue') emit('issued')
    }
  } catch (e) {
    if (version === requestVersion)
      notify('error', e instanceof Error ? e.message : 'Không cập nhật được QR.')
  } finally {
    saving.value = false
  }
}
function applyResult(result: LotQrResponse) {
  qr.value = result.qr
  canIssue.value = result.canIssue === true
  canRevoke.value = result.canRevoke === true
  canReissue.value = result.canReissue
}
watch(path, load, { immediate: true })
onBeforeUnmount(() => {
  requestVersion++
  imageVersion++
  clearImage()
})
</script>

<template>
  <section class="qr-panel" aria-label="QR công khai của lô" :aria-busy="loading || saving">
    <h4>QR truy xuất công khai</h4>
    <p v-if="publication">Tất cả nhãn của chuyến dùng chung QR truy xuất.</p>
    <p v-else>
      Một QR dùng chung cho các sản phẩm thuộc lô thu hoạch. QR giúp tra cứu nguồn gốc, không phải
      chứng nhận chất lượng hoặc mã chống sao chép.
    </p>
    <p v-if="loading" role="status">Đang tải trạng thái QR…</p>
    <va-alert v-if="error && !publication" color="danger" role="alert">{{ error }}</va-alert>
    <va-button v-if="!loading && !loaded" size="small" @click="load">Thử lại</va-button>
    <va-button v-else-if="error && !saving && !loading" size="small" preset="secondary" @click="load">
      Tải lại trạng thái QR
    </va-button>
    <template v-if="loaded">
      <template v-if="!qr">
        <p>
          Lô chưa được công khai. Phát hành QR sẽ cho phép bất kỳ ai có đường dẫn xem hồ sơ truy
          xuất của lô.
        </p>
        <form v-if="canIssue" class="issue-form" @submit.prevent="update()"
          @invalid.capture="if (publication) { $event.preventDefault(); notify('error', 'Kiểm tra thời hạn công khai.') }">
          <PublicationFields v-if="publication" v-model="policy" />
          <va-button :type="publication ? 'submit' : 'button'" size="small" :loading="saving" :disabled="saving"
            @click="!publication && update()">Phát hành QR công khai</va-button>
        </form>
        <p v-else>
          Nhà phân phối phát hành QR sau khi xác nhận nhận hàng, đóng gói và kiểm định. Chủ cơ sở có thể xem và tải mã đã
          phát hành tại đây.
        </p>
      </template>
      <template v-else-if="qr.status === 'REVOKED'">
        <va-alert color="warning">QR đã thu hồi. Tem dùng mã này sẽ báo đã thu hồi khi quét.</va-alert>
        <p v-if="qr.revocation_reason">Lý do thu hồi: {{ qr.revocation_reason }}</p>
        <template v-if="canReissue">
          <p>Sau khi xử lý lý do thu hồi, có thể công khai lại hồ sơ bằng một đường dẫn mới.</p>
          <va-button size="small" :loading="saving" :disabled="saving" @click="update('reissue')">
            Phát hành mã mới
          </va-button>
        </template>
      </template>
      <template v-else>
        <p v-if="qr.public_closed_at">QR đã được đóng.</p>
        <p v-else-if="qr.public_expires_at && Date.parse(qr.public_expires_at) <= Date.now()">QR đã hết hạn công khai.</p>
        <p v-else>QR đang công khai. Đường dẫn giữ nguyên khi hành trình được cập nhật.</p>
        <p v-if="qr.issuer">Tổ chức phát hành: {{ qr.issuer.name }}</p>
        <p v-else>QR cũ do cơ sở nuôi phát hành.</p>
        <va-alert v-if="localHost" color="warning"
          >Đây là địa chỉ localhost, thiết bị khác không thể mở. Chỉ in QR khi backend đã được cấu hình
          với địa chỉ công khai ổn định.</va-alert
        >
        <p>Trước khi in, mở đường dẫn trên một thiết bị khác để kiểm tra hồ sơ truy xuất.</p>
        <div class="qr-preview">
          <img
            v-if="imageUrl"
            :src="imageUrl"
            :alt="`QR truy xuất lô ${lotCode}`"
            width="240"
            height="240"
          />
          <div class="qr-actions">
            <va-alert v-if="imageError && !publication" color="danger" role="alert">{{ imageError }}</va-alert>
            <va-button v-if="imageError" size="small" @click="generateImage"
              >Tạo lại ảnh QR</va-button
            >
            <a class="trace-url" :href="publicUrl" target="_blank" rel="noopener noreferrer"
              >Xem hồ sơ công khai: {{ publicUrl }}</a
            >
            <a
              v-if="imageUrl"
              class="download"
              :href="imageUrl"
              :download="`lot-${qr.trace_code}.svg`"
              >Tải QR SVG</a
            >
          </div>
        </div>
        <form v-if="canRevoke" class="revoke-form" @submit.prevent="update('revoke')">
          <p>
            Thu hồi vô hiệu hóa đường dẫn này vĩnh viễn, ảnh hưởng mọi sản phẩm và nhà phân phối
            đang dùng chung mã.
          </p>
          <p v-if="!qr.issuer_organization_id">
            Chủ cơ sở chỉ có quyền thu hồi đối với QR cũ chưa có tổ chức phát hành.
          </p>
          <va-textarea
            v-model="reason"
            label="Lý do thu hồi (3–500 ký tự)"
            :disabled="saving"
            maxlength="500"
          />
          <va-button
            type="submit"
            size="small"
            color="danger"
            :loading="saving"
            :disabled="saving || reason.trim().length < 3 || reason.trim().length > 500"
            >Thu hồi QR</va-button
          >
        </form>
      </template>
    </template>
  </section>
</template>

<style scoped>
.issue-form { display: grid; justify-items: start; gap: 12px; }
.qr-panel {
  display: grid;
  gap: 16px;
  padding: 24px;
  border: 1px solid var(--app-line);
  border-radius: var(--app-radius);
  background: var(--app-surface);
}
.qr-panel h4 {
  font-size: 16px;
  font-weight: 600;
}
.qr-panel p {
  color: var(--app-muted);
  font-size: 13px;
  line-height: 1.8;
  margin: 0;
}
.qr-preview {
  display: flex;
  gap: 24px;
  align-items: center;
  flex-wrap: wrap;
  padding-block: 8px;
}
.qr-preview img {
  width: 200px;
  max-width: 100%;
  height: auto;
  border: 1px solid var(--app-line);
  border-radius: 8px;
  background: white;
}
.qr-actions {
  display: grid;
  flex: 1 1 200px;
  gap: 16px;
  min-width: 0;
  justify-items: start;
}
.trace-url {
  color: var(--app-primary-dark);
  overflow-wrap: anywhere;
  font-size: 13px;
  text-decoration: underline;
  text-underline-offset: 4px;
}
.download {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--app-primary);
  border-radius: 8px;
  color: var(--app-primary-dark);
  font-weight: 600;
}
.download:hover {
  background: var(--app-primary-soft);
}
.revoke-form {
  display: grid;
  gap: 16px;
  margin-top: 8px;
  padding-top: 24px;
  border-top: 1px solid var(--app-line);
}
.revoke-form > :deep(.va-button) {
  justify-self: start;
}
@media (max-width: 600px) {
  .qr-panel {
    padding: 20px;
  }
}
</style>
