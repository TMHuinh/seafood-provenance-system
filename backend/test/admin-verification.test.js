const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createAdminRouter } = require('../src/modules/admin/admin.routes')
const postgres = require('../src/config/postgres')
const supabase = require('../src/config/supabase')
const profiles = require('../src/modules/auth/auth.repository')
const { blockchainPayload } = require('../src/modules/farming-logs/farming-log-proof')
const { hashData } = require('../src/modules/blockchain/blockchain.service')

const batchId = 'aeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee'
const logId = 'afffffff-ffff-4fff-afff-ffffffffffff'
const logEvent = 'FARMING_LOG_RECORDED:' + logId
const unsupportedEvent = 'OTHER:' + logId
const contract = '0x0000000000000000000000000000000000000001'
const log = { id: logId, batch_id: batchId, log_type: 'FEEDING', log_date: '2026-01-01T02:00:00Z',
  details: { feedType: 'saved' }, current_version: 1, current_version_id: 'version', lifecycle_status: 'CONFIRMED' }
const hash = hashData(blockchainPayload(log))
log.data_hash = hash
const version = { id: 'version', farming_log_id: logId, version_number: 1, log_type: log.log_type,
  log_date: log.log_date, details: log.details, data_hash: hash, status: 'ACTIVE', blockchain_event_id: logEvent }

function request(router, eventId, role) {
  const headers = role ? { authorization: 'Bearer ' + role } : {}
  return new Promise((resolve, reject) => {
    router.handle({ method: 'GET', url: `/blockchain/${encodeURIComponent(eventId)}/verification`, headers },
      { set() {}, json: resolve }, error => reject(error ?? new Error('Route not found')))
  })
}

test('Admin route authorizes before reading and distinguishes the journal row from its proof', async t => {
  t.mock.method(supabase.auth, 'getUser', async token => ({ data: { user: { id: token } } }))
  t.mock.method(profiles, 'findProfileById', async role => ({ id: role, role, status: role !== 'disabled' }))
  const pg = t.mock.method(postgres, 'query', async (sql, [eventId]) => {
    if (sql.includes('FROM public.farming_logs l')) {
      return { rows: [{ log: { ...log, details: { feedType: 'changed' } }, version, predecessorId: null }] }
    }
    const event = Array.isArray(eventId) ? eventId[0] : eventId
    const record = { event_id: event, batch_id: batchId, entity_id: logId, status: 'SUCCESS',
      entity_type: event === logEvent ? 'FARMING_LOG' : 'OTHER', event_type: event.split(':')[0],
      contract_address: contract, chain_id: '31337', data_hash: hash }
    return { rows: [{ lookup_id: event, ...record }] }
  })
  const router = createAdminRouter({ readIntegrityHash: async (event, address, chain) => {
    assert.ok([logEvent, unsupportedEvent].includes(event))
    assert.equal(address, contract)
    assert.equal(chain, '31337')
    return hash
  } })
  for (const role of ['FARMER', 'TRANSPORTER', 'DISTRIBUTOR', 'disabled']) {
    await assert.rejects(request(router, logEvent, role), { status: 403 })
  }
  await assert.rejects(request(router, logEvent), { status: 401 })
  assert.equal(pg.mock.callCount(), 0)

  const { verification: checked } = await request(router, logEvent, 'ADMIN')
  assert.equal(checked.verificationStatus, 'MATCH')
  assert.equal(checked.currentIntegrity.verificationStatus, 'MISMATCH')
  assert.equal(checked.currentIntegrity.recordComparison.status, 'MATCH')
  assert.equal(checked.currentIntegrity.hashes.onChain, hash)
  assert.notEqual(checked.currentIntegrity.hashes.recomputed, hash)
  const { verification: unsupported } = await request(router, unsupportedEvent, 'ADMIN')
  assert.equal(unsupported.verificationStatus, 'UNAVAILABLE')
  assert.equal(unsupported.recordComparison.status, 'MATCH')
  assert.equal(unsupported.scope.kind, 'RECORD_ONLY')
})

test('batch and journal verification preserve scoped reads before accessing proof data', async t => {
  const actor = 'abbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb'
  const pond = 'addddddd-dddd-4ddd-addd-dddddddddddd'
  const farm = 'accccccc-cccc-4ccc-accc-cccccccccccc'
  let statements = 0
  t.mock.method(postgres, 'query', async (sql, values) => {
    assert.match(sql, /pond_scope/)
    assert.doesNotMatch(sql, /blockchain_records/)
    assert.equal(values[0], actor)
    statements++
    return { rows: [] }
  })
  const caller = { id: actor, role: 'FARMER' }
  const journals = require('../src/modules/farming-logs/farming-logs.service')
  const batches = require('../src/modules/batches/batches.service')
  await assert.rejects(journals.verify(caller, batchId), { status: 404 })
  await assert.rejects(journals.history(caller, logId, { verify: true }), { status: 404 })
  await assert.rejects(batches.historyForPond(caller, farm, pond, batchId, { verify: true }), { status: 404 })
  assert.equal(statements, 3)
})
