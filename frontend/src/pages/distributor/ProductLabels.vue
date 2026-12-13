<script setup lang="ts">
import VietnamDateField from '../../components/VietnamDateField.vue'
import { notify } from '../../components/feedback'
import { computed, inject, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { VaButton, VaInput } from 'vuestic-ui'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import CopyCode from './CopyCode.vue'
import { distributorAndroid, saveAndroidDocument } from './android-documents'
import LabelPreview from './LabelPreview.vue'
import SectionHeading from './SectionHeading.vue'
import { SPECIES_LABELS } from '../../types'
import {
  browserPrintPlan, defaults, fromSpecification, groupName, groups, sizes,
  type LabelConfig, type LabelDocument, type LabelGroup, type LabelSnapshot, type LabelSource, type LabelVersion,
} from './labels'
import { date, errorMessage, isQrPublic, kg, labels, liveQrStatus, loadError, shortCode, useClock, type DistributorQr } from './workspace'

interface LabelRecord { source: LabelSource; versions: LabelVersion[] }
interface DraftReference { requestId: string; position: number }
interface PrintItem {
  versionId: string | null
  group: LabelGroup['name']
  copies: number
  code: string
  position: number
  draft?: Pick<LabelDocument['template'], 'configuration' | 'snapshot'> | null
}
type PdfMode = 'templates' | 'all-copies'
interface PrintRequest { id: string; operation: 'PDF' | 'PRINT'; pdfMode?: PdfMode | null; created_at: string; actor: string; items: PrintItem[] }
interface Selected { record: LabelRecord; qr: DistributorQr; versionId?: string }
interface Queued extends LabelDocument {
  code: string
  key: string
  version?: Pick<LabelVersion, 'id' | 'version'>
  draftFrom?: DraftReference
  included: boolean
}

const route = useRoute()
const mobile = inject('distributorMobile', ref(false))
const rows = ref<DistributorQr[]>([])
const availableTotal = ref(0)
const page = ref(1)
const search = ref('')
const searching = ref(false)
const selected = ref<Record<string, Selected>>({})
const active = ref('')
const form = ref<LabelConfig>()
const draftGroup = ref<LabelGroup['name']>('STANDARD')
const queued = ref<Queued[]>([])
const pdfMode = ref<PdfMode | ''>('templates')
const pdfMenu = ref<HTMLDetailsElement>()
const lotPicker = ref<HTMLDialogElement>()
const versionHistory = ref<HTMLDialogElement>()
const fullPreview = ref<HTMLDialogElement>()
const advanced = ref<HTMLDetailsElement>()
const expiryInput = ref<InstanceType<typeof VietnamDateField>>()
const previewMode = ref('auto')
const zoom = ref(100)
const now = useClock()
const history = ref<PrintRequest[]>([])
const historyPage = ref(1)
const historyMore = ref(false)
const busy = ref(false)
const searchError = ref('')
const historyError = ref('')
const previewOverflow = ref(false)
const availablePages = computed(() => Math.max(1, Math.ceil(availableTotal.value / 15)))
const current = computed(() => selected.value[active.value])
const loadedVersion = computed(() => current.value?.record.versions.find(v => v.id === current.value?.versionId))
const dirty = computed(() => !!form.value && (!loadedVersion.value ||
  Object.keys(form.value).some(key => form.value?.[key as keyof LabelConfig] !== loadedVersion.value?.configuration[key as keyof LabelConfig])))
const source = computed(() => !dirty.value && loadedVersion.value ? loadedVersion.value.snapshot.source : current.value?.record.source)
const chosenSize = computed(() => sizes.find(([width, height]) => form.value?.width === width && form.value?.height === height)?.join('x') || 'custom')
const sizeOptions = [
  ...sizes.map(([width, height]) => ({ value: `${width}x${height}`, label: `${width} × ${height} mm` })),
  { value: 'custom', label: 'Kích thước tùy chỉnh' },
]
const templateOptions = [
  { value: 'classic', label: 'Thủy sản Xanh' },
  { value: 'minimal', label: 'Tối giản' },
] as const
const templateNames = { classic: 'Thủy sản Xanh', minimal: 'Tối giản' }
const validWeight = computed(() => !!form.value && !!current.value && Number.isFinite(form.value.netKg) &&
  form.value.netKg > 0 && form.value.netKg <= current.value.record.source.totalKg &&
  Math.round(form.value.netKg * 1000) / 1000 === form.value.netKg)
const validWidth = computed(() => !!form.value && Number.isFinite(form.value.width) &&
  form.value.width >= 50 && form.value.width <= 210 && Math.round(form.value.width * 10) / 10 === form.value.width)
const validHeight = computed(() => !!form.value && Number.isFinite(form.value.height) &&
  form.value.height >= 70 && form.value.height <= 297 && Math.round(form.value.height * 10) / 10 === form.value.height)
const validSize = computed(() => validWidth.value && validHeight.value)
const snapshot = computed<LabelSnapshot | undefined>(() => {
  if (!source.value || !form.value || !validWeight.value || !validSize.value) return undefined
  if (!dirty.value && loadedVersion.value) return loadedVersion.value.snapshot
  const weights = groups(source.value.totalKg, form.value.netKg)
  return { source: source.value, groups: weights, templateVersion: 1, brandName: 'Thủy sản Xanh', scanText: 'Quét QR để xem nguồn gốc' }
})
const previewGroup = computed(() => snapshot.value?.groups.find(g => g.name === draftGroup.value) || snapshot.value?.groups[0])
const lot = computed(() => current.value?.record.source)
const lotStatus = computed(() => current.value && liveQrStatus(current.value.qr, now.value))
const included = computed(() => queued.value.filter(item => item.included))
const totalCopies = computed(() => included.value.reduce((sum, item) => sum + Number(item.copies), 0))
const printPlan = computed(() => browserPrintPlan(included.value.map(item => item.copies)))
const pdfPages = computed(() => pdfMode.value === 'all-copies' ? totalCopies.value : included.value.length)
const suggestedWeight = computed(() => current.value ? fromSpecification(current.value.record.source.specification) : 0)
const lotGroups = computed(() => lot.value && groups(lot.value.totalKg, suggestedWeight.value))
const validQueue = computed(() => included.value.length > 0 && included.value.length <= 50 && totalCopies.value <= 5000 &&
  included.value.every(item => Number.isInteger(item.copies) && item.copies > 0))
const hasUnavailableQr = computed(() => included.value.some(item => {
  const qr = selected.value[item.code]?.qr
  return !qr || !isQrPublic(qr, now.value)
}))
const canPrint = computed(() => validQueue.value && !hasUnavailableQr.value)
const invalidExpiry = computed(() => !!form.value?.expiry && !!lot.value?.packagedDate && form.value.expiry < lot.value.packagedDate)
const saveReason = computed(() => {
  if (busy.value) return 'Đang xử lý.'
  if (!dirty.value) return 'Phiên bản đã lưu.'
  if (!validSize.value) return 'Rộng 50–210 mm, cao 70–297 mm, tối đa 1 chữ số thập phân.'
  if (!validWeight.value) return 'Kiểm tra khối lượng tịnh trong cài đặt nâng cao.'
  if (invalidExpiry.value) return 'Hạn sử dụng phải từ ngày đóng gói.'
  if (!previewGroup.value || previewOverflow.value) return 'Kiểm tra nội dung và vùng in trên bản xem trước.'
  return ''
})
const queueKey = computed(() => dirty.value
  ? JSON.stringify([active.value, form.value, snapshot.value?.source])
  : loadedVersion.value?.id)
const snapshotToQueue = computed(() => dirty.value ? snapshot.value : loadedVersion.value?.snapshot)
const queueReason = computed(() => {
  if (busy.value) return 'Đang xử lý.'
  if (dirty.value && saveReason.value) return saveReason.value
  if (!snapshotToQueue.value) return 'Không tìm thấy thiết kế nhãn.'
  if (snapshotToQueue.value.groups.every(group =>
    queued.value.some(item => item.key === queueKey.value && item.template.group.name === group.name))) {
    return dirty.value ? 'Bản nháp đã có trong danh sách in.' : 'Phiên bản đã có trong danh sách in.'
  }
  return ''
})
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchVersion = 0
let disposed = false
let retrySave: { key: string; id: string } | undefined
let retryPrint: { key: string; id: string } | undefined

async function findCodes() {
  const token = ++searchVersion
  searchError.value = ''
  searching.value = true
  try {
    const result = await api.get<{ items: DistributorQr[]; total: number }>('/distributor/qr?' +
      new URLSearchParams({ search: search.value, page: String(page.value) }))
    if (token === searchVersion) { rows.value = result.items; availableTotal.value = result.total }
  } catch (cause) { if (token === searchVersion) searchError.value = lotPicker.value?.open ? loadError(cause) : errorMessage(cause) }
  finally { if (token === searchVersion) searching.value = false }
}
watch(search, () => {
  clearTimeout(searchTimer); searchVersion++
  searchTimer = setTimeout(() => page.value === 1 ? void findCodes() : (page.value = 1), 250)
})
watch(page, findCodes, { immediate: true })
async function getHistory() {
  const requestedPage = historyPage.value
  historyError.value = ''
  try {
    const data = await api.get<{ items: PrintRequest[]; hasMore: boolean }>(`/distributor/labels/print-requests?page=${requestedPage}`)
    if (!disposed && requestedPage === historyPage.value) { history.value = data.items; historyMore.value = data.hasMore }
  } catch (cause) { if (!disposed && requestedPage === historyPage.value) historyError.value = loadError(cause) }
}
watch(historyPage, getHistory, { immediate: true })
onScopeDispose(() => { disposed = true; searchVersion++; clearTimeout(searchTimer) })

function openVersion(code: string, id?: string) {
  const entry = selected.value[code]
  if (!entry) return
  active.value = code; draftGroup.value = 'STANDARD'
  entry.versionId = id
  const version = entry.record.versions.find(v => v.id === id)
  form.value = version ? { ...version.configuration } : defaults(entry.record.source)
}
async function toggleExpiry() {
  if (!form.value || busy.value) return
  if (form.value.expiry) { form.value.expiry = ''; return }
  if (advanced.value) advanced.value.open = true
  await nextTick()
  expiryInput.value?.focus()
}
async function fetchQr(code: string) {
  const { qr } = await api.get<{ qr: DistributorQr }>(`/distributor/qr/${encodeURIComponent(code)}`)
  const entry = selected.value[code]
  if (entry) entry.qr = qr
  return qr
}
async function fetchCode(code: string, row?: DistributorQr) {
  const existing = selected.value[code]
  if (existing) {
    await fetchQr(code)
    return existing
  }
  const [record, qr] = await Promise.all([
    api.get<LabelRecord>(`/distributor/labels/${encodeURIComponent(code)}`),
    row ?? fetchQr(code),
  ])
  selected.value[code] = { record, qr, versionId: record.versions[0]?.id }
  return selected.value[code]!
}
async function choose(code: string, row?: DistributorQr) {
  if (busy.value) return
  busy.value = true
  try {
    const entry = await fetchCode(code, row)
    if (!disposed) {
      if (active.value !== code) openVersion(code, entry.versionId)
      lotPicker.value?.close()
    }
  } catch (cause) { if (!disposed) notify('error', errorMessage(cause)) }
  finally { busy.value = false }
}
watch(() => route.query.qr, value => {
  if (typeof value === 'string' && value) void choose(value)
}, { immediate: true })
function useSize(value: unknown) {
  if (!form.value) return
  const [width, height] = String(value ?? '').split('x').map(Number)
  if (width && height) { form.value.width = width; form.value.height = height }
}
async function openQueued(item: Queued) {
  openVersion(item.code, item.version?.id)
  if (!item.version) form.value = { ...item.template.configuration }
  draftGroup.value = item.template.group.name
  await nextTick()
  document.getElementById('config-title')?.scrollIntoView({ block: mobile.value ? 'start' : 'nearest' })
}
function closePdfMenu() {
  if (!pdfMenu.value) return
  pdfMenu.value.open = false
  pdfMenu.value.querySelector('summary')?.focus()
}
function append() {
  const key = queueKey.value
  const sourceSnapshot = snapshotToQueue.value
  if (queueReason.value || !key || !form.value || !sourceSnapshot) return
  const version = dirty.value ? undefined : loadedVersion.value
  const configuration = { ...(version?.configuration ?? form.value) }
  const captured = { ...sourceSnapshot, source: { ...sourceSnapshot.source },
    groups: sourceSnapshot.groups.map(group => ({ ...group })) }
  for (const group of captured.groups) {
    if (queued.value.some(item => item.key === key && item.template.group.name === group.name)) continue
    queued.value.push({ code: active.value, key, version: version && { id: version.id, version: version.version },
      template: { configuration, snapshot: captured, group }, copies: Math.min(5000, group.suggested), included: true })
  }
}
async function save() {
  if (!active.value || !form.value || saveReason.value) return
  busy.value = true
  const code = active.value
  const configuration = { ...form.value }
  try {
    const key = JSON.stringify({ code, configuration })
    if (retrySave?.key !== key) retrySave = { key, id: crypto.randomUUID() }
    const { version } = await api.post<{ version: LabelVersion }>(`/distributor/labels/${code}/versions`, { configuration, requestId: retrySave.id })
    if (disposed) return
    const entry = selected.value[code]!
    entry.record.versions = [version, ...entry.record.versions.filter(item => item.id !== version.id)]
    retrySave = undefined
    openVersion(code, version.id)
    notify('success', 'Đã lưu phiên bản ' + version.version + '.')
  } catch (cause) { if (!disposed) notify('error', errorMessage(cause)) }
  finally { busy.value = false }
}
async function restore(request: PrintRequest) {
  if (busy.value) return
  busy.value = true
  try {
    const restored: Queued[] = []
    const entries = new Map<string, Selected>()
    for (const item of request.items) {
      const entry = entries.get(item.code) ?? await fetchCode(item.code)
      entries.set(item.code, entry)
      if (!item.versionId) {
        const draft = item.draft
        const group = draft?.snapshot.groups.find(value => value.name === item.group)
        if (!draft || !group) throw new Error('Không tìm thấy bản nháp đã dùng trong yêu cầu in.')
        const key = JSON.stringify([item.code, draft.configuration, draft.snapshot.source])
        restored.push({ code: item.code, key, draftFrom: { requestId: request.id, position: item.position },
          template: { ...draft, group }, copies: item.copies, included: true })
        continue
      }
      let version = entry.record.versions.find(value => value.id === item.versionId)
      if (!version) {
        entry.record = await api.get<LabelRecord>('/distributor/labels/' + item.code)
        version = entry.record.versions.find(value => value.id === item.versionId)
      }
      const group = version?.snapshot.groups.find(value => value.name === item.group)
      if (!version || !group) throw new Error('Không tìm thấy phiên bản đã dùng trong yêu cầu in.')
      restored.push({ code: item.code, key: version.id, version, template: { configuration: version.configuration, snapshot: version.snapshot, group },
        copies: item.copies, included: true })
    }
    if (disposed) return
    queued.value = restored
    pdfMode.value = request.operation === 'PDF' ? request.pdfMode ?? '' : 'templates'
    versionHistory.value?.close()
    if (restored[0]) openQueued(restored[0])
    if (!pdfMode.value && pdfMenu.value) pdfMenu.value.open = true
    notify('success', 'Đã mở lại các mẫu nhãn và số bản của yêu cầu in.')
  } catch (cause) { if (!disposed) notify('error', errorMessage(cause)) }
  finally { busy.value = false }
}
async function output(operation: 'PDF' | 'PRINT') {
  // ponytail: Print the saved PDF from an Android viewer until an in-app adapter can preserve label sizes.
  if ((operation === 'PRINT' && distributorAndroid) || busy.value || !canPrint.value || (operation === 'PDF' && !pdfMode.value)) return
  busy.value = true
  try {
    const mode = pdfMode.value || 'templates'
    const pageCount = pdfPages.value
    const qrs = await Promise.all([...new Set(included.value.map(item => item.code))].map(fetchQr))
    if (disposed) return
    if (qrs.some(qr => !isQrPublic(qr, Date.now()))) throw new Error('Chỉ có thể in hoặc xuất PDF khi mã QR đang công khai.')
    const items = await Promise.all(included.value.map(async item => {
      const base = { versionId: item.version?.id ?? null, group: item.template.group.name, copies: item.copies }
      if (item.version) return base
      if (item.draftFrom) return { ...base, draftFrom: item.draftFrom }
      const { configuration, snapshot } = item.template
      const source = snapshot.source
      const encoded = new TextEncoder().encode(JSON.stringify(source, Object.keys(source).sort()))
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoded))
      const sourceHash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('')
      return { ...base, code: item.code, configuration, sourceHash }
    }))
    const renderer = await import('./labels-print')
    if (disposed) return
    const request = { operation, items, ...(operation === 'PDF' && { pdfMode: mode }) }
    const key = JSON.stringify(request)
    if (retryPrint?.key !== key) retryPrint = { key, id: crypto.randomUUID() }
    const { documents } = await api.post<{ documents: LabelDocument[] }>('/distributor/labels/print-requests', { ...request, requestId: retryPrint.id })
    if (disposed) return
    if (historyPage.value === 1) void getHistory()
    else historyPage.value = 1
    const prepared = await renderer.prepareLabels(documents)
    const bytes = operation === 'PDF' ? await renderer.labelPdf(documents, prepared, mode) : null
    if (disposed) return
    if (bytes && distributorAndroid) {
      const saved = await saveAndroidDocument(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), 'nhan-thuy-san-xanh.pdf')
      if (!saved || disposed) return
    } else if (bytes) renderer.downloadPdf(bytes)
    else await renderer.printLabels(documents, prepared)
    retryPrint = undefined
    notify('success', operation === 'PDF'
      ? `Đã tạo PDF ${kg.format(pageCount)} trang.`
      : 'Đã gửi yêu cầu mở hộp thoại in. Số bản thực tế đã in chưa được xác minh.')
  } catch (cause) { if (!disposed) notify('error', errorMessage(cause)) }
  finally { busy.value = false }
}
</script>


