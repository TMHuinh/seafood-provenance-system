// Shared domain and API types used by stores, pages and reusable components.
import type { IntegrityResult } from './integrity'

export type Role = 'ADMIN' | 'FARMER' | 'TRANSPORTER' | 'DISTRIBUTOR'
export type OrgType = 'FARMING_UNIT' | 'COMPANY' | 'PROCESSOR' | 'DISTRIBUTOR' | 'RETAILER' | 'EXPORTER'
export type Species = 'SHRIMP' | 'CRAB'
export type BatchStatusCode = 'PREPARING' | 'GROWING' | 'READY_FOR_HARVEST' | 'HARVESTED' | 'COMPLETED' | 'CANCELLED'
export type BlockchainStatus = 'PENDING' | 'SUCCESS' | 'FAILED'

export interface Organization {
  id: string
  name: string
  type: OrgType
  address: string | null
  phone?: string | null
  email?: string | null
  representative?: string | null
  status: boolean
  created_at: string
}

export interface UserProfile {
  id: string
  organization_id: string | null
  full_name: string
  email: string | null
  phone: string | null
  role: Role
  wallet_address: string | null
  status: boolean
  created_at: string
  organization: Organization | null
}

export interface Farm {
  can_manage?: boolean
  id: string
  owner_id: string
  organization_id: string | null
  farm_name: string
  address: string | null
  area: number | null
  certification: string | null
  status: boolean
  created_at: string
  updated_at: string
}

export interface FarmInput {
  farmName: string
  organizationId?: string | null
  address?: string | null
  area?: number | null
  certification?: string | null
  status?: boolean
}

export interface FarmListResponse {
  success: boolean
  can_create: boolean
  count: number
  items: Farm[]
}

export interface FarmResponse {
  success: boolean
  farm: Farm
}

export type PondStatus = 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE'

export interface Pond {
  permissions?: string[]
  id: string
  farm_id: string
  pond_code: string
  pond_name: string
  area: number | null
  depth: number | null
  water_type: string | null
  status: PondStatus
  created_at: string
  updated_at: string
}

export interface PondInput {
  pondName: string
  area?: number | null
  depth?: number | null
  waterType?: string | null
  status?: PondStatus
}

export interface PondListResponse { success: boolean; count: number; items: Pond[] }
export interface PondResponse { success: boolean; pond: Pond }

export interface BatchInput {
  species: Species
  seedSource?: string | null
  seedQuantity: number
  stockingDate: string
  expectedHarvestDate?: string | null
  actualHarvestDate?: string | null
  yieldQuantity?: number | null
  status?: BatchStatusCode
  note?: string | null
}

export interface BatchCorrectionInput extends Partial<BatchInput> {
  correctionReason: string
  expectedVersion: number
  pondEmptyConfirmed?: boolean
  cancelledEndDate?: string
}
export interface BatchVersion {
  integrity?: IntegrityResult
  id: string
  version_number: number
  snapshot: BatchItem
  correction_reason: string | null
  corrected_by: string | null
  created_at: string
  blockchain: { status: BlockchainStatus; transaction_hash: string | null } | null
}
export interface BatchHistoryResponse { success: boolean; items: BatchVersion[] }

export interface PondBatchListResponse { success: boolean; count: number; items: BatchItem[] }
export interface PondBatchResponse { success: boolean; batch: BatchItem }
export interface PondBatchCreateResponse extends PondBatchResponse {
  blockchain: { status: BlockchainStatus | 'UNKNOWN'; transactionHash: string | null }
}

export interface BatchItem {
  current_version: number
  id: string
  batch_code: string
  species: Species
  seed_source: string | null
  seed_quantity: number
  stocking_date: string
  expected_harvest_date: string | null
  actual_harvest_date: string | null
  cancelled_end_date?: string | null
  yield_quantity: number | null
  status: BatchStatusCode
  note: string | null
  created_at: string
  updated_at?: string
  pond?: {
    id: string
    pond_code: string
    pond_name: string
    farm_id?: string
    status: string
    farm_name: string | null
  } | null
}

export interface BlockchainRecord {
  id: string
  batch_id: string
  entity_type: string
  entity_id: string
  event_type: string
  data_hash: string
  transaction_hash: string | null
  block_number: number | null
  contract_address: string | null
  status: BlockchainStatus
  recorded_at: string | null
  created_at: string
}

export interface BatchSummary {
  total: number
  byStatus: Record<string, number>
}

export interface BatchListResponse {
  success: boolean
  count: number
  items: BatchItem[]
  summary: BatchSummary
  page: number
  pageSize: number
  totalPages: number
}

