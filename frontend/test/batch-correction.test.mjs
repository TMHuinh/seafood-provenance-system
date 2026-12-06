import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createRenderer, reactive } from 'vue'
import { activeDialog, cancelDialog, submitDialog, toasts } from '../src/components/feedback.ts'

const moduleUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const transpile = code => ts.transpileModule(code, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
} }).outputText
const typesUrl = moduleUrl(transpile(await readFile(new URL('../src/types/index.ts', import.meta.url), 'utf8')))
const stub = moduleUrl('export default { render() {} }')
const collection = moduleUrl('export default { setup(_, { slots }) { return () => slots.default?.() } }')
const harvestModal = moduleUrl(`import { h } from '${import.meta.resolve('vue')}';
  export default { props: ['batch'], render() { return h('section', { 'data-harvest-batch': this.batch.id }) } }`)
const wrappers = moduleUrl(`
  import { h } from '${import.meta.resolve('vue')}'
  const wrap = type => ({ setup(_, { attrs, slots }) { return () => h(type, attrs, slots.default?.()) } })
  export const VaButton = wrap('button'), VaInput = wrap('input'), VaSelect = wrap('select'),
    VaAlert = wrap('aside'), VaTextarea = wrap('textarea'), VaCard = wrap('article'),
    VaBadge = wrap('span'), VaIcon = wrap('span'), VaInnerLoading = wrap('section'), VaCardContent = wrap('div')
  export const VaModal = { props: ['modelValue'], setup(props, { slots }) {
    return () => props.modelValue && h('dialog', [slots.header?.(), slots.default?.()])
  } }
`)
const data = moduleUrl(`
  export { toRefs as storeToRefs } from '${import.meta.resolve('vue')}'
  export const useRoute = () => ({ params: { farmId: 'farm', pondId: 'pond' }, query: {} })
  export const useRouter = () => ({})
  export const useAuthStore = () => ({ user: { role: 'FARMER' } })
  export const usePondBatchesStore = () => globalThis.batchCorrectionFixture.store
  export const usePondsStore = () => ({ scope: 'farm', items: [
    { id: 'pond', permissions: globalThis.batchCorrectionFixture.permissions ?? ['BATCH_EDIT', 'HARVEST_CREATE'] },
  ], load: async () => {} })
  export const api = { get: (...args) => globalThis.batchCorrectionFixture.readHarvests(...args) }
  export const draftDismiss = () => ({ dismiss: close => close() })
`)
const source = await readFile(new URL('../src/pages/batches/PondBatchesPage.vue', import.meta.url), 'utf8')
const compiled = compileScript(parse(source).descriptor, { id: 'batch-correction', inlineTemplate: true })
const js = transpile(compiled.content).replace(/from (['"])([^'"]+)\1/g, (_, _quote, specifier) => {
  const resolved = specifier === './HarvestModal.vue' ? harvestModal
    : specifier.endsWith('/CollectionToolbar.vue') ? collection
    : specifier.endsWith('.vue') ? stub
    : specifier === '../../types' ? typesUrl
    : specifier === '../../components/feedback' ? new URL('../src/components/feedback.ts', import.meta.url).href
    : specifier === 'vuestic-ui' ? wrappers
    : specifier.startsWith('.') || ['vue-router', 'pinia'].includes(specifier) ? data
    : import.meta.resolve(specifier)
  return `from ${JSON.stringify(resolved)}`
})
const Page = (await import(moduleUrl(js))).default

const node = (type, text = '') => ({ type, text, props: {}, children: [], parent: null })
const renderer = createRenderer({
  createElement: type => node(type), createText: text => node('text', text),
  createComment: () => node('comment'),
  setText: (el, text) => { el.text = text },
  setElementText: (el, text) => { el.text = text; el.children = [] },
  patchProp: (el, key, _, value) => { el.props[key] = value },
  insert(el, parent, anchor = null) {
    el.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(index < 0 ? parent.children.length : index, 0, el)
  },
  remove(el) { if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1) },
  parentNode: el => el.parent,
  nextSibling: el => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
})
const nodes = el => [el, ...el.children.flatMap(nodes)]
const content = el => el.text + el.children.map(content).join('')
const settle = () => new Promise(resolve => setImmediate(resolve))

const finalDate = '2026-11-29T01:00:00+00:00'
const finalLot = { batch_id: 'batch', quantity: 8,
  harvest: { batch_id: 'batch', is_final: true, harvest_date: finalDate, quantity: 8 },
}

async function withCorrection(status, readHarvests, verify) {
  const root = node('root')
  const store = reactive({
    items: [{ id: 'batch', batch_code: 'VU-1', species: 'SHRIMP', seed_quantity: 10,
      stocking_date: '2026-10-01', status, current_version: 1,
      actual_harvest_date: status === 'HARVESTED' ? finalDate : null }],
    loading: false, saving: false, error: '', load: async () => {},
    async update() {
      store.error = 'Dữ liệu thu hoạch đã thay đổi. Vui lòng tải lại.'
      throw new Error(store.error)
    },
  })
  globalThis.batchCorrectionFixture = { store, readHarvests }
  const app = renderer.createApp(Page)
  try {
    app.mount(root)
    await settle()
    const edit = nodes(root).find(el => el.type === 'button' && content(el) === 'Đính chính')
    edit.props.onClick({ currentTarget: { closest: () => null } })
    await settle()
    const dialog = nodes(root).find(el => el.type === 'dialog')
    assert.ok(dialog)
    const statuses = () => nodes(dialog).find(el => el.props.label === 'Trạng thái').props.options.map(option => option.value)
    await verify({ dialog, root, statuses })
  } finally {
    app.unmount()
    delete globalThis.batchCorrectionFixture
  }
}

