import type { IntegrityResult } from './integrity'

export interface LotQr {
  trace_code: string
  publicUrl: string
  status: 'ACTIVE' | 'REVOKED'
  created_at: string
  revoked_at: string | null
  revocation_reason: string | null
  issuer_organization_id: string | null
  issuer: { name: string } | null
  public_expires_at?: string | null
  public_closed_at?: string | null
  publication_version?: number
}

export interface LotQrResponse { success: boolean; qr: LotQr | null; canIssue: boolean; canRevoke: boolean; canReissue?: boolean }

export type VerificationStatus = 'MATCH' | 'MISMATCH' | 'PENDING' | 'VERIFYING' | 'UNAVAILABLE'
export type PublicLogMeasurements = Partial<Record<
  'feedAmount' | 'temperature' | 'salinity' | 'ph' | 'dissolvedOxygen' | 'mortalityCount',
  number
>>

export interface PublicLogVersion {
  sourceKey?: string
  number: number
  status: 'ACTIVE' | 'SUPERSEDED'
  confirmedAt: string | null
  logDate: string
  verificationStatus: VerificationStatus | 'MISSING'
  blockchainStatus: string | null
  integrity?: IntegrityResult | null
  changeVerificationStatus?: VerificationStatus
  measurements: PublicLogMeasurements
  changes: { field: keyof PublicLogMeasurements; before: number | null; after: number | null }[]
  summary: string | null
}

export interface LotPackaging {
  sourceKey?: string
  transportCode: string
  distributorName: string
  packagedDate: string
  quantity: number
  specification: string
  inspectionDate: string
  inspectionUnit: string
  inspectionResult: string
  blockchainStatus?: string
  verificationStatus?: VerificationStatus
  integrity?: IntegrityResult | null
  receiptIntegrity?: IntegrityResult | null
  transactionHash?: string | null
}

export interface PublicTrace {
  sourceKey?: string
  snapshotKey?: string
  historySnapshotKey?: string
  verificationPending?: boolean
  verificationCheckedAt?: string
  verificationFinishedAt?: string
  harvestIntegrity?: IntegrityResult
  harvestCurrentIntegrity?: IntegrityResult
  originIntegrity?: IntegrityResult
  batchIntegrity?: IntegrityResult
  summaryKeys?: Record<string, Record<string, string>>
  lotCode: string
  species: string
  quantity: number
  harvestDate: string
  farm: { name: string; address: string | null }
  pond: { code: string; name: string }
  batch: { code: string; seedSource: string | null; stockingDate: string }
  packaging?: LotPackaging[]
  logs: { sourceKey?: string; rowKey?: string; imageUrl: string | null; type: string; date: string; blockchainStatus: string | null; verificationStatus?: VerificationStatus; details: Record<string, string | number | null>
    integrity?: IntegrityResult | null; currentIntegrity?: IntegrityResult | null
    history?: { complete: boolean; versions: PublicLogVersion[] } }[]
  transports: {
    sourceKey?: string
    rowKey?: string
    code: string; date: string; status: string; quantity: number; recipientName: string | null
    receivedQuantity?: number | string | null
    receiptOutcome?: 'FULL' | 'PARTIAL' | 'REJECTED' | null
    receiptConfirmed?: boolean
    chainIntegrity?: IntegrityResult | null
    currentIntegrity?: IntegrityResult | null
    receiptIntegrity?: IntegrityResult | null
    receiptConfirmationIntegrity?: IntegrityResult | null
    events: { sourceKey?: string; imageUrl: string | null; type: string; date: string; temperature: number | null; trackingStatus: string | null; blockchainStatus: string | null; integrity?: IntegrityResult | null }[]
  }[]
  proof: {
    status: VerificationStatus
    recordedStatus: string | null
    transactionHash?: string | null
    checkedAt: string | null
  }
}

export const unavailableQrLabels = { REVOKED: 'QR đã được thu hồi', CLOSED: 'QR đã được đóng', EXPIRED: 'QR đã hết hạn công khai' }

export interface PublicTraceStatus {
  status: 'ACTIVE' | keyof typeof unavailableQrLabels
  expiresAt?: string
  publicationVersion?: number
}

export type PublicTraceResponse = PublicTraceStatus & { success: boolean } & (
  { status: 'ACTIVE'; trace: PublicTrace }
  | { status: keyof typeof unavailableQrLabels; trace?: never }
)