export interface HarvestRecord {
  id: string
  harvest_date: string
  quantity: number
  average_weight: number | null
  quality_grade: string | null
  note: string | null
  created_at: string
  author_name?: string | null
  confirmer_name?: string | null
}

export interface HarvestDraft {
  id: string
  batch_id: string
  harvest_date: string
  quantity: number
  is_final: boolean
  note: string | null
  created_by: string
  author_name?: string | null
  version: number
  created_at: string
  updated_at: string
}

export interface HarvestLot {
  id: string
  lot_code: string
  batch_id: string
  quantity: number
  status: string
  blockchain_event_id: string
  created_at: string
  harvest: HarvestRecord & { is_final: boolean }
  provenance: {
    batch: BatchItem
    farm: { id: string; name: string; organizationId: string | null }
    pond: { id: string; code: string; name: string }
  }
  blockchain: { status: BlockchainStatus; transaction_hash: string | null; data_hash: string } | null
}
export const RECEIPT_LABELS = { FULL: 'Nhận đủ', PARTIAL: 'Nhận một phần', REJECTED: 'Từ chối nhận' } as const
export type ReceiptOutcome = keyof typeof RECEIPT_LABELS
export interface ReceiptInput {
  receiptOutcome: ReceiptOutcome
  receivedQuantity: number
  note: string
}
export type TransportStatus = 'PLANNING' | 'IN_TRANSIT' | 'DELIVERED' | 'REJECTED' | 'CANCELLED'
export type TransportEventType = 'REQUESTED' | 'CLAIMED' | 'IN_TRANSIT' | 'CHECKPOINT' | 'DELIVERY_REPORTED' | 'RECIPIENT_ASSIGNED' | 'TRACKING_UPDATE' | 'DELIVERED' | 'REJECTED' | 'CANCELLED'
export interface TransportEvent {
  id: string
  transport_id: string
  batch_id: string
  sequence: number
  event_id: string
  event_type: TransportEventType
  actor_id: string | null
  occurred_at: string
  payload: Record<string, unknown>
  previous_hash: string | null
  data_hash: string | null
  blockchain_status: BlockchainStatus
  transaction_hash: string | null
  block_number: number | null
  contract_address: string | null
  attempt_count: number
  last_error: string | null
  recorded_at: string | null
}
export interface LotTransport {
  receipt_outcome?: ReceiptOutcome | null
  received_quantity?: number | null
  id: string
  created_by?: string
  batch_id: string
  harvest_lot_id: string
  recipient_organization_id?: string | null
  handler_id: string | null
  delivery_reported_at?: string | null
  delivery_reported_by?: string | null
  delivery_report?: Record<string, unknown> | null
  transport_code: string
  transport_date: string
  vehicle: string | null
  driver: string | null
  from_location: string
  to_location: string
  temperature: number | null
  quantity: number
  status: TransportStatus
  note: string | null
  blockchain?: { status: BlockchainStatus; transaction_hash: string | null; data_hash: string | null } | null
  events?: TransportEvent[]
}
export interface TransportRecipient {
  id: string
  name: string
  address: string | null
}
export interface HarvestCreateResponse {
  batch: BatchItem
  harvest: HarvestLot['harvest']
  lot: Omit<HarvestLot, 'harvest' | 'blockchain'>
  replayed: boolean
  blockchain: { status: BlockchainStatus | 'UNKNOWN'; transactionHash: string | null; dataHash: string }
}

export interface TransportRecord {
  id: string
  transport_code: string
  transport_date: string
  from_location: string
  to_location: string
  temperature: number | null
  status: string
}

export interface DistributionRecord {
  id: string
  distribution_date: string
  quantity: number
  location: string | null
  status: string
}

export interface BatchDetailPayload {
  id: string
  batch_code: string
  species: Species
  seed_source: string | null
  seed_quantity: number
  stocking_date: string
  expected_harvest_date: string | null
  actual_harvest_date: string | null
  yield_quantity: number | null
  status: BatchStatusCode
  note: string | null
  created_at: string
  pond?: {
    pond_code: string
    pond_name: string
    farm?: {
      farm_name: string
      organization?: Pick<Organization, 'id' | 'name' | 'type'> | null
    } | null
  } | null
}

export interface BatchDetailResponse {
  success: boolean
  batch: BatchDetailPayload
  summary: { farmingLogs: number }
  blockchain: BlockchainRecord[]
  harvests: HarvestRecord[]
  transports: TransportRecord[]
  distributions: DistributionRecord[]
}

