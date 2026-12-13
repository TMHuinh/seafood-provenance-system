import { formatVietnamDate } from '../../utils/vietnam-date'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../../api/client'
import { notify } from '../../components/feedback'
import type { LotTransport, Species } from '../../types'
import type { LotPackaging, LotQr } from '../../types/trace'
import './workspace.css'

export interface DistributorTrip extends LotTransport {
  display_status: string
  lot: {
    id: string; lot_code: string; quantity: number
    provenance: { farm: { name: string; address?: string }; batch: { batch_code: string; species: Species }; harvest?: { harvest_date: string } }
  } | null
  carrier_name?: string
  handler_name?: string
  packaging?: LotPackaging | null
  proof_status?: string
  has_receipt?: boolean
  trace_code?: string
}

export interface DistributorQr extends Omit<LotQr, 'issuer' | 'issuer_organization_id' | 'publicUrl'> {
  transport_id: string; transport_code: string; lot_code: string
  species: Species; origin: string; packaging: LotPackaging | null; display_status: string
}

export const labels: Record<string, string> = {
  PLANNING: 'Chờ vận chuyển', IN_TRANSIT: 'Đang vận chuyển', PENDING: 'Chờ xác nhận',
  DELIVERED: 'Đã nhận', CANCELLED: 'Đã hủy', REJECTED: 'Từ chối nhận', FULL: 'Nhận đủ', PARTIAL: 'Nhận thiếu',
  WAITING: 'Chờ đóng gói', READY: 'Đủ điều kiện phát hành', ISSUED: 'Đã phát hành',
  ACTIVE: 'Đang công khai', EXPIRING: 'Sắp hết hạn', EXPIRED: 'Đã hết hạn', CLOSED: 'Đã đóng', REVOKED: 'Đã thu hồi',
}
export const kg = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 })
export const date = formatVietnamDate
export function shortCode(code: string) { return code.length > 18 ? code.slice(0, 9) + '…' + code.slice(-6) : code }
export function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : 'Không tải được dữ liệu. Vui lòng thử lại.' }

export function loadError(cause: unknown) {
  const message = errorMessage(cause)
  notify('error', message)
  return message
}

export const publicQrStates = ['ACTIVE', 'EXPIRING']
export function liveQrStatus(qr: DistributorQr, now: number) {
  if (!publicQrStates.includes(qr.display_status) || !qr.public_expires_at) return qr.display_status
  const remaining = Date.parse(qr.public_expires_at) - now
  if (remaining <= 0) return 'EXPIRED'
  return remaining <= 72 * 3_600_000 ? 'EXPIRING' : qr.display_status
}
export function isQrPublic(qr: DistributorQr, now: number) {
  return publicQrStates.includes(qr.display_status) && (!qr.public_expires_at || Date.parse(qr.public_expires_at) > now)
}
export function qrTimeLeft(qr: DistributorQr, now: number) {
  if (!publicQrStates.includes(qr.display_status)) return labels[qr.display_status]
  if (!qr.public_expires_at) return 'Không giới hạn'
  const hours = Math.ceil((Date.parse(qr.public_expires_at) - now) / 3_600_000)
  if (hours <= 0) return labels.EXPIRED
  return hours > 24 ? `Còn ${kg.format(Math.ceil(hours / 24))} ngày` : `Còn ${kg.format(hours)} giờ`
}

export function useClock() {
  const now = ref(Date.now())
  const timer = setInterval(() => { now.value = Date.now() }, 30_000)
  onScopeDispose(() => clearInterval(timer))
  return now
}

export function useDistributorData<T>(path: () => string | undefined) {
  const data = shallowRef<T>()
  const loading = ref(false)
  const error = ref('')
  let version = 0
  async function load() {
    const current = ++version
    const endpoint = path()
    error.value = ''
    loading.value = Boolean(endpoint)
    if (!endpoint) { data.value = undefined; return }
    try {
      const response = await api.get<T>('/distributor/' + endpoint)
      if (current === version) data.value = response
    } catch (cause) {
      if (current === version) { data.value = undefined; error.value = loadError(cause) }
    } finally {
      if (current === version) loading.value = false
    }
  }
  watch(path, () => { data.value = undefined; void load() }, { immediate: true })
  onScopeDispose(() => { version++ })
  return { data, loading, error, load }
}

export interface Collection<T> { items: T[]; page: number; pageSize: number; total: number; counts: Record<string, number>; origins: string[] }
export function useCollection<T>(kind: string | (() => string)) {
  const route = useRoute()
  const router = useRouter()
  const result = ref<Collection<T>>()
  const loading = ref(true)
  const error = ref('')
  const stringQuery = (key: string) => typeof route.query[key] === 'string' ? String(route.query[key]) : ''
  let version = 0
  let debounce: ReturnType<typeof setTimeout> | undefined
  const fields = ['search', 'status', 'origin', 'species', 'from', 'to', 'page'] as const
  const query = computed(() => Object.fromEntries(fields.map(key => [key, stringQuery(key)]).filter(([, value]) => value)))
  const search = ref(stringQuery('search'))
  const collection = computed(() => typeof kind === 'string' ? kind : kind())
  async function load() {
    const current = ++version
    loading.value = true
    error.value = ''
    try {
      const response = await api.get<Collection<T>>('/distributor/' + collection.value + '?' + new URLSearchParams(query.value))
      if (current !== version) return
      const last = Math.max(1, Math.ceil(response.total / response.pageSize))
      if (response.page > last) { await update('page', String(last)); return }
      result.value = response
    } catch (cause) {
      if (current === version) { result.value = undefined; error.value = loadError(cause) }
    } finally { if (current === version) loading.value = false }
  }
  function update(key: string, value: string) {
    const next = { ...query.value, [key]: value || undefined }
    if (key !== 'page') next.page = undefined
    return router.replace({ query: next })
  }
  function updateSearch(value: string) {
    search.value = value
    clearTimeout(debounce)
    debounce = setTimeout(() => void update('search', value), 250)
  }
  function clear() {
    clearTimeout(debounce)
    search.value = ''
    void router.replace({ query: {} })
  }
  watch(() => stringQuery('search'), value => { search.value = value })
  watch([collection, () => new URLSearchParams(query.value).toString()], load, { immediate: true })
  onScopeDispose(() => { version++; clearTimeout(debounce) })
  return { result, loading, error, query, search, load, update, updateSearch, clear }
}
