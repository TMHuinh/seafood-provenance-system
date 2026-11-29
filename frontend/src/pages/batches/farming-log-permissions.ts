import type { FarmingLog } from '../../types'

export function canEditFarmingLog(
  status: FarmingLog['lifecycle_status'],
  permissions: readonly string[],
  scope: { managesPond: boolean; isAuthor: boolean },
) {
  if (!permissions.includes('LOG_EDIT')) return false
  if (status === 'DRAFT') return scope.managesPond || scope.isAuthor
  return status === 'CONFIRMED' && scope.managesPond && permissions.includes('LOG_CONFIRM')
}