<template>
  <main class="dist label-studio">
    <div class="studio-content" :tabindex="mobile ? undefined : 0" :role="mobile ? undefined : 'region'" :aria-label="mobile ? undefined : 'Thiết kế và danh sách in'">
      <header class="studio-header">
        <div class="studio-title">
          <span class="material-icons dist-icon" aria-hidden="true">print</span>
          <div>
            <h1>In nhãn sản phẩm</h1>
            <p>Thiết kế, quản lý phiên bản in nhãn truy xuất nguồn gốc cho sản phẩm tôm/cua.</p>
          </div>
        </div>
        <ol class="workflow" aria-label="Quy trình in nhãn">
          <li :data-complete="!!current" :aria-current="!current ? 'step' : undefined">
            <span>1</span> Chọn lô hàng <i v-if="current" class="material-icons" aria-label="Hoàn tất">check</i>
          </li>
          <li :data-complete="!!included.length && !dirty" :aria-current="current && (dirty || !included.length) ? 'step' : undefined">
            <span>2</span> Thiết kế nhãn
          </li>
          <li :aria-current="included.length && !dirty ? 'step' : undefined"><span>3</span> In &amp; xuất PDF</li>
        </ol>
        <button class="dist-button history-button" type="button" @click="versionHistory?.showModal()">
          <span class="material-icons" aria-hidden="true">history</span>Lịch sử phiên bản
        </button>
      </header>

      <div class="labels-grid">
        <div class="editor-column">
          <section class="dist-card studio-card" aria-labelledby="label-source-title">
            <SectionHeading id="label-source-title" icon="account_tree" title="Thông tin lô hàng" />
            <div class="lot-summary">
              <span class="material-icons lot-image" :data-species="lot?.species" aria-hidden="true">
                {{ lot?.species === 'SHRIMP' || lot?.species === 'CRAB' ? '' : lot ? 'set_meal' : 'inventory_2' }}
              </span>
              <div v-if="lot" class="lot-data">
                <CopyCode v-if="mobile" :code="lot.lotCode" />
                <strong v-else :title="lot.lotCode">Lô: {{ shortCode(lot.lotCode) }}</strong>
                <div class="lot-meta">
                  <span><i class="material-icons" aria-hidden="true">set_meal</i>{{ SPECIES_LABELS[lot.species] || lot.species }}</span>
                  <span v-if="lot.origin"><i class="material-icons" aria-hidden="true">factory</i>{{ lot.origin }}</span>
                  <span><i class="material-icons" aria-hidden="true">inventory_2</i><span>
                    <template v-if="lotGroups?.length === 1 && lotGroups[0]">{{ kg.format(lotGroups[0].suggested) }} bao × {{ kg.format(lotGroups[0].netKg) }} kg ({{ kg.format(lot.totalKg) }} kg)</template>
                    <template v-else>{{ kg.format(lot.totalKg) }} kg{{ lot.specification ? ' · ' + lot.specification : '' }}</template>
                  </span></span>
                </div>
              </div>
              <p v-else class="lot-data dist-muted">Chọn mã QR của lô đã đóng gói để thiết kế nhãn.</p>
              <div class="lot-actions">
                <span v-if="lotStatus" class="dist-badge" :data-state="lotStatus">{{ labels[lotStatus] }}</span>
                <button type="button" class="dist-button" :disabled="busy" @click="lotPicker?.showModal(); if (searchError) void findCodes()">
                  <span class="material-icons" aria-hidden="true">swap_horiz</span>{{ current ? 'Đổi lô hàng' : 'Chọn lô hàng' }}
                </button>
              </div>
            </div>
          </section>

          <section v-if="form && lot" class="dist-card studio-card editor" aria-labelledby="config-title">
            <SectionHeading id="config-title" icon="edit" title="Thiết kế nhãn" />
            <fieldset class="editor-fields" :disabled="busy">
              <div class="editor-options">
                <div class="template-field">
                  <h3 id="template-title"><i class="material-icons" aria-hidden="true">assignment</i>Mẫu thiết kế</h3>
                  <div class="templates" role="group" aria-labelledby="template-title">
                    <button v-for="template in templateOptions" :key="template.value" type="button" class="template-card"
                      :aria-pressed="form.template === template.value" @click="form.template = template.value">
                      <span v-if="form.template === template.value" class="material-icons chosen-template" aria-hidden="true">check</span>
                      <span class="template-art" aria-hidden="true">
                        <LabelPreview v-if="snapshot && previewGroup" :configuration="{ ...form, template: template.value }" :snapshot="snapshot" :group="previewGroup" thumbnail />
                        <i v-else class="material-icons">label_outline</i>
                      </span>
                      <strong>{{ template.label }}</strong>
                      <small v-if="template.value === 'classic'">Mặc định</small>
                    </button>
                  </div>
                </div>
                <div class="size-field">
                  <label class="dist-field" for="label-size"><span><i class="material-icons" aria-hidden="true">label_outline</i>Khổ nhãn</span>
                    <select id="label-size" :value="chosenSize" @change="useSize(($event.target as HTMLSelectElement).value)">
                      <option v-for="size in sizeOptions" :key="size.value" :value="size.value">{{ size.label }}</option>
                    </select>
                  </label>
                  <h3><i class="material-icons" aria-hidden="true">straighten</i>Kích thước tùy chỉnh (mm)</h3>
                  <div class="measurements">
                    <label class="dist-field">Rộng<input v-model.number="form.width" :aria-invalid="!validWidth" type="number" min="50" max="210" step="0.1" aria-label="Rộng (mm)" /></label>
                    <label class="dist-field">Cao<input v-model.number="form.height" :aria-invalid="!validHeight" type="number" min="70" max="297" step="0.1" aria-label="Cao (mm)" /></label>
                  </div>
                </div>
              </div>

              <div class="display-fields" role="group" aria-labelledby="display-title">
                <h3 id="display-title"><i class="material-icons" aria-hidden="true">assignment</i>Thông tin hiển thị trên nhãn</h3>
                <div class="display-options">
                  <label><input v-model="form.showHarvest" type="checkbox" /> Ngày thu hoạch</label>
                  <label><input v-model="form.showPackaging" type="checkbox" /> Ngày đóng gói</label>
                  <label><input :checked="!!form.expiry" type="checkbox" @click.prevent="toggleExpiry" /> Hạn sử dụng</label>
                </div>
              </div>

              <details ref="advanced" class="advanced">
                <summary><i class="material-icons" aria-hidden="true">settings</i>Cài đặt nâng cao<i class="material-icons disclosure" aria-hidden="true">expand_more</i></summary>
                <div class="advanced-fields">
                  <label class="dist-field">Tên thương mại (tùy chọn)<input v-model="form.commercialName" maxlength="100" /></label>
                  <label class="dist-field">Khối lượng tịnh mỗi bao (kg)
                    <input v-model.number="form.netKg" type="number" min="0.001" :max="lot.totalKg" step="0.001" :aria-invalid="!validWeight" />
                    <small v-if="!validWeight">Nhập từ 0,001 đến {{ kg.format(lot.totalKg) }} kg với tối đa 3 chữ số thập phân.</small>
                    <small v-else-if="suggestedWeight && form.netKg !== suggestedWeight">Quy cách lô gợi ý {{ kg.format(suggestedWeight) }} kg/bao.</small>
                  </label>
                  <VietnamDateField ref="expiryInput" v-model="form.expiry" class="dist-field"
                    label="Hạn sử dụng (tùy chọn)" :min="lot.packagedDate || undefined"
                    :error="invalidExpiry ? saveReason : undefined" />
                  <label class="dist-field">Hướng dẫn bảo quản (tùy chọn)<textarea v-model="form.storage" rows="2" maxlength="180" /></label>
                </div>
              </details>
            </fieldset>
            <div class="version-strip">
              <span class="version-dot" :data-dirty="dirty" aria-hidden="true"></span>
              <div id="version-status" class="version-copy" role="status">
                <strong class="version-state" :data-dirty="dirty">
                  {{ dirty ? (loadedVersion ? 'Có thay đổi chưa lưu' : 'Bản nháp chưa lưu') : `Phiên bản v${loadedVersion?.version} đã lưu` }}
                </strong>
                <small>{{ queueReason || 'Sẵn sàng thêm vào danh sách in.' }}</small>
              </div>
              <div class="editor-actions">
                <button type="button" class="dist-button" :disabled="!!saveReason" :title="saveReason" aria-describedby="version-status" @click="save">
                  <span class="material-icons" aria-hidden="true">save</span>Lưu phiên bản
                </button>
                <button type="button" class="dist-primary" :disabled="!!queueReason" :title="queueReason" aria-describedby="version-status" @click="append">
                  <span class="material-icons" aria-hidden="true">add</span>Thêm vào danh sách in
                </button>
              </div>
            </div>
          </section>
        </div>

        <section id="label-live-preview" class="dist-card studio-card live-preview" aria-labelledby="preview-title">
          <SectionHeading id="preview-title" icon="visibility" title="Xem trước nhãn">
            <select v-if="form" v-model="previewMode" class="compact-select" aria-label="Tỷ lệ xem trước" @change="zoom = 100">
              <option value="auto">Tự động ({{ form.width }} × {{ form.height }} mm)</option>
              <option value="actual">Thực tế ({{ form.width }} × {{ form.height }} mm)</option>
              <option value="fit">Vừa khung</option>
            </select>
          </SectionHeading>
          <template v-if="snapshot && form && previewGroup">
            <div class="preview-stage" :data-view="previewMode" :style="{
              '--label-ratio': form.width / form.height,
              '--label-actual-width': form.width * 96 / 25.4 + 'px',
              '--preview-zoom': zoom / 100,
            }">
              <div class="preview-scroll" tabindex="0" aria-label="Vùng xem trước nhãn">
                <div class="preview-sheet">
                  <LabelPreview :configuration="form" :snapshot="snapshot" :group="previewGroup" @overflow="previewOverflow = $event" />
                </div>
              </div>
              <div class="zoom-controls" role="group" aria-label="Thu phóng bản xem trước">
                <button type="button" class="icon-button" aria-label="Phóng to" :disabled="zoom >= 200" @click="zoom += 25"><span class="material-icons" aria-hidden="true">zoom_in</span></button>
                <output>{{ zoom }}%</output>
                <button type="button" class="icon-button" aria-label="Thu nhỏ" :disabled="zoom <= 50" @click="zoom -= 25"><span class="material-icons" aria-hidden="true">remove</span></button>
                <button type="button" class="icon-button" aria-label="Mở rộng bản xem trước" @click="fullPreview?.showModal()"><span class="material-icons" aria-hidden="true">fullscreen</span></button>
              </div>
            </div>
            <p v-if="previewOverflow" class="preview-error" role="alert">Nội dung vượt vùng in. Hãy rút gọn hoặc chọn khổ lớn hơn.</p>
            <div class="preview-summary">
              <span><i class="material-icons" aria-hidden="true">qr_code_2</i><span>Đề xuất: <strong>{{ kg.format(previewGroup.suggested) }} nhãn</strong></span></span>
              <span><i class="material-icons" aria-hidden="true">description</i><span>
                Số trang PDF: <strong>{{ pdfMode && (validQueue || !included.length) ? kg.format(pdfPages) + ' trang' : '—' }}</strong>
                <br />{{ pdfMode === 'all-copies' ? 'Đủ số bản đã chọn' : pdfMode === 'templates' ? 'Một trang mỗi mẫu đã chọn' : 'Chọn chế độ xuất PDF' }}
              </span></span>
            </div>
            <label v-if="snapshot.groups.length > 1" class="group-select">
              Nhóm nhãn
              <select :value="previewGroup.name" class="compact-select" @change="draftGroup = ($event.target as HTMLSelectElement).value as LabelGroup['name']">
                <option v-for="group in snapshot.groups" :key="group.name" :value="group.name">
                  {{ groupName[group.name] }} · {{ kg.format(group.suggested) }} × {{ kg.format(group.netKg) }} kg
                </option>
              </select>
            </label>
          </template>
          <EmptyState v-else class="preview-empty" :title="form ? 'Nhập khối lượng tịnh và khổ nhãn hợp lệ' : 'Chưa chọn lô hàng'" />
        </section>
      </div>

      <section class="dist-card studio-card queue" aria-labelledby="print-queue-title">
        <SectionHeading id="print-queue-title" icon="layers" :title="`Danh sách in (${queued.length})`" />
        <EmptyState v-if="!queued.length" class="dist-empty-compact" title="Chưa có nhãn trong danh sách in" description="Thêm thiết kế nhãn vào danh sách in." />
        <div v-else-if="mobile" class="dist-stack">
          <label class="queue-check">
            <input type="checkbox" :disabled="busy" :checked="included.length === queued.length"
              :indeterminate.prop="included.length > 0 && included.length < queued.length" @change="queued.forEach(item => item.included = ($event.target as HTMLInputElement).checked)" />
            Chọn tất cả mẫu in
          </label>
          <ul class="dist-mobile-list">
            <li v-for="(item, index) in queued" :key="item.key + item.template.group.name" class="dist-card dist-mobile-card queue-card" :data-included="item.included">
              <div class="dist-row dist-between">
                <div class="queue-template">
                  <LabelPreview v-bind="item.template" thumbnail />
                  <div><h3>{{ templateNames[item.template.configuration.template] }}</h3>
                    <small class="queue-version" :data-draft="!item.version">{{ item.version ? 'v' + item.version.version : 'Bản nháp' }}</small>
                  </div>
                </div>
                <label class="queue-check"><input v-model="item.included" type="checkbox" :disabled="busy"
                  :aria-label="`Chọn mẫu in ${index + 1} · ${item.template.snapshot.source.lotCode}`" /> Chọn in</label>
              </div>
              <dl class="dist-card-codes"><div><dt>Mã lô</dt><dd><CopyCode :code="item.template.snapshot.source.lotCode" /></dd></div></dl>
              <dl class="dist-card-facts">
                <div><dt>Thủy sản</dt><dd>{{ SPECIES_LABELS[item.template.snapshot.source.species] || item.template.snapshot.source.species }}</dd></div>
                <div><dt>Khổ nhãn</dt><dd>{{ item.template.configuration.width }} × {{ item.template.configuration.height }} mm</dd></div>
                <div><dt>Quy cách</dt><dd>{{ kg.format(item.template.group.suggested) }} bao × {{ kg.format(item.template.group.netKg) }} kg
                  <template v-if="item.template.group.name === 'REMAINDER'"> · {{ groupName.REMAINDER }}</template></dd></div>
                <div><dt>Số trang PDF</dt><dd>{{ !item.included || !pdfMode ? '—' : pdfMode === 'all-copies' ? item.copies : 1 }}</dd></div>
              </dl>
              <label class="dist-field">Số bản in
                <input v-model.number="item.copies" class="compact-select copies" type="number" step="1" min="1" max="5000"
                  :disabled="busy" :aria-invalid="!Number.isInteger(item.copies) || item.copies < 1 || item.copies > 5000" />
              </label>
              <p v-if="selected[item.code] && !isQrPublic(selected[item.code]!.qr, now)" class="dist-muted">QR hiện không công khai</p>
              <div class="dist-card-actions">
                <button type="button" class="dist-button" :disabled="busy" @click="openQueued(item)">
                  <span class="material-icons" aria-hidden="true">edit</span> Chỉnh sửa
                </button>
                <button type="button" class="dist-button remove-queue" :disabled="busy" @click="queued.splice(index, 1)">
                  <span class="material-icons" aria-hidden="true">delete_outline</span> Xóa
                </button>
              </div>
            </li>
          </ul>
        </div>
        <div v-else class="dist-table-wrap queue-table">
          <table class="dist-table dist-responsive">
            <thead>
              <tr>
                <th scope="col"><input type="checkbox" aria-label="Chọn tất cả mẫu in" :disabled="busy" :checked="included.length === queued.length"
                  :indeterminate.prop="included.length > 0 && included.length < queued.length" @change="queued.forEach(item => item.included = ($event.target as HTMLInputElement).checked)" /></th>
                <th scope="col">#</th><th scope="col">Mẫu nhãn</th><th scope="col">Thông tin lô</th><th scope="col">Khổ nhãn</th>
                <th scope="col">Số bản in</th><th scope="col">Số trang PDF</th><th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, index) in queued" :key="item.key + item.template.group.name" :data-included="item.included">
                <td data-label="Chọn in"><input v-model="item.included" type="checkbox" :disabled="busy"
                  :aria-label="`Chọn mẫu in ${index + 1} · ${item.template.snapshot.source.lotCode}`" /></td>
                <td data-label="#">{{ index + 1 }}</td>
                <td data-label="Mẫu nhãn">
                  <div class="queue-template">
                    <LabelPreview v-bind="item.template" thumbnail />
                    <div><strong>{{ templateNames[item.template.configuration.template] }}</strong>
                      <small class="queue-version" :data-draft="!item.version">{{ item.version ? 'v' + item.version.version : 'Bản nháp' }}</small>
                    </div>
                  </div>
                </td>
                <td data-label="Thông tin lô">
                  <div>
                    <strong class="queue-lot" :title="item.template.snapshot.source.lotCode">{{ shortCode(item.template.snapshot.source.lotCode) }}</strong>
                    · {{ SPECIES_LABELS[item.template.snapshot.source.species] || item.template.snapshot.source.species }}
                    <div>{{ kg.format(item.template.group.suggested) }} bao × {{ kg.format(item.template.group.netKg) }} kg<template v-if="item.template.group.name === 'REMAINDER'"> · {{ groupName.REMAINDER }}</template></div>
                    <small v-if="selected[item.code] && !isQrPublic(selected[item.code]!.qr, now)">QR hiện không công khai</small>
                  </div>
                </td>
                <td data-label="Khổ nhãn"><strong>{{ item.template.configuration.width }} × {{ item.template.configuration.height }} mm</strong></td>
                <td data-label="Số bản in"><input v-model.number="item.copies" class="compact-select copies" :aria-label="`Số bản in · ${item.template.snapshot.source.lotCode} · ${item.version ? 'v' + item.version.version : 'Bản nháp'} · ${groupName[item.template.group.name]}`" type="number" step="1" min="1" max="5000" :disabled="busy" /></td>
                <td data-label="Số trang PDF"><strong>{{ !item.included || !pdfMode ? '—' : pdfMode === 'all-copies' ? item.copies : 1 }}</strong></td>
                <td data-label="Thao tác">
                  <div class="queue-actions">
                    <button type="button" class="icon-button edit-queue" :aria-label="`Mở thiết kế mẫu ${index + 1}`" :disabled="busy" @click="openQueued(item)">
                      <span class="material-icons" aria-hidden="true">edit</span>
                    </button>
                    <button type="button" class="icon-button remove-queue" :aria-label="`Bỏ mẫu ${index + 1} khỏi danh sách`" :disabled="busy" @click="queued.splice(index, 1)">
                      <span class="material-icons" aria-hidden="true">delete_outline</span>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="hasUnavailableQr" class="dist-error" role="status">Chỉ có thể in hoặc xuất PDF khi tất cả mã QR được chọn đang công khai.</p>
        <p v-else-if="included.length && !validQueue" class="dist-error" role="status">Nhập số bản nguyên dương cho mỗi mẫu. Mỗi yêu cầu tối đa 50 mẫu và 5.000 bản.</p>
        <p v-else-if="queued.length && !included.length" class="dist-muted queue-note">Chọn mẫu cần in hoặc xuất PDF.</p>
        <p v-if="distributorAndroid" class="dist-muted queue-note">Lưu PDF rồi mở trong ứng dụng đọc PDF để in ở tỷ lệ 100%.</p>
        <p v-else-if="canPrint" class="dist-muted queue-note">
          In ở tỷ lệ 100%.
          <template v-if="printPlan.dialogCopies > 1">Chọn {{ kg.format(printPlan.dialogCopies) }} bản sao trong hộp thoại in. Nếu không có mục bản sao, chọn PDF đủ số bản rồi in 1 bản sao.</template>
          <template v-else>Tài liệu in có {{ kg.format(printPlan.pages) }} trang. Chọn 1 bản sao trong hộp thoại in.</template>
        </p>
      </section>
    </div>

    <section class="dist-card print-bar" aria-label="Thao tác in nhãn">
      <strong class="print-totals"><i class="material-icons" aria-hidden="true">layers</i>Tổng: {{ included.length }} mẫu thiết kế <span aria-hidden="true">·</span> {{ kg.format(totalCopies) }} nhãn</strong>
      <div class="print-actions">
        <div class="pdf-actions">
          <button type="button" class="dist-button" :disabled="busy || !canPrint || !pdfMode" @click="output('PDF')">
            <span class="material-icons" aria-hidden="true">picture_as_pdf</span>Xuất PDF
          </button>
          <details ref="pdfMenu" class="pdf-menu" @keydown.esc.stop="closePdfMenu">
            <summary aria-label="Chế độ xuất PDF"><span class="material-icons" aria-hidden="true">expand_more</span></summary>
            <fieldset class="pdf-options" :disabled="busy">
              <legend>Chế độ xuất PDF</legend>
              <p v-if="!pdfMode" class="dist-muted">Yêu cầu cũ chưa lưu chế độ xuất PDF.</p>
              <label><input v-model="pdfMode" type="radio" value="templates" @change="closePdfMenu" /> Một trang mỗi mẫu</label>
              <label><input v-model="pdfMode" type="radio" value="all-copies" @change="closePdfMenu" /> Xuất PDF đủ số bản</label>
            </fieldset>
          </details>
        </div>
        <button v-if="!distributorAndroid" type="button" class="dist-primary" :disabled="busy || !canPrint" @click="output('PRINT')">
          <span class="material-icons" aria-hidden="true">print</span>In nhãn
        </button>
      </div>
    </section>

    <dialog ref="lotPicker" class="studio-dialog dist-card" aria-labelledby="lot-picker-title">
      <SectionHeading id="lot-picker-title" icon="account_tree" title="Chọn lô hàng">
        <button type="button" class="icon-button" aria-label="Đóng chọn lô hàng" @click="lotPicker?.close()"><span class="material-icons" aria-hidden="true">close</span></button>
      </SectionHeading>
      <va-input v-model="search" type="search" label="Tìm mã QR, mã lô hoặc mã chuyến" input-aria-label="Tìm mã QR, mã lô hoặc mã chuyến" maxlength="160" placeholder="Nhập mã hoặc nguồn nuôi">
        <template #prependInner><span class="material-icons" aria-hidden="true">search</span></template>
      </va-input>
      <va-button v-if="searchError" preset="secondary" @click="findCodes">Tải lại danh sách lô</va-button>
      <p v-else-if="searching" class="dist-muted" role="status">Đang tải lô hàng…</p>
      <p v-else-if="!rows.length" class="dist-muted">Không tìm thấy mã QR phù hợp.</p>
      <ul v-else class="code-options">
        <li v-for="row in rows" :key="row.trace_code">
          <button type="button" :disabled="busy || !row.packaging" :aria-pressed="row.trace_code === active" @click="choose(row.trace_code, row)">
            <span class="material-icons dist-icon" aria-hidden="true">inventory_2</span>
            <span class="code-option-copy"><strong :title="row.lot_code">{{ shortCode(row.lot_code) }}</strong>
              <small>{{ SPECIES_LABELS[row.species] || row.species }} · {{ row.packaging ? kg.format(row.packaging.quantity) + ' kg' : 'Chưa có hồ sơ đóng gói' }}</small>
              <small :title="row.trace_code">{{ shortCode(row.trace_code) }} · {{ shortCode(row.transport_code) }}</small></span>
            <span class="dist-badge" :data-state="row.display_status">{{ labels[row.display_status] }}</span>
          </button>
        </li>
      </ul>
      <div v-if="availablePages > 1" class="dist-row dist-between">
        <va-button preset="secondary" :disabled="page <= 1 || searching" @click="page--">Trước</va-button><span>Trang {{ page }} / {{ availablePages }}</span>
        <va-button preset="secondary" :disabled="page >= availablePages || searching" @click="page++">Sau</va-button>
      </div>
    </dialog>

    <dialog ref="versionHistory" class="studio-dialog dist-card history-dialog" aria-labelledby="version-history-title">
      <SectionHeading id="version-history-title" icon="history" title="Lịch sử phiên bản">
        <button type="button" class="icon-button" aria-label="Đóng lịch sử phiên bản" @click="versionHistory?.close()"><span class="material-icons" aria-hidden="true">close</span></button>
      </SectionHeading>
      <va-button v-if="historyError" preset="secondary" @click="getHistory">Tải lại lịch sử in</va-button>
      <div v-if="current && lot" class="version-list">
        <h3 :title="lot.lotCode">Lô {{ shortCode(lot.lotCode) }}</h3>
        <p v-if="!current.record.versions.length" class="dist-muted">Lô này chưa có phiên bản đã lưu.</p>
        <button type="button" class="dist-button" :disabled="busy" @click="openVersion(active); versionHistory?.close()">Cấu hình mới</button>
        <ul v-if="current.record.versions.length" class="code-options">
          <li v-for="version in current.record.versions" :key="version.id">
            <button type="button" :disabled="busy" :aria-pressed="version.id === loadedVersion?.id && !dirty" @click="openVersion(active, version.id); versionHistory?.close()">
              <span class="material-icons dist-icon" aria-hidden="true">label_outline</span>
              <span class="code-option-copy"><strong>Phiên bản {{ version.version }} · {{ templateNames[version.configuration.template] }}</strong>
                <small>{{ date(version.created_at, true) }}<template v-if="version.actor"> · {{ version.actor }}</template></small></span>
              <span class="material-icons" aria-hidden="true">chevron_right</span>
            </button>
          </li>
        </ul>
      </div>
      <p v-else class="dist-muted">Chọn lô hàng để xem các phiên bản đã lưu.</p>
      <h3>Lịch sử yêu cầu in</h3>
      <p class="dist-muted">Lịch sử ghi số bản yêu cầu in hoặc xuất PDF.</p>
      <EmptyState v-if="!history.length" class="dist-empty-compact" title="Chưa có yêu cầu in hoặc xuất PDF" />
      <div v-else class="dist-table-wrap">
        <table class="dist-table dist-responsive">
          <thead><tr><th scope="col">Thời điểm</th><th scope="col">Người yêu cầu</th><th scope="col">Loại</th><th scope="col">Số bản yêu cầu</th><th scope="col">Thao tác</th></tr></thead>
          <tbody><tr v-for="request in history" :key="request.id">
            <td data-label="Thời điểm">{{ date(request.created_at, true) }}</td><td data-label="Người yêu cầu">{{ request.actor || '—' }}</td>
            <td data-label="Loại">{{ request.operation === 'PDF' ? 'Xuất PDF' : 'In trình duyệt' }}</td>
            <td data-label="Số bản yêu cầu">{{ kg.format(request.items.reduce((sum, item) => sum + item.copies, 0)) }}</td>
            <td data-label="Thao tác"><va-button preset="secondary" :disabled="busy" @click="restore(request)">Mở lại yêu cầu</va-button></td>
          </tr></tbody>
        </table>
      </div>
      <div v-if="historyPage > 1 || historyMore" class="dist-row">
        <va-button preset="secondary" :disabled="historyPage <= 1" @click="historyPage--">Trước</va-button><span>Trang {{ historyPage }}</span>
        <va-button preset="secondary" :disabled="!historyMore" @click="historyPage++">Sau</va-button>
      </div>
    </dialog>

    <dialog ref="fullPreview" class="studio-dialog dist-card full-preview" aria-labelledby="full-preview-title">
      <SectionHeading id="full-preview-title" icon="visibility" title="Xem trước nhãn">
        <button type="button" class="icon-button" aria-label="Đóng bản xem trước" @click="fullPreview?.close()"><span class="material-icons" aria-hidden="true">close</span></button>
      </SectionHeading>
      <LabelPreview v-if="snapshot && form && previewGroup" :configuration="form" :snapshot="snapshot" :group="previewGroup" />
    </dialog>
  </main>
