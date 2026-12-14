import type { IntegrityResult } from '../types/integrity'
import type { VerificationStatus } from '../types/trace'

export type IntegrityStatus = VerificationStatus | 'UNCHECKED'

export const integrityStatuses = {
  MATCH: { label: 'Khớp dữ liệu', icon: 'verified_user', count: 'khớp dữ liệu' },
  VERIFYING: { label: 'Đang đối soát', icon: 'autorenew', count: 'đang đối soát' },
  MISMATCH: { label: 'Sai lệch dữ liệu', icon: 'gpp_bad', count: 'sai lệch' },
  PENDING: { label: 'Chưa ghi Blockchain', icon: 'schedule', count: 'chưa ghi Blockchain' },
  UNAVAILABLE: { label: 'Không thể xác thực', icon: 'warning_amber', count: 'không thể xác thực' },
  UNCHECKED: { label: 'Chưa xác thực', icon: 'help_outline', count: 'chưa xác thực' },
} satisfies Record<IntegrityStatus, { label: string; icon: string; count: string }>

export function integrityState(statuses: readonly IntegrityStatus[]): IntegrityStatus {
  const priority: IntegrityStatus[] = ['MISMATCH', 'VERIFYING', 'UNAVAILABLE', 'PENDING', 'UNCHECKED', 'MATCH']
  return priority.find(status => statuses.includes(status)) ?? 'UNCHECKED'
}

export function integrityCounts(statuses: readonly IntegrityStatus[]) {
  const counts: Record<IntegrityStatus, number> = {
    MATCH: 0, VERIFYING: 0, MISMATCH: 0, PENDING: 0, UNAVAILABLE: 0, UNCHECKED: 0,
  }
  for (const status of statuses) counts[status]++
  return counts
}

export type IntegrityGroup = {
  label: string
  checks: { check: IntegrityResult; showRecording?: boolean }[]
}
