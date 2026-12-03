<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { VaButton } from 'vuestic-ui'
import { api } from '../../api/client'
import PageHeader from '../../components/PageHeader.vue'
import EmptyState from '../../components/EmptyState.vue'
import LabelPreview from './LabelPreview.vue'
import {
  defaults, groupName, groups, sizes,
  type LabelConfig, type LabelDocument, type LabelGroup, type LabelSnapshot, type LabelSource, type LabelVersion,
} from './labels'
import { date, errorMessage, kg, labels, type DistributorQr } from './workspace'

interface LabelRecord { source: LabelSource; versions: LabelVersion[] }
interface PrintItem { versionId: string; version: number; group: LabelGroup['name']; copies: number; code: string; lotCode: string }
interface PrintRequest { id: string; operation: 'PDF' | 'PRINT'; created_at: string; actor: string; items: PrintItem[] }
interface Selected { record: LabelRecord; status: string; versionId?: string }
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
const validSize = computed(() => !!form.value && form.value.width >= 50 && form.value.width <= 210 && form.value.height >= 70 && form.value.height <= 297)
const snapshot = computed<LabelSnapshot | undefined>(() => {
  if (!source.value || !form.value || !validSize.value) return undefined
  if (!dirty.value && loadedVersion.value) return loadedVersion.value.snapshot
  const weights = groups(source.value.totalKg, form.value.netKg)
  return { source: source.value, groups: weights, templateVersion: 1, brandName: 'Thủy sản Xanh', scanText: 'Quét QR để xem nguồn gốc' }
})
const previewGroup = computed(() => snapshot.value?.groups.find(g => g.name === draftGroup.value) || snapshot.value?.groups[0])
const totalCopies = computed(() => queued.value.reduce((sum, item) => sum + Number(item.copies), 0))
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
async function fetchCode(code: string, displayStatus?: string) {
  if (selected.value[code]) return selected.value[code]!
  const [record, status] = await Promise.all([
    api.get<LabelRecord>(`/distributor/labels/${encodeURIComponent(code)}`),
    displayStatus ? Promise.resolve(displayStatus) : api.get<{ qr: DistributorQr }>(`/distributor/qr/${encodeURIComponent(code)}`).then(data => data.qr.display_status),
  ])
  selected.value[code] = { record, status, versionId: record.versions[0]?.id }
  return selected.value[code]!
}
async function choose(code: string, displayStatus?: string) {
  if (busy.value) return
  busy.value = true; error.value = ''; message.value = ''
  try {
    const entry = await fetchCode(code, displayStatus)
    if (!disposed && active.value !== code) openVersion(code, entry.versionId)
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
watch(() => route.query.qr, value => {
  if (typeof value === 'string' && value) void choose(value)
}, { immediate: true })
function useSize(event: Event) {
  if (!form.value) return
  const [width, height] = (event.target as HTMLSelectElement).value.split('x').map(Number)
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
    for (const item of request.items) {
      const entry = await fetchCode(item.code)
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
    if (restored[0]) openVersion(restored[0].code, restored[0].version.id)
    message.value = 'Đã mở lại các phiên bản và số lượng của yêu cầu in.'
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
async function output(operation: 'PDF' | 'PRINT') {
  if (busy.value || !queued.value.length) return
  busy.value = true; error.value = ''; message.value = ''
  try {
    if (totalCopies.value > 5000 || queued.value.some(item => !Number.isInteger(item.copies) || item.copies < 1)) {
      throw new Error('Nhập số lượng nguyên dương, tối đa 5.000 nhãn mỗi yêu cầu.')
    }
    const documents: LabelDocument[] = queued.value.map(item => ({
      configuration: item.version.configuration, snapshot: item.version.snapshot, group: item.group, copies: item.copies,
    }))
    const renderer = await import('./labels-print')
    const prepared = await renderer.prepareLabels(documents)
    const bytes = operation === 'PDF' ? await renderer.labelPdf(documents, prepared) : null
    if (disposed) return
    const items = queued.value.map(item => ({ versionId: item.version.id, group: item.group.name, copies: item.copies }))
    const key = JSON.stringify({ operation, items })
    if (retryPrint?.key !== key) retryPrint = { key, id: crypto.randomUUID() }
    await api.post('/distributor/labels/print-requests', { operation, items, requestId: retryPrint.id })
    if (disposed) return
    if (bytes) renderer.downloadPdf(bytes)
    else await renderer.printLabels(documents, prepared)
    retryPrint = undefined
    message.value = 'Đã ghi nhận yêu cầu ' + (operation === 'PDF' ? 'xuất PDF.' : 'in.')
    if (historyPage.value === 1) await getHistory()
    else historyPage.value = 1
  } catch (cause) { if (!disposed) error.value = errorMessage(cause) }
  finally { busy.value = false }
}
</script>

<template>
  <main class="dist">
    <PageHeader title="In nhãn sản phẩm" description="Thiết kế nhãn theo chuyến, lưu phiên bản và in theo khổ thực tế.">
      <template #actions><a v-if="previewGroup" href="#label-live-preview" class="dist-link mobile-preview">Xem trước ↓</a></template>
    </PageHeader>
    <div class="dist-stack">
      <p v-if="error" class="dist-error" role="alert">{{ error }}</p>
      <p v-if="message" class="message" role="status">{{ message }}</p>
      <div class="labels-grid">
        <div class="dist-stack">
          <section class="dist-card dist-pad dist-stack" aria-labelledby="label-source-title">
            <h2 id="label-source-title">Chọn chuyến hàng</h2>
            <label class="dist-field">Tìm mã QR, mã lô hoặc mã chuyến
              <input v-model="search" type="search" maxlength="160" placeholder="Nhập mã hoặc nguồn nuôi" />
            </label>
            <p v-if="searching" class="dist-muted" role="status">Đang tải chuyến hàng…</p>
            <p v-else-if="!rows.length" class="dist-muted">Không tìm thấy mã QR phù hợp.</p>
            <ul v-else class="code-options">
              <li v-for="row in rows" :key="row.trace_code">
                <button type="button" :disabled="busy || !row.packaging" :aria-pressed="row.trace_code === active" @click="choose(row.trace_code, row.display_status)">
                  <span><strong>{{ row.lot_code }}</strong><small>{{ row.transport_code }}</small></span>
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
            <div class="dist-row dist-between"><h2 id="config-title">Thông tin & mẫu nhãn</h2><span class="dist-badge" :data-state="current.status">{{ labels[current.status] }}</span></div>
            <p class="dist-muted">{{ current.record.source.lotCode }} · {{ kg.format(current.record.source.totalKg) }} kg đã đóng gói · {{ current.record.source.specification }}</p>
            <form class="dist-stack" @submit.prevent="save">
              <fieldset :disabled="busy">
                <label v-if="current.record.versions.length" class="dist-field">Phiên bản đã lưu
                  <select :value="current.versionId || ''" @change="openVersion(active, ($event.target as HTMLSelectElement).value || undefined)">
                    <option value="">Cấu hình mới</option>
                    <option v-for="version in current.record.versions" :key="version.id" :value="version.id">Phiên bản {{ version.version }} · {{ date(version.created_at, true) }}</option>
                  </select>
                </label>
                <label class="dist-field">Tên thương mại (tùy chọn)<input v-model="form.commercialName" maxlength="100" /></label>
                <div class="label-fields">
                  <label class="dist-field">Khối lượng tịnh mỗi bao (kg)<input v-model.number="form.netKg" type="number" step=".001" min=".001" :max="current.record.source.totalKg" required /></label>
                  <label class="dist-field">Hạn sử dụng (tùy chọn)<input v-model="form.expiry" type="date" :min="current.record.source.packagedDate || undefined" /></label>
                </div>
                <label class="dist-field">Hướng dẫn bảo quản (tùy chọn)<textarea v-model="form.storage" maxlength="180" rows="2" /></label>
                <div class="label-fields">
                  <label class="dist-field">Mẫu nhãn<select v-model="form.template"><option value="classic">Thủy sản Xanh</option><option value="minimal">Tối giản</option></select></label>
                  <label class="dist-field">Khổ nhãn<select :value="chosenSize" @change="useSize">
                    <option v-for="[width,height] in sizes" :key="width" :value="width + 'x' + height">{{ width }} × {{ height }} mm</option>
                    <option value="custom">Kích thước tùy chỉnh</option>
                  </select></label>
                </div>
                <div class="label-fields">
                  <label class="dist-field">Rộng (mm)<input v-model.number="form.width" type="number" step=".1" min="50" max="210" required /></label>
                  <label class="dist-field">Cao (mm)<input v-model.number="form.height" type="number" step=".1" min="70" max="297" required /></label>
                </div>
                <div class="dist-row">
                  <label><input v-model="form.showHarvest" type="checkbox" /> Ngày thu hoạch</label>
                  <label><input v-model="form.showPackaging" type="checkbox" /> Ngày đóng gói</label>
                </div>
              </fieldset>
              <div class="dist-row">
                <va-button type="submit" icon="save" :loading="busy" :disabled="!dirty || !previewGroup || previewOverflow">Lưu cấu hình</va-button>
                <va-button preset="secondary" icon="add" :disabled="busy || dirty || !loadedVersion" @click="loadedVersion && append(active, loadedVersion)">Thêm vào danh sách in</va-button>
              </div>
            </form>
          </section>
        </div>
        <section id="label-live-preview" class="dist-card dist-pad dist-stack live-preview" aria-labelledby="preview-title">
          <div class="dist-row dist-between"><h2 id="preview-title">Xem trước nhãn</h2><span v-if="form" class="dist-muted">{{ form.width }} × {{ form.height }} mm</span></div>
          <template v-if="snapshot && form && previewGroup">
            <div class="preview-groups dist-row" role="group" aria-label="Nhóm nhãn">
              <button v-for="group in snapshot.groups" :key="group.name" type="button" :aria-pressed="group.name === previewGroup.name" @click="draftGroup = group.name">
                {{ groupName[group.name] }} · {{ kg.format(group.suggested) }} × {{ kg.format(group.netKg) }} kg
              </button>
            </div>
            <LabelPreview :configuration="form" :snapshot="snapshot" :group="previewGroup" @overflow="previewOverflow = $event" />
          </template>
          <EmptyState v-else :title="form ? 'Nhập khối lượng tịnh và khổ nhãn hợp lệ' : 'Chưa chọn chuyến hàng'" />
        </section>
      </div>
      <section class="dist-card dist-pad dist-stack" aria-labelledby="print-queue-title">
        <div class="dist-row dist-between">
          <div><h2 id="print-queue-title">Danh sách in</h2><p class="dist-muted">In ở tỷ lệ 100%. Mỗi nhãn chiếm một trang đúng kích thước đã lưu.</p></div>
          <div class="dist-row">
            <va-button preset="secondary" icon="picture_as_pdf" :disabled="busy || !queued.length" @click="output('PDF')">Xuất PDF</va-button>
            <va-button icon="print" :disabled="busy || !queued.length" @click="output('PRINT')">In {{ kg.format(totalCopies || 0) }} nhãn</va-button>
          </div>
        </div>
        <EmptyState v-if="!queued.length" title="Chưa có nhãn trong danh sách in" description="Lưu cấu hình rồi thêm phiên bản cần in. Có thể thêm nhiều chuyến." />
        <div v-else class="dist-table-wrap">
          <table class="dist-table dist-responsive">
            <thead><tr><th scope="col">Lô / phiên bản</th><th scope="col">Nhóm nhãn</th><th scope="col">Khổ</th><th scope="col">Số lượng</th><th scope="col">Thao tác</th></tr></thead>
            <tbody><tr v-for="(item,index) in queued" :key="item.version.id + item.group.name">
              <td data-label="Lô / phiên bản"><div>{{ item.version.snapshot.source.lotCode }} · v{{ item.version.version }}
                <small v-if="selected[item.code] && !['ACTIVE','EXPIRING'].includes(selected[item.code]!.status)">QR {{ labels[selected[item.code]!.status]?.toLowerCase() }}</small></div></td>
              <td data-label="Nhóm">{{ groupName[item.group.name] }} · {{ kg.format(item.group.netKg) }} kg</td>
              <td data-label="Khổ">{{ item.version.configuration.width }} × {{ item.version.configuration.height }} mm</td>
              <td data-label="Số lượng"><label class="dist-field"><input v-model.number="item.copies" aria-label="Số lượng nhãn" type="number" step="1" min="1" max="5000" :disabled="busy" /></label></td>
              <td data-label="Thao tác"><va-button preset="secondary" :disabled="busy" @click="queued.splice(index, 1)">Bỏ khỏi danh sách</va-button></td>
            </tr></tbody>
          </table>
        </div>
      </section>
      <section class="dist-card dist-pad dist-stack">
        <h2>Lịch sử yêu cầu in</h2>
        <EmptyState v-if="!history.length" title="Chưa có yêu cầu in hoặc xuất PDF" />
        <div v-else class="dist-table-wrap">
          <table class="dist-table dist-responsive">
            <thead><tr><th scope="col">Thời điểm</th><th scope="col">Người yêu cầu</th><th scope="col">Loại</th><th scope="col">Nhãn</th><th scope="col">Thao tác</th></tr></thead>
            <tbody><tr v-for="request in history" :key="request.id">
              <td data-label="Thời điểm">{{ date(request.created_at, true) }}</td><td data-label="Người yêu cầu">{{ request.actor || '—' }}</td>
              <td data-label="Loại">{{ request.operation === 'PDF' ? 'Xuất PDF' : 'In trình duyệt' }}</td>
              <td data-label="Nhãn">{{ kg.format(request.items.reduce((sum, item) => sum + item.copies, 0)) }} nhãn</td>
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
  </main>
</template>

<style scoped>
.labels-grid { display: grid; grid-template-columns: minmax(0,1.05fr) minmax(0,1fr); gap: 20px; align-items: start; }
.live-preview { position: sticky; top: 16px; background: #f0f7f5; scroll-margin-top: 72px; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; display: grid; gap: 14px; }
.label-fields { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
.code-options { list-style: none; padding: 0; margin: 0; max-height: 218px; overflow: auto; display: grid; gap: 4px; }
.code-options button { display: flex; justify-content: space-between; align-items: center; gap: 6px; width: 100%; min-height: 48px; border: 1px solid transparent; border-radius: 8px; background: var(--app-canvas); padding: 6px 8px; text-align: left; color: var(--app-ink); font: inherit; cursor: pointer; overflow-wrap: anywhere; }
.code-options button:hover,.code-options button[aria-pressed=true] { background: var(--app-primary-soft); border-color: var(--app-primary); }
.code-options button:disabled { opacity: .6; cursor: default; }
.code-options small { display: block; color: var(--app-muted); }
.preview-groups button { min-height: 40px; background: white; border: 1px solid var(--app-line); border-radius: 8px; padding-inline: 9px; color: var(--app-ink); font: inherit; cursor: pointer; }
.preview-groups button[aria-pressed=true] { color: var(--app-primary-dark); border-color: var(--app-primary); }
.message { padding: 12px 16px; border-radius: 8px; background: var(--app-success-soft); color: var(--app-success); }
.mobile-preview { display: none; }
@media(max-width: 820px) { .labels-grid { grid-template-columns: 1fr; } .live-preview { position: static; } .mobile-preview { display: inline-flex; } }
@media(max-width: 440px) { .label-fields { grid-template-columns: 1fr; } }
</style>
