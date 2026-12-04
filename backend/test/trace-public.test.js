const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createTraceService } = require('../src/modules/trace/trace.service')
const { createPublicRouter } = require('../src/modules/trace/trace.public-routes')
const express = require('express')
const { once } = require('node:events')
const lotId = '00000000-0000-4000-8000-000000000001'
const traceCode = '00000000-0000-4000-8000-000000000002'
function setup(findQr, overrides = {}, chain = {}) {
  const repo = {
    findQr: findQr ?? (async () => ({ lot_id: lotId, status: 'ACTIVE', issued_by: 'PRIVATE' })),
    findLot: async () => ({ id: lotId, batch_id: 'batch', lot_code: 'LOT-A', quantity: 10, provenance: {
      harvest: { harvest_date: '2026-11-08T00:00:00+07:00' }, farm: { name: 'Farm A', address: 'Address' },
      pond: { code: 'P1', name: 'Pond 1' }, batch: { species: 'SHRIMP', batch_code: 'B1', seed_source: 'Seed', stocking_date: '2026-01-01' },
    } }),
    logs: async () => [], transports: async () => [], proof: async () => null,
    ...overrides,
  }
  return createTraceService(repo, chain)
}
test('public packaging distinguishes a match, a difference, a queued write and an unavailable check', async () => {
  for (const [recorded, onChain, expected] of [
    ['SUCCESS', 'expected', 'MATCH'],
    ['SUCCESS', 'different', 'MISMATCH'],
    ['PENDING', null, 'PENDING'],
    ['SUCCESS', null, 'UNAVAILABLE'],
  ]) {
    const transport = 'transport-a'
    const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE', issuance_transport_id: transport }), {
      packaging: async (id, trip) => {
        assert.equal(id, lotId)
        assert.equal(trip, transport)
        return [{
          snapshot: { specification: 'Túi 500 g' }, eventId: 'packaging-proof',
          record: { status: recorded, data_hash: 'expected', contract_address: 'contract', chain_id: 31337, transaction_hash: 'hidden' },
        }]
      },
    }, { hash: () => 'expected', read: async () => onChain })
    const { trace } = await service.publicTrace(traceCode)
    assert.equal(trace.packaging[0].verificationStatus, expected)
    assert.equal(Object.hasOwn(trace.packaging[0], 'transactionHash'), false)
    assert.equal(Object.hasOwn(trace.proof, 'transactionHash'), false)
  }
})
test('public trace stays readable without identity and does not expose publisher actor or capabilities', async () => {
  const value = await setup().publicTrace(traceCode)
  assert.equal(value.status, 'ACTIVE')
  assert.equal(value.trace.lotCode, 'LOT-A')
  assert.equal(value.trace.farm.name, 'Farm A')
  assert.equal(value.trace.proof.status, 'PENDING')
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE|issued_by|canIssue|canRevoke/)
})
test('public QR and report flag a modified confirmed log while retaining the current content', async () => {
  const { hashData, hashLegacyData } = require('../src/modules/blockchain/blockchain.service')
  const original = { batchId: 'batch', logType: 'MEDICINE', logDate: '2026-11-07T10:00:00.000Z',
    details: { medicineName: 'Vitamin C', dose: '20l' } }
  const dataHash = hashData(original)
  let dose = '20l'
  let onChain = dataHash
  const service = setup(undefined, { logs: async () => [{
    batch_id: 'batch', lifecycle_status: 'CONFIRMED', current_version_id: 'version',
    version: { id: 'version', status: 'ACTIVE', log_type: original.logType, log_date: original.logDate,
      details: { ...original.details, dose }, blockchain_event_id: 'log-event' },
    record: { status: 'SUCCESS', data_hash: dataHash, contract_address: 'contract', chain_id: 31337 },
  }] }, { hash: hashData, hashLegacy: hashLegacyData, read: async () => onChain })

  assert.equal((await service.publicTrace(traceCode)).trace.logs[0].verificationStatus, 'MATCH')
  onChain = null
  assert.equal((await service.publicTrace(traceCode)).trace.logs[0].verificationStatus, 'UNAVAILABLE')
  dose = '2000l'
  await withPublicRouter(service, async base => {
    for (const suffix of ['', '/report']) {
      const response = await fetch(`${base}/${traceCode}${suffix}`)
      assert.equal(response.status, 200)
      const body = await response.json()
      assert.equal(body.trace.logs[0].verificationStatus, 'MISMATCH')
      assert.deepEqual(body.trace.logs[0].details, { medicineName: 'Vitamin C', dose: '2000l' })
      assert.doesNotMatch(JSON.stringify(body), /log-event/)
    }
  })
})
test('revoked legacy or distributor QR never returns a dossier', async () => {
  assert.deepEqual(await setup(async () => ({ lot_id: lotId, status: 'REVOKED' })).publicTrace(traceCode), { status: 'REVOKED' })
})

