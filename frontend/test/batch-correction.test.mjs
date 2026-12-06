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
const pageHeader = moduleUrl('export default { inheritAttrs: false, setup(_, { slots }) { return () => slots.actions?.() } }')
const harvestModal = moduleUrl(`import { h } from '${import.meta.resolve('vue')}';
  export default { props: ['batch'], render() { return h('section', { 'data-harvest-batch': this.batch.id }) } }`)
const wrappers = moduleUrl(`
  import { h } from '${import.meta.resolve('vue')}'
  const wrap = type => ({ setup(_, { attrs, slots }) { return () => h(type, attrs, slots.default?.()) } })
  export const VaButton = wrap('button'), VaInput = wrap('input'), VaSelect = wrap('select'),
    VaDateInput = wrap('date-picker'), VaTimeInput = wrap('time-picker'),
    VaAlert = wrap('aside'), VaTextarea = wrap('textarea'), VaCard = wrap('article'),
    VaBadge = wrap('span'), VaCheckbox = wrap('input'), VaIcon = wrap('span'), VaInnerLoading = wrap('section'), VaCardContent = wrap('div')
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
  export class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }
  export const draftDismiss = () => ({ dismiss: close => close() })
`)
const source = await readFile(new URL('../src/pages/batches/PondBatchesPage.vue', import.meta.url), 'utf8')
const compiled = compileScript(parse(source).descriptor, { id: 'batch-correction', inlineTemplate: true })
const js = transpile(compiled.content).replace(/from (['"])([^'"]+)\1/g, (_, _quote, specifier) => {
  const resolved = specifier === './HarvestModal.vue' ? harvestModal
    : specifier.endsWith('/VietnamDateField.vue') ? moduleUrl(`import {h} from '${import.meta.resolve('vue')}'; export default {setup(_, {attrs}) { return () => h('input', attrs) }}`)
    : specifier.endsWith('/CollectionToolbar.vue') ? collection
    : specifier.endsWith('/PageHeader.vue') ? pageHeader
    : specifier.endsWith('.vue') ? stub
    : specifier === '../../types' ? typesUrl
    : specifier === '../../utils/vietnam-date' ? new URL('../src/utils/vietnam-date.ts', import.meta.url).href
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

test('Vietnam date field preserves ISO and blocks calendar selections outside its bounds', async () => {
  const source = await readFile(new URL('../src/components/VietnamDateField.vue', import.meta.url), 'utf8')
  const compiled = compileScript(parse(source).descriptor, { id: 'vn-date-field', inlineTemplate: true })
  const component = (await import(moduleUrl(transpile(compiled.content)
    .replace(/from ['"]vue['"]/g, `from '${import.meta.resolve('vue')}'`)
    .replace('vuestic-ui', wrappers)
    .replace('../utils/vietnam-date', new URL('../src/utils/vietnam-date.ts', import.meta.url).href)))).default
  const root = node('root')
  const changes = []
  const app = renderer.createApp(component, {
    modelValue: '2026-12-06T05:04', datetime: true, min: '2026-12-05', max: '2026-12-06',
    'onUpdate:modelValue': value => changes.push(value),
  })
  try {
    app.mount(root)
    const picker = nodes(root).find(el => el.type === 'date-picker')
    const clock = nodes(root).find(el => el.type === 'time-picker')
    assert.equal(picker.props['format-date'](picker.props['model-value']), '06/12/2026')
    assert.equal(clock.props.format(clock.props['model-value']), '05:04')
    picker.props['onUpdate:modelValue'](new Date(2026, 11, 7, 12))
    picker.props['onUpdate:modelValue'](new Date(2026, 11, 5, 12))
    assert.deepEqual(changes, ['2026-12-05T05:04'])
  } finally { app.unmount() }
})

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
    assert.deepEqual(statuses(), ['GROWING', 'READY_FOR_HARVEST', 'CANCELLED'])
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

test('cancelled batches cannot reopen and stocked cancellation requires empty-pond fields', async () => {
  await withCorrection('CANCELLED', async () => ({ items: [] }), ({ statuses }) => {
    assert.deepEqual(statuses(), ['CANCELLED'])
  })
  await withCorrection('GROWING', async () => ({ items: [] }), async ({ dialog }) => {
    const fields = () => nodes(dialog)
    fields().find(el => el.props.label === 'Trạng thái').props['onUpdate:modelValue']('CANCELLED')
    await settle()
    assert.ok(fields().some(el => el.props.label === 'Xác nhận ao đã trống'))
    await fields().find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
    await settle()
    assert.match(content(dialog), /Nhập ngày ao trống và xác nhận ao đã trống/)
  })
})

test('create disables after a conflict refresh finds the occupying batch', async () => {
  const { ApiError } = await import(data)
  const root = node('root')
  let loads = 0
  const store = reactive({
    items: [], loading: false, saving: false, error: '',
    async load() {
      if (++loads > 1) this.items = [{ id: 'occupying', batch_code: 'VU-2', status: 'PREPARING', species: 'SHRIMP',
        seed_quantity: 20, stocking_date: '2026-10-01', expected_harvest_date: null }]
    },
    async create() {
      this.error = 'Ao đang có vụ nuôi hoạt động'
      throw new ApiError(this.error, 409)
    },
  })
  globalThis.batchCorrectionFixture = { store, permissions: ['BATCH_CREATE'] }
  const app = renderer.createApp(Page)
  try {
    app.mount(root)
    await settle()
    const add = () => nodes(root).find(el => el.type === 'button' && content(el) === 'Thêm vụ nuôi')
    add().props.onClick()
    await settle()
    assert.deepEqual(nodes(root).find(el => el.props.label === 'Trạng thái').props.options.map(({ value }) => value), ['PREPARING', 'GROWING'])
    nodes(root).find(el => el.props.label === 'Số lượng con giống *').props['onUpdate:modelValue'](20)
    nodes(root).find(el => el.props.label === 'Ngày thả giống *').props['onUpdate:modelValue']('2026-10-01')
    await settle()
    await nodes(root).find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
    await settle()
    assert.equal(add().props.disabled, true)
    assert.match(content(root), /Ao đang có vụ VU-2/)
    assert.equal(loads, 2)
    assert.ok(toasts.value.some(item => item.message === 'Ao đang có vụ nuôi hoạt động'))
  } finally {
    app.unmount()
    toasts.value.forEach(toast => toast.dismiss())
    delete globalThis.batchCorrectionFixture
  }
})

test('changing planned stocking to growing revalidates both date fields immediately', async () => {
  await withCorrection('PREPARING', async () => ({ items: [] }), async ({ dialog }) => {
    const field = label => nodes(dialog).find(el => el.props.label === label)
    field('Ngày dự kiến thả giống *').props['onUpdate:modelValue']('2099-01-10')
    field('Ngày dự kiến thu hoạch').props['onUpdate:modelValue']('2099-01-10')
    await settle()
    assert.equal(field('Ngày dự kiến thu hoạch').props.min, '2099-01-11')
    assert.match(field('Ngày dự kiến thu hoạch').props.error, /phải sau ngày thả/)
    assert.equal(field('Ngày dự kiến thả giống *').props.error, '')
    field('Trạng thái').props['onUpdate:modelValue']('GROWING')
    await settle()
    assert.match(field('Ngày thả giống *').props.error, /sau hôm nay/)
    assert.ok(field('Ngày thả giống *').props.max < '2099-01-10')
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
