import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createRenderer, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { activeDialog, cancelDialog, submitDialog, toasts } from '../src/components/feedback.ts'

afterEach(() => toasts.value.forEach(toast => toast.dismiss()))

// Execute the real SFC; replace only browser routing, API I/O and UI wrappers.
const dataModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const vueUrl = import.meta.resolve('vue')
const typesSource = await readFile(new URL('../src/types/index.ts', import.meta.url), 'utf8')
const typesModule = dataModule(ts.transpileModule(typesSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText)
const overlaySource = await readFile(new URL('../src/components/overlay-dismiss.ts', import.meta.url), 'utf8')
const feedbackUrl = new URL('../src/components/feedback.ts', import.meta.url).href
const overlay = dataModule(ts.transpileModule(overlaySource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace("from 'vue'", `from ${JSON.stringify(vueUrl)}`)
  .replace("from './feedback'", `from ${JSON.stringify(feedbackUrl)}`))
const stubs = {
  '../utils/vietnam-date': new URL('../src/utils/vietnam-date.ts', import.meta.url).href,
  './integrity-status': new URL('../src/components/integrity-status.ts', import.meta.url).href,
  './trace-answer-format': new URL('../src/pages/trace/trace-answer-format.ts', import.meta.url).href,
  '../../utils/vietnam-date': new URL('../src/utils/vietnam-date.ts', import.meta.url).href,
  '../../components/VietnamDateField.vue': dataModule(`import {h} from '${vueUrl}'; export default { setup(_, {attrs}) { return () => h('input',{...attrs,type:'date'}) }}`),
  './feedback': feedbackUrl,
  '../../types': typesModule,
  '../../components/overlay-dismiss': overlay,
  '../../components/feedback': feedbackUrl,
  'vue-router': dataModule('export const useRouter = () => ({resolve: ({params}) => ({href: `/trace/${params.traceCode}`})})'),
  '../api/client': dataModule('export class ApiError extends Error {}; export const api = {get: (...a) => globalThis.qrTestApi.get(...a), post: (...a) => globalThis.qrTestApi.post(...a), patch: (...a) => globalThis.qrTestApi.patch(...a)}'),
  'vuestic-ui': dataModule(`import {h,defineComponent} from ${JSON.stringify(vueUrl)};
    const component = tag => defineComponent({inheritAttrs:false,emits:['update:modelValue'],setup(_, {attrs,slots,emit}) {
      return () => h(tag, {...attrs,onInput:e=>emit('update:modelValue',e.target.value)}, slots.default?.());
    }});
    export const VaButton=component('button'), VaAlert=component('aside'), VaInput=component('input'), VaSelect=component('select'), VaTextarea=component('textarea'),
      VaBadge=component('span'), VaIcon=component('i'), VaCard=component('article'), VaCardContent=component('div'), VaInnerLoading=component('section');`),
}
async function compileSfc(path, extraStubs = {}, env) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const compiled = compileScript(parse(source).descriptor, { id: String(path), inlineTemplate: true })
  const js = ts.transpileModule(compiled.content, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  const imports = { ...stubs, ...extraStubs }
  for (const [, specifier] of js.matchAll(/from ['"](\.\.?\/[^'"]+\.vue)['"]/g)) {
    if (!imports[specifier]) imports[specifier] = await compileSfc(new URL(specifier, new URL(path, import.meta.url)), extraStubs)
  }
  const resolved = js.replace(/(from\s+)(['"])([^'"]+)\2/g, (_, prefix, quote, specifier) => `${prefix}${quote}${imports[specifier] ?? import.meta.resolve(specifier)}${quote}`)
    .replaceAll('import.meta.env', env ? `(${JSON.stringify(env)})` : 'import.meta.env')
  return dataModule(resolved)
}
async function loadSfc(path, extraStubs = {}) {
  return (await import(await compileSfc(path, extraStubs))).default
}
const Panel = await loadSfc('../src/components/LotQrPanel.vue')
const node = (type, text = '') => ({ type, text, props: {}, children: [], parent: null, get options() { return this.children }, addEventListener() {}, querySelector() { return null }, getRootNode() { return this.parent?.getRootNode() ?? this }, open: false, showModal() { this.open = true }, close() { this.open = false } })
const renderer = createRenderer({
  createElement: type => node(type), createText: text => node('text', text), createComment: text => node('comment', text),
  setText: (el, text) => { el.text = text }, setElementText: (el, text) => { el.text = text; el.children = [] },
  patchProp: (el, key, _, value) => { el.props[key] = value },
  insert(el, parent, anchor = null) {
    if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    const at = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(at < 0 ? parent.children.length : at, 0, el); el.parent = parent
  },
  remove(el) { if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1); el.parent = null },
  parentNode: el => el.parent,
  nextSibling: el => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
})
const nodes = el => [el, ...el.children.flatMap(nodes)]
const text = el => el.type === 'comment' ? '' : el.text + el.children.map(text).join('')
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick() }
const code = { trace_code: 'code-a', publicUrl: 'https://seafood.example.test/trace/code-a', status: 'ACTIVE', created_at: '2026-11-08', revoked_at: null, revocation_reason: null, issuer_organization_id: 'org-a', issuer: { name: 'Phân phối A' } }
const result = (qr = null, canIssue = false, canRevoke = false) => ({ success: true, qr, canIssue, canRevoke })
function mount(api, path = '/transports/trip-a/qr', component = Panel, origin = 'https://example.test') {
  globalThis.window = { location: { hostname: new URL(origin).hostname, origin }, setInterval: () => 1, clearInterval() {} }
  globalThis.qrTestApi = api
  const apiPath = ref(path), root = node('root')
  const app = renderer.createApp({ render: () => h(component, { apiPath: apiPath.value, lotCode: 'LOT-A' }) })
  app.mount(root)
  return { root, apiPath, close: () => app.unmount() }
}
const button = (root, label) => nodes(root).find(n => n.type === 'button' && text(n).includes(label))

test('public assistant waits for a question, then displays evidence or one error toast', async () => {
  const Assistant = await loadSfc('../src/pages/trace/TraceAssistant.vue', {
    '../../api/client': stubs['../api/client'],
    './trace-sources': new URL('../src/pages/trace/trace-sources.ts', import.meta.url).href,
  })
  const calls = []
  const emittedSources = []
  let finish
  const root = node('root')
  const app = renderer.createApp({ render: () => h(Assistant, {
    traceCode: 'public-code', acceptAnswer: answer => answer.status === 'ACTIVE', onSource: source => emittedSources.push(source),
  }) })
  const previousDocument = globalThis.Document
  const previousShadowRoot = globalThis.ShadowRoot
  globalThis.Document ??= class {}
  globalThis.ShadowRoot ??= class {}
  globalThis.qrTestApi = { post: (...args) => {
    calls.push(args)
    return new Promise((resolve, reject) => { finish = { resolve, reject } })
  } }
  app.mount(root)
  try {
    await settle()
    assert.equal(calls.length, 0)
    assert.match(text(root), /Hỏi AI về sản phẩm/)
    const suggestion = 'Lô này được nuôi ở đâu?'
    const pending = button(root, suggestion).props.onClick()
    await nextTick()
    assert.deepEqual(calls, [['/public/trace/public-code/questions', { question: suggestion }, false]])
    assert.match(text(root), /Đang tìm thông tin/)
    const lot = 'LO-01AB23CD-4567-890A-BCD1-23456789ABCD'
    const trip = 'VC-01AB23CD4567890ABCD123456789ABCD'
    const receiptSource = { section: 'journey', target: 'harvest-receipt', sourceKeys: ['receipt-key'],
      label: `Chuyến ${trip}`, text: 'Khối lượng gửi: 50 kg' }
    finish.resolve({ status: 'ACTIVE', outcome: 'ANSWERED',
      answer: `Vùng nuôi\n• Cơ sở: <img src="seafood.png">\n\nThông tin thu hoạch\n• Mã lô: ${lot}\n\nXác thực Blockchain\n• Hồ sơ thu hoạch: Khớp bằng chứng Blockchain trong phạm vi đã đối soát.`,
      references: [{ section: 'origin', label: 'Nguồn gốc nuôi', text: 'Cơ sở: Farm A' },
        { section: 'lot-title', label: 'Lô thu hoạch', text: 'Lô A' }, receiptSource] })
    await pending
    await settle()
    assert.ok(nodes(root).some(n => n.type === 'dt' && text(n) === 'Cơ sở'))
    assert.ok(nodes(root).some(n => n.type === 'dd' && text(n) === '<img src="seafood.png">'))
    assert.equal(nodes(root).some(n => n.type === 'img' || n.props.innerHTML), false)
    assert.match(text(root), /Khớp dữ liệu/)
    const codeButton = nodes(root).find(n => n.type === 'button' && n.props.title === lot)
    assert.match(text(codeButton), /…/)
    codeButton.props.onClick()
    await settle()
    assert.equal(text(codeButton), lot)
    assert.equal(codeButton.props['aria-expanded'], true)
    assert.ok(nodes(root).some(n => n.type === 'a' && n.props.href === '#origin'))
    assert.ok(nodes(root).some(n => n.type === 'a' && n.props.href === '#harvest'))
    const receiptLink = nodes(root).find(n => n.type === 'a' && n.props.href === '#harvest-receipt-receipt-key')
    assert.match(text(receiptLink), /…/)
    assert.equal(receiptLink.props.title, receiptSource.label)
    receiptLink.props.onClick({ preventDefault() {} })
    assert.deepEqual(emittedSources, [receiptSource])
    const entered = '  Vitamin  c là gì?  '
    nodes(root).find(n => n.props.id === 'trace-question').props['onUpdate:modelValue'](entered)
    const submission = nodes(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    assert.deepEqual(calls.at(-1), ['/public/trace/public-code/questions', { question: entered }, false])
    finish.resolve({ status: 'ACTIVE', outcome: 'INSUFFICIENT_EVIDENCE', references: [] })
    await submission
    await settle()
    assert.equal(text(nodes(root).find(n => n.type === 'h3')), entered)
    const failure = button(root, suggestion).props.onClick()
    finish.reject(new Error('provider failure'))
    await failure
    await settle()
    assert.doesNotMatch(text(root), /Farm A/)
    assert.doesNotMatch(text(root), /Tạm thời chưa thể trả lời/)
    assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [
      ['error', 'Tạm thời chưa thể trả lời. Vui lòng thử lại.'],
    ])
    assert.ok(button(root, suggestion))
  } finally {
    app.unmount()
    globalThis.Document = previousDocument
    globalThis.ShadowRoot = previousShadowRoot
  }
})

test('Android links to the public trace website from its local WebView', async () => {
  const { default: AndroidPanel } = await import(await compileSfc('../src/components/LotQrPanel.vue', {}, {
    MODE: 'android',
    VITE_PUBLIC_WEB_ORIGIN: 'https://other.example.test',
  }))
  const view = mount({ get: async () => result(code) }, undefined, AndroidPanel, 'https://localhost')
  try {
    await settle()
    const link = nodes(view.root).find(n => n.type === 'a' && n.props.class === 'trace-url')
    assert.equal(link.props.href, code.publicUrl)
  } finally { view.close() }
})

test('farm view cannot issue and uses its provided API path', async () => {
  const paths = []
  const view = mount({ get: async path => { paths.push(path); return result() } }, '/farms/f/ponds/p/batches/b/lots/l/qr')
  try {
    await settle()
    assert.deepEqual(paths, ['/farms/f/ponds/p/batches/b/lots/l/qr'])
    assert.equal(button(view.root, 'Phát hành'), undefined)
    assert.match(text(view.root), /nhà phân phối/i)
  } finally { view.close() }
})
test('confirmed distributor issues and downloads real SVG, then revokes with reason', async () => {
  const writes = []
  const view = mount({ get: async () => result(null, true), post: async (path, body) => {
    writes.push({ path, body })
    return path.endsWith('/revoke') ? result({ ...code, status: 'REVOKED', revocation_reason: body.reason }) : result(code, false, true)
  } })
  try {
    await settle()
    await button(view.root, 'Phát hành').props.onClick()
    await settle()
    const download = nodes(view.root).find(n => n.type === 'a' && n.props.download)
    assert.equal(download.props.download, 'lot-code-a.svg')
    const QRCode = (await import('qrcode')).default
    assert.equal(await (await fetch(download.props.href)).text(), await QRCode.toString(code.publicUrl, {
      type: 'svg', margin: 4, errorCorrectionLevel: 'M', width: 320,
    }))
    assert.match(text(view.root), /Phân phối A/)
    const textarea = nodes(view.root).find(n => n.type === 'textarea')
    textarea.props.onInput({ target: { value: '  Sai thông tin  ' } })
    await nextTick()
    await nodes(view.root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    await settle()
    assert.deepEqual(writes, [{ path: '/transports/trip-a/qr', body: undefined }, { path: '/transports/trip-a/qr/revoke', body: { reason: 'Sai thông tin' } }])
    assert.match(text(view.root), /QR đã thu hồi/)
    assert.equal(nodes(view.root).find(n => n.props.download), undefined)
  } finally { view.close() }
})
test('a packaged shipment without its own QR can publish but has no QR to download yet', async () => {
  const view = mount({ get: async () => result(null, true) })
  try {
    await settle()
    assert.ok(nodes(view.root).some(n => n.type === 'form'), 'the distributor can submit the QR publication form')
    assert.equal(nodes(view.root).find(n => n.props.download), undefined)
    assert.ok(button(view.root, 'Phát hành'))
  } finally { view.close() }
})
test('legacy farm QR alone permits owner revocation', async () => {
  const view = mount({ get: async () => result({ ...code, issuer_organization_id: null, issuer: null }, false, true) })
  try { await settle(); assert.ok(button(view.root, 'Thu hồi QR')); assert.equal(button(view.root, 'Phát hành'), undefined) }
  finally { view.close() }
})
test('failed load offers retry and a failed issue keeps current QR state', async () => {
  let attempts = 0
  const view = mount({ get: async () => { if (!attempts++) throw new Error('Mất kết nối'); return result(null, true) }, post: async () => { throw new Error('Chưa xác nhận') } })
  try {
    await settle(); assert.match(text(view.root), /Mất kết nối/)
    await button(view.root, 'Thử lại').props.onClick(); await settle()
    await button(view.root, 'Phát hành').props.onClick(); await settle()
    assert.doesNotMatch(text(view.root), /Chưa xác nhận/)
    assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [['error', 'Chưa xác nhận']])
    assert.ok(button(view.root, 'Phát hành'))
  } finally { view.close() }
})
test('late issue response cannot replace QR or permissions after switching lot', async () => {
  let finishIssue
  const view = mount({ get: async path => path.includes('trip-b') ? result({ ...code, trace_code: 'code-b', publicUrl: 'https://seafood.example.test/trace/code-b' }) : result(null, true),
    post: () => new Promise(resolve => { finishIssue = resolve }) })
  try {
    await settle(); const pending = button(view.root, 'Phát hành').props.onClick()
    view.apiPath.value = '/transports/trip-b/qr'; await settle()
    finishIssue(result(code, false, true)); await pending; await settle()
    assert.equal(nodes(view.root).find(n => n.props.download).props.download, 'lot-code-b.svg')
    assert.equal(button(view.root, 'Thu hồi QR'), undefined)
  } finally { view.close() }
})
test('receipt page enables QR issuance only after receipt and packaging confirmation', async () => {
  const previousDocument = globalThis.Document
  const previousShadowRoot = globalThis.ShadowRoot
  globalThis.qrTestPanel = Panel
  globalThis.qrTestHeader = await loadSfc('../src/components/PageHeader.vue')
  globalThis.qrTestEmpty = await loadSfc('../src/components/EmptyState.vue')
  globalThis.qrTestLoading = await loadSfc('../src/components/LoadingState.vue')
  globalThis.qrTestReceiptForm = await loadSfc('../src/pages/transports/ReceiptForm.vue')
  globalThis.qrTestReceiptSummary = await loadSfc('../src/pages/transports/ReceiptSummary.vue')
  globalThis.qrTestPackagingDetails = await loadSfc('../src/components/LotPackagingDetails.vue')
  globalThis.qrTestPackaging = await loadSfc('../src/pages/transports/PackagingForm.vue', {
    '../../api/client': stubs['../api/client'],
    '../../components/LotPackagingDetails.vue': dataModule('export default globalThis.qrTestPackagingDetails'),
  })
  globalThis.qrTestReceiptQuery = ref({ trip: 'trip-a' })
  const Receipts = await loadSfc('../src/pages/transports/DistributorReceipts.vue', {
    '../../stores/auth.store': dataModule('export const useAuthStore = () => ({ organizationName: "Phân phối A" })'),
    'vue-router': dataModule('export const useRoute = () => ({ get query() { return globalThis.qrTestReceiptQuery.value } }); export const useRouter = () => ({ replace: async ({query}) => { globalThis.qrTestReceiptQuery.value = query } })'),
    './ReceiptForm.vue': dataModule('export default globalThis.qrTestReceiptForm'),
    './ReceiptSummary.vue': dataModule('export default globalThis.qrTestReceiptSummary'),
    './PackagingForm.vue': dataModule('export default globalThis.qrTestPackaging'),
    '../../components/PageHeader.vue': dataModule('export default globalThis.qrTestHeader'),
    '../../components/EmptyState.vue': dataModule('export default globalThis.qrTestEmpty'),
    '../../components/LoadingState.vue': dataModule('export default globalThis.qrTestLoading'),
    '../../api/client': stubs['../api/client'],
    '../../components/LotQrPanel.vue': dataModule('export default globalThis.qrTestPanel'),
    '../../components/CollectionToolbar.vue': dataModule(`import {h} from ${JSON.stringify(vueUrl)};export default {render:()=>h('nav')}`),
  })
  let confirmed = false, packaged = null
  const paths = []
  // Initialize browser boundary without introducing a DOM or network dependency.
  const initial = mount({ get: async () => result() }); initial.close()
  globalThis.qrTestApi = {
    get: async path => {
      paths.push(path)
      return path === '/transports/receiving' ? { items: [{
        id: 'trip-a', transport_code: 'TRIP-A', status: confirmed ? 'DELIVERED' : 'IN_TRANSIT',
        receipt_outcome: confirmed ? 'FULL' : null, received_quantity: confirmed ? 10 : null,
        delivery_reported_at: '2026-11-08', transport_date: '2026-11-08', quantity: 10, from_location: 'Farm', to_location: 'Shop', events: [],
        lot: { id: 'lot-a', lot_code: 'LOT-A', provenance: { farm: { name: 'Farm' }, batch: { species: 'SHRIMP' }, pond: { name: 'Ao' } } },
      }] } : path.endsWith('/packaging') ? { packaging: packaged } : result(null, Boolean(packaged))
    },
    post: async (path, body) => {
      if (path.endsWith('/packaging')) {
        assert.equal(body.quantity, 10)
        assert.equal(body.inspectionResult, 'Cảm quan đạt')
        packaged = { ...body, transportCode: 'TRIP-A', distributorName: 'Phân phối A' }
        return { packaging: packaged }
      }
      assert.equal(path, '/transports/trip-a/confirm-delivery')
      assert.deepEqual(body, { receiptOutcome: 'FULL', receivedQuantity: 10, note: '' })
      confirmed = true
      return { transport: { status: 'DELIVERED', receipt_outcome: 'FULL', received_quantity: 10 } }
    },
  }
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  const root = node('root'), app = renderer.createApp(Receipts); app.mount(root)
  try {
    await settle(); assert.equal(button(root, 'Phát hành'), undefined)
    const fullReceipt = nodes(root).find(n => n.type === 'input' && n.props.type === 'radio' && n.props.value === 'FULL')
    assert.ok(fullReceipt)
    fullReceipt.props['onUpdate:modelValue']('FULL'); await nextTick()
    await nodes(root).find(n => n.type === 'form' && n.props.class === 'receipt-form').props.onSubmit({ preventDefault() {} }); await settle()
    assert.equal(button(root, 'Phát hành'), undefined)
    const packagingForm = nodes(root).find(n => n.type === 'form')
    const fields = nodes(packagingForm).filter(n => (n.type === 'input' && n.props.type == null) || n.type === 'textarea')
    for (const [index, value] of ['Túi 500 g', 'Đơn vị A', 'Cảm quan đạt'].entries()) {
      fields[index].props['onUpdate:modelValue'](value)
    }
    await packagingForm.props.onSubmit({ preventDefault() {} }); await settle()
    assert.ok(button(root, 'Phát hành'))
    assert.ok(paths.includes('/transports/trip-a/qr'))
  } finally {
    app.unmount()
    globalThis.Document = previousDocument
    globalThis.ShadowRoot = previousShadowRoot
  }
})

test('collection toolbar resets search and status, and bounds pagination controls', async () => {
  const Toolbar = await loadSfc('../src/components/CollectionToolbar.vue')
  const query = ref('Ao 1'), status = ref('ACTIVE'), page = ref(2)
  const root = node('root')
  const app = renderer.createApp({ render: () => h(Toolbar, {
    query: query.value, status: status.value, page: page.value, total: 13, pageSize: 9,
    'onUpdate:query': value => { query.value = value },
    'onUpdate:status': value => { status.value = value },
    'onUpdate:page': value => { page.value = value },
  }) })
  app.mount(root)
  try {
    assert.match(text(root), /10–13 \/ 13/)
    assert.equal(button(root, 'Sau').props.disabled, true)
    button(root, 'Trước').props.onClick(); await nextTick()
    assert.equal(page.value, 1)
    assert.equal(button(root, 'Trước').props.disabled, true)
    button(root, 'Xóa bộ lọc').props.onClick(); await nextTick()
    assert.equal(query.value, '')
    assert.equal(status.value, '')
    assert.equal(button(root, 'Xóa bộ lọc'), undefined)
  } finally { app.unmount() }
})

test('distributor filter controls move into a dismissible dialog on mobile', async () => {
  const Toolbar = await loadSfc('../src/components/CollectionToolbar.vue')
  const mobile = ref(true)
  const root = node('root')
  const app = renderer.createApp({ render: () => h(Toolbar, {
    query: '', total: 3, page: 1, pageSize: 15, board: true, filterSheet: mobile.value,
    statuses: [{ value: 'ACTIVE', label: 'Đang công khai' }], statusCounts: { '': 3, ACTIVE: 2 },
  }, { filters: () => h('select', { 'aria-label': 'Nguồn gốc' }) }) })
  app.mount(root)
  try {
    assert.match(text(root), /Đang công khai \(2\)/)
    const toggle = nodes(root).find(n => n.props['aria-haspopup'] === 'dialog')
    assert.ok(toggle)
    toggle.props.onClick()
    await nextTick()
    const dialog = nodes(root).find(n => n.type === 'dialog')
    assert.equal(dialog.open, true)
    assert.ok(nodes(dialog).some(n => n.props['aria-label'] === 'Nguồn gốc'))
    dialog.props.onCancel({ preventDefault() {} })
    await nextTick()
    assert.equal(dialog.open, false)
    mobile.value = false
    await nextTick()
    assert.equal(nodes(root).some(n => n.type === 'dialog'), false)
    assert.ok(nodes(root).some(n => n.props['aria-label'] === 'Nguồn gốc'))
  } finally { app.unmount() }
})

test('label dimensions flag only the invalid field and keep save failures in a toast', async () => {
  const workspace = dataModule(`
    export const date = String, shortCode = String, kg = { format: String }, labels = { ACTIVE: 'Active' };
    export const useClock = () => ({ value: 0 }), isQrPublic = () => true, liveQrStatus = qr => qr.display_status;
    export const errorMessage = error => error.message, loadError = errorMessage;
  `)
  const labelSource = await readFile(new URL('../src/pages/distributor/labels.ts', import.meta.url), 'utf8')
  const labelModule = dataModule(ts.transpileModule(labelSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.replace("from 'qrcode'", `from '${import.meta.resolve('qrcode')}'`)
    .replace("from '../../types'", `from '${typesModule}'`)
    .replace("from './workspace'", `from '${workspace}'`))
  const Editor = await loadSfc('../src/pages/distributor/ProductLabels.vue', {
    'vue-router': dataModule('export const useRoute = () => ({ query: { qr: "code-a" } })'),
    '../../api/client': stubs['../api/client'],
    './android-documents': dataModule('export const distributorAndroid = false, saveAndroidDocument = () => {}'),
    './LabelPreview.vue': dataModule('export default { render: () => null }'),
    './labels': labelModule, './workspace': workspace,
  })
  const view = mount({
    get: async path => {
      if (path === '/distributor/labels/code-a') {
        return { source: { lotCode: 'LOT-A', species: 'SHRIMP', totalKg: 10, specification: '500 g' }, versions: [] }
      }
      if (path === '/distributor/qr/code-a') return { qr: { display_status: 'ACTIVE' } }
      return { items: [], total: 0, hasMore: false }
    },
    post: async () => { throw new Error('Không lưu được phiên bản') },
  }, undefined, Editor)
  const field = name => nodes(view.root).find(n => n.props['aria-label'] === name)
  const previousDocument = globalThis.Document, previousShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  try {
    await settle()
    for (const [width, height, invalidWidth, invalidHeight] of [
      [49.9, 80, true, false], [60, 297.1, false, true],
      [60.01, 80.01, true, true], ['', 80, true, false], [60, '', false, true],
      [50, 70, false, false], [210, 297, false, false], [60.1, 80.1, false, false],
    ]) {
      field('Rộng (mm)').props['onUpdate:modelValue'](width)
      field('Cao (mm)').props['onUpdate:modelValue'](height)
      await nextTick()
      assert.equal(field('Rộng (mm)').props['aria-invalid'], invalidWidth)
      assert.equal(field('Cao (mm)').props['aria-invalid'], invalidHeight)
      assert.equal(button(view.root, 'Lưu phiên bản').props.disabled, invalidWidth || invalidHeight)
      assert.equal(button(view.root, 'Thêm vào danh sách in').props.disabled, invalidWidth || invalidHeight)
    }
    await button(view.root, 'Lưu phiên bản').props.onClick()
    assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [['error', 'Không lưu được phiên bản']])
  } finally {
    view.close()
    globalThis.Document = previousDocument
    globalThis.ShadowRoot = previousShadowRoot
  }
})

test('transport UI distinguishes confirmed receipt and uses a toast for invalid cancellation on both layouts', async () => {
  globalThis.qrTestHeader = await loadSfc('../src/components/PageHeader.vue')
  globalThis.qrTestEmpty = await loadSfc('../src/components/EmptyState.vue')
  globalThis.qrTestProgress = await loadSfc('../src/pages/transports/TransportProgress.vue')
  globalThis.qrTestReceiptSummary = await loadSfc('../src/pages/transports/ReceiptSummary.vue')
  const Transport = await loadSfc('../src/pages/transports/TransporterDashboard.vue', {
    'vue-router': import.meta.resolve('vue-router'),
    '../../api/client': stubs['../api/client'],
    '../../components/PageHeader.vue': dataModule('export default globalThis.qrTestHeader'),
    '../../components/EmptyState.vue': dataModule('export default globalThis.qrTestEmpty'),
    './TransportProgress.vue': dataModule('export default globalThis.qrTestProgress'),
    './ReceiptSummary.vue': dataModule('export default globalThis.qrTestReceiptSummary'),
    '../../stores/auth.store': dataModule("export const useAuthStore = () => ({ fullName: 'Huynh' })"),
  })
  const initial = mount({ get: async () => result() }); initial.close()
  let finishLoad
  const writes = []
  globalThis.qrTestApi = {
    get: () => new Promise(resolve => { finishLoad = resolve }),
    patch: async (...args) => {
      writes.push(args)
      throw new Error('Chuyến vừa được cập nhật')
    },
  }
  const response = { available: [], assigned: ['IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'PLANNING'].map((status, index) => ({
    id: `trip-${index}`, transport_code: `VC-123456789AT012345-${index}`, status, quantity: 10,
    handler_id: 'transporter-a', temperature: null,
    from_location: 'Farm', to_location: 'Shop', transport_date: '2026-11-08',
    delivery_reported_at: index < 2 ? '2026-11-08' : null,
    events: index === 0 ? [{
      id: 'event-a', event_id: 'TRANSPORT:technical-id:1', event_type: 'TRACKING_UPDATE', blockchain_status: 'SUCCESS',
      occurred_at: '2026-11-08T19:00:00Z',
      payload: { trackingStatus: 'DELIVERED_REPORTED', location: 'Kho B', temperature: 0, note: 'Giao tại cổng' },
    }] : [],
    lot: { lot_code: 'LOT-A', provenance: { farm: { name: 'Farm' }, pond: { name: 'Pond' }, batch: { batch_code: 'BATCH-A' } } },
  })) }
  const mobile = ref(false)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/transports', name: 'transports', component: Transport }] })
  await router.push('/transports')
  const root = node('root'), app = renderer.createApp(Transport)
  app.use(router)
  app.provide('transporterMobile', mobile)
  app.mount(root)
  const previousHTMLElement = globalThis.HTMLElement
  const previousDocument = globalThis.Document
  const previousShadowRoot = globalThis.ShadowRoot
  globalThis.HTMLElement ??= class {}
  globalThis.Document ??= class {}
  globalThis.ShadowRoot ??= class {}
  try {
    await nextTick()
    assert.ok(nodes(root).some(n => n.props['aria-label'] === 'Đang tải chuyến vận chuyển'))
    finishLoad(response)
    await settle()
    button(root, 'Đang thực hiện').props.onClick(); await nextTick()
    assert.match(text(root), /Chờ xác nhận bàn giao/)
    button(root, 'Lịch sử').props.onClick(); await nextTick()
    assert.match(text(root), /Đã bàn giao/)
    assert.doesNotMatch(text(root), /Chờ xác nhận bàn giao/)

    mobile.value = true
    await router.push('/transports?tab=history')
    await settle()
    assert.equal(button(root, 'Lịch sử').props['aria-pressed'], true)
    assert.match(text(root), /Đã hủy/)
    assert.ok(button(root, 'Sao chép'))
    await button(root, 'Đang thực hiện').props.onClick()
    await settle()
    assert.equal(router.currentRoute.value.query.tab, 'active')
    await button(root, 'Xem chi tiết').props.onClick({})
    await settle()
    const dialog = nodes(root).find(n => n.type === 'dialog')
    assert.match(text(dialog), /Báo đã giao09\/11\/2026 02:00/)
    assert.match(text(dialog), /Kho B · 0 °C · Giao tại cổng/)
    assert.match(text(dialog), /Chưa xác thực/)
    assert.match(text(dialog), /Đã ghi Blockchain/)
    assert.doesNotMatch(text(dialog), /TRANSPORT:technical-id:1/)
    router.back()
    await settle()
    assert.equal(button(root, 'Lịch sử').props['aria-pressed'], true)

    await router.push('/transports?tab=active')
    await button(root, 'Xác nhận khởi hành').props.onClick({})
    const cancel = () => button(dialog, 'Hủy chuyến').props.onClick()
    const reason = () => nodes(dialog).find(n => n.props.minlength === '3')
    reason().props['onUpdate:modelValue']('ab')
    for (const narrow of [true, false]) {
      mobile.value = narrow
      await nextTick()
      await cancel()
      await nextTick()
      assert.equal(reason().props['aria-invalid'], true)
      assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [['error', 'Lý do hủy cần ít nhất 3 ký tự.']])
      assert.doesNotMatch(text(dialog), /Lý do hủy cần ít nhất/)
      assert.equal(activeDialog.value, null)
      assert.equal(writes.length, 0)
    }
    toasts.value.forEach(toast => toast.dismiss())
    reason().props['onUpdate:modelValue']('Xe hỏng')
    void cancel()
    assert.equal(activeDialog.value?.variant, 'danger')
    await submitDialog('')
    assert.equal(writes.length, 1)
    assert.equal(writes[0][1].cancellationReason, 'Xe hỏng')
    assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [['error', 'Chuyến vừa được cập nhật']])
    assert.doesNotMatch(text(dialog), /Chuyến vừa được cập nhật/)
  } finally {
    app.unmount()
    globalThis.HTMLElement = previousHTMLElement
    globalThis.Document = previousDocument
    globalThis.ShadowRoot = previousShadowRoot
  }
})

test('overlay dismissal compares the current draft with the opening snapshot and blocks while busy', async () => {
  const { draftDismiss } = await import(overlay)
  const opened = ref(false), draft = ref({ name: '', enabled: true })
  let busy = false, closes = 0
  try {
    const context = [{ label: 'Biểu mẫu', value: 'Cập nhật ao nuôi' }]
    const { dismiss, markClean } = draftDismiss(() => draft.value, () => busy, { opened, context: () => context })
    opened.value = true
    const close = () => { closes++ }
    await dismiss(close)
    draft.value.enabled = false
    const cancelled = dismiss(close)
    const confirmation = activeDialog.value
    assert.equal(confirmation?.variant, 'danger')
    assert.deepEqual(confirmation?.context, context)
    await dismiss(close)
    assert.equal(activeDialog.value, confirmation)
    cancelDialog()
    await cancelled
    assert.equal(closes, 1)
    busy = true
    await dismiss(close)
    assert.equal(activeDialog.value, null)
    busy = false
    const accepted = dismiss(close)
    await submitDialog('')
    await accepted
    assert.equal(closes, 2)
    markClean()
    await dismiss(close)
    assert.equal(closes, 3)
  } finally { cancelDialog() }
})
