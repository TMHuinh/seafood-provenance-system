<script setup lang="ts">
import { formatVietnamDate as dateOnly } from '../../utils/vietnam-date'
import { onBeforeUnmount, ref, watch } from 'vue'
import { VaBadge, VaButton, VaCard, VaCardContent } from 'vuestic-ui'
import { SPECIES_LABELS, STATUS_LABELS, type BatchVersion } from '../../types'
import BlockchainIntegrity from '../../components/BlockchainIntegrity.vue'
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
const recording = { SUCCESS: 'Đã ghi Blockchain', PENDING: 'Đang chờ ghi', FAILED: 'Ghi thất bại', UNKNOWN: 'Chưa có trạng thái ghi' }
</script>

<template>
        <div class="version-list" :aria-busy="checking">
          <div v-if="versions.length">
            <va-button preset="secondary" icon="sync" :loading="checking" :disabled="loading || checking" @click="verifyVersions">
              {{ checked ? 'Kiểm tra lại Blockchain' : 'Kiểm tra Blockchain' }}
            </va-button>
          </div>
          <va-card v-for="version in checked ?? versions" :key="version.id" class="version-card">
            <va-card-content>
              <div class="version-heading">
                <strong>Phiên bản {{ version.version_number }}</strong>
                <time :datetime="version.created_at">{{ dateOnly(version.created_at) }}</time>
                <va-badge :color="version.blockchain?.status === 'SUCCESS' ? 'success' : version.blockchain?.status === 'FAILED' ? 'danger' : 'warning'"
                  :text="recording[version.integrity?.recordingStatus ?? version.blockchain?.status ?? 'UNKNOWN']" />
              </div>
              <div aria-live="polite">
                <BlockchainIntegrity :check="version.integrity" :show-scope="true" />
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
              <CopyCode v-if="version.blockchain?.transaction_hash" :code="version.blockchain.transaction_hash" />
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


.version-heading { flex-wrap: wrap; }
</style>
