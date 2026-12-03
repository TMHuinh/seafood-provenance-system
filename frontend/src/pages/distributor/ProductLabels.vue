<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { VaButton, VaInput, VaSelect, VaTextarea } from 'vuestic-ui'
import { api } from '../../api/client'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LabelPreview from './LabelPreview.vue'
import SectionHeading from './SectionHeading.vue'
import { SPECIES_LABELS } from '../../types'
import {
  browserPrintPlan, defaults, fromSpecification, groupName, groups, sizes,
  type LabelConfig, type LabelDocument, type LabelGroup, type LabelSnapshot, type LabelSource, type LabelVersion,
} from './labels'
import { date, errorMessage, isQrPublic, kg, labels, shortCode, useClock, type DistributorQr } from './workspace'

interface LabelRecord { source: LabelSource; versions: LabelVersion[] }
interface PrintItem { versionId: string; version: number; group: LabelGroup['name']; copies: number; code: string; lotCode: string }
type PdfMode = 'templates' | 'all-copies'
interface PrintRequest { id: string; operation: 'PDF' | 'PRINT'; pdfMode?: PdfMode | null; created_at: string; actor: string; items: PrintItem[] }
interface Selected { record: LabelRecord; qr: DistributorQr; versionId?: string }
interface Queued { code: string; version: LabelVersion; group: LabelGroup; copies: number }

const route = useRoute()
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
const choosePdfMode = ref(false)
const now = useClock()
const history = ref<PrintRequest[]>([])
const historyPage = ref(1)
const historyMore = ref(false)
const busy = ref(false)
const error = ref('')
const message = ref('')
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
]
const validWeight = computed(() => !!form.value && !!current.value && Number.isFinite(form.value.netKg) &&
  form.value.netKg > 0 && form.value.netKg <= current.value.record.source.totalKg &&
  Math.round(form.value.netKg * 1000) / 1000 === form.value.netKg)
const validSize = computed(() => !!form.value && Number.isFinite(form.value.width) && Number.isFinite(form.value.height) &&
  form.value.width >= 50 && form.value.width <= 210 && Math.round(form.value.width * 10) / 10 === form.value.width &&
  form.value.height >= 70 && form.value.height <= 297 && Math.round(form.value.height * 10) / 10 === form.value.height)
const snapshot = computed<LabelSnapshot | undefined>(() => {
  if (!source.value || !form.value || !validWeight.value || !validSize.value) return undefined
  if (!dirty.value && loadedVersion.value) return loadedVersion.value.snapshot
  const weights = groups(source.value.totalKg, form.value.netKg)
  return { source: source.value, groups: weights, templateVersion: 1, brandName: 'Thủy sản Xanh', scanText: 'Quét QR để xem nguồn gốc' }
})
const previewGroup = computed(() => snapshot.value?.groups.find(g => g.name === draftGroup.value) || snapshot.value?.groups[0])
const totalCopies = computed(() => queued.value.reduce((sum, item) => sum + Number(item.copies), 0))
const printPlan = computed(() => browserPrintPlan(queued.value.map(item => item.copies)))
const pdfPages = computed(() => pdfMode.value === 'all-copies' ? totalCopies.value : queued.value.length)
const suggestedWeight = computed(() => current.value ? fromSpecification(current.value.record.source.specification) : 0)
const validQueue = computed(() => queued.value.length > 0 && queued.value.length <= 50 && totalCopies.value <= 5000 &&
  queued.value.every(item => Number.isInteger(item.copies) && item.copies > 0))
const hasUnavailableQr = computed(() => queued.value.some(item => {
  const qr = selected.value[item.code]?.qr
  return !qr || !isQrPublic(qr, now.value)
}))
const canPrint = computed(() => validQueue.value && !hasUnavailableQr.value)
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchVersion = 0
let disposed = false
let retrySave: { key: string; id: string } | undefined
let retryPrint: { key: string; id: string } | undefined

