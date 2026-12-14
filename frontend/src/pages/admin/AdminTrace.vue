<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { LotReportResponse } from '../../types/lots'
import LotPackagingDetails from '../../components/LotPackagingDetails.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import EmptyState from '../../components/EmptyState.vue'
import CopyCode from '../distributor/CopyCode.vue'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminBadge from './AdminBadge.vue'
import { date, label, number, qrLabel, useAdminData, useAdminQuery } from './admin-data'
interface Qr { code: string; status: string; expiresAt: string | null }
interface Dossier extends LotReportResponse { lotId: string; selectedQr: Qr | null; codes: Qr[] }
const route = useRoute()
const router = useRouter()
const { value, url } = useAdminQuery()
const input = ref(value('code'))
const validation = ref('')
watch(() => value('code'), code => { input.value = code })
const id = computed(() => String(route.params.id ?? ''))
const { data, busy, error, load } = useAdminData<Dossier>(() =>
  id.value ? `/lots/${encodeURIComponent(id.value)}` : value('code') ? url('/trace', ['code']) : null)
const lot = computed(() => data.value?.trace)
const logFields: Record<string, string> = { feedType: 'Thức ăn', feedAmount: 'Lượng thức ăn', medicineName: 'Thuốc', dose: 'Liều lượng', temperature: 'Nhiệt độ', salinity: 'Độ mặn', ph: 'pH', dissolvedOxygen: 'Oxy hòa tan', mortalityCount: 'Số con chết' }
function search() {
  let code = input.value.trim()
  validation.value = ''
  if (/^https?:\/\//i.test(code)) {
    try { code = new URL(code).pathname.match(/\/trace\/([^/]+)(?:\/report)?\/?$/)?.[1] ?? '' }
    catch { code = '' }
  }
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(code)) { validation.value = 'Nhập mã lô, mã QR hoặc liên kết truy xuất hợp lệ.'; return }
  if (!id.value && code === value('code')) { void load(); return }
  void router.push({ name: 'admin-trace', params: { id: '' }, query: { code } })
}
</script>
<template>
  <AdminPage title="Truy xuất nguồn gốc" description="Theo dõi hồ sơ lô từ ao nuôi đến khi phát hành mã QR.">
    <form class="admin-filters" aria-label="Tra cứu hồ sơ lô" @submit.prevent="search">
      <label class="admin-search">Mã truy xuất<input v-model="input" required maxlength="500" placeholder="Nhập mã lô, mã QR hoặc liên kết truy xuất" /></label>
      <button class="admin-primary"><span class="material-icons" aria-hidden="true">qr_code_scanner</span>Tra cứu</button>
    </form>
    <p v-if="validation" class="admin-error" role="alert">{{ validation }}</p>
    <AdminResults v-if="busy || error" :busy="busy" :error="error" @retry="load" />
    <EmptyState v-else-if="!data" icon="qr_code_2" title="Tra cứu hồ sơ lô" description="Nhập mã lô hoặc dán liên kết in trên nhãn sản phẩm." />
    <template v-if="data && lot">
      <section class="admin-panel admin-entity-banner">
        <span class="admin-row-icon material-icons" aria-hidden="true">inventory_2</span>
        <div class="admin-entity-summary">
          <div class="admin-actions"><h2 class="admin-code">{{ lot.lotCode }}</h2>
            <AdminBadge v-if="data.selectedQr" :status="data.selectedQr.status" :text="qrLabel(data.selectedQr.status)" />
          </div>
          <dl class="admin-details">
            <div><dt>Loài nuôi</dt><dd>{{ label(lot.species) }}</dd></div>
            <div><dt>Khối lượng thu hoạch</dt><dd>{{ number(lot.quantity) }} kg</dd></div>
            <div><dt>Cơ sở</dt><dd>{{ lot.farm.name }}</dd></div>
            <div><dt>Ao nuôi</dt><dd>{{ lot.pond.name }} · {{ lot.pond.code }}</dd></div>
            <div><dt>Ngày thu hoạch</dt><dd>{{ date(lot.harvestDate) }}</dd></div>
          </dl>
        </div>
      </section>
      <section class="admin-panel" aria-labelledby="admin-trace-timeline">
        <h2 id="admin-trace-timeline">Hành trình nguồn gốc</h2>
        <ol class="trace-timeline">
          <li class="trace-stage">
            <span class="material-icons stage-marker" aria-hidden="true">water</span>
            <div class="stage-body">
              <header><h3>Vụ nuôi</h3><time>{{ date(lot.batch.stockingDate) }}</time></header>
              <p class="admin-muted">{{ lot.batch.code }} · Nguồn giống: {{ lot.batch.seedSource || '—' }}</p>
              <BlockchainIntegrity v-if="lot.originIntegrity" :check="lot.originIntegrity" show-scope />
              <BlockchainIntegrity v-if="lot.batchIntegrity" :check="lot.batchIntegrity" label="Phiên bản vụ nuôi lúc thu hoạch" show-recording />
              <details class="trace-expand" :open="lot.logs.length > 0">
                <summary>Nhật ký nuôi đã xác nhận <span>{{ number(lot.logs.length) }}</span></summary>
                <ul v-if="lot.logs.length" class="admin-console-list">
                  <li v-for="(log, index) in lot.logs" :key="index">
                    <div><strong>{{ label(log.type) }}</strong>
                      <p v-for="(entry, key) in log.details" :key="key" class="admin-muted">{{ logFields[key] || key }}: {{ entry }}</p>
                      <details v-if="log.history && log.history.versions.length > 1" class="trace-expand">
                        <summary>Lịch sử nhật ký</summary>
                        <div v-for="version in log.history.versions" :key="version.number" class="admin-muted">
                          Bản {{ version.number }} · {{ date(version.logDate, true) }}<template v-if="version.summary"> · {{ version.summary }}</template>
                          <BlockchainIntegrity :check="version.integrity" :status="version.verificationStatus"
                            :recording-status="version.blockchainStatus" show-recording compact />
                        </div>
                      </details>
                    </div>
                    <div class="trace-event-time"><time>{{ date(log.date, true) }}</time></div>
                    <BlockchainIntegrity v-if="log.integrity || log.blockchainStatus" :check="log.integrity"
                      :status="log.verificationStatus" :recording-status="log.blockchainStatus" show-scope show-recording compact />
                    <BlockchainIntegrity v-if="log.currentIntegrity" :check="log.currentIntegrity" show-scope compact />
                  </li>
                </ul>
                <p v-else class="admin-muted">Chưa có nhật ký đã xác nhận trước ngày thu hoạch.</p>
              </details>
              <details v-if="data.history.length" class="trace-expand"><summary>Lịch sử vụ nuôi</summary>
                <ul class="admin-console-list"><li v-for="version in data.history" :key="version.version_number">
                  <span>Bản {{ version.version_number }} · {{ version.correction_reason || 'Khởi tạo vụ nuôi' }}</span><time>{{ date(version.created_at, true) }}</time>
                  <BlockchainIntegrity v-if="version.integrity" :check="version.integrity" show-scope show-recording />
                </li></ul>
              </details>
            </div>
          </li>
          <li class="trace-stage">
            <span class="material-icons stage-marker" aria-hidden="true">scale</span>
            <div class="stage-body">
              <header><h3>Thu hoạch</h3><time>{{ date(lot.harvestDate) }}</time></header>
              <p class="admin-muted">Đã ghi nhận {{ number(lot.quantity) }} kg.</p>
              <div class="trace-proof">
                <BlockchainIntegrity :check="lot.harvestIntegrity" :status="lot.proof.status"
                  :recording-status="lot.proof.recordedStatus" label="Bằng chứng thu hoạch" show-recording>
                  <template v-if="lot.proof.transactionHash || (!lot.harvestIntegrity && lot.proof.checkedAt)" #evidence>
                    <small v-if="!lot.harvestIntegrity && lot.proof.checkedAt">Kiểm tra lúc {{ date(lot.proof.checkedAt, true) }}</small>
                    <div v-if="lot.proof.transactionHash" class="trace-proof-code"><span>Giao dịch</span><CopyCode :code="lot.proof.transactionHash" /></div>
                  </template>
                </BlockchainIntegrity>
                <BlockchainIntegrity v-if="lot.harvestCurrentIntegrity" :check="lot.harvestCurrentIntegrity" show-scope />
              </div>
            </div>
          </li>
          <li class="trace-stage">
            <span class="material-icons stage-marker" aria-hidden="true">local_shipping</span>
            <div class="stage-body">
              <header><h3>Vận chuyển và nhận hàng</h3><span class="admin-muted">{{ number(lot.transports.length) }} chuyến</span></header>
              <p v-if="!lot.transports.length" class="admin-muted">Chưa có chuyến vận chuyển.</p>
              <details v-for="trip in lot.transports" :key="trip.code" class="trace-expand" open>
                <summary class="admin-code">{{ trip.code }} <AdminBadge :status="trip.status" /></summary>
                <p class="admin-muted">{{ trip.recipientName || 'Chưa gán nhà phân phối' }} · Gửi {{ number(trip.quantity) }} kg
                  <template v-if="trip.receivedQuantity != null"> · Thực nhận {{ number(trip.receivedQuantity) }} kg · {{ label(trip.receiptOutcome) }}</template>
                </p>
                <BlockchainIntegrity v-if="trip.chainIntegrity" :check="trip.chainIntegrity" show-scope />
                <BlockchainIntegrity v-if="trip.currentIntegrity" :check="trip.currentIntegrity" show-scope />
                <BlockchainIntegrity v-if="trip.receiptIntegrity" :check="trip.receiptIntegrity" show-scope />
                <BlockchainIntegrity v-if="trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'"
                  :check="trip.receiptConfirmationIntegrity" show-scope />
                <ul class="admin-console-list"><li v-for="(event, index) in trip.events" :key="index">
                  <div>{{ label(event.type) }}<small v-if="event.temperature != null" class="admin-muted"> · {{ number(event.temperature) }} °C</small></div>
                  <div class="trace-event-time">
                    <time>{{ date(event.date, true) }}</time>
                    <BlockchainIntegrity v-if="event.integrity || event.blockchainStatus" :check="event.integrity"
                      :recording-status="event.blockchainStatus" show-recording compact />
                  </div>
                </li></ul>
              </details>
            </div>
          </li>
          <li class="trace-stage">
            <span class="material-icons stage-marker" aria-hidden="true">fact_check</span>
            <div class="stage-body"><header><h3>Đóng gói và kiểm định</h3></header>
              <LotPackagingDetails :items="lot.packaging ?? []" />
            </div>
          </li>
          <li class="trace-stage">
            <span class="material-icons stage-marker" aria-hidden="true">qr_code_2</span>
            <div class="stage-body"><header><h3>Phát hành mã QR</h3></header>
              <ul v-if="data.codes.length" class="admin-console-list"><li v-for="qr in data.codes" :key="qr.code">
                <div class="admin-code"><RouterLink :to="{ name: 'admin-trace', params: { id: '' }, query: { code: qr.code } }">{{ qr.code }}</RouterLink>
                  <p v-if="qr.expiresAt" class="admin-muted">Hạn công khai {{ date(qr.expiresAt, true) }}</p></div>
                <AdminBadge :status="qr.status" :text="qrLabel(qr.status)" />
              </li></ul><p v-else class="admin-muted">Lô chưa phát hành mã QR.</p>
            </div>
          </li>
        </ol>
      </section>
    </template>
  </AdminPage>
