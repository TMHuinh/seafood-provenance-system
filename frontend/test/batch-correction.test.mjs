import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createRenderer, reactive } from 'vue'
import { activeDialog, cancelDialog, submitDialog, toasts } from '../src/components/feedback.ts'
import { shiftDay, vietnamDay } from '../src/utils/vietnam-date.ts'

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
  export const useRoute = () => ({ params: { farmId: 'farm', pondId: 'pond', batchId: 'batch' }, query: {} })
  export const useRouter = () => ({})
  export const useAuthStore = () => ({ user: { role: 'FARMER' } })
  export const useOrganizationsStore = () => ({ current: undefined })
  export const usePondBatchesStore = () => globalThis.batchCorrectionFixture.store
  export const useFarmingLogsStore = () => globalThis.batchCorrectionFixture.logStore
  export const usePondsStore = () => ({ scope: 'farm', items: [
    { id: 'pond', permissions: globalThis.batchCorrectionFixture.permissions ?? ['BATCH_EDIT', 'HARVEST_CREATE'] },
  ], load: async () => {} })
  export const api = { get: (...args) => globalThis.batchCorrectionFixture.readHarvests(...args) }
  export class ApiError extends Error { constructor(message, status) { super(message); this.status = status } }
  export const draftDismiss = () => ({ dismiss: close => close(), markClean() {} })
  export const dismissOnBackdrop = () => {}