test('public journal history exposes only eligible numeric changes and verifies each version independently', async () => {
  const { hashData, hashLegacyData } = require('../src/modules/blockchain/blockchain.service')
  const { blockchainPayload } = require('../src/modules/farming-logs/farming-log-proof')
  const seen = new Map()
  const chainReads = []
  function row(number, amount, status = 'SUPERSEDED') {
    const version = {
      id: `PRIVATE_V${number}`, farming_log_id: 'PRIVATE_JOURNAL', version_number: number,
      supersedes_version_id: number > 1 ? `PRIVATE_V${number - 1}` : null, status,
      log_date: '2026-11-08T22:00:00+07:00', log_type: 'FEEDING', confirmed_at: '2026-11-10T09:00:00+07:00',
      details: { feedAmount: amount, feedType: number === 3 ? 'Public feed' : 'PRIVATE_OLD_FEED', note: 'PRIVATE_NOTE' },
      image_url: 'PRIVATE_IMAGE', correction_reason: 'PRIVATE_REASON', confirmed_by: 'PRIVATE_USER',
      blockchain_event_id: `PRIVATE_EVENT_${number}`,
    }
    const data_hash = hashData(blockchainPayload({ ...version, batch_id: 'batch' }))
    const record = number === 1 ? undefined : { status: 'SUCCESS', data_hash, contract_address: 'contract' }
    seen.set(version.blockchain_event_id, number === 2 ? 'different-hash' : data_hash)
    return { version, record }
  }
  const old = row(1, 2)
  const middle = row(2, 3)
  const current = row(3, 4, 'ACTIVE')
  const log = { id: 'PRIVATE_JOURNAL', batch_id: 'batch', lifecycle_status: 'CONFIRMED',
    current_version_id: current.version.id, ...current, previousVersions: [old, middle] }
  const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE', issuance_transport_id: 'same-trip' }), {
    packaging: async (id, trip) => {
      assert.equal(id, lotId)
      assert.equal(trip, 'same-trip')
      return []
    },
    logs: async (batch, before, options) => {
      assert.equal(batch, 'batch')
      assert.equal(before, '2026-11-08T17:00:00.000Z')
      assert.ok(options.history)
      return [log, { ...log, batch_id: 'other-batch' }, { ...log, lifecycle_status: 'DRAFT' },
        { ...log, lifecycle_status: 'REVOKED' }]
    },
  }, { hash: hashData, hashLegacy: hashLegacyData, read: async id => { chainReads.push(id); return seen.get(id) } })

  const trace = (await service.publicTrace(traceCode)).trace
  assert.equal(trace.logs.length, 1)
  assert.doesNotMatch(JSON.stringify(trace), /PRIVATE_/)
  assert.deepEqual(trace.logs[0].details, { feedAmount: 4, feedType: 'Public feed' })
  assert.equal(trace.logs[0].history.complete, true)
  const versions = trace.logs[0].history.versions
  assert.deepEqual(versions.map(item => [item.number, item.status, item.verificationStatus]), [
    [3, 'ACTIVE', 'MATCH'], [2, 'SUPERSEDED', 'MISMATCH'], [1, 'SUPERSEDED', 'MISSING'],
  ])
  assert.equal(versions[0].confirmedAt, current.version.confirmed_at)
  assert.deepEqual(versions[0].changes, [{ field: 'feedAmount', before: 3, after: 4 }])
  assert.deepEqual(versions[1].changes, [{ field: 'feedAmount', before: 2, after: 3 }])
  assert.deepEqual(versions[2].measurements, { feedAmount: 2 })
  assert.equal(chainReads.length, 2)

  for (const excluded of [
    { status: 'REVOKED' }, { log_date: '2026-11-09T00:00:00+07:00' },
    { farming_log_id: 'different-journal' }, { confirmed_at: null },
  ]) {
    log.previousVersions = [old, { ...middle, version: { ...middle.version, ...excluded } }]
    const history = (await service.publicTrace(traceCode)).trace.logs[0].history
    assert.equal(history.complete, false)
    assert.deepEqual(history.versions.map(item => item.number), [3])
    assert.deepEqual(history.versions[0].changes, [])
  }
})
test('revocation during trace assembly prevents returning an active dossier', async () => {
  let reads = 0
  const service = setup(async () => ({ lot_id: lotId, status: ++reads === 1 ? 'ACTIVE' : 'REVOKED' }))
  assert.deepEqual(await service.publicTrace(traceCode), { status: 'REVOKED' })
})

async function withPublicRouter(service, run) {
  const app = express()
  app.use('/api/public/trace', createPublicRouter(service))
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    await run(`http://127.0.0.1:${server.address().port}/api/public/trace`)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

test('public report endpoint needs no login, disables caching and adds a generation timestamp', async () => {
  await withPublicRouter(setup(), async base => {
    const response = await fetch(`${base}/${traceCode}/report`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    assert.equal(body.success, true)
    assert.equal(body.trace.lotCode, 'LOT-A')
    assert.ok(Number.isFinite(new Date(body.generatedAt).getTime()))
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE|issued_by|canIssue|canRevoke/)
  })
})

test('public report endpoint never includes a dossier after QR revocation', async () => {
  let reads = 0
  await withPublicRouter(setup(async () => ({ lot_id: lotId, status: ++reads === 1 ? 'ACTIVE' : 'REVOKED' })), async base => {
    const response = await fetch(`${base}/${traceCode}/report`)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.status, 'REVOKED')
    assert.equal(body.trace, undefined)
    assert.ok(body.generatedAt)
  })
})

test('public report endpoint hides internal errors and returns safe status codes', async () => {
  for (const status of [404, 503, 500]) {
    await withPublicRouter({ publicTrace: async () => { throw Object.assign(new Error('PRIVATE DATABASE DETAIL'), { status }) } }, async base => {
      const response = await fetch(`${base}/${traceCode}/report`)
      assert.equal(response.status, status === 404 ? 404 : 503)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const body = await response.json()
      assert.equal(body.success, false)
      assert.equal(body.trace, undefined)
      assert.doesNotMatch(JSON.stringify(body), /PRIVATE DATABASE DETAIL/)
    })
  }
})