</template>

<style scoped>
.trace-timeline { list-style: none; margin: 0; padding: 0; }
.trace-stage { position: relative; display: grid; grid-template-columns: 40px minmax(0,1fr); gap: 14px; padding-bottom: 19px; }
.trace-stage:last-child { padding-bottom: 0; }
.trace-stage:not(:last-child)::before { content: ''; position: absolute; width: 2px; left: 19px; top: 39px; bottom: -1px; background: var(--app-line); }
.stage-marker { z-index: 1; display: grid; place-items: center; width: 40px; height: 40px; border: 1px solid var(--app-line); border-radius: 50%; color: var(--app-primary-dark); background: var(--app-primary-soft); font-size: 20px; }
.stage-body { display: grid; gap: 8px; min-width: 0; padding: 12px 14px; border: 1px solid var(--app-line); border-radius: var(--app-control-radius); }
.stage-body header { display: flex; justify-content: space-between; align-items: baseline; gap: 6px 12px; flex-wrap: wrap; }
.trace-timeline time { color: var(--app-muted); font-size: 12px; white-space: nowrap; }
.trace-expand { min-width: 0; }
.trace-expand > summary { width: fit-content; padding-block: 7px; color: var(--app-primary-dark); font-size: 13px; font-weight: 650; cursor: pointer; }
.trace-expand > summary > span { margin-inline-start: 6px; }
.trace-expand > summary > span:not(.admin-badge) { color: var(--app-muted); }
.trace-proof { display: grid; gap: 4px; padding: 9px 12px; background: var(--app-canvas); border-radius: var(--app-control-radius); font-size: 13px; }
.trace-proof-code, .trace-event-time { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px 8px; min-width: 0; }
.trace-proof-code { justify-content: start; }
@media (max-width:600px) {
  .trace-stage { grid-template-columns: 32px minmax(0,1fr); gap: 8px; }
  .trace-stage:not(:last-child)::before { left: 15px; top: 32px; }
  .stage-marker { width: 32px; height: 32px; font-size: 17px; }
  .stage-body { padding-inline: 10px; }
  .stage-body .admin-console-list li { grid-template-columns: 1fr; }
  .trace-event-time { justify-content: flex-start; }
}
</style>
