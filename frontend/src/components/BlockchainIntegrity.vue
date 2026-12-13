<script setup lang="ts">
import { computed } from 'vue'
import { VaBadge } from 'vuestic-ui'
import { formatVietnamDate } from '../utils/vietnam-date'
import type { IntegrityResult } from '../types/integrity'
import type { VerificationStatus } from '../types/trace'

const props = defineProps<{
  check?: IntegrityResult | null
  comparison?: { status: VerificationStatus; reason: string | null }
  label?: string
  showScope?: boolean
  showRecording?: boolean
  compact?: boolean
}>()

const badges = {
  MATCH: ['Khớp dữ liệu', 'success'],
  MISMATCH: ['Sai lệch dữ liệu', 'danger'],
  PENDING: ['Đang chờ Blockchain', 'warning'],
  VERIFYING: ['Đang đối soát Blockchain', 'info'],
  UNAVAILABLE: ['Không thể xác thực', 'warning'],
  UNCHECKED: ['Chưa xác thực', 'secondary'],
}
const reasons: Record<string, string> = {
  RECORD_MISSING: 'Chưa có bản ghi bằng chứng.',
  RECORD_HASH_INVALID: 'Hash bản ghi thiếu hoặc sai định dạng.',
  CHAIN_METADATA_MISSING: 'Thiếu chain ID hoặc địa chỉ contract.',
  CHAIN_PROOF_MISSING: 'Contract chưa trả về bằng chứng cho sự kiện.',
  CHAIN_HASH_INVALID: 'Hash từ contract sai định dạng.',
  UNTRUSTED_CONTRACT: 'Địa chỉ contract nằm ngoài cấu hình xác thực.',
  CONTRACT_NOT_FOUND: 'Không tìm thấy contract trên mạng đã ghi.',
  WRONG_CHAIN: 'Mạng RPC khác chain ID của bản ghi.',
  RPC_TIMEOUT: 'Hết thời gian đọc Blockchain.',
  RPC_BUSY: 'Nhiều yêu cầu đang chờ Blockchain. Hãy kiểm tra lại.',
  RPC_UNAVAILABLE: 'Tạm thời không đọc được Blockchain.',
  RECORD_METADATA_MISMATCH: 'Metadata bản ghi khác thực thể hoặc sự kiện đã chọn.',
  RECORD_CHAIN_MISMATCH: 'Hash bản ghi khác hash trên contract.',
  PAYLOAD_HASH_MISMATCH: 'Nội dung tính lại khác hash bản ghi.',
  PAYLOAD_UNAVAILABLE: 'Thiếu dữ liệu để tái dựng payload đã ghi.',
  SOURCE_HASH_MISSING: 'Phiên bản thiếu hash nghiệp vụ đã lưu.',
  SOURCE_HASH_MISMATCH: 'Hash nghiệp vụ đã lưu không khớp.',
  VERSION_LINK_MISMATCH: 'Liên kết hoặc số phiên bản không khớp.',
  CURRENT_VERSION_MISSING: 'Thiếu phiên bản xác nhận của nhật ký.',
  RECORDING_FAILED: 'Giao dịch ghi Blockchain đã thất bại.',
  AWAITING_RECORDING: 'Thông tin chưa ghi Blockchain.',
  AWAITING_RETRY: 'Lần ghi gần nhất thất bại và đang chờ thử lại.',
  HARVEST_EVIDENCE_ONLY: 'Phiên bản tham chiếu bằng chứng thu hoạch.',
  RESOLVER_UNSUPPORTED: 'Nghiệp vụ này chưa có đối soát nội dung.',
  HARVEST_LINK_MISMATCH: 'Liên kết bằng chứng, lô thu hoạch và vụ nuôi không khớp.',
  HARVEST_CURRENT_MISMATCH: 'Dữ liệu lô hoặc lần thu hiện tại khác hồ sơ lúc thu hoạch.',
  TRANSPORT_EVENT_ID_MISMATCH: 'Mã sự kiện không khớp chuyến hoặc số thứ tự.',
  TRANSPORT_LINK_MISMATCH: 'Liên kết giữa sự kiện, chuyến hoặc vụ nuôi không khớp.',
  TRANSPORT_EVENT_MISSING: 'Bản ghi Blockchain tham chiếu một mốc không còn trong hành trình.',
  TRANSPORT_GENESIS_MISMATCH: 'Mốc đầu phải có thứ tự 1 và chưa có hash mốc trước.',
  TRANSPORT_SEQUENCE_MISMATCH: 'Thứ tự hành trình trùng hoặc thiếu mốc.',
  TRANSPORT_PREVIOUS_HASH_MISMATCH: 'Hash liên kết khác hash của mốc trước.',
  TRANSPORT_EVENTS_UNAVAILABLE: 'Chuyến chưa có dữ liệu mốc để xác thực.',
  TRANSPORT_LEGACY_UNAVAILABLE: 'Chuyến cũ thiếu payload gốc để xác thực.',
  TRANSPORT_CURRENT_MISMATCH: 'Thông tin chuyến hiện tại khác diễn tiến đã ghi.',
  TRANSPORT_PROJECTION_UNAVAILABLE: 'Thiếu dữ liệu hành trình để đối chiếu chuyến hiện tại.',
  RECEIPT_CURRENT_MISMATCH: 'Phiếu thực nhận hiện tại hoặc quy tắc khối lượng khác bằng chứng nhận hàng.',
  RECEIPT_LEGACY_UNAVAILABLE: 'Bằng chứng nhận hàng cũ thiếu thông tin thực nhận.',
  RECEIPT_PROOF_MISSING: 'Chưa có bằng chứng cho phiếu thực nhận.',
  PACKAGING_LINK_MISMATCH: 'Liên kết hồ sơ đóng gói với lô hoặc chuyến không khớp.',
  PACKAGING_RECEIPT_MISMATCH: 'Hồ sơ đóng gói khác chuyến hoặc phiếu thực nhận.',
  PACKAGING_RECEIPT_UNAVAILABLE: 'Thiếu bằng chứng thực nhận để đối chiếu đóng gói.',
  DEPENDENT_PROOF_MISMATCH: 'Bằng chứng liên quan có sai lệch.',
  DOSSIER_DEADLINE: 'Chưa hoàn tất đối chiếu trong thời gian tải hồ sơ.',
  VERIFICATION_REFRESH_FAILED: 'Chưa nhận được kết quả đối soát.',
  PROOF_RECORDS_UNAVAILABLE: 'Tạm thời không đọc được bản ghi bằng chứng.',
  HISTORICAL_BATCH_UNAVAILABLE: 'Chưa có proof riêng cho phiên bản vụ nuôi lúc thu hoạch.',
  HISTORICAL_BATCH_MISMATCH: 'Thông tin vụ trong hồ sơ thu hoạch khác phiên bản tương ứng.',
}
const scopes: Record<string, string> = {
  BATCH_CREATION: 'Dữ liệu khởi tạo vụ nuôi',
  BATCH_VERSION: 'Phiên bản vụ nuôi',
  LOG_CURRENT: 'Dòng nhật ký hiện hành',
  LOG_VERSION: 'Nội dung phiên bản nhật ký',
  LOG_REVOCATION: 'Phiên bản đích và lý do thu hồi',
  HARVEST_EVIDENCE: 'Bằng chứng thu hoạch',
  HARVEST_SNAPSHOT: 'Hồ sơ lúc thu hoạch',
  HARVEST_CURRENT: 'Dữ liệu thu hoạch hiện tại',
  HARVEST_ORIGIN: 'Nguồn gốc tại thời điểm thu hoạch',
  TRACE_BATCH: 'Thông tin vụ lúc thu hoạch',
  RECEIPT_CONFIRMATION: 'Xác nhận của bên nhận',
  TRANSPORT_EVENT: 'Mốc vận chuyển',
  TRANSPORT_CHAIN: 'Toàn chuỗi vận chuyển',
  TRANSPORT_CURRENT: 'Dữ liệu chuyến hiện tại',
  TRANSPORT_RECEIPT: 'Phiếu thực nhận',
  PACKAGING_SNAPSHOT: 'Hồ sơ đóng gói và kiểm định',
  PACKAGING_RECEIPT: 'Đối chiếu với phiếu thực nhận',
}
const fields: Record<string, string> = {
  lot_code: 'Mã lô', quantity: 'Khối lượng', harvest_id: 'Lần thu', 'harvest.harvest_date': 'Ngày thu hoạch',
  'harvest.quantity': 'Khối lượng thu hoạch', 'harvest.is_final': 'Hình thức thu hoạch',
  transport_code: 'Mã chuyến', transportCode: 'Mã chuyến', 'lot.batch_id': 'Vụ nuôi của lô',
  batch_lot_transport: 'Liên kết vụ – lô – chuyến', recipient_organization_id: 'Đơn vị nhận',
  handler_id: 'Người nhận chuyến', claimed_at: 'Thời điểm nhận chuyến', vehicle: 'Xe', driver: 'Tài xế',
  from_location: 'Điểm lấy hàng', to_location: 'Điểm giao', temperature: 'Nhiệt độ', status: 'Trạng thái',
  delivery_report: 'Báo giao', deliveryReport: 'Báo giao', delivery_reported_at: 'Thời điểm báo giao',
  delivery_reported_by: 'Người báo giao', received_quantity: 'Khối lượng thực nhận',
  receipt_outcome: 'Kết quả nhận hàng', receipt_quantity_rule: 'Quy tắc khối lượng thực nhận',
  receiverConfirmation: 'Xác nhận nhận hàng', cancellationReason: 'Lý do hủy',
  packagedDate: 'Ngày đóng gói', inspectionDate: 'Ngày kiểm định',
}
const recording = { SUCCESS: 'Đã ghi Blockchain', PENDING: 'Đang chờ ghi', FAILED: 'Ghi Blockchain thất bại' }
const status = computed(() => props.comparison?.status ?? props.check?.verificationStatus ?? 'UNCHECKED')
const kind = computed(() => props.check?.scope.kind ?? '')
const reason = computed(() => reasons[props.comparison?.reason ?? props.check?.reason ?? ''])
const badge = computed(() => {
  if (props.comparison && status.value === 'MATCH') return ['Hash khớp', 'success']
  if (props.comparison && status.value === 'MISMATCH') return ['Hash sai lệch', 'danger']
  return badges[status.value]
})
</script>

<template>
  <div class="integrity-status">
    <small v-if="label || (showScope && scopes[kind])">{{ label || scopes[kind] }}</small>
    <VaBadge v-if="kind !== 'HARVEST_EVIDENCE' || check?.scope.fields?.length" :color="badge[1]" :text="badge[0]" />
    <small v-if="showRecording && check?.recordingStatus">{{ recording[check.recordingStatus] }}</small>
    <small v-if="reason">{{ reason }}</small>
    <small v-if="check?.differences?.length">{{ check.differences.map(field => fields[field] ?? field).join(', ') }}</small>
    <small v-if="check?.checkedAt && !compact">Kiểm tra lúc {{ formatVietnamDate(check.checkedAt, true) }}</small>
  </div>
</template>

<style scoped>
.integrity-status { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem 0.6rem; min-width: 0; }
.integrity-status small { overflow-wrap: anywhere; }
</style>