test('correction preserves operating choices and routes harvest through its own workflow', async () => {
  await withCorrection('GROWING', async () => ({ items: [] }), async ({ dialog, root, statuses }) => {
    assert.deepEqual(statuses(), ['PREPARING', 'GROWING', 'READY_FOR_HARVEST', 'CANCELLED'])
    assert.match(content(dialog), /Thu hoạch & Lô/)
    const reason = nodes(dialog).find(el => el.props.label === 'Lý do đính chính *')
    reason.props['onUpdate:modelValue']('Sửa thông tin')
    await settle()
    await nodes(dialog).find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
    await settle()
    assert.match(content(dialog), /Dữ liệu thu hoạch đã thay đổi/)
    nodes(dialog).find(el => el.type === 'button' && content(el) === 'Mở Thu hoạch & Lô').props.onClick()
    await settle()
    assert.ok(nodes(root).some(el => el.props['data-harvest-batch'] === 'batch'))
    assert.ok(!nodes(root).some(el => el.type === 'dialog'))
  })
})

test('a partial harvest restricts correction to the two harvestable statuses', async () => {
  await withCorrection('GROWING', async () => ({ items: [
    { ...finalLot, harvest: { ...finalLot.harvest, is_final: false } },
  ] }), ({ statuses }) => {
    assert.deepEqual(statuses(), ['GROWING', 'READY_FOR_HARVEST'])
  })
})

test('legacy harvest status stays editable as metadata, and a valid final lot allows completion', async () => {
  await withCorrection('HARVESTED', async () => ({ items: [] }), ({ statuses }) => {
    assert.deepEqual(statuses(), ['HARVESTED'])
  })
  await withCorrection('HARVESTED', async () => ({ items: [{ ...finalLot, quantity: 9 }] }), ({ statuses }) => {
    assert.deepEqual(statuses(), ['HARVESTED'])
  })
  await withCorrection('HARVESTED', async () => ({ items: [finalLot] }), ({ statuses }) => {
    assert.deepEqual(statuses(), ['HARVESTED', 'COMPLETED'])
  })
})

test('unavailable harvest data leaves the current status selected', async () => {
  await withCorrection('GROWING', async () => { throw new Error('mất kết nối') }, ({ dialog, statuses }) => {
    assert.deepEqual(statuses(), ['GROWING'])
    assert.match(content(dialog), /Chưa kiểm tra được các đợt thu hoạch/)
  })
})

test('batch delete preserves permission gating, cancel, API failure and single submission', async () => {
  const root = node('root')
  const calls = []
  let fail = true
  const store = reactive({
    items: [{ id: 'batch', batch_code: 'VU-1', status: 'GROWING', species: 'SHRIMP', seed_quantity: 10 }],
    loading: false, saving: false, error: '', load: async () => {},
    async remove(...args) {
      calls.push(args)
      if (fail) { store.error = 'Không thể xóa vụ nuôi'; throw new Error(store.error) }
      store.items = []
    },
  })
  const permissions = reactive([])
  globalThis.batchCorrectionFixture = { store, permissions }
  const app = renderer.createApp(Page)
  const deleteButton = () => nodes(root).find(el => el.type === 'button' && content(el) === 'Xóa vụ nuôi')
  try {
    app.mount(root)
    await settle()
    assert.equal(deleteButton(), undefined)
    permissions.push('MANAGE')
    await settle()
    const request = () => deleteButton().props.onClick({ currentTarget: { closest: () => null } })
    request()
    assert.equal(activeDialog.value?.variant, 'danger')
    assert.equal(activeDialog.value?.title, 'Xóa vụ nuôi?')
    assert.deepEqual(activeDialog.value?.context, [{ label: 'Mã vụ nuôi', value: 'VU-1', code: true }])
    cancelDialog()
    assert.deepEqual(calls, [])
    request()
    await Promise.all([submitDialog(''), submitDialog('')])
    assert.deepEqual(calls, [['farm', 'pond', 'batch']])
    assert.doesNotMatch(content(root), /Không thể xóa vụ nuôi/)
    assert.deepEqual(toasts.value.map(({ kind, message }) => [kind, message]), [['error', 'Không thể xóa vụ nuôi']])
    fail = false
    request()
    await submitDialog('')
    assert.equal(calls.length, 2)
    assert.equal(toasts.value.find(toast => toast.kind === 'success')?.message, 'Vụ VU-1 đã được xóa khỏi hệ thống.')
  } finally {
    app.unmount()
    toasts.value.forEach(toast => toast.dismiss())
    delete globalThis.batchCorrectionFixture
  }
})