`)
const source = await readFile(new URL('../src/pages/batches/PondBatchesPage.vue', import.meta.url), 'utf8')
const compiled = compileScript(parse(source).descriptor, { id: 'batch-correction', inlineTemplate: true })
const js = transpile(compiled.content).replace(/from (['"])([^'"]+)\1/g, (_, _quote, specifier) => {
  const resolved = specifier === './HarvestModal.vue' ? harvestModal
    : specifier.endsWith('/VietnamDateField.vue') ? moduleUrl(`import {h} from '${import.meta.resolve('vue')}'; export default {setup(_, {attrs}) { return () => h('input', attrs) }}`)
    : specifier.endsWith('/CollectionToolbar.vue') ? collection
    : /\/(PageHeader|FarmerHero)\.vue$/.test(specifier) ? pageHeader
    : specifier.endsWith('.vue') ? stub
    : specifier === '../../types' ? typesUrl
    : specifier === '../../utils/vietnam-date' ? new URL('../src/utils/vietnam-date.ts', import.meta.url).href
    : specifier === './batch-lifecycle' ? new URL('../src/pages/batches/batch-lifecycle.ts', import.meta.url).href
    : specifier === '../../components/feedback' ? new URL('../src/components/feedback.ts', import.meta.url).href
    : specifier === 'vuestic-ui' ? wrappers
    : specifier.startsWith('.') || ['vue-router', 'pinia'].includes(specifier) ? data
    : import.meta.resolve(specifier)
  return `from ${JSON.stringify(resolved)}`
})
const Page = (await import(moduleUrl(js))).default

const node = (type, text = '') => ({
  type, text, props: {}, children: [], parent: null,
  addEventListener() {},
  get options() { return this.children.filter(child => child.type === 'option') },
})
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

async function compileComponent(path, dependencies) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: path, inlineTemplate: true })
  return moduleUrl(transpile(script.content).replace(/from (['"])([^'"]+)\1/g, (_, _quote, specifier) =>
    `from ${JSON.stringify(dependencies[specifier] ?? import.meta.resolve(specifier))}`))
}

const integrityStatusModule = new URL('../src/components/integrity-status.ts', import.meta.url).href
const integrityDateModule = new URL('../src/utils/vietnam-date.ts', import.meta.url).href
const integrityStatus = await compileComponent('../src/components/IntegrityStatus.vue', { './integrity-status': integrityStatusModule })
const integrityRow = await compileComponent('../src/components/BlockchainIntegrity.vue', {
  './IntegrityStatus.vue': integrityStatus, '../utils/vietnam-date': integrityDateModule,
})
const integrityAction = await compileComponent('../src/components/IntegrityRefreshAction.vue', { 'vuestic-ui': wrappers })
const integritySummary = await compileComponent('../src/components/IntegritySummary.vue', {
  './IntegrityStatus.vue': integrityStatus, './integrity-status': integrityStatusModule,
})
const integrityPanel = await compileComponent('../src/components/IntegrityPanel.vue', {
  './BlockchainIntegrity.vue': integrityRow, './IntegrityStatus.vue': integrityStatus,
  './IntegritySummary.vue': integritySummary, '../utils/vietnam-date': integrityDateModule,
})

test('batch history keeps recording and integrity badges separate and retries on demand', async () => {
  const date = new URL('../src/utils/vietnam-date.ts', import.meta.url).href
  const list = await compileComponent('../src/pages/batches/BatchVersionList.vue', {
    'vuestic-ui': wrappers, '../../utils/vietnam-date': date, '../../types': typesUrl,
    '../../components/BlockchainIntegrity.vue': integrityRow, '../distributor/CopyCode.vue': stub,
    '../../components/IntegrityRefreshAction.vue': integrityAction,
    '../../components/feedback': new URL('../src/components/feedback.ts', import.meta.url).href,
  })
  const { default: BatchVersionList } = await import(list)
  const root = node('root')
  const saved = { id: 'v1', version_number: 1, created_at: '2026-12-13T00:00:00Z',
    snapshot: { species: 'SHRIMP', status: 'GROWING', seed_quantity: 30 }, blockchain: { status: 'SUCCESS' } }
  const harvest = { ...saved, id: 'harvest', version_number: 2 }
  const result = (kind, verificationStatus, reason) => ({
    scope: { kind }, verificationStatus, reason, recordingStatus: 'SUCCESS', checkedAt: saved.created_at,
  })
  let finish
  const app = renderer.createApp(BatchVersionList, { versions: [saved, harvest],
    verify: () => new Promise(resolve => { finish = resolve }) })
  try {
    app.mount(root)
    const button = () => nodes(root).find(el => el.type === 'button')
    const badges = () => nodes(root).map(el => el.props.text || el.text).filter(Boolean)
    assert.ok(badges().includes('Chưa xác thực'))
    const pending = button().props.onClick()
    await settle()
    assert.equal(button().props.disabled, true)
    finish([{ ...saved, integrity: result('BATCH_CREATION', 'MISMATCH', 'PAYLOAD_HASH_MISMATCH') },
      { ...harvest, integrity: result('HARVEST_EVIDENCE', 'UNAVAILABLE', 'HARVEST_EVIDENCE_ONLY') }])
    await pending
    await settle()
    assert.ok(badges().includes('Đã ghi Blockchain'))
    assert.ok(badges().includes('Sai lệch dữ liệu'))
    assert.ok(!badges().includes('Không thể xác thực'))
    assert.match(content(root), /tham chiếu bằng chứng thu hoạch/)
    assert.match(content(root), /Kiểm tra lại Blockchain/)
  } finally { app.unmount() }
})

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
    calendarTeleport: '.publication-dialog',
    'onUpdate:modelValue': value => changes.push(value),
  })
  try {
    app.mount(root)
    const picker = nodes(root).find(el => el.type === 'date-picker')
    const clock = nodes(root).find(el => el.type === 'time-picker')
    assert.equal(picker.props.teleport, '.publication-dialog')
    assert.equal(clock.props.teleport, '.publication-dialog')
    assert.equal(picker.props['format-date'](picker.props['model-value']), '06/12/2026')
    assert.equal(clock.props.format(clock.props['model-value']), '05:04')
    picker.props['onUpdate:modelValue'](new Date(2026, 11, 7, 12))
    picker.props['onUpdate:modelValue'](new Date(2026, 11, 5, 12))
    clock.props['onUpdate:modelValue'](new Date(2000, 0, 1, 9, 30))
    assert.deepEqual(changes, ['2026-12-05T05:04', '2026-12-06T09:30'])
  } finally { app.unmount() }
})

const finalDate = '2026-11-29T01:00:00+00:00'
const finalLot = { batch_id: 'batch', quantity: 8,
  harvest: { batch_id: 'batch', is_final: true, harvest_date: finalDate, quantity: 8 },
}

async function withCorrection(status, readHarvests, verify, { action = 'Đính chính', update } = {}) {
  const root = node('root')
  const store = reactive({
    items: [{ id: 'batch', batch_code: 'VU-1', species: 'SHRIMP', seed_quantity: 10,
      stocking_date: '2026-10-01', status, current_version: 1,
      actual_harvest_date: status === 'HARVESTED' ? finalDate : null }],
    loading: false, saving: false, error: '', load: async () => {},
    update: update ?? (async () => {
      store.error = 'Dữ liệu thu hoạch đã thay đổi. Vui lòng tải lại.'
      throw new Error(store.error)
    }),
  })
  globalThis.batchCorrectionFixture = { store, readHarvests }
  const app = renderer.createApp(Page)
  try {
    app.mount(root)
    await settle()
    const edit = nodes(root).find(el => el.type === 'button' && content(el) === action)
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
    const menu = nodes(root).find(el => el.type === 'details' && el.props.name === 'batch-actions')
    assert.equal(content(nodes(menu).find(el => el.type === 'button')), 'Xem chi tiết')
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
    assert.match(content(root), /Ao đang có vụ nuôi/)
    assert.match(content(root), /VU-2 · Chuẩn bị/)
    assert.equal(loads, 2)
    assert.ok(toasts.value.some(item => item.message === 'Ao đang có vụ nuôi hoạt động'))
  } finally {
    app.unmount()
    toasts.value.forEach(toast => toast.dismiss())
    delete globalThis.batchCorrectionFixture
  }
})

test('preparing corrections reject new past dates and keep starting as a separate action', async () => {
  await withCorrection('PREPARING', async () => ({ items: [] }), async ({ dialog, statuses }) => {
    const field = label => nodes(dialog).find(el => el.props.label === label)
    assert.deepEqual(statuses(), ['PREPARING', 'CANCELLED'])
    assert.equal(field('Ngày dự kiến thả giống *').props.min, vietnamDay())
    field('Ngày dự kiến thả giống *').props['onUpdate:modelValue']('2099-01-10')
    field('Ngày dự kiến thu hoạch').props['onUpdate:modelValue']('2099-01-10')
    await settle()
    assert.equal(field('Ngày dự kiến thu hoạch').props.min, '2099-01-11')
    assert.match(field('Ngày dự kiến thu hoạch').props.error, /phải sau ngày thả/)
    assert.equal(field('Ngày dự kiến thả giống *').props.error, '')
    field('Ngày dự kiến thả giống *').props['onUpdate:modelValue']('2000-01-01')
    await settle()
    assert.match(field('Ngày dự kiến thả giống *').props.error, /từ hôm nay/)
  })
})

test('starting confirms an actual Vietnam day with the current batch version', async () => {
  const today = vietnamDay()
  const updates = []
  try {
    await withCorrection('PREPARING', async () => ({ items: [] }), async ({ dialog }) => {
      const field = () => nodes(dialog).find(el => el.props.label === 'Ngày thả giống thực tế *')
      assert.equal(field().props.max, today)
      field().props['onUpdate:modelValue'](shiftDay(today, 1))
      await settle()
      assert.match(field().props.error, /sau hôm nay/)
      await nodes(dialog).find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
      assert.equal(updates.length, 0)
      field().props['onUpdate:modelValue'](today)
      await settle()
      await nodes(dialog).find(el => el.type === 'form').props.onSubmit({ preventDefault() {} })
      assert.deepEqual(updates.map(({ stockingDate, status, expectedVersion }) => ({ stockingDate, status, expectedVersion })),
        [{ stockingDate: today, status: 'GROWING', expectedVersion: 1 }])
    }, { action: 'Bắt đầu nuôi', async update(_farm, _pond, _id, payload) {
      updates.push(payload)
      return { blockchain: { status: 'SUCCESS' } }
    } })
  } finally { toasts.value.forEach(toast => toast.dismiss()) }
})

test('log warnings stay on the affected row and only block confirmation', async () => {
  const source = await readFile(new URL('../src/pages/batches/FarmingLogsPage.vue', import.meta.url), 'utf8')
  const compiled = compileScript(parse(source).descriptor, { id: 'log-recording', inlineTemplate: true })
  const imports = {
    vue: import.meta.resolve('vue'), 'vuestic-ui': wrappers, '../../types': typesUrl,
    '../../utils/vietnam-date': new URL('../src/utils/vietnam-date.ts', import.meta.url).href,
    './batch-lifecycle': new URL('../src/pages/batches/batch-lifecycle.ts', import.meta.url).href,
    './farming-log-permissions': new URL('../src/pages/batches/farming-log-permissions.ts', import.meta.url).href,
    './farming-log-details': moduleUrl('export const detailsRows = () => []'),
    '../../components/integrity-status': integrityStatusModule,
    '../../components/feedback': new URL('../src/components/feedback.ts', import.meta.url).href,
    '../../components/PageHeader.vue': pageHeader, '../../components/CollectionToolbar.vue': collection,
    '../../components/farming/FarmerHero.vue': pageHeader,
  }
  const component = (await import(moduleUrl(transpile(compiled.content).replace(
    /from (['"])([^'"]+)\1/g, (_, _quote, path) => `from ${JSON.stringify(imports[path] ?? (path.endsWith('.vue') ? stub : data))}`,
  )))).default
  const batch = reactive({ id: 'batch', batch_code: 'VU-1', status: 'GROWING', species: 'SHRIMP' })
  const draft = { id: 'draft', log_date: '2026-01-01T00:00:00Z', log_type: 'FEEDING', lifecycle_status: 'DRAFT' }
  const logStore = reactive({
    items: [], loading: false, saving: false, verifying: false, error: '',
    async load() { this.items = [{ ...draft, validation_issue: 'Ngày nhật ký không hợp lệ' }, { ...draft, id: 'valid' }] },
  })
  globalThis.batchCorrectionFixture = {
    store: reactive({ items: [batch], load: async () => {} }), logStore,
    permissions: ['LOG_CREATE', 'LOG_CONFIRM', 'LOG_EDIT', 'MANAGE'],
    readHarvests: async () => ({ farm: { farm_name: 'Trại' } }),
  }
  const root = node('root')
  const app = renderer.createApp(component)
  try {
    app.mount(root)
    await settle()
    const rows = nodes(root).filter(el => el.type === 'tr' && el.props.role === 'row')
    const first = label => nodes(rows[0]).find(el => el.type === 'button' && content(el) === label)
    assert.match(content(rows[0]), /Ngày nhật ký không hợp lệ/)
    assert.doesNotMatch(content(rows[1]), /Ngày nhật ký không hợp lệ/)
    assert.equal(first('Xác nhận').props.disabled, true)
    assert.equal(first('Chỉnh sửa').props.disabled, false)
    batch.status = 'PREPARING'
    await settle()
    const create = nodes(root).find(el => el.type === 'button' && content(el) === 'Ghi nhật ký')
    assert.equal(create.props.disabled, true)
    assert.match(content(root), /Nhờ người phụ trách bắt đầu vụ/)
  } finally {
    app.unmount()
    delete globalThis.batchCorrectionFixture
  }
})


test('farmer verifies the harvest snapshot and current lot via the scoped API', async () => {
  const source = await readFile(new URL('../src/pages/batches/HarvestModal.vue', import.meta.url), 'utf8')
  const compiled = compileScript(parse(source).descriptor, { id: 'harvest-proof', inlineTemplate: true })
  const dateUrl = new URL('../src/utils/vietnam-date.ts', import.meta.url).href
  const lotUtils = await readFile(new URL('../src/pages/lots/lot-utils.ts', import.meta.url), 'utf8')
  const imports = {
    vue: import.meta.resolve('vue'), 'vuestic-ui': wrappers, '../../types': typesUrl,
    '../../components/IntegrityPanel.vue': integrityPanel, '../../components/IntegrityRefreshAction.vue': integrityAction,
    '../../utils/vietnam-date': dateUrl,
    '../lots/lot-utils': moduleUrl(transpile(lotUtils).replace('../../utils/vietnam-date', dateUrl)),
    './batch-lifecycle': new URL('../src/pages/batches/batch-lifecycle.ts', import.meta.url).href,
    '../../components/feedback': new URL('../src/components/feedback.ts', import.meta.url).href,
  }
  const component = (await import(moduleUrl(transpile(compiled.content).replace(
    /from (['"])([^'"]+)\1/g, (_, _quote, path) => `from ${JSON.stringify(imports[path] ?? (path.endsWith('.vue') ? stub : data))}`,
  )))).default
  let proofStatus = 'MISMATCH'
  const paths = []
  globalThis.batchCorrectionFixture = {
    async readHarvests(path) {
      paths.push(path)
      if (path === '/farms/farm/ponds/pond/batches/batch/lots/lot-a/verification') {
        if (proofStatus === 'ERROR') throw new Error('RPC unavailable')
        const pending = proofStatus === 'PENDING'
        return { integrity: {
          snapshot: { verificationStatus: pending ? 'PENDING' : 'MATCH', recordingStatus: pending ? 'PENDING' : 'SUCCESS',
            scope: { kind: 'HARVEST_SNAPSHOT' }, checkedAt: pending ? null : '2026-12-06T14:04:00Z', hashes: { private: 'private-hash' } },
          current: { verificationStatus: proofStatus, scope: { kind: 'HARVEST_CURRENT' }, differences: ['lot_code'] },
        } }
      }
      return { items: [{
        ...finalLot, id: 'lot-a', quantity: 8, lot_code: 'LO-A', status: 'CREATED',
        harvest: { ...finalLot.harvest, note: '' },
        provenance: { farm: { name: 'Trại' }, pond: { name: 'Ao' }, batch: { batch_code: 'VU-A', species: 'SHRIMP' } },
        blockchain: { status: 'SUCCESS', transaction_hash: 'stored-hash' },
      }] }
    },
  }
  const root = node('root')
  const app = renderer.createApp(component, {
    batch: { id: 'batch', batch_code: 'VU-A', status: 'GROWING', species: 'SHRIMP' },
    farmId: 'farm', pondId: 'pond', permissions: [], initialSection: 'lots',
  })
  try {
    app.mount(root)
    await settle()
    assert.match(content(root), /Đối soát Blockchain/)
    assert.doesNotMatch(content(root), /Khớp dữ liệu/)
    assert.equal(paths.length, 1)
    const verify = async () => {
      nodes(root).find(el => el.type === 'button' && /Kiểm tra Blockchain|Kiểm tra lại/.test(content(el))).props.onClick()
      await settle()
    }
    await verify()
    assert.deepEqual(paths.slice(1), ['/farms/farm/ponds/pond/batches/batch/lots/lot-a/verification'])
    const snapshot = nodes(root).find(el => el.type === 'summary' && content(el).includes('Hồ sơ lúc thu hoạch'))
    assert.match(content(snapshot), /Khớp dữ liệu/)
    assert.match(content(root), /Sai lệch dữ liệu/)
    assert.match(content(root), /06\/12\/2026 21:04/)
    assert.doesNotMatch(content(root), /private-hash|stored-hash/)
    proofStatus = 'MATCH'
    await verify()
    assert.match(content(root), /Khớp dữ liệu/)
    proofStatus = 'PENDING'
    await verify()
    assert.match(content(root), /Chưa ghi Blockchain/)
    proofStatus = 'ERROR'
    await verify()
    assert.ok(toasts.value.some(toast => toast.message.includes('Không thể xác thực hồ sơ thu hoạch')))
  } finally {
    toasts.value.forEach(toast => toast.dismiss())
    app.unmount()
    delete globalThis.batchCorrectionFixture
  }
})

test('farmer transport timeline shows recorded states and delivery evidence without technical codes', async () => {
  const source = await readFile(new URL('../src/pages/batches/LotTransportPanel.vue', import.meta.url), 'utf8')
  const compiled = compileScript(parse(source).descriptor, { id: 'lot-transport', inlineTemplate: true })
  const dateUrl = new URL('../src/utils/vietnam-date.ts', import.meta.url).href
  const feedbackUrl = new URL('../src/components/feedback.ts', import.meta.url).href
  const lotUtils = await readFile(new URL('../src/pages/lots/lot-utils.ts', import.meta.url), 'utf8')
  const imports = {
    vue: import.meta.resolve('vue'), 'vuestic-ui': wrappers,
    '../../components/BlockchainIntegrity.vue': integrityRow,
    '../../components/TransportIntegrityCheck.vue': await compileComponent('../src/components/TransportIntegrityCheck.vue', {
      './IntegrityPanel.vue': integrityPanel, './IntegrityRefreshAction.vue': integrityAction, './feedback': feedbackUrl, '../api/client': data,
    }),
    '../../utils/vietnam-date': dateUrl,
    '../lots/lot-utils': moduleUrl(transpile(lotUtils).replace('../../utils/vietnam-date', dateUrl)),
    '../../components/feedback': new URL('../src/components/feedback.ts', import.meta.url).href,
  }
  const component = (await import(moduleUrl(transpile(compiled.content).replace(
    /from (['"])([^'"]+)\1/g, (_, _quote, path) => `from ${JSON.stringify(imports[path] ?? (path.endsWith('.vue') ? stub : data))}`,
  )))).default
  const paths = []
  globalThis.batchCorrectionFixture = {
    readHarvests: async path => {
      paths.push(path)
      if (path.endsWith('/verification')) return { integrity: {
        chain: { verificationStatus: 'MISMATCH', scope: { kind: 'TRANSPORT_CHAIN' }, reason: 'TRANSPORT_PREVIOUS_HASH_MISMATCH' },
        current: { verificationStatus: 'UNAVAILABLE', scope: { kind: 'TRANSPORT_CURRENT' } },
        events: [{ eventId: 'saved-event', integrity: { verificationStatus: 'MATCH', scope: { kind: 'TRANSPORT_EVENT' } } }],
      } }
      return { items: path === '/transports/recipients' ? [] : [{
      id: 'trip', transport_code: 'VC-A', quantity: 8, status: 'IN_TRANSIT', from_location: 'Ao A', to_location: 'Kho B',
      transport_date: '2026-12-06T14:04:00Z', blockchain: { status: 'SUCCESS' }, events: [{
        id: 'event', event_id: 'saved-event', event_type: 'DELIVERY_REPORTED', occurred_at: '2026-12-06T14:04:00Z', blockchain_status: 'SUCCESS',
        payload: { deliveryReport: { recipientName: 'Người nhận', proofImageUrl: 'https://example.test/proof.png' } },
        data_hash: 'internal-hash', previous_hash: 'previous-hash', transaction_hash: 'private-transaction',
      }, {
        id: 'failed', event_type: 'CHECKPOINT', occurred_at: '2026-12-06T14:04:00Z', blockchain_status: 'FAILED',
        payload: { location: 'Điểm kiểm tra A' }, last_error: 'technical-error',
      }],
      }] }
    },
  }
  const root = node('root')
  const app = renderer.createApp(component, {
    farmId: 'farm', pondId: 'pond', batchId: 'batch', lot: { id: 'lot', quantity: 8, lot_code: 'LO-A' },
    permissions: [], canCreateTransport: false,
  })
  try {
    app.mount(root)
    await settle()
    const timeline = nodes(root).find(el => el.type === 'details' && content(el).includes('Hành trình và xác thực'))
    const route = nodes(root).find(el => el.type === 'dl' && el.props.class === 'trip-route')
    assert.match(content(route), /Ao A.*8 kg.*Kho B/)
    assert.match(content(timeline), /06\/12\/2026 21:04/)
    assert.equal((content(timeline).match(/Chưa xác thực/g) ?? []).length, 2)
    assert.equal((content(root).match(/Đã ghi Blockchain/g) ?? []).length, 1)
    assert.match(content(timeline), /Đã ghi Blockchain.*Ghi Blockchain thất bại.*Điểm kiểm tra A/)
    assert.equal(nodes(timeline).find(el => el.type === 'a').props.href, 'https://example.test/proof.png')
    assert.doesNotMatch(content(timeline), /Khớp dữ liệu|internal-hash|previous-hash|private-transaction|technical-error/)
    assert.ok(!paths.some(path => path.endsWith('/verification')))
    const verify = nodes(timeline).find(el => el.type === 'button' && content(el).includes('Kiểm tra Blockchain'))
    await verify.props.onClick()
    await settle()
    assert.equal(paths.at(-1), '/farms/farm/ponds/pond/batches/batch/lots/lot/transports/trip/verification')
    const chain = nodes(timeline).find(el => el.type === 'summary' && content(el).includes('Toàn chuỗi vận chuyển'))
    assert.match(content(chain), /Sai lệch dữ liệu/)
    assert.match(content(timeline), /Khớp dữ liệu/)
  } finally {
    app.unmount()
    delete globalThis.batchCorrectionFixture
  }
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
