<script setup lang="ts">
import { formatVietnamDate as dateOnly } from '../../utils/vietnam-date'
import { onBeforeUnmount, ref, watch } from 'vue'
import { VaCard, VaCardContent } from 'vuestic-ui'
import { SPECIES_LABELS, STATUS_LABELS, type BatchVersion } from '../../types'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
import IntegrityRefreshAction from '../../components/IntegrityRefreshAction.vue'
import { notify } from '../../components/feedback'
import CopyCode from '../distributor/CopyCode.vue'

const props = defineProps<{ versions: BatchVersion[]; loading?: boolean; verify: () => Promise<BatchVersion[]> }>()
const checked = ref<BatchVersion[] | null>(null)
const checking = ref(false)
let request = 0
function reset() { ++request; checked.value = null; checking.value = false }
watch(() => props.versions, reset)
onBeforeUnmount(reset)
async function verifyVersions() {
  if (props.loading || checking.value) return
  const current = ++request
  checking.value = true
  try {
    const items = await props.verify()
    if (current === request) checked.value = items
  } catch {
    if (current === request) notify('error', 'Không thể xác thực lịch sử vụ nuôi. Vui lòng thử lại.')
  } finally {
    if (current === request) checking.value = false
  }
}
</script>

<template>
        <div class="version-list" :aria-busy="checking">
          <header v-if="versions.length" class="version-heading">
            <h3>Đối soát Blockchain</h3>
            <IntegrityRefreshAction :checked="Boolean(checked)" :loading="checking" :disabled="loading" @refresh="verifyVersions" />
          </header>
          <va-card v-for="version in checked ?? versions" :key="version.id" class="version-card">
            <va-card-content>
              <div class="version-heading">
                <strong>Phiên bản {{ version.version_number }}</strong>
                <time :datetime="version.created_at">{{ dateOnly(version.created_at) }}</time>
                <BlockchainIntegrity :check="version.integrity" :recording-status="version.blockchain?.status"
                  show-scope show-recording compact>
                  <template v-if="version.blockchain?.transaction_hash" #evidence>
                    <span>Mã giao dịch</span><CopyCode :code="version.blockchain.transaction_hash" />
                  </template>
                </BlockchainIntegrity>
              </div>
              <p>{{ version.correction_reason || 'Dữ liệu được lưu trước lần đính chính đầu tiên' }}</p>
              <dl v-if="version.snapshot" class="version-details">
                <div><dt>Mã vụ / loài</dt><dd>{{ version.snapshot.batch_code }} / {{ SPECIES_LABELS[version.snapshot.species] }}</dd></div>
                <div><dt>Nguồn giống</dt><dd>{{ version.snapshot.seed_source || '—' }}</dd></div>
                <div><dt>Số lượng giống</dt><dd>{{ version.snapshot.seed_quantity?.toLocaleString('vi-VN') ?? '—' }}</dd></div>
                <div><dt>{{ version.snapshot.status === 'PREPARING' ? 'Ngày dự kiến thả giống' : 'Ngày thả giống' }} / dự kiến thu</dt><dd>{{ dateOnly(version.snapshot.stocking_date) }} / {{ dateOnly(version.snapshot.expected_harvest_date) || '—' }}</dd></div>
                <div><dt>Ngày thu / sản lượng (kg)</dt><dd>{{ dateOnly(version.snapshot.actual_harvest_date) || '—' }} / {{ version.snapshot.yield_quantity ?? '—' }}</dd></div>
                <div><dt>Trạng thái</dt><dd>{{ STATUS_LABELS[version.snapshot.status] }}</dd></div>
                <div><dt>Ghi chú</dt><dd>{{ version.snapshot.note || '—' }}</dd></div>
              </dl>
            </va-card-content>
          </va-card>
          <p v-if="!loading && !versions.length" class="text-secondary">Chưa có dữ liệu lịch sử.</p>
        </div>
</template>

<style scoped>
.version-list {
  display: grid;
  gap: 1rem;
}

.version-card {
  border: 1px solid var(--app-line);
}

.version-heading,
.version-details div {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
}

.version-details div {
  padding: 0.6rem 0;
  border-top: 1px solid #f1f5f9;
}

.version-details dd {
  max-width: 65%;
  margin: 0;
  font-weight: 600;
  text-align: right;
  overflow-wrap: anywhere;
}


.version-heading { flex-wrap: wrap; align-items: baseline; gap: .25rem .75rem; }
.version-heading h3 { margin: 0; font-size: 1rem; }
</style>
