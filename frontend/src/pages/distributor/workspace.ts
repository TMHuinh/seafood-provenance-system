import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../../api/client'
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

export interface DistributorQr extends Omit<LotQr, 'issuer' | 'issuer_organization_id'> {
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
const time = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' })
const day = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' })
export function date(value?: string | null, withTime = false) {
  return value && Number.isFinite(Date.parse(value)) ? (withTime ? time : day).format(new Date(value)) : '—'
}
export function shortCode(code: string) { return code.length > 18 ? code.slice(0, 9) + '…' + code.slice(-6) : code }
export function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : 'Không tải được dữ liệu. Vui lòng thử lại.' }

interface Collection<T> { items: T[]; page: number; pageSize: number; total: number; counts: Record<string, number>; origins: string[] }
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
      if (current === version) { result.value = undefined; error.value = errorMessage(cause) }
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
