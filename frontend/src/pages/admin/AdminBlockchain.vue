<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { api } from '../../api/client'
import CopyCode from '../distributor/CopyCode.vue'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import IntegrityRefreshAction from '../../components/IntegrityRefreshAction.vue'
import type { IntegrityDiagnostic } from '../../types/integrity'
import AdminPage from './AdminPage.vue'
import AdminResults from './AdminResults.vue'
import AdminBadge from './AdminBadge.vue'
import AdminMetric from './AdminMetric.vue'
import { date, errorText, label, number, useAdminData, useAdminQuery, type Page } from './admin-data'
interface Evidence {
  event_id: string; event_type: string; batch_id: string; batch_code: string; status: string; created_at: string
  transaction_hash: string | null; data_hash: string | null; contract_address: string | null; chain_id: string | null
  block_number: number | null; attempt_count: number | null; recorded_at: string | null
}
const { value, update, url } = useAdminQuery()
const { data, busy, error, load } = useAdminData<Page<Evidence>>(() => url('/blockchain', ['search', 'status', 'page']))
const summary = useAdminData<{ metrics: { blockchain: Record<string, number> } }>('/overview')
const cards = computed(() => {
  const counts = summary.data.value?.metrics.blockchain
  if (!counts) return []
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  return [
    { key: '', title: 'Tổng bằng chứng', icon: 'verified', count: total, tone: 'neutral' },
    { key: 'SUCCESS', title: 'Đã ghi nhận', icon: 'task_alt', count: counts.SUCCESS ?? 0, tone: 'good' },
    { key: 'PENDING', title: 'Đang chờ', icon: 'schedule', count: counts.PENDING ?? 0, tone: 'wait' },
    { key: 'FAILED', title: 'Ghi nhận thất bại', icon: 'error_outline', count: counts.FAILED ?? 0, tone: 'bad' },
  ]
})
const search = ref('')
const status = ref('')
watch(() => [value('search'), value('status')], ([s, t]) => { search.value = s ?? ''; status.value = t ?? '' }, { immediate: true })
const checks = reactive(new Map<string, { result?: IntegrityDiagnostic; busy?: boolean; error?: string }>())
async function verify(event: Evidence) {
  const previous = checks.get(event.event_id)
  if (previous?.busy) return
  checks.set(event.event_id, { busy: true, result: previous?.result })
  const request = checks.get(event.event_id)
  try {
    const result = await api.get<{ verification: IntegrityDiagnostic }>(`/admin/blockchain/${encodeURIComponent(event.event_id)}/verification`)
    if (checks.get(event.event_id) === request) checks.set(event.event_id, { result: result.verification })
  } catch (cause) {
    if (checks.get(event.event_id) === request) checks.set(event.event_id, { result: previous?.result, error: errorText(cause) })
  }
}
const hashLabels = { recomputed: 'Hash tính lại', source: 'Hash nghiệp vụ đã lưu', record: 'Hash bản ghi', onChain: 'Hash trên contract' }
function diagnostics(id: string) {
  const result = checks.get(id)?.result
  return result ? [result, result.originalIntegrity, result.currentIntegrity].filter(
    (check): check is IntegrityDiagnostic => Boolean(check && 'hashes' in check),
  ) : []
}
function refresh() {
  checks.clear()
  void load()
  void summary.load()
}
</script>
<template>
  <AdminPage title="Giám sát Blockchain" description="Theo dõi tiến độ ghi nhận và đối soát hash của từng bằng chứng.">
    <section v-if="cards.length" class="admin-kpis" aria-label="Trạng thái bằng chứng">
      <AdminMetric v-for="card in cards" :key="card.title" :label="card.title" :icon="card.icon" :value="number(card.count)"
        :tone="card.tone" :to="{ name: 'admin-blockchain', query: card.key ? { status: card.key } : {} }" />
    </section>
    <AdminResults v-else-if="summary.busy.value || summary.error.value" :busy="summary.busy.value" :error="summary.error.value" @retry="summary.load" />
    <form class="admin-filters" aria-label="Lọc bằng chứng Blockchain" @submit.prevent="update({ search, status })">
      <label class="admin-search">Tìm bằng chứng<input v-model.trim="search" maxlength="100" placeholder="Mã sự kiện, mã giao dịch hoặc mã vụ" /></label>
      <label>Ghi nhận<select v-model="status"><option value="">Tất cả</option>
        <option v-for="state in ['PENDING', 'FAILED', 'SUCCESS']" :key="state" :value="state">{{ label(state) }}</option></select></label>
      <button class="admin-primary"><span class="material-icons" aria-hidden="true">filter_list</span>Lọc</button>
      <button type="button" @click="refresh"><span class="material-icons" aria-hidden="true">refresh</span>Làm mới</button>
    </form>
    <AdminResults :busy="busy" :error="error" :count="data?.count" :page="Number(value('page') || 1)" @retry="load" @page="update({ page: String($event) })">
      <div v-if="data" class="admin-table-wrap" role="region" aria-label="Bảng bằng chứng Blockchain" tabindex="0">
        <table class="admin-table admin-card-table admin-evidence" role="table" aria-label="Danh sách bằng chứng Blockchain">
        <thead><tr><th>Bằng chứng</th><th>Giao dịch và hash</th><th>Ghi nhận</th><th>Xác thực</th></tr></thead>
        <tbody><tr v-for="event in data.items" :key="event.event_id">
          <td class="admin-cell-main"><strong>{{ label(event.event_type) }}</strong><small class="admin-code">{{ event.event_id }}</small>
            <small><RouterLink :to="{ name: 'admin-farming', params: { level: 'batches', id: event.batch_id } }">{{ event.batch_code }}</RouterLink></small></td>
          <td class="admin-hashes" data-label="Giao dịch và hash">
            <CopyCode v-if="event.transaction_hash" :code="event.transaction_hash" />
            <details v-if="event.transaction_hash || event.data_hash"><summary>Hash dữ liệu và thông tin chain</summary>
            <dl class="admin-details">
              <div><dt>Hash lưu trong hệ thống</dt><dd><CopyCode v-if="event.data_hash" :code="event.data_hash" /><span v-else>—</span></dd></div>
              <div><dt>Contract</dt><dd><CopyCode v-if="event.contract_address" :code="event.contract_address" /><span v-else>—</span></dd></div>
              <div><dt>Chain ID / Khối</dt><dd>{{ event.chain_id || '—' }} / {{ event.block_number ?? '—' }}</dd></div>
            </dl>
          </details><span v-else>Chưa có mã giao dịch</span></td>
          <td data-label="Ghi nhận"><AdminBadge :status="event.status" />
            <small>{{ date(event.recorded_at || event.created_at, true) }}<template v-if="event.attempt_count != null"> · {{ event.attempt_count }} lần xử lý</template></small></td>
          <td data-label="Xác thực">
            <div aria-live="polite">
              <template v-if="checks.get(event.event_id)?.result">
                <div v-for="result in diagnostics(event.event_id)" :key="result.scope.kind" class="verification-result">
                  <BlockchainIntegrity :check="result" show-scope compact>
                    <template v-if="Object.values(result.hashes).some(Boolean)" #evidence>
                      <div v-for="(title, key) in hashLabels" :key="key">
                        <small v-if="result.hashes[key]">{{ title }}</small>
                        <CopyCode v-if="result.hashes[key]" :code="result.hashes[key]" />
                      </div>
                    </template>
                  </BlockchainIntegrity>
                  <BlockchainIntegrity v-if="result.scope.kind === 'RECORD_ONLY'"
                    :comparison="result.recordComparison" label="Bản ghi và contract" compact />
                </div>
                <BlockchainIntegrity v-if="checks.get(event.event_id)?.result?.chainIntegrity"
                  :check="checks.get(event.event_id)?.result?.chainIntegrity" show-scope />
                <BlockchainIntegrity v-if="checks.get(event.event_id)?.result?.currentIntegrity && diagnostics(event.event_id).length === 1"
                  :check="checks.get(event.event_id)?.result?.currentIntegrity" show-scope />
                <BlockchainIntegrity v-if="checks.get(event.event_id)?.result?.receiptIntegrity"
                  :check="checks.get(event.event_id)?.result?.receiptIntegrity" show-scope />
              </template>
              <BlockchainIntegrity v-else-if="!checks.get(event.event_id)?.busy && !checks.get(event.event_id)?.error" compact />
              <p v-if="checks.get(event.event_id)?.error" class="admin-error">{{ checks.get(event.event_id)?.error }}</p>
            </div>
            <IntegrityRefreshAction class="verify-button" :checked="Boolean(checks.get(event.event_id)?.result)"
              :loading="checks.get(event.event_id)?.busy" @refresh="verify(event)" />
          </td>
        </tr></tbody>
      </table></div>
    </AdminResults>
  </AdminPage>
</template>
<style scoped>
.admin-evidence .admin-hashes { width: 25%; }
.admin-hashes > details + details { margin-top: 6px; }
.admin-hashes > details > summary { cursor: pointer; }
.admin-hashes .admin-details { padding-block: 8px; gap: 8px; grid-template-columns: 1fr; }
.admin-evidence :deep(.code div) { max-width: min(100%, 260px); overflow-wrap: anywhere; }
.verification-result + .verification-result { margin-top: 8px; }
.verify-button { margin-top: 6px; }
@media (max-width:600px) {
  .admin-evidence .admin-hashes { width: auto; grid-column: 1 / -1; }
}
</style>
