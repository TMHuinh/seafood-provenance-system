import type { VerificationStatus } from './trace'

export interface IntegrityResult {
  recordingStatus: 'SUCCESS' | 'PENDING' | 'FAILED' | null
  verificationStatus: VerificationStatus
  reason: string | null
  checkedAt: string | null
  scope: { kind: string; fields: string[] }
  differences?: string[]
}

export interface IntegrityDiagnostic extends IntegrityResult {
  hashes: { recomputed: string | null; source: string | null; record: string | null; onChain: string | null }
  recordComparison: { status: VerificationStatus; reason: string | null }
  currentIntegrity?: IntegrityResult | IntegrityDiagnostic
  originalIntegrity?: IntegrityDiagnostic
  chainIntegrity?: IntegrityResult
  receiptIntegrity?: IntegrityResult | null
}

export interface HarvestIntegrity {
  snapshot: IntegrityResult
  current: IntegrityResult
}

export interface TransportIntegrity {
  events: { eventId: string; sequence: number; integrity: IntegrityResult }[]
  chain: IntegrityResult
  current: IntegrityResult
  receipt: IntegrityResult | null
  packaging: { snapshot: IntegrityResult; receipt: IntegrityResult } | null
}
