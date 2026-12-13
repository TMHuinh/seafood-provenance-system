import { onScopeDispose, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../../api/client'
export { formatVietnamDate as date } from '../../utils/vietnam-date'

export interface Page<T> {
  items: T[]
  count: number
}

export const pageSize = 12
export function followRow(event: MouseEvent) {
  const row = event.currentTarget
  const target = event.target
  if (!(row instanceof HTMLElement) || !(target instanceof Element) || event.defaultPrevented
    || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
    || target.closest('a, button, input, select, textarea, label, details, [role="button"], [contenteditable]')) return
  const selection = window.getSelection()
  if (selection?.type === 'Range' && row.contains(selection.anchorNode)) return
  row.querySelector<HTMLAnchorElement>('a.admin-row-link')?.click()
}
export const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'Không thể tải dữ liệu.'

export function useAdminData<T>(path: MaybeRefOrGetter<string | null>) {
  const data = shallowRef<T>()
  const busy = ref(false)
  const error = ref('')
  let revision = 0
  async function load() {
    const request = ++revision
    const url = toValue(path)
    data.value = undefined
    error.value = ''
    busy.value = Boolean(url)
    if (!url) return
    try {
      const result = await api.get<T>(`/admin${url}`)
      if (request === revision) data.value = result
    } catch (cause) {
      if (request === revision) error.value = errorText(cause)
    } finally {
      if (request === revision) busy.value = false
    }
  }
  watch(() => toValue(path), load, { immediate: true })
  onScopeDispose(() => { revision++ })
  return { data, busy, error, load }
}

export function useAdminQuery() {
  const route = useRoute()
  const router = useRouter()
  function value(key: string) {
    const parameter = route.query[key]
    return typeof parameter === 'string' ? parameter : ''
  }
  function update(changes: Record<string, string>, preserve = true) {
    const query = preserve ? { ...route.query } : {}
    delete query.page
    for (const [key, field] of Object.entries(changes)) {
      if (field) query[key] = field
      else delete query[key]
    }
    return router.replace({ query })
  }
  function url(path: string, keys: string[] = []) {
    const query = new URLSearchParams()
    for (const key of keys) {
      const field = value(key)
      if (field) query.set(key, field)
    }
    return `${path}?${query}`
  }
  return { value, update, url }
}

export const number = (value: number | string) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(Number(value))

const labels: Record<string, string> = {
  FARMING_UNIT: 'Đơn vị nuôi trồng', COMPANY: 'Doanh nghiệp', PROCESSOR: 'Đơn vị chế biến',
  DISTRIBUTOR: 'Nhà phân phối', TRANSPORTER: 'Đơn vị vận chuyển', RETAILER: 'Nhà bán lẻ', EXPORTER: 'Đơn vị xuất khẩu',
  FARMER_HOUSEHOLD: 'Nông hộ', COOPERATIVE: 'Hợp tác xã', OWNER: 'Chủ đơn vị', EMPLOYEE: 'Nhân viên',
  SHRIMP: 'Tôm', CRAB: 'Cua', PREPARING: 'Chuẩn bị', GROWING: 'Đang nuôi', READY_FOR_HARVEST: 'Sẵn sàng thu hoạch',
  HARVESTED: 'Đã thu hoạch', COMPLETED: 'Hoàn thành', CANCELLED: 'Đã hủy', ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động', MAINTENANCE: 'Bảo trì', CREATED: 'Đã tạo lô', PACKAGED: 'Đã đóng gói', SHIPPED: 'Đã gửi',
  PLANNING: 'Chờ nhận chuyến', IN_TRANSIT: 'Đang vận chuyển', DELIVERED: 'Đã xác nhận nhận hàng',
  FULL: 'Nhận đủ', PARTIAL: 'Nhận một phần', REJECTED: 'Từ chối nhận', CLOSED: 'Đã đóng', EXPIRED: 'Hết hạn', REVOKED: 'Đã thu hồi',
  PENDING: 'Đang chờ', FAILED: 'Ghi nhận thất bại', SUCCESS: 'Đã ghi nhận', MATCH: 'Hash khớp', MISMATCH: 'Hash sai lệch',
  UNAVAILABLE: 'Chưa thể đối soát', FEEDING: 'Thức ăn', MEDICINE: 'Thuốc / hóa chất', WATER_QUALITY: 'Chất lượng nước',
  CARE: 'Chăm sóc', ENVIRONMENT: 'Môi trường', MORTALITY: 'Hao hụt', OTHER: 'Khác',
  BATCH_CREATED: 'Tạo vụ nuôi', BATCH_CORRECTED: 'Đính chính vụ nuôi', FARMING_LOG_RECORDED: 'Ghi nhật ký nuôi',
  HARVEST_RECORDED: 'Ghi nhận thu hoạch', QUALITY_INSPECTION_RECORDED: 'Kiểm định & đóng gói',
  TRANSPORT_RECORDED: 'Ghi nhận vận chuyển', DISTRIBUTION_RECORDED: 'Ghi nhận phân phối',
  REQUESTED: 'Tạo yêu cầu vận chuyển', CLAIMED: 'Nhận chuyến', CHECKPOINT: 'Điểm kiểm tra', TRACKING_UPDATE: 'Cập nhật hành trình',
  RECIPIENT_ASSIGNED: 'Chọn nhà phân phối', DELIVERY_REPORTED: 'Báo giao hàng',
}
export const label = (value: string | null | undefined) => value ? labels[value] ?? value : '—'
export const qrLabel = (value: string) => value === 'ACTIVE' ? 'Đang công khai' : label(value)
export const tone = (status: string) => {
  if (['SUCCESS', 'MATCH', 'ACTIVE', 'DELIVERED', 'COMPLETED', 'FULL'].includes(status)) return 'good'
  if (['FAILED', 'MISMATCH', 'REVOKED', 'REJECTED', 'CANCELLED'].includes(status)) return 'bad'
  if (['PENDING', 'UNAVAILABLE', 'EXPIRED', 'PARTIAL', 'PREPARING'].includes(status)) return 'wait'
  return 'neutral'
}