async function findCodes() {
  const token = ++searchVersion
  searching.value = true
  try {
    const result = await api.get<{ items: DistributorQr[]; total: number }>('/distributor/qr?' +
      new URLSearchParams({ search: search.value, page: String(page.value) }))
    if (token === searchVersion) { rows.value = result.items; availableTotal.value = result.total }
  } catch (cause) { if (token === searchVersion) error.value = errorMessage(cause) }
  finally { if (token === searchVersion) searching.value = false }
}
watch(search, () => {
  clearTimeout(searchTimer); searchVersion++
  searchTimer = setTimeout(() => page.value === 1 ? void findCodes() : (page.value = 1), 250)
})
watch(page, findCodes, { immediate: true })
async function getHistory() {
  const requestedPage = historyPage.value
  try {
    const data = await api.get<{ items: PrintRequest[]; hasMore: boolean }>(`/distributor/labels/print-requests?page=${requestedPage}`)
    if (!disposed && requestedPage === historyPage.value) { history.value = data.items; historyMore.value = data.hasMore }
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
}
watch(historyPage, getHistory, { immediate: true })
onScopeDispose(() => { disposed = true; searchVersion++; clearTimeout(searchTimer) })

function openVersion(code: string, id?: string) {
  const entry = selected.value[code]
  if (!entry) return
  active.value = code; draftGroup.value = 'STANDARD'; previewOverflow.value = false
  entry.versionId = id
  const version = entry.record.versions.find(v => v.id === id)
  form.value = version ? { ...version.configuration } : defaults(entry.record.source)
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
  busy.value = true; error.value = ''; message.value = ''
  try {
    const entry = await fetchCode(code, row)
    if (!disposed && active.value !== code) openVersion(code, entry.versionId)
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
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
function append(code: string, version: LabelVersion) {
  for (const group of version.snapshot.groups) {
    if (!queued.value.some(item => item.version.id === version.id && item.group.name === group.name)) {
      queued.value.push({ code, version, group, copies: Math.min(5000, group.suggested) })
    }
  }
  message.value = 'Đã thêm phiên bản vào danh sách in.'
}
async function save() {
  if (!active.value || !form.value || busy.value || !previewGroup.value || previewOverflow.value) return
  busy.value = true; error.value = ''; message.value = ''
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
    message.value = 'Đã lưu phiên bản ' + version.version + '.'
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
async function restore(request: PrintRequest) {
  if (busy.value) return
  busy.value = true; error.value = ''; message.value = ''
  try {
    const restored: Queued[] = []
    const entries = new Map<string, Selected>()
    for (const item of request.items) {
      const entry = entries.get(item.code) ?? await fetchCode(item.code)
      entries.set(item.code, entry)
      let version = entry.record.versions.find(value => value.id === item.versionId)
      if (!version) {
        entry.record = await api.get<LabelRecord>('/distributor/labels/' + item.code)
        version = entry.record.versions.find(value => value.id === item.versionId)
      }
      const group = version?.snapshot.groups.find(value => value.name === item.group)
      if (!version || !group) throw new Error('Không tìm thấy phiên bản đã dùng trong yêu cầu in.')
      restored.push({ code: item.code, version, group, copies: item.copies })
    }
    if (disposed) return
    queued.value = restored
    choosePdfMode.value = request.operation === 'PDF' && !request.pdfMode
    pdfMode.value = request.operation === 'PDF' ? request.pdfMode ?? '' : 'templates'
    if (restored[0]) openVersion(restored[0].code, restored[0].version.id)
    message.value = 'Đã mở lại các phiên bản và số bản của yêu cầu in.'
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
async function output(operation: 'PDF' | 'PRINT') {
  if (busy.value || !canPrint.value || (operation === 'PDF' && !pdfMode.value)) return
  busy.value = true; error.value = ''; message.value = ''
  try {
    const documents: LabelDocument[] = queued.value.map(item => ({
      template: { configuration: item.version.configuration, snapshot: item.version.snapshot, group: item.group },
      copies: item.copies,
    }))
    const items = queued.value.map(item => ({ versionId: item.version.id, group: item.group.name, copies: item.copies }))
    const mode = pdfMode.value || 'templates'
    const pageCount = pdfPages.value
    const qrs = await Promise.all([...new Set(queued.value.map(item => item.code))].map(fetchQr))
    if (disposed) return
    if (qrs.some(qr => !isQrPublic(qr, Date.now()))) throw new Error('Chỉ có thể in hoặc xuất PDF khi mã QR đang công khai.')
    const renderer = await import('./labels-print')
    const prepared = await renderer.prepareLabels(documents)
    const bytes = operation === 'PDF' ? await renderer.labelPdf(documents, prepared, mode) : null
    if (disposed) return
    const request = { operation, items, ...(operation === 'PDF' && { pdfMode: mode }) }
    const key = JSON.stringify(request)
    if (retryPrint?.key !== key) retryPrint = { key, id: crypto.randomUUID() }
    await api.post('/distributor/labels/print-requests', { ...request, requestId: retryPrint.id })
    if (disposed) return
    retryPrint = undefined
    if (historyPage.value === 1) void getHistory()
    else historyPage.value = 1
    if (bytes) renderer.downloadPdf(bytes)
    else await renderer.printLabels(documents, prepared)
    message.value = operation === 'PDF'
      ? `Đã tạo PDF ${kg.format(pageCount)} trang.`
      : 'Đã gửi yêu cầu mở hộp thoại in. Số bản thực tế đã in chưa được xác minh.'
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
</script>

<template>
  <main class="dist label-studio">
    <div class="label-studio-content" tabindex="0" role="region" aria-label="Cấu hình và lịch sử nhãn">
    <PageHeader title="In nhãn sản phẩm" description="Thiết kế nhãn theo chuyến, lưu phiên bản và in theo khổ thực tế.">
      <template #actions><a v-if="previewGroup" href="#label-live-preview" class="dist-link mobile-preview">Xem trước ↓</a></template>
    </PageHeader>
    <div class="dist-stack">
      <p v-if="error" class="dist-error" role="alert">{{ error }}</p>
      <p v-if="message" class="message" role="status">{{ message }}</p>
      <div class="labels-grid">
        <div class="dist-stack">
          <section class="dist-card dist-pad dist-stack" aria-labelledby="label-source-title">
            <SectionHeading id="label-source-title" icon="local_shipping" title="Chọn chuyến hàng" description="Chọn mã QR của chuyến đã đóng gói để tạo nhãn." />
            <va-input v-model="search" type="search" label="Tìm mã QR, mã lô hoặc mã chuyến" input-aria-label="Tìm mã QR, mã lô hoặc mã chuyến" maxlength="160" placeholder="Nhập mã hoặc nguồn nuôi">
              <template #prependInner><span class="material-icons" aria-hidden="true">search</span></template>
            </va-input>
            <p v-if="searching" class="dist-muted" role="status">Đang tải chuyến hàng…</p>
            <p v-else-if="!rows.length" class="dist-muted">Không tìm thấy mã QR phù hợp.</p>
            <ul v-else class="code-options">
              <li v-for="row in rows" :key="row.trace_code">
                <button type="button" :disabled="busy || !row.packaging" :aria-pressed="row.trace_code === active" @click="choose(row.trace_code, row)">
                  <span class="material-icons dist-icon" aria-hidden="true">inventory_2</span>
                  <span class="code-option-copy"><strong :title="row.trace_code">{{ shortCode(row.trace_code) }}</strong><small>{{ SPECIES_LABELS[row.species] || row.species }} · {{ row.packaging ? kg.format(row.packaging.quantity) + ' kg' : 'Chưa có hồ sơ đóng gói' }}</small><small :title="row.transport_code">{{ shortCode(row.transport_code) }}</small></span>
                  <span class="dist-badge" :data-state="row.display_status">{{ labels[row.display_status] }}</span>
                </button>
              </li>
            </ul>
            <div v-if="availablePages > 1" class="dist-row dist-between">
              <va-button preset="secondary" :disabled="page <= 1 || searching" @click="page--">Trước</va-button><span>Trang {{ page }} / {{ availablePages }}</span>
              <va-button preset="secondary" :disabled="page >= availablePages || searching" @click="page++">Sau</va-button>
            </div>
          </section>
          <section v-if="form && current" class="dist-card dist-pad dist-stack" aria-labelledby="config-title">
            <SectionHeading id="config-title" icon="layers" title="Thông tin & mẫu nhãn" description="Cấu hình nhãn cho lô hàng đã chọn.">
              <span class="dist-badge" :data-state="current.qr.display_status">{{ labels[current.qr.display_status] }}</span>
            </SectionHeading>
            <p class="label-source-note"><span class="material-icons" aria-hidden="true">info</span><span>{{ current.record.source.lotCode }} · {{ kg.format(current.record.source.totalKg) }} kg đã đóng gói · {{ current.record.source.specification }}</span></p>
            <form id="label-configuration" class="dist-stack" @submit.prevent="save">
              <fieldset :disabled="busy">
                  <va-select v-if="current.record.versions.length" :model-value="current.versionId || ''" label="Phiên bản đã lưu" aria-label="Phiên bản đã lưu"
                    :options="[{ value: '', label: 'Cấu hình mới' }, ...current.record.versions.map(version => ({ value: version.id, label: `Phiên bản ${version.version} · ${date(version.created_at, true)}` }))]"
                    value-by="value" text-by="label" @update:model-value="openVersion(active, String($event || '') || undefined)" />
                <va-input v-model="form.commercialName" label="Tên thương mại (tùy chọn)" input-aria-label="Tên thương mại (tùy chọn)" maxlength="100" placeholder="Ví dụ: Tôm sú loại đặc biệt" />
                <div class="label-fields">
                <div class="label-weight">
                  <va-input v-model.number="form.netKg" type="text" inputmode="decimal" label="Khối lượng tịnh mỗi bao (kg)" input-aria-label="Khối lượng tịnh mỗi bao (kg)" required />
                  <p v-if="suggestedWeight && Number(form.netKg) !== suggestedWeight" class="dist-muted">Quy cách lô hàng gợi ý {{ kg.format(suggestedWeight) }} kg/bao. Nhãn sẽ dùng giá trị đang nhập.</p>
                  <p v-if="!validWeight && form.netKg" class="weight-error">Nhập khối lượng lớn hơn 0, tối đa {{ kg.format(current.record.source.totalKg) }} kg và dùng tối đa 3 chữ số thập phân.</p>
                </div>
                  <va-input v-model="form.expiry" type="date" :min="current.record.source.packagedDate || undefined" label="Hạn sử dụng (tùy chọn)" input-aria-label="Hạn sử dụng (tùy chọn)" />
                </div>
                <va-textarea v-model="form.storage" label="Hướng dẫn bảo quản (tùy chọn)" input-aria-label="Hướng dẫn bảo quản (tùy chọn)" maxlength="180" rows="2" />
                <div class="label-fields">
                  <va-select v-model="form.template" :options="templateOptions" value-by="value" text-by="label" label="Mẫu nhãn" aria-label="Mẫu nhãn" />
                  <va-select :model-value="chosenSize" :options="sizeOptions" value-by="value" text-by="label" label="Khổ nhãn" aria-label="Khổ nhãn" @update:model-value="useSize" />
                </div>
                <div class="label-fields">
                  <va-input v-model.number="form.width" type="text" inputmode="decimal" label="Rộng (mm)" input-aria-label="Rộng (mm)" required />
                  <va-input v-model.number="form.height" type="text" inputmode="decimal" label="Cao (mm)" input-aria-label="Cao (mm)" required />
                </div>
                <div class="dist-row">
                  <label><input v-model="form.showHarvest" type="checkbox" /> Ngày thu hoạch</label>
                  <label><input v-model="form.showPackaging" type="checkbox" /> Ngày đóng gói</label>
                </div>
              </fieldset>
              <div class="dist-row">
                <va-button preset="secondary" icon="add" :disabled="busy || dirty || !loadedVersion" @click="loadedVersion && append(active, loadedVersion)">Thêm vào danh sách in</va-button>
              </div>
            </form>
          </section>
        </div>
        <section id="label-live-preview" class="dist-card dist-pad dist-stack live-preview" aria-labelledby="preview-title">
          <SectionHeading id="preview-title" icon="visibility" title="Xem trước nhãn" description="Cập nhật theo cấu hình và khổ nhãn đã chọn.">
            <span v-if="form" class="label-dimensions">{{ form.width }} × {{ form.height }} mm</span>
          </SectionHeading>
          <template v-if="snapshot && form && previewGroup">
            <div class="preview-groups dist-row" role="group" aria-label="Nhóm nhãn">
              <button v-for="group in snapshot.groups" :key="group.name" type="button" :aria-pressed="group.name === previewGroup.name" @click="draftGroup = group.name">
                {{ groupName[group.name] }} · {{ kg.format(group.suggested) }} × {{ kg.format(group.netKg) }} kg
              </button>
            </div>
            <LabelPreview :configuration="form" :snapshot="snapshot" :group="previewGroup" @overflow="previewOverflow = $event" />
            <p class="label-source-note"><span class="material-icons" aria-hidden="true">qr_code_2</span><span>{{ labels[current?.qr.display_status || ''] || 'Trạng thái công khai chưa xác định' }} · {{ kg.format(previewGroup.suggested) }} nhãn gợi ý cho nhóm {{ groupName[previewGroup.name].toLowerCase() }}</span></p>
          </template>
          <EmptyState v-else :title="form ? 'Nhập khối lượng tịnh và khổ nhãn hợp lệ' : 'Chưa chọn chuyến hàng'" />
        </section>
      </div>
      <section class="dist-card dist-pad dist-stack" aria-labelledby="print-queue-title">
        <div class="dist-row dist-between">
          <SectionHeading id="print-queue-title" icon="print" title="Danh sách in" description="In ở tỷ lệ 100% để giữ đúng kích thước nhãn." />
        </div>
        <EmptyState v-if="!queued.length" title="Chưa có nhãn trong danh sách in" description="Lưu cấu hình rồi thêm phiên bản cần in. Có thể thêm nhiều chuyến." />
        <div v-else class="dist-table-wrap">
          <table class="dist-table dist-responsive">
            <thead><tr><th scope="col">Lô / phiên bản</th><th scope="col">Nhóm nhãn</th><th scope="col">Khổ</th><th scope="col">Số bản in</th><th scope="col">Thao tác</th></tr></thead>
            <tbody><tr v-for="(item,index) in queued" :key="item.version.id + item.group.name">
              <td data-label="Lô / phiên bản"><div>{{ item.version.snapshot.source.lotCode }} · v{{ item.version.version }}
                <small v-if="selected[item.code] && !isQrPublic(selected[item.code]!.qr, now)">QR hiện không công khai</small></div></td>
              <td data-label="Nhóm">{{ groupName[item.group.name] }} · {{ kg.format(item.group.netKg) }} kg</td>
              <td data-label="Khổ">{{ item.version.configuration.width }} × {{ item.version.configuration.height }} mm</td>
              <td data-label="Số bản in"><label class="dist-field"><input v-model.number="item.copies" :aria-label="`Số bản in · ${item.version.snapshot.source.lotCode} · v${item.version.version} · ${groupName[item.group.name]}`" type="number" step="1" min="1" max="5000" :disabled="busy" /></label></td>
              <td data-label="Thao tác"><va-button preset="secondary" :disabled="busy" @click="queued.splice(index, 1)">Bỏ khỏi danh sách</va-button></td>
            </tr></tbody>
          </table>
        </div>
        <div v-if="queued.length" class="print-options">
          <template v-if="choosePdfMode">
            <p class="dist-muted">Yêu cầu cũ chưa lưu chế độ xuất PDF. Chọn chế độ cho lần xuất này.</p>
            <label class="dist-field">Chế độ xuất PDF
              <select v-model="pdfMode" aria-label="Chế độ xuất PDF" :disabled="busy">
                <option disabled value="">Chọn chế độ</option>
                <option value="templates">Một trang mỗi mẫu</option>
                <option value="all-copies">Xuất PDF đủ số bản</option>
              </select>
            </label>
          </template>
          <template v-else>
            <label class="dist-row"><input v-model="pdfMode" type="checkbox" true-value="all-copies" false-value="templates" :disabled="busy" /> Xuất PDF đủ số bản</label>
            <p class="dist-muted">PDF mặc định có một trang cho mỗi mẫu nhãn trong danh sách.</p>
          </template>
        </div>
        <p v-if="hasUnavailableQr" class="dist-error" role="status">Chỉ có thể in hoặc xuất PDF khi tất cả mã QR trong danh sách đang công khai.</p>
        <p v-if="queued.length && !validQueue" class="dist-error" role="status">Nhập số bản nguyên dương cho mỗi mẫu. Mỗi yêu cầu tối đa 50 mẫu và 5.000 bản.</p>
      </section>
      <section class="dist-card dist-pad dist-stack">
        <SectionHeading icon="history" title="Lịch sử yêu cầu in" description="Lưu số bản yêu cầu. Số trang PDF và số bản thực tế đã in không có trong lịch sử." />
        <EmptyState v-if="!history.length" title="Chưa có yêu cầu in hoặc xuất PDF" />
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
      </section>
    </div>
    </div>
    <section class="dist-card print-bar" aria-label="Thao tác in nhãn">
        <div class="print-context">
          <span class="dist-badge" :data-state="canPrint ? 'FULL' : undefined">{{ canPrint ? 'Sẵn sàng in' : hasUnavailableQr ? 'QR hiện không công khai' : queued.length ? 'Kiểm tra số bản in' : 'Chưa có nhãn trong danh sách in' }}</span>
          <small v-if="current" :title="current.record.source.transportCode">{{ shortCode(current.record.source.transportCode) }}</small>
          <small v-if="canPrint">{{ kg.format(totalCopies) }} bản yêu cầu<template v-if="pdfMode"> · PDF {{ kg.format(pdfPages) }} trang</template></small>
          <small v-if="current && !queued.length">{{ current.record.source.specification }}</small>
        </div>
        <div class="dist-row print-actions">
          <button v-if="form" class="dist-button" type="submit" form="label-configuration" :disabled="busy || !dirty || !validWeight || !previewGroup || previewOverflow"><span class="material-icons" aria-hidden="true">save</span>Lưu phiên bản</button>
          <va-button preset="secondary" icon="picture_as_pdf" :disabled="busy || !canPrint || !pdfMode" @click="output('PDF')">Tải PDF</va-button>
          <va-button icon="print" :disabled="busy || !canPrint" @click="output('PRINT')">In nhãn</va-button>
        </div>
        <p v-if="canPrint && printPlan.dialogCopies > 1" class="dist-muted print-instructions">
          Chọn {{ kg.format(printPlan.dialogCopies) }} bản sao trong hộp thoại in. Nếu không có mục bản sao, tải PDF đủ số bản và in 1 bản sao.
        </p>
        <p v-else-if="canPrint" class="dist-muted print-instructions">
          Tài liệu in có {{ kg.format(printPlan.pages) }} trang, đủ số bản cho từng mẫu. Chọn 1 bản sao trong hộp thoại in.
        </p>
    </section>
  </main>
</template>

<style scoped>
.labels-grid { display: grid; grid-template-columns: minmax(0, 1.02fr) minmax(380px, .98fr); gap: 16px; align-items: start; }
.labels-grid > .dist-stack { gap: 14px; }
.live-preview { position: sticky; top: 80px; align-content: start; background: #fff; scroll-margin-top: 76px; }
.live-preview h2 { font-size: 20px; }
fieldset { display: grid; gap: 15px; min-width: 0; margin: 0; padding: 0; border: 0; }
.label-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.code-options { display: grid; max-height: 270px; gap: 5px; padding: 0; margin: 0; overflow: auto; list-style: none; }
.code-options button { display: flex; width: 100%; min-height: 60px; justify-content: space-between; align-items: center; gap: 10px; border: 1px solid transparent; border-radius: 10px; padding: 8px 10px; color: var(--app-ink); background: #f7fafb; text-align: left; font: inherit; cursor: pointer; }
.code-options button:hover,.code-options button[aria-pressed=true] { border-color: #9bd4cb; background: #eff9f7; }
.code-options button:disabled { opacity: .58; cursor: not-allowed; }
.code-option-copy { display: grid; flex: 1; min-width: 0; gap: 2px; overflow-wrap: anywhere; }
.code-option-copy > small { color: var(--app-muted); font-size: 11px; }
.code-options .dist-badge { flex: 0 0 auto; }
.preview-groups { gap: 7px; }
.preview-groups button { min-height: 38px; border: 1px solid var(--app-line); border-radius: 9px; padding-inline: 10px; color: var(--app-ink); background: #fff; font: inherit; font-size: 11px; cursor: pointer; }
.preview-groups button[aria-pressed=true] { border-color: var(--app-primary); color: var(--app-primary-dark); background: var(--app-primary-soft); }
.message { padding: 12px 16px; border-radius: 10px; background: var(--app-success-soft); color: var(--app-success); }
.mobile-preview { display: none; }
.live-preview :deep(.label-preview) { min-height: 380px; align-content: center; padding: 18px; border: 1px solid var(--app-line); border-radius: 11px; background: var(--app-primary-soft); }
.live-preview :deep(.label-preview svg) { max-height: min(58vh, 560px); box-shadow: 0 3px 16px rgb(16 47 59 / 12%); }
.live-preview :deep(.label-preview .dist-error) { margin: 0; }
.dist :deep(.va-textarea) { min-width: 0; }
.label-source-note { display: flex; align-items: center; gap: 9px; padding: 10px 12px; border-radius: var(--app-control-radius); color: var(--app-info); background: var(--app-info-soft); font-size: 12px; overflow-wrap: anywhere; }
.label-source-note .material-icons { font-size: 20px; }
.label-dimensions { padding: 6px 9px; border: 1px solid var(--app-line); border-radius: 8px; color: var(--app-muted); font-size: 12px; }
.label-weight p { margin-top: 5px; font-size: 12px; }
.label-weight .weight-error { color: var(--app-danger); }
.label-studio { container-type: inline-size; }
.print-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 9px 15px; margin-top: 16px; padding: 12px 15px; }
.print-context { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-width: 0; }
.print-context small { color: var(--app-muted); font-size: 12px; overflow-wrap: anywhere; }
.print-options { display: grid; gap: 6px; font-size: 13px; }
.print-options label { width: fit-content; min-height: 44px; cursor: pointer; }
.print-instructions { flex-basis: 100%; margin: 0; font-size: 12px; }
.print-actions button:disabled { opacity: .56; cursor: default; }
.label-studio-content { min-width: 0; }
.label-studio-content:focus-visible { outline: 2px solid var(--app-primary-dark); outline-offset: 1px; }
@container (max-width: 765px) { .labels-grid { grid-template-columns: minmax(0, 1fr); } .live-preview { position: static; } .mobile-preview { display: inline-flex; } .live-preview :deep(.label-preview) { min-height: 0; } }
@media(min-width: 1024px) {
  .label-studio { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: 10px; height: calc(100dvh - var(--app-header-height)); padding-block: 0 12px; }
  .label-studio-content { padding: 25px 4px 10px; margin-inline: -4px; overflow-y: auto; scrollbar-gutter: stable; scroll-padding-block: 12px; }
  .live-preview { top: 12px; }
  .live-preview :deep(.label-preview svg) { max-height: min(50vh, 500px); }
  .print-bar { margin-top: 0; }
}
@media(max-width: 560px) { .label-fields { grid-template-columns: minmax(0, 1fr); } .live-preview :deep(.label-preview) { padding: 10px; } .code-options .dist-icon { display: none; } }
</style>
