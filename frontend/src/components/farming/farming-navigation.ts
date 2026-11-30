import { organizationCapabilities } from '../../pages/organizations/access.ts'
import type { Membership } from '../../pages/organizations/model'

export type FarmingNavItem = {
  name: string
  label: string
  icon: string
  group?: string
  orgId?: string
}

export function farmingNavigation(member?: Membership): FarmingNavItem[] {
  const owner = member?.role === 'OWNER'
  const abilities = organizationCapabilities(member)
  const items: FarmingNavItem[] = [
    { name: 'home', label: owner ? 'Tổng quan' : 'Việc của tôi', icon: 'dashboard' },
  ]
  if (abilities.facilities) {
    items.push({ name: 'farms', label: 'Cơ sở nuôi', icon: 'domain', group: 'Sản xuất' })
  }
  if (abilities.production) {
    items.push(
      { name: 'farm-ponds', label: owner ? 'Ao nuôi' : 'Ao được giao', icon: 'water', group: 'Sản xuất' },
      { name: 'farm-batches', label: 'Vụ nuôi', icon: 'calendar_month', group: 'Sản xuất' },
      { name: 'farm-logs', label: 'Nhật ký nuôi', icon: 'edit_note', group: 'Sản xuất' },
    )
  }
  if (abilities.production && abilities.harvest) {
    items.push({ name: 'farm-harvest', label: 'Thu hoạch', icon: 'agriculture', group: 'Sau thu hoạch' })
  }
  if (abilities.production && abilities.transport) {
    items.push({ name: 'farm-transport', label: 'Vận chuyển', icon: 'local_shipping', group: 'Sau thu hoạch' })
  }
  if (owner) {
    items.push(
      { name: 'lots', label: 'Lô thu hoạch', icon: 'inventory_2', group: 'Báo cáo' },
      { name: 'production', label: 'Sản lượng', icon: 'bar_chart', group: 'Báo cáo' },
    )
  }
  if (member) {
    items.push({
      name: 'organizations', label: owner ? 'Thông tin đơn vị' : 'Nơi làm việc',
      icon: 'business', group: 'Đơn vị',
    })
  }
  if (owner) {
    items.push({ name: 'org-staff', label: 'Nhân viên', icon: 'groups', group: 'Đơn vị', orgId: member.organizationId })
  }
  return items
}

const sectionRoutes: Record<string, string> = {
  'org-profile': 'organizations',
  'org-staff-detail': 'org-staff',
  'farm-detail': 'farms',
  'pond-detail': 'farm-ponds',
  ponds: 'farm-ponds',
  'farming-logs': 'farm-logs',
  'lot-report': 'lots',
}

export function matchesFarmingRoute(name: string, current: string, query: Record<string, unknown>) {
  if (current === 'pond-batches') {
    const section = !query.harvest ? 'farm-batches' : query.view === 'lots' ? 'farm-transport' : 'farm-harvest'
    return name === section
  }
  return name === (sectionRoutes[current] ?? current)
}