export type FarmingLogType = 'FEEDING' | 'MEDICINE' | 'WATER_QUALITY' | 'CARE' | 'ENVIRONMENT' | 'MORTALITY' | 'OTHER'

export interface FarmingLog {
  validation_issue?: string | null
  id: string
  batch_id: string
  created_by: string
  author_name?: string | null
  confirmed_by?: string | null
  confirmer_name?: string | null
  confirmed_at?: string | null
  log_date: string
  log_type: FarmingLogType
  details: Record<string, unknown>
  image_url: string | null
  data_hash: string | null
  tx_hash: string | null
  current_version: number
  current_version_id: string | null
  lifecycle_status: 'DRAFT' | 'CONFIRMED' | 'REVOKED'
  created_at: string
  updated_at: string
}

export interface FarmingLogInput {
  batchId: string
  logType: FarmingLogType
  logDate: string
  details: Record<string, unknown>
  imageUrl?: string | null
  correctionReason?: string
}

export interface FarmingLogListResponse { success: boolean; count: number; items: FarmingLog[] }
export interface FarmingLogResponse { success: boolean; log: FarmingLog }
export interface FarmingLogVersion { id: string; farming_log_id: string; version_number: number; status: 'ACTIVE' | 'SUPERSEDED' | 'REVOKED' | 'FAILED'; log_date: string; log_type: FarmingLogType; details: Record<string, unknown>; correction_reason: string | null; blockchain_event_id: string; tx_hash: string | null; created_at: string; integrity?: IntegrityResult }
export interface FarmingLogHistoryResponse { success: boolean; currentVersion: number; items: FarmingLogVersion[]; currentIntegrity?: IntegrityResult; revocationIntegrity?: IntegrityResult | null }

export interface FarmingLogVerifyRecord {
  currentIntegrity?: IntegrityResult
  versionIntegrity?: IntegrityResult | null
  revocationIntegrity?: IntegrityResult | null
  id: string
  eventId: string
  logType: FarmingLogType
  logDate: string
  dataHash: string | null
  onChainDataHash: string | null
  status: 'SYNCED' | 'DESYNCED' | 'DRAFT' | 'PENDING' | 'UNAVAILABLE' | 'REVOKED'
  issues: string[]
  record: { eventType: string; status: BlockchainStatus; txHash: string | null; dataHash: string } | null
}

export interface FarmingLogVerifyResponse {
  success: boolean
  batchId: string
  checkedAt: string
  summary: { total: number; verified: number; desynced: number; drafts: number; pending: number; unavailable: number; revoked: number }
  details: FarmingLogVerifyRecord[]
}

export const FARMING_LOG_TYPE_LABELS: Record<FarmingLogType, string> = {
  FEEDING: 'Cho ăn',
  MEDICINE: 'Thuốc / xử lý',
  WATER_QUALITY: 'Chất lượng nước',
  CARE: 'Chăm sóc',
  ENVIRONMENT: 'Môi trường',
  MORTALITY: 'Tỷ lệ chết',
  OTHER: 'Khác',
}

export interface AuthResponse {
  success: boolean
  requiresConfirmation?: boolean
  accessToken: string | null
  user: UserProfile
}

export interface RoleOption {
  value: Role | 'FARMER'
  label: string
}

export const ROLE_OPTIONS: RoleOption[] = [
  { value: 'FARMER', label: 'Nuôi trồng thủy sản' },
  { value: 'TRANSPORTER', label: 'Vận chuyển' },
  { value: 'DISTRIBUTOR', label: 'Phân phối' },
]

export const ORG_TYPE_OPTIONS: { value: OrgType; label: string }[] = [
  { value: 'COMPANY', label: 'Công ty' },
  { value: 'PROCESSOR', label: 'Chế biến' },
  { value: 'DISTRIBUTOR', label: 'Phân phối' },
  { value: 'RETAILER', label: 'Bán lẻ' },
  { value: 'EXPORTER', label: 'Xuất khẩu' },
]

export const STATUS_LABELS: Record<BatchStatusCode, string> = {
  PREPARING: 'Chuẩn bị',
  GROWING: 'Đang nuôi',
  READY_FOR_HARVEST: 'Sẵn sàng thu hoạch',
  HARVESTED: 'Đã thu hoạch',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã hủy',
}

export const SPECIES_LABELS: Record<Species, string> = {
  SHRIMP: 'Tôm',
  CRAB: 'Cua',
}

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Quản trị',
  FARMER: 'Nuôi trồng',
  TRANSPORTER: 'Vận chuyển',
  DISTRIBUTOR: 'Phân phối',
}
