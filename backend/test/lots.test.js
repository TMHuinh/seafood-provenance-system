const { test } = require('node:test')
const assert = require('node:assert/strict')
const { aggregate, createLotsService } = require('../src/modules/lots/lots.service')
const { createLotsRepository } = require('../src/modules/lots/lots.repository')
const { filters, dateBounds } = require('../src/modules/lots/lots.validation')
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const farmer = { id: id(1), role: 'FARMER' }
function harvest(n, quantity, timestamp, species = 'SHRIMP', snapshot = true) {
  return { id: id(n), quantity, harvest_date: timestamp,
    batch: { id: id(20), species: 'CRAB', pond: { id: id(30), pond_name: 'Ao hiện tại', farm: { id: id(40), farm_name: 'Tên mới' } } },
    lots: snapshot ? { provenance: { batch: { species }, farm: { name: 'Cơ sở lúc thu' }, pond: { name: 'Ao lúc thu' } } } : null }
}
test('partial harvests add exactly once; month uses Vietnam day; immutable snapshot wins over edited batch', () => {
  const data = [harvest(2, '0.10', '2026-10-31T17:00:00Z'), harvest(3, '0.20', '2026-11-15T01:00:00Z'), harvest(4, '2.35', '2026-10-31T16:59:59Z', 'CRAB', false)]
  const result = aggregate(data, {})
  assert.deepEqual(result.summary, { quantity: 2.65, harvestCount: 3, batchCount: 1, farmCount: 1 })
  assert.deepEqual(result.byMonth, [{ month: '2026-10', quantity: 2.35, harvestCount: 1 }, { month: '2026-11', quantity: 0.3, harvestCount: 2 }])
  assert.equal(aggregate(data, { species: 'SHRIMP' }).summary.quantity, 0.3)
  assert.equal(aggregate(data, { species: 'CRAB' }).summary.quantity, 2.35)
  assert.equal(result.byFarm[0].farmName, 'Cơ sở lúc thu')
  assert.deepEqual(aggregate([], {}).summary, { quantity: 0, harvestCount: 0, batchCount: 0, farmCount: 0 })
})
test('invalid dates, reversed ranges, unsupported species and bad pagination fail before querying', () => {
  for (const input of [{ from: '2026-02-30' }, { from: '2026-11-22', to: '2026-11-01' }, { species: 'FISH' }, { farmId: 'other' }, { page: 0 }, { pageSize: 101 }, { search: ['x'] }]) {
    assert.throws(() => filters(input, { paginated: true }), { status: 400 })
  }
  assert.deepEqual(dateBounds(filters({ from: '2026-11-01', to: '2026-11-01' })), { from: '2026-11-01T00:00:00+07:00', until: '2026-11-01T17:00:00.000Z' })
})
test('non-managers cannot enumerate lots, statistics, options or reports', async () => {
  const service = createLotsService(new Proxy({}, { get() { throw new Error('Repository must not be reached') } }), {})
  for (const role of ['DISTRIBUTOR', 'TRANSPORTER', undefined]) {
    for (const action of ['list', 'production', 'options', 'report']) await assert.rejects(service[action]({ role }, {}), { status: 403 })
  }
})
test('a missing or foreign lot cannot reach dossier or history; scoped authorization happens first', async () => {
  let reads = 0
  const service = createLotsService({ find: async (profile, lotId) => { reads++; assert.equal(profile, farmer); assert.equal(lotId, id(2)); return null } }, new Proxy({}, { get() { throw new Error('Private report leaked') } }))
  await assert.rejects(service.report(farmer, id(2)), { status: 404 })
  await assert.rejects(service.report(farmer, 'bad-id'), { status: 404 })
  assert.equal(reads, 1)
})
test('organization, farm, pond, date and literal search are applied before pagination', async () => {
  const organizationId = id(51), farmId = id(4), pondId = id(41)
  const calls = []
  const farms = [{ id: farmId, farm_name: 'Selected farm' }]
  const ponds = [{ id: pondId, farm_id: farmId }]
  const db = { async query(sql, params) {
    calls.push({ sql, params })
    if (sql.includes('AS farms')) return { rows: [{ farms, ponds }] }
    if (sql.includes('FROM public.harvests harvest JOIN')) return { rows: [] }
    return { rows: [{ items: [], count: 0 }] }
  } }
  const service = createLotsService(createLotsRepository(db), {})
  assert.deepEqual(await service.options(farmer, { organizationId }), { farms, ponds })
  const search = 'a%,status.eq.COMPLETED'
  await service.list(farmer, { organizationId, farmId, pondId, from: '2026-11-01', to: '2026-11-01', search, page: 2 })
  await service.production(farmer, { organizationId, pondId })
  assert.deepEqual(calls[0].params.slice(0, 2), [farmer.id, organizationId])
  assert.deepEqual(calls[1].params, [farmer.id, organizationId, farmId, pondId,
    '2026-11-01T00:00:00+07:00', '2026-11-01T17:00:00.000Z', null, null, null, search, 12, 12])
  assert.ok(!calls[1].sql.includes(search))
  assert.match(calls[1].sql, /'READ' = ANY\(pond.permissions\)/)
  assert.match(calls[1].sql, /position\(lower\(\$10\) IN lower\(field\)\)/)
  assert.deepEqual(calls[2].params.slice(0, 4), [farmer.id, organizationId, null, pondId])
})

test('statistics read past the former PostgREST limit and reject a sentinel row', async () => {
  for (const length of [1003, 20000, 20001]) {
    const fixture = Array.from({ length }, (_, index) => harvest(index + 100, '0.01', '2026-11-01'))
    const repo = createLotsRepository({ async query(sql, params) {
      assert.match(sql, /ORDER BY harvest.id LIMIT \$7/)
      assert.equal(params[0], farmer.id)
      assert.equal(params[6], 20001)
      return { rows: fixture }
    } })
    const result = createLotsService(repo, {}).production(farmer, {})
    if (length === 20001) await assert.rejects(result, { status: 422 })
    else assert.equal((await result).summary.quantity, length / 100)
  }
})
test('list projects one-to-one QR and snapshot while omitting internal provenance and owner IDs', async () => {
  const item = { id: id(2), batch_id: id(20), lot_code: 'LO-1', quantity: '12.50', status: 'CREATED', batch: { id: id(20), pond: { id: id(30), farm: { id: id(40) } } },
    provenance: { private: 'SECRET', harvest: { harvest_date: '2026-11-01' }, batch: { batch_code: 'VU-1', species: 'SHRIMP' }, farm: { name: 'Farm' }, pond: { name: 'Pond', code: 'AO-1' } }, qr: { trace_code: id(50), status: 'ACTIVE' } }
  const service = createLotsService({ page: async () => ({ items: [item], count: 1 }) }, {})
  const result = await service.list(farmer, {})
  assert.equal(result.items[0].qr.traceCode, id(50))
  assert.equal(result.items[0].quantity, 12.5)
  assert.doesNotMatch(JSON.stringify(result), /SECRET|provenance|owner_id/)
})
test('private report can be generated before QR publication and preserves the proof result', async () => {
  const lot = { batch_id: id(20), qr: null }
  const proof = { status: 'UNAVAILABLE' }
  const service = createLotsService({ find: async () => lot, history: async () => [] }, { dossier: async input => { assert.equal(input, lot); return { proof } } })
  const result = await service.report(farmer, id(2))
  assert.equal(result.trace.proof.status, 'UNAVAILABLE')
  assert.equal(result.qrStatus, null)
  assert.ok(Number.isFinite(new Date(result.generatedAt).getTime()))
})
