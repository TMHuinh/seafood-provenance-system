import { integrityState, type IntegrityStatus } from '../../components/integrity-status.ts'
import type { PublicTrace } from '../../types/trace'

export function traceLogStatuses(log: PublicTrace['logs'][number]): IntegrityStatus[] {
  return [
    log.integrity?.verificationStatus ?? log.verificationStatus ?? 'UNCHECKED',
    ...(log.currentIntegrity ? [log.currentIntegrity.verificationStatus] : []),
    ...(log.history?.versions.filter(version => version.status !== 'ACTIVE').map(version =>
      version.integrity?.verificationStatus ?? (version.verificationStatus === 'MISSING' ? 'PENDING' : version.verificationStatus),
    ) ?? []),
  ]
}

export function traceIntegritySummary(trace: PublicTrace) {
  const origin = trace.originIntegrity?.verificationStatus
  const harvest = trace.harvestIntegrity?.verificationStatus ?? trace.proof.status
  const originChecks: IntegrityStatus[] = trace.batchIntegrity ? [trace.batchIntegrity.verificationStatus] : []
  const logChecks = trace.logs.flatMap(traceLogStatuses)
  const harvestChecks = [
    // Nguồn gốc và hồ sơ thu hoạch dùng cùng một kết quả kiểm tra bằng chứng.
    origin ? integrityState([origin, harvest]) : harvest,
    ...(trace.harvestCurrentIntegrity ? [trace.harvestCurrentIntegrity.verificationStatus] : []),
    ...trace.transports.flatMap(trip => trip.receiptIntegrity ? [trip.receiptIntegrity.verificationStatus] : []),
  ]
  const transportChecks = trace.transports.flatMap(trip => [
    ...[trip.chainIntegrity, trip.currentIntegrity].flatMap(check => check ? [check.verificationStatus] : []),
    // Xác nhận của bên nhận tham chiếu một mốc đã có trong hành trình.
    ...trip.events.map(event => event.integrity?.verificationStatus ?? 'UNCHECKED'),
  ] satisfies IntegrityStatus[])
  const packagingChecks = (trace.packaging ?? []).flatMap(item => [
    item.integrity?.verificationStatus ?? item.verificationStatus ?? 'UNAVAILABLE',
    ...(item.receiptIntegrity ? [item.receiptIntegrity.verificationStatus] : []),
  ] satisfies IntegrityStatus[])
  const groups = [
    { label: 'Nguồn gốc vùng nuôi', target: 'origin', icon: 'water', statuses: origin ? [origin, ...originChecks] : originChecks },
    { label: 'Chăm sóc và nhật ký', target: 'journal', icon: 'leaf', statuses: logChecks },
    { label: 'Thu hoạch', target: 'harvest', icon: 'box', statuses: harvestChecks },
    { label: 'Vận chuyển', target: 'journey', icon: 'truck', statuses: transportChecks },
    { label: 'Đóng gói và kiểm định', target: 'packaging-title', icon: 'book', statuses: packagingChecks },
  ] as const
  return {
    groups: groups.filter(group => group.statuses.length),
    statuses: [...originChecks, ...logChecks, ...harvestChecks, ...transportChecks, ...packagingChecks],
  }
}