</template>

<style scoped>
.label-studio {
  --studio-line: #d5e3eb;
  --studio-surface: #fafcfd;
  --studio-aqua: #e3f4f3;
  --studio-gap: clamp(10px, 1vw, 18px);
  --stage-height: clamp(330px, calc(70dvh - 250px), 516px);
  --studio-growth: clamp(0px, (100dvh - 900px) / 2, 90px);
  container-type: inline-size;
  width: 100%;
  max-width: none;
  padding: 11px clamp(14px, 1.5vw, 28px) 10px;
  font-size: 13px;
}
.studio-content { display: grid; align-content: start; gap: 12px; min-width: 0; }
.studio-header, .studio-title, .workflow, .workflow li, .lot-meta, .lot-meta > span,
.studio-card :deep(.dist-section-heading), .print-totals, .print-actions, .pdf-actions,
.editor-actions, .queue-template, .queue-actions, .preview-summary > span, .group-select {
  display: flex;
  align-items: center;
}
.studio-header { flex-wrap: wrap; gap: 12px; padding: 0 12px 2px; }
.studio-title { flex: 1; gap: 14px; min-width: 0; }
.studio-title .dist-icon { width: 56px; height: calc(58px + var(--studio-growth) * .12); border-radius: 14px; font-size: 33px; }
.studio-title h1 { margin: 0 0 3px; font-size: clamp(23px, 1.65vw, 32px); font-weight: 700; line-height: 1.18; letter-spacing: -.045em; }
.studio-title p { font-size: 12px; line-height: 1.45; }
.workflow { gap: clamp(8px, 1vw, 16px); margin: 0; padding: 0; list-style: none; }
.workflow li { gap: 7px; font-size: 12px; white-space: nowrap; }
.workflow li span { display: grid; place-items: center; width: 27px; height: 27px; border-radius: 50%; color: #33475b; background: #d5dfe8; font-weight: 700; }
.workflow li:is([data-complete=true], [aria-current=step]) span { color: white; }
.workflow li[data-complete=true] span { background: var(--app-success); }
.workflow li[aria-current=step] span { background: var(--app-primary-dark); }
.workflow li:is([data-complete=true], [aria-current=step]) { font-weight: 700; }
.workflow li:not(:last-child)::after { width: clamp(16px, 2.7vw, 51px); height: 2px; margin-left: 3px; background: var(--studio-line); content: ''; }
.workflow li[data-complete=true]::after { background: var(--app-primary); }
.workflow i { color: var(--app-success); font-size: 16px; }
.history-button { margin-inline-start: clamp(0px, 1.2vw, 22px); white-space: nowrap; box-shadow: 0 3px 7px #084c4920; }

.labels-grid { display: grid; grid-template-columns: minmax(0, 1.23fr) minmax(0, 1fr); gap: var(--studio-gap); }
.editor-column { display: grid; align-content: start; gap: 9px; min-width: 0; }
.studio-card, .print-bar { border-color: var(--studio-line); border-radius: 13px; background: var(--studio-surface); box-shadow: 0 3px 15px #264d5810; }
.studio-card { display: grid; align-content: start; gap: 8px; padding: 9px 13px 11px; }
.studio-card :deep(.dist-section-heading) { gap: 8px; }
.studio-card :deep(.dist-section-heading .dist-icon) { width: 33px; height: 33px; border-radius: 9px; font-size: 21px; }
.studio-card :deep(h2) { font-size: clamp(17px, 1.25vw, 21px); font-weight: 700; line-height: 1.25; letter-spacing: -.045em; }
.lot-summary { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 8px 10px; border: 1px solid var(--studio-line); border-radius: 12px; }
.lot-image { display: grid; place-items: center; width: clamp(60px, 5.5vw, 94px); height: calc(64px + var(--studio-growth) * .15); border-radius: 10px; background: var(--studio-aqua); color: var(--app-primary-dark); font-size: 30px; }
.lot-image[data-species=SHRIMP] { background: url('../../assets/label-shrimp.webp') center / cover; }
/*! DFC_5237 by Pattaya Patrol, cropped and resized, CC BY-SA 4.0.
    https://www.flickr.com/photos/194424926@N05/55184394632/
    https://creativecommons.org/licenses/by-sa/4.0/ */
.lot-image[data-species=CRAB] { background: url('../../assets/label-crab.webp') center / cover; }
.lot-data { min-width: 0; }
.lot-data > strong { display: block; margin-bottom: 6px; color: var(--app-primary-dark); font-size: 16px; overflow-wrap: anywhere; }
.lot-meta { flex-wrap: wrap; gap: 4px clamp(8px, 1vw, 18px); }
.lot-meta > span { gap: 5px; min-width: 0; overflow-wrap: anywhere; }
.lot-meta i { font-size: 18px; color: var(--app-primary-dark); }
.lot-actions { display: grid; justify-items: end; gap: 5px; }
.lot-actions .dist-badge { min-height: 22px; padding: 3px 8px; font-size: 11px; }
.label-studio :is(.dist-button, .dist-primary) { border-color: var(--app-primary); white-space: nowrap; }
:where(.label-studio) :is(button:disabled, fieldset[disabled] button) { opacity: .55; cursor: not-allowed; }
.lot-actions button, .editor-actions button { min-height: 37px; padding-inline: 9px; }
.editor-actions button { gap: 5px; font-size: 12px; }
.editor-actions button.dist-primary:disabled { color: var(--app-primary-dark); background: var(--studio-aqua); border-color: #b1d8d5; opacity: 1; }

fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.editor { gap: calc(8px + var(--studio-growth) * .04); }
.editor-fields { display: grid; gap: calc(8px + var(--studio-growth) * .055); }
.editor-options { display: grid; grid-template-columns: minmax(0, 1.95fr) minmax(0, 1fr); border-top: 1px solid var(--studio-line); border-radius: 11px; }
.template-field, .size-field { display: grid; align-content: start; gap: 6px; padding: 6px 10px 0; min-width: 0; }
.size-field { border-left: 1px solid var(--studio-line); padding-bottom: 7px; }
.editor h3, .editor .dist-field { color: var(--app-ink); font-size: 12px; line-height: 1.3; letter-spacing: -.015em; font-weight: 700; }
.editor :is(h3, .size-field label > span) { display: flex; align-items: center; gap: 5px; }
.editor :is(h3, label, summary) i { color: var(--app-primary-dark); font-size: 16px; }
.templates { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.template-card {
  position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px;
  min-width: 0; min-height: calc(126px + var(--studio-growth) * .53); padding: 10px 4px 6px; border: 1px solid var(--studio-line); border-radius: 10px;
  color: inherit; background: var(--app-surface-muted); text-align: center; line-height: 1.2;
}
button.template-card:hover, .template-card[aria-pressed=true] { border-color: var(--app-primary-dark); background: var(--studio-aqua); }
.template-card[aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--app-primary-dark); }
.template-card strong { font-size: 11px; min-height: 1.4em; }
.template-card small, .queue-version { width: fit-content; padding: 1px 6px; border-radius: 6px; color: var(--app-success); background: var(--app-success-soft); font-size: 10px; font-weight: 700; }
.chosen-template { position: absolute; z-index: 1; top: -7px; right: -4px; display: grid; place-items: center; width: 25px; height: 25px; border: 2px solid white; border-radius: 50%; background: var(--app-primary-dark); color: white; font-size: 15px; }
.template-art { display: grid; place-items: center; width: min(100%, 104px); height: calc(80px + var(--studio-growth) * .36); }
.template-art :deep(svg) { max-height: calc(80px + var(--studio-growth) * .36); width: auto; max-width: 100%; border-radius: 4px; }
.measurements, .advanced-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.size-field .dist-field { gap: 4px; }
.size-field .dist-field :is(input, select) { min-height: 35px; padding: 5px 7px; font-size: 13px; font-weight: 650; }
.size-field h3 { margin-top: 3px; }
.display-fields { padding: 2px 10px 0; }
.display-options { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 3px 8px; }
.display-options label { display: flex; align-items: center; gap: 4px; min-height: calc(27px + var(--studio-growth) * .06); font-size: 11px; cursor: pointer; }
.label-studio input:is([type=checkbox], [type=radio]) { width: 16px; height: 16px; margin: 0; accent-color: var(--app-primary-dark); vertical-align: middle; }
.advanced, .version-strip { border: 1px solid var(--studio-line); border-radius: 9px; }
.advanced summary, .pdf-menu summary { display: flex; gap: 7px; align-items: center; list-style: none; }
.advanced summary::-webkit-details-marker, .pdf-menu summary::-webkit-details-marker { display: none; }
.advanced summary { padding: 0 12px; min-height: calc(35px + var(--studio-growth) * .06); color: var(--app-ink); font-weight: 700; }
.advanced summary i { font-size: 19px; }
.disclosure { margin-inline-start: auto; }
.advanced[open] .disclosure { transform: rotate(180deg); }
.advanced-fields { gap: 10px; padding: 8px 12px 12px; }
.advanced-fields .dist-field { align-content: start; }
.advanced-fields small, .preview-error { color: var(--app-danger); }
.version-strip { display: flex; align-items: center; flex-wrap: wrap; gap: 7px 9px; padding: calc(6px + var(--studio-growth) * .045) 6px; background: var(--app-surface-muted); }
.version-dot { display: grid; place-items: center; width: 33px; height: 34px; flex: 0 0 auto; border-radius: 9px; color: var(--app-success); background: var(--app-success-soft); }
.version-dot[data-dirty=true] { color: var(--app-warning); background: var(--app-warning-soft); }
.version-dot::before { width: 13px; height: 13px; border-radius: 50%; background: currentColor; content: ''; }
.version-copy { min-width: 100px; flex: 1; line-height: 1.38; }
.version-copy strong { font-size: 12px; }
.version-copy small { display: block; margin-top: 2px; color: var(--app-muted); font-size: 11px; }
.version-state { color: var(--app-success); white-space: nowrap; }
.version-state[data-dirty=true] { color: var(--app-warning); }
.editor-actions { margin-left: auto; gap: 7px; }

.live-preview { position: sticky; top: calc(var(--app-header-height) + 10px); align-self: start; scroll-margin-top: 72px; }
.compact-select { max-width: 100%; min-height: 34px; padding: 4px 8px; border: 1px solid var(--app-control-line); border-radius: 8px; color: var(--app-ink); background: var(--app-surface); font: inherit; font-size: 12px; font-weight: 650; }
.preview-stage { --label-width: var(--label-actual-width); position: relative; min-width: 0; height: var(--stage-height); border-radius: 11px; background: var(--studio-aqua); }
.preview-stage[data-view=fit] { --label-width: 100%; }
.preview-scroll { display: grid; place-items: safe center; height: 100%; overflow: auto; padding: 8px 54px; }
.preview-scroll:focus-visible { outline: 2px solid var(--app-primary-dark); outline-offset: -3px; }
.preview-sheet { width: min(var(--label-width), 100%, calc((var(--stage-height) - 16px) * var(--label-ratio))); zoom: var(--preview-zoom); }
.preview-sheet :deep(svg) { width: 100%; max-height: none; border-radius: 10px; box-shadow: 0 4px 15px #053c423a; }
.preview-sheet :deep(.label-preview > .dist-error) { display: none; }
.zoom-controls { position: absolute; top: 12px; right: 11px; display: grid; justify-items: center; gap: 4px; font-weight: 700; }
.zoom-controls output { line-height: 1; margin-top: 5px; }
.zoom-controls button:last-child { margin-top: 7px; }
.icon-button { display: inline-grid; place-items: center; flex: 0 0 auto; width: 39px; height: 39px; border: 1px solid transparent; border-radius: 9px; color: var(--app-primary-dark); background: var(--app-surface); }
.icon-button .material-icons { font-size: 21px; }
.icon-button:hover:not(:disabled) { border-color: var(--app-primary); background: var(--app-primary-soft); }
.zoom-controls .icon-button { box-shadow: 0 4px 12px #063e432a; }
.preview-summary { display: grid; grid-template-columns: 1fr 1fr; align-items: center; gap: 8px; margin: 3px 0 5px; padding: 9px 10px; border-radius: 11px; background: var(--app-info-soft); line-height: 1.4; }
.preview-summary > span { min-width: 0; gap: 9px; padding-inline: 7px; }
.preview-summary > span + span { border-left: 1px solid #bbd8e9; padding-left: 14px; }
.preview-summary i { color: var(--app-primary-dark); font-size: 24px; }
.preview-error { font-size: 12px; }
.group-select { gap: 8px; flex-wrap: wrap; }
.preview-empty { min-height: 148px; align-content: center; }

.queue { gap: 5px; padding-top: 6px; }
.queue-table { border: 1px solid var(--studio-line); border-radius: 10px; }
.queue-table .dist-table { min-width: 720px; }
.queue-table .dist-table th { background: var(--studio-surface); border-top: 0; color: var(--app-ink); font-size: 11px; }
.queue-table :is(th, td) { padding: 4px 9px; }
.queue-table tbody tr[data-included=true] { background: var(--studio-aqua); }
.queue-template { gap: clamp(7px, 1.25vw, 21px); }
.queue-template :deep(.label-preview) { width: 36px; flex: 0 0 auto; }
.queue-template :deep(svg) { width: 100%; max-height: 43px; border-radius: 3px; }
.queue-table .queue-version { color: var(--app-success); margin: 2px 0 0; padding: 1px 5px; font-size: 10px; }
.queue-table .queue-version[data-draft=true] { color: var(--app-warning); background: var(--app-warning-soft); }
.queue-lot { color: var(--app-primary-dark); }
.copies { width: min(100%, 104px); }
.queue-actions { gap: 6px; }
.edit-queue { border-color: #a8dcd7; background: var(--studio-aqua); }
.remove-queue { border-color: #f1c2bf; color: var(--app-danger); background: var(--app-danger-soft); }
.remove-queue:hover:not(:disabled) { border-color: var(--app-danger); color: var(--app-danger); background: var(--app-danger-soft); }
.queue-note { font-size: 11px; }

.print-bar { position: sticky; bottom: 8px; z-index: 2; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 12px 9px 16px; margin-top: 10px; }
.print-totals { flex-wrap: wrap; gap: 6px; font-size: 15px; }
.print-totals i { color: var(--app-primary-dark); font-size: 23px; margin-right: 3px; }
.print-actions { gap: clamp(8px, 1.1vw, 18px); margin-left: auto; }
.print-actions > button { min-width: 140px; }
.pdf-actions { position: relative; border: 1px solid var(--app-primary); border-radius: 9px; background: var(--app-surface); }
.pdf-actions button { min-width: 106px; min-height: 39px; border: 0; border-radius: 8px 0 0 8px; }
.pdf-menu summary { min-height: 36px; padding-inline: 7px; margin-right: 2px; border-left: 1px solid var(--studio-line); }
.pdf-options { position: absolute; right: 0; bottom: calc(100% + 4px); z-index: 2; min-width: 213px; margin: 0; padding: 10px; border: 1px solid var(--studio-line); border-radius: 10px; background: var(--app-surface); box-shadow: var(--app-shadow); }
.pdf-options legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.pdf-options label { display: flex; align-items: center; gap: 7px; min-height: 34px; cursor: pointer; }

.studio-dialog { width: min(600px, calc(100vw - 28px)); max-height: min(780px, 88dvh); padding: 14px; color: var(--app-ink); }
.studio-dialog[open] { display: grid; gap: 10px; }
.studio-dialog::backdrop { background: #062f3890; }
.studio-dialog :deep(.dist-section-heading) { align-items: center; }
.history-dialog { width: min(840px, calc(100vw - 28px)); }
.history-dialog .dist-table { min-width: 600px; }
.version-list { display: grid; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--studio-line); }
.version-list > button { justify-self: start; }
.full-preview :deep(svg) { width: auto; max-width: 100%; max-height: 70dvh; }
.code-options { display: grid; gap: 5px; max-height: 45dvh; padding: 0; margin: 0; list-style: none; overflow: auto; }
.code-options button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; border: 1px solid var(--studio-line); border-radius: 9px; background: var(--app-surface-muted); color: inherit; text-align: left; }
.code-options button:is(:hover, [aria-pressed=true]) { border-color: var(--app-primary); background: var(--studio-aqua); }
.code-option-copy { display: grid; flex: 1; min-width: 0; }
.code-option-copy small { color: var(--app-muted); overflow-wrap: anywhere; }

@media (min-width: 1024px) {
  .label-studio { display: grid; grid-template-rows: minmax(0, 1fr) auto; height: calc(100dvh - var(--app-header-height)); }
  .studio-content { margin-inline: -4px; padding: 0 4px 4px; overflow: auto; scroll-padding: 10px; }
  .live-preview { top: 0; }
  .live-preview:has(.preview-stage) { min-height: calc(var(--stage-height) + 127px); }
  .print-bar { bottom: auto; margin-top: 4px; }
}
@container (max-width: 1200px) {
  .studio-header { gap: 8px; }
  .workflow { gap: 8px; }
  .workflow li { gap: 4px; }
  .workflow li:not(:last-child)::after { width: 16px; }
  .history-button { margin-inline-start: 0; }
  .studio-card { gap: 7px; padding-block: 8px 9px; }
  .studio-card :deep(.dist-section-heading .dist-icon) { width: 30px; height: 30px; }
  .lot-summary { padding-block: 7px; }
  .lot-image { height: 57px; }
  .lot-actions { gap: 4px; }
  .lot-actions .dist-badge { min-height: 20px; }
  .lot-actions button { min-height: 33px; padding-block: 4px; }
  .editor-fields { gap: 7px; }
  .template-card { min-height: 116px; }
  .template-art { height: 72px; }
  .template-art :deep(svg) { max-height: 72px; }
  .display-options label { min-height: 24px; }
  .advanced summary { min-height: 33px; }
}
@container (min-width: 1300px) {
  .preview-stage[data-view=auto] { --label-width: 100%; }
}
@container (max-width: 870px) {
  .studio-header { justify-content: space-between; padding-inline: 0; }
  .workflow { order: 1; flex-basis: 100%; }
  .labels-grid { grid-template-columns: minmax(0, 1fr); }
  .live-preview { position: static; }
}
@container (max-width: 525px) {
  .studio-title { flex-basis: 100%; }
  .studio-title .dist-icon { width: 44px; height: 44px; font-size: 26px; }
  .studio-title p { font-size: 11px; }
  .workflow { flex-wrap: wrap; }
  .workflow li { font-size: 10px; }
  .workflow li:not(:last-child)::after { width: 7px; }
  .workflow li span { width: 23px; height: 23px; }
  .lot-summary { grid-template-columns: auto minmax(0, 1fr); }
  .lot-actions { grid-column: 1 / -1; grid-auto-flow: column; justify-content: end; align-items: center; }
  .editor-options { grid-template-columns: minmax(0, 1fr); }
  .size-field { border: 0; padding-top: 7px; }
  .advanced-fields { grid-template-columns: minmax(0, 1fr); }
  .editor-actions { width: 100%; }
  .editor-actions button { flex: 1; min-width: 0; padding-inline: 3px; font-size: 11px; }
  .editor-actions button .material-icons { font-size: 16px; }
  .preview-scroll { padding-inline: 38px; }
  .zoom-controls { right: 5px; }
  .zoom-controls .icon-button { width: 32px; height: 34px; }
  .queue-table { border: 0; }
  .queue-table .dist-table { min-width: 0; }
  .print-totals { font-size: 13px; }
  .print-actions > button { min-width: 91px; }
  .label-studio { scroll-padding-bottom: 120px; }
}
</style>
