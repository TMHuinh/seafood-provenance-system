const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createTraceRepository } = require('../src/modules/trace/trace.repository')

test('shipment lookup applies the lot and QR shipment scopes before fetching events', async () => {
  const calls = []
  const query = {
    select: () => query,
    eq: (key, value) => { calls.push([key, value]); return query },
    order: () => query,
    limit: () => query,
    abortSignal: async () => ({ data: [] }),
  }
  const repo = createTraceRepository({ from: table => { calls.push(table); return query } })
  assert.deepEqual(await repo.transports('lot', 'shipment'), [])
  assert.deepEqual(calls, ['transport_logs', ['harvest_lot_id', 'lot'], ['id', 'shipment']])
  calls.length = 0
  assert.deepEqual(await repo.transports('lot', 'shipment', 'issuer'), [])
  assert.deepEqual(calls, ['transport_logs', ['harvest_lot_id', 'lot'], ['id', 'shipment'], ['recipient_organization_id', 'issuer']])
})

test('public log history reads the parent and bounded predecessor rows in a single scoped query', async () => {
  const calls = []
  const query = {}
  for (const method of ['select', 'eq', 'lt', 'not', 'order', 'limit']) {
    query[method] = (...args) => { calls.push([method, ...args]); return query }
  }
  query.abortSignal = async () => ({ data: [] })
  const repo = createTraceRepository({ from(table) { calls.push(table); return query } })
  assert.deepEqual(await repo.logs('batch-a', 'cutoff', { history: true }), [])
  assert.match(calls[1][1], /current_version_id_fkey!inner.*previousVersions:farming_log_versions!farming_log_versions_farming_log_id_fkey/)
  assert.match(calls[1][1], /predecessor:supersedes_version_id\(id,farming_log_id,version_number\)/)
  assert.deepEqual(calls.filter(call => Array.isArray(call) && ['eq', 'lt', 'not', 'limit'].includes(call[0])), [
    ['eq', 'batch_id', 'batch-a'], ['eq', 'lifecycle_status', 'CONFIRMED'], ['lt', 'version.log_date', 'cutoff'],
    ['eq', 'previousVersions.status', 'SUPERSEDED'], ['lt', 'previousVersions.log_date', 'cutoff'],
    ['not', 'previousVersions.confirmed_at', 'is', null], ['limit', 8, { referencedTable: 'previousVersions' }], ['limit', 501],
  ])
})
