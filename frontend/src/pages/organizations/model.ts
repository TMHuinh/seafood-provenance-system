export type OrganizationRole = 'OWNER' | 'EMPLOYEE'

export const permissionLabels = {
  READ: 'Xem hồ sơ ao',
  BATCH_CREATE: 'Tạo vụ nuôi',
  BATCH_EDIT: 'Sửa vụ nuôi',
  LOG_CREATE: 'Ghi nhật ký',
  LOG_EDIT: 'Sửa nhật ký',
  LOG_CONFIRM: 'Xác nhận nhật ký',
  HARVEST_CREATE: 'Lập phiếu thu hoạch',
  HARVEST_EDIT: 'Sửa phiếu thu hoạch',
  HARVEST_CONFIRM: 'Xác nhận thu hoạch',
  TRANSPORT_CREATE: 'Tạo yêu cầu vận chuyển',
}

export type PondAction = keyof typeof permissionLabels

export interface PondGrant {
  pondId: string
  actions: PondAction[]
}

export interface WorkspacePond extends PondGrant {
  farmId: string
  name: string
  code: string
}

export interface OrganizationProfile {
  address: string | null
  representative: string | null
  phone: string | null
  email: string | null
  taxCode: string | null
}

export interface Membership {
  id: string
  organizationId: string
  organizationName: string
  role: OrganizationRole
  farmId: string | null
  farms: { id: string; name: string }[]
  ponds: WorkspacePond[]
  organizationProfile?: OrganizationProfile
}

export interface Workspace {
  memberships: Membership[]
}

export interface StaffMembership {
  id: string
  userId: string
  fullName: string
  email: string | null
  farmId: string | null
  active: boolean
  startsAt: string
  endsAt: string | null
  grants: PondGrant[]
}

export interface StaffActivation {
  id: string
  fullName: string
  email: string
  farmId: string
  status: 'PENDING_CONFIRMATION' | 'DELIVERY_RETRY'
  expiresAt: string | null
}

export interface StaffDirectory {
  staff: StaffMembership[]
  activations: StaffActivation[]
}

export const roleLabels: Record<OrganizationRole, string> = {
  OWNER: 'Chủ đơn vị',
  EMPLOYEE: 'Nhân viên',
}

export const organizationsPath = (org: string) => '/organizations/' + encodeURIComponent(org)

export const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : 'Không thể tải dữ liệu. Vui lòng thử lại.'

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
})

export function date(value?: string | null) {
  return value ? dateFormat.format(new Date(value)) : '—'
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase()
}
