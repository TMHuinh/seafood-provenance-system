export interface LotQr {
  trace_code: string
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

export type VerificationStatus = 'MATCH' | 'MISMATCH' | 'PENDING' | 'UNAVAILABLE'

export interface LotPackaging {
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
  transactionHash?: string | null
}

export interface PublicTrace {
  lotCode: string
  species: string
  quantity: number
  harvestDate: string
  farm: { name: string; address: string | null }
  pond: { code: string; name: string }
  batch: { code: string; seedSource: string | null; stockingDate: string }
  packaging?: LotPackaging[]
  logs: { imageUrl: string | null; type: string; date: string; blockchainStatus: string | null; verificationStatus?: VerificationStatus; details: Record<string, string | number | null> }[]
  transports: {
    code: string; date: string; status: string; quantity: number; recipientName: string | null
    receivedQuantity?: number | string | null
    receiptOutcome?: 'FULL' | 'PARTIAL' | 'REJECTED' | null
    events: { imageUrl: string | null; type: string; date: string; temperature: number | null; trackingStatus: string | null; blockchainStatus: string | null }[]
  }[]
  proof: {
    status: VerificationStatus
    recordedStatus: string | null
    transactionHash?: string | null
    checkedAt: string | null
  }
}

export const unavailableQrLabels = { REVOKED: 'QR đã được thu hồi', CLOSED: 'QR đã được đóng', EXPIRED: 'QR đã hết hạn công khai' }

export type PublicTraceResponse = { success: boolean } & (
  { status: 'ACTIVE'; trace: PublicTrace; expiresAt?: string }
  | { status: keyof typeof unavailableQrLabels; trace?: never }
)
