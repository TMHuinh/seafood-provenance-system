const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createTraceService } = require('../src/modules/trace/trace.service')
const { createPublicRouter } = require('../src/modules/trace/trace.public-routes')
const { hashData } = require('../src/modules/blockchain/blockchain.service')
const { eventEnvelope } = require('../src/modules/transports/transport-event-proof')
const { createIntegrityReader } = require('../src/modules/blockchain/integrity-reader')
const { boundedVerification } = require('../src/modules/trace/trace-integrity')
const { createProgressiveReader } = require('../src/modules/trace/trace-progressive')
const { createLotsService } = require('../src/modules/lots/lots.service')
const express = require('express')
const { once } = require('node:events')
const lotId = '00000000-0000-4000-8000-000000000001'
const traceCode = '00000000-0000-4000-8000-000000000002'
const harvest = { id: 'harvest', batch_id: 'batch', harvest_date: '2026-11-08T00:00:00+07:00', quantity: 10, is_final: true }
const lot = { id: lotId, batch_id: 'batch', harvest_id: harvest.id, lot_code: 'LOT-A', quantity: 10,
  blockchain_event_id: 'HARVEST_RECORDED:harvest', provenance: {
    lotId, lotCode: 'LOT-A', harvest, farm: { name: 'Farm A', address: 'Address' },
    pond: { code: 'P1', name: 'Pond 1' }, batch: { id: 'batch', species: 'SHRIMP', batch_code: 'B1',
      seed_source: 'Seed', stocking_date: '2026-01-01' },
  } }
function record(event_id, event_type, entity_type, entity_id, data_hash, status = 'SUCCESS') {
  return { event_id, event_type, entity_type, entity_id, data_hash, status, batch_id: 'batch',
    contract_address: '0x0000000000000000000000000000000000000001', chain_id: 31337, transaction_hash: 'PRIVATE_TX' }
}
function setup(findQr, overrides = {}, chain = {}, options) {
  const repo = {
    findQr: findQr ?? (async () => ({ lot_id: lotId, status: 'ACTIVE', issued_by: 'PRIVATE' })),
    findLot: async () => lot,
    harvest: async () => harvest,
    logs: async () => [], transports: async () => [],
    readProofs: async () => new Map([[lot.blockchain_event_id, { queuedStatus: 'PENDING' }]]),
    ...overrides,
  }
  return createTraceService(repo, chain, options)
}

test('public status sees close, reopen, expiry and revocation without reading the dossier', async () => {
  let now = Date.parse('2026-12-10T00:00:00Z')
  const expiresAt = new Date(now + 1000).toISOString()
  const row = { lot_id: lotId, status: 'ACTIVE', public_expires_at: expiresAt, publication_version: 0 }
  const service = setup(async () => row, { findLot: () => assert.fail('Unexpected dossier read') },
    { read: () => assert.fail('Unexpected RPC') }, { now: () => now })
  await withPublicRouter(service, async base => {
    async function expectStatus(status, publicationVersion, suffix = 'status') {
      const response = await fetch(`${base}/${traceCode}/${suffix}`)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.deepEqual(await response.json(), { success: true, status, publicationVersion, expiresAt })
    }
    await expectStatus('ACTIVE', 0)
    await expectStatus('ACTIVE', 0, 'STATUS/')
    Object.assign(row, { public_closed_at: new Date(now).toISOString(), publication_version: 1 })
    await expectStatus('CLOSED', 1)
    Object.assign(row, { public_closed_at: null, publication_version: 2 })
    await expectStatus('ACTIVE', 2)
    now += 1000
    await expectStatus('EXPIRED', 2)
    row.status = 'REVOKED'
    await expectStatus('REVOKED', 2)
  })
})

test('progressive poll cannot start cold RPC work or renew an expired hash', async () => {
  let now = 0
  let calls = 0
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  const read = createIntegrityReader(async () => { calls++; return anchor.data_hash },
    { trustedAddresses: [anchor.contract_address], now: () => now })
  const service = setup(undefined, { readProofs: async () => new Map([[anchor.event_id, { record: anchor }]]) }, { read })
  const check = async progressive => (await service.publicTrace(traceCode, undefined, { progressive })).trace.proof.status
  assert.equal(await check('poll'), 'UNAVAILABLE')
  assert.equal(calls, 0)
  assert.equal(await check('wait'), 'MATCH')
  assert.equal(await check('poll'), 'MATCH')
  now += 30_000
  assert.equal(await check('poll'), 'UNAVAILABLE')
  assert.equal(calls, 1)
  assert.equal(await check('wait'), 'MATCH')
  assert.equal(calls, 2)
})
test('public packaging distinguishes a match, a difference, a queued write and an unavailable check', async () => {
  for (const [recorded, onChain, expected] of [
    ['SUCCESS', true, 'MATCH'],
    ['SUCCESS', false, 'MISMATCH'],
    ['PENDING', null, 'PENDING'],
    ['SUCCESS', null, 'UNAVAILABLE'],
  ]) {
    const transport = 'transport-a'
    const eventId = `QUALITY_INSPECTION_RECORDED:${transport}`
    const snapshot = { lotId, transportId: transport, transportCode: 'T-A', distributorName: 'Kho A', quantity: 5,
      specification: 'Túi 500 g', packagedDate: '2026-11-09', inspectionDate: '2026-11-09', inspectionUnit: 'Lab A',
      inspectionResult: 'Đạt', confirmedAt: '2026-11-09T00:00:00Z' }
    const hash = hashData(snapshot)
    const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE', issuance_transport_id: transport }), {
      transports: async () => [{ id: transport, batch_id: 'batch', harvest_lot_id: lotId, transport_code: 'T-A', status: 'DELIVERED' }],
      packaging: async (id, trip) => {
        assert.equal(id, lotId)
        assert.equal(trip, transport)
        return [{ snapshot, event_id: eventId, lot_id: lotId, transport_id: transport }]
      },
      readProofs: async () => new Map([[eventId, { record: record(eventId, 'QUALITY_INSPECTION_RECORDED',
        'LOT_PACKAGING', transport, hash, recorded) }]]),
    }, { read: async () => onChain === null ? null : onChain ? hash : hashData({ different: true }) })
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
  const original = { batchId: 'batch', logType: 'MEDICINE', logDate: '2026-11-07T10:00:00.000Z',
    details: { medicineName: 'Vitamin C', dose: '20l' } }
  const dataHash = hashData(original)
  let dose = '20l'
  let onChain = dataHash
  const journalId = 'log-event'
  const eventId = `FARMING_LOG_RECORDED:${journalId}`
  const service = setup(undefined, { logs: async () => [{
    id: journalId, batch_id: 'batch', lifecycle_status: 'CONFIRMED', current_version_id: 'version', current_version: 1,
    log_type: original.logType, log_date: original.logDate, details: original.details, data_hash: dataHash,
    version: { id: 'version', farming_log_id: journalId, version_number: 1, status: 'ACTIVE',
      log_type: original.logType, log_date: original.logDate, data_hash: dataHash,
      details: { ...original.details, dose }, blockchain_event_id: eventId },
  }], readProofs: async () => new Map([[eventId, { record: record(eventId, 'FARMING_LOG_RECORDED', 'FARMING_LOG', journalId, dataHash) }]]) },
  { read: async () => onChain })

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
  const { blockchainPayload } = require('../src/modules/farming-logs/farming-log-proof')
  const seen = new Map()
  const proofs = new Map()
  const chainReads = []
  function row(number, amount, status = 'SUPERSEDED') {
    const version = {
      id: `PRIVATE_V${number}`, farming_log_id: 'PRIVATE_JOURNAL', version_number: number,
      supersedes_version_id: number > 1 ? `PRIVATE_V${number - 1}` : null, status,
      log_date: '2026-11-08T22:00:00+07:00', log_type: 'FEEDING', confirmed_at: '2026-11-10T09:00:00+07:00',
      details: { feedAmount: amount, feedType: number === 3 ? 'Public feed' : 'PRIVATE_OLD_FEED', note: 'PRIVATE_NOTE' },
      image_url: 'PRIVATE_IMAGE', correction_reason: 'PRIVATE_REASON', confirmed_by: 'PRIVATE_USER',
      blockchain_event_id: 'FARMING_LOG_RECORDED:PRIVATE_JOURNAL' + (number > 1 ? `:v${number}` : ''),
    }
    const data_hash = hashData(blockchainPayload({ ...version, batch_id: 'batch' }))
    version.data_hash = data_hash
    const id = version.blockchain_event_id
    if (number > 1) proofs.set(id, { record: record(id, 'FARMING_LOG_RECORDED', 'FARMING_LOG', version.farming_log_id, data_hash) })
    seen.set(id, number === 2 ? hashData({ different: true }) : data_hash)
    return { version }
  }
  const old = row(1, 2)
  const middle = row(2, 3)
  const current = row(3, 4, 'ACTIVE')
  const log = { id: 'PRIVATE_JOURNAL', batch_id: 'batch', lifecycle_status: 'CONFIRMED',
    ...current.version, id: 'PRIVATE_JOURNAL', current_version: 3, current_version_id: current.version.id,
    ...current, previousVersions: [old, middle] }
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
    readProofs: async () => proofs,
  }, { read: async id => { chainReads.push(id); return seen.get(id) } })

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
  assert.deepEqual([...new Set(chainReads)].sort(), [...proofs.keys()].sort())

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

function journey(id, distributor, proofs, { gap = false } = {}) {
  const trip = { id, harvest_lot_id: lotId, batch_id: 'batch', recipient_organization_id: distributor,
    transport_code: `CODE-${id}`, recipient: { name: distributor }, quantity: 10, status: 'IN_TRANSIT' }
  trip.events = ['IN_TRANSIT', 'CHECKPOINT'].map((event_type, index) => {
    const sequence = index + 1 + Number(gap)
    const event = { event_id: `TRANSPORT:${id}:${sequence}`, sequence, event_type, transport_id: id,
      batch_id: 'batch', actor_id: 'PRIVATE_DRIVER', occurred_at: '2026-11-09T01:00:00Z',
      previous_hash: null, payload: { harvestLotId: lotId, temperature: index + 1, note: 'PRIVATE_PAYLOAD' } }
    event.data_hash = hashData(eventEnvelope(event, null))
    proofs.set(event.event_id, { record: record(event.event_id, 'TRANSPORT_RECORDED', 'TRANSPORT', id, event.data_hash) })
    return event
  })
  return trip
}

test('scoped internal report keeps snapshot, current rows, individual milestones and chain independent', async () => {
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  const proofs = new Map([[anchor.event_id, { record: anchor }]])
  const trip = journey('internal', 'Kho A', proofs)
  proofs.delete(trip.events[1].event_id)
  trip.events[1].blockchain_status = 'PENDING'
  const changed = { ...lot, quantity: 20 }
  const version = { version_number: 2, created_at: '2026-11-08T00:00:00+07:00', correction_reason: 'Ghi nhận thu hoạch',
    blockchain_event_id: anchor.event_id }
  const trace = setup(undefined, { transports: async () => [trip], packaging: async () => [], readProofs: async () => proofs,
    batchVersions: async () => [version] }, { read: async id => proofs.get(id)?.record.data_hash })
  const { trace: report, history } = await createLotsService({ find: async () => changed }, trace)
    .report({ role: 'ADMIN', status: true }, lotId)
  assert.equal(report.quantity, 20)
  assert.equal(report.harvestIntegrity.verificationStatus, 'MATCH')
  assert.equal(report.harvestCurrentIntegrity.verificationStatus, 'MISMATCH')
  assert.equal(report.batchIntegrity.verificationStatus, 'UNAVAILABLE')
  assert.equal(history[0].integrity.verificationStatus, 'MATCH')
  assert.equal(history[0].integrity.scope.kind, 'HARVEST_EVIDENCE')
  assert.equal(history[0].correction_reason, version.correction_reason)
  assert.equal(report.transports[0].events[0].integrity.verificationStatus, 'MATCH')
  assert.equal(report.transports[0].events[1].integrity.verificationStatus, 'PENDING')
  assert.equal(report.transports[0].chainIntegrity.verificationStatus, 'MISMATCH')
  assert.ok(report.harvestCurrentIntegrity.checkedAt)
})

test('modern QR checks only issued trip, flags an independently broken chain and hides foreign packaging', async () => {
  const proofs = new Map()
  const a = journey('trip-a', 'Kho A', proofs, { gap: true })
  const b = journey('trip-b', 'PRIVATE_KHO_B', proofs)
  const eventId = `QUALITY_INSPECTION_RECORDED:${a.id}`
  const lotPackage = { transport_id: a.id, lot_id: lotId, event_id: eventId,
    snapshot: { lotId, transportId: b.id, inspectionResult: 'PRIVATE_OTHER_PACKAGE' } }
  let modern = true
  const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE',
    ...(modern && { issuance_transport_id: a.id, issuer_organization_id: 'Kho A' }) }), {
    transports: async (_, trip, issuer) => {
      assert.deepEqual([trip, issuer], modern ? [a.id, 'Kho A'] : [false, undefined])
      return [a, b]
    },
    packaging: async () => { assert.ok(modern); return [lotPackage] },
    transportRegistry: async ids => {
      assert.deepEqual(ids, modern ? [a.id] : [a.id, b.id])
      return new Map()
    },
    readProofs: async ids => {
      if (modern) assert.ok(ids.every(id => !id.includes(b.id)))
      return proofs
    },
  }, { read: async id => proofs.get(id)?.record.data_hash })
  const { trace } = await service.publicTrace(traceCode)
  assert.deepEqual(trace.transports.map(trip => trip.code), [a.transport_code])
  assert.equal(trace.transports[0].events[0].integrity.verificationStatus, 'MATCH')
  assert.equal(trace.transports[0].chainIntegrity.reason, 'TRANSPORT_GENESIS_MISMATCH')
  assert.equal(trace.packaging[0].integrity.reason, 'PACKAGING_LINK_MISMATCH')
  assert.equal(trace.packaging[0].inspectionResult, null)
  assert.doesNotMatch(JSON.stringify(trace), /PRIVATE_|actor_id|event_id|data_hash|onChain|transactionHash|contract_address/)
  modern = false
  const legacy = (await service.publicTrace(traceCode)).trace
  assert.equal(legacy.transports.length, 2)
  assert.deepEqual(legacy.packaging, [])
})

test('foreign provenance cannot expand journal publication or expose another site', async () => {
  let readLogs = false
  const foreign = { ...lot, provenance: { ...lot.provenance, lotId: 'PRIVATE_LOT', farm: { name: 'PRIVATE_FARM' } } }
  const service = setup(undefined, { findLot: async () => foreign, logs: async () => { readLogs = true; return [] } })
  const { trace } = await service.publicTrace(traceCode)
  assert.equal(readLogs, false)
  assert.equal(trace.originIntegrity.reason, 'HARVEST_LINK_MISMATCH')
  assert.equal(trace.farm.name, null)
  assert.doesNotMatch(JSON.stringify(trace), /PRIVATE_/)
})

test('publication revision changes during assembly invalidate an otherwise active QR', async () => {
  let revision = 0
  const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE', publication_version: revision++ }))
  await assert.rejects(service.publicTrace(traceCode), { status: 503 })
})

test('a stalled proof record query shares the deadline and concurrent QR requests never start late RPCs', async () => {
  let finishRecords
  const records = new Promise(resolve => { finishRecords = resolve })
  let reads = 0
  const service = setup(undefined, { readProofs: () => records }, { read: async () => { reads++; return null } }, { timeoutMs: 25 })
  const results = await Promise.all(Array.from({ length: 4 }, () => service.publicTrace(traceCode)))
  for (const result of results) {
    assert.equal(result.status, 'ACTIVE')
    assert.equal(result.trace.harvestIntegrity.verificationStatus, 'UNAVAILABLE')
    assert.equal(result.trace.harvestIntegrity.reason, 'DOSSIER_DEADLINE')
  }
  const proof = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  finishRecords(new Map([[proof.event_id, { record: proof }]]))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 0)
})

test('QR deadline cancels queued RPCs while an independent subscriber keeps a deduplicated read', async () => {
  const proofs = new Map()
  const trip = journey('slow', 'Kho A', proofs)
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  proofs.set(anchor.event_id, { record: anchor })
  const started = []
  let release
  const read = createIntegrityReader(async id => {
    started.push(id)
    if (id === anchor.event_id) return new Promise(resolve => { release = () => resolve(anchor.data_hash) })
    return proofs.get(id).record.data_hash
  }, { trustedAddresses: [anchor.contract_address], concurrency: 1, queueLimit: 1, timeoutMs: 500 })
  const service = setup(undefined, { transports: async () => [trip], readProofs: async () => proofs }, { read }, { timeoutMs: 25 })
  const other = read(anchor.event_id, anchor.contract_address, anchor.chain_id)
  const start = performance.now()
  try {
    const { trace } = await service.publicTrace(traceCode)
    assert.ok(performance.now() - start < 400)
    assert.equal(trace.harvestIntegrity.reason, 'DOSSIER_DEADLINE')
    assert.deepEqual(trace.transports[0].events.map(event => event.integrity.reason), ['DOSSIER_DEADLINE', 'RPC_BUSY'])
  } finally { release() }
  assert.equal(await other, anchor.data_hash)
  assert.deepEqual(started, [anchor.event_id])
  const changed = setup(undefined, { findLot: async () => ({ ...lot, provenance: { ...lot.provenance,
    farm: { name: 'Changed' } } }), readProofs: async () => proofs }, { read })
  assert.equal((await changed.publicTrace(traceCode)).trace.originIntegrity.verificationStatus, 'MISMATCH')
  assert.deepEqual(started, [anchor.event_id])
})

test('a large QR batch preserves completed checks and aborts outstanding reads at its deadline', async () => {
  const hash = hashData('QR batch')
  const proofs = new Map()
  const tasks = Array.from({ length: 100 }, (_, index) => {
    const id = `event:${index}`
    proofs.set(id, { record: record(id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hash) })
    return { id, source: { scope: { kind: 'HARVEST_SNAPSHOT', fields: [] }, hashes: new Set([hash]) } }
  })
  const started = [], aborted = []
  const read = createIntegrityReader(async (id, _address, _chain, { signal }) => {
    started.push(id)
    if (id === tasks[0].id) return hash
    await once(signal, 'abort')
    aborted.push(id)
    signal.throwIfAborted()
  }, { trustedAddresses: [proofs.get(tasks[0].id).record.contract_address] })

  await boundedVerification(tasks, async () => proofs, read, 50)
  assert.equal(tasks[0].result.verificationStatus, 'MATCH')
  assert.ok(tasks.slice(1).every(({ result }) => result.verificationStatus === 'UNAVAILABLE' && result.reason === 'DOSSIER_DEADLINE'))
  assert.deepEqual(started, tasks.slice(0, 5).map(task => task.id))
  assert.deepEqual(aborted, started.slice(1))
})

test('cold progressive QR renders before queued RPCs, shares reads and rechecks changed data', async () => {
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  const proofs = new Map([[anchor.event_id, { record: anchor }]])
  const trip = journey('progressive', 'Kho A', proofs)
  const other = journey('other', 'Kho B', proofs)
  const { promise: held, resolve: release } = Promise.withResolvers()
  const started = []
  let publicLot = lot
  const read = createIntegrityReader(async id => {
    started.push(id)
    if (id === anchor.event_id) await held
    return id === trip.events[1].event_id ? 'f'.repeat(64) : proofs.get(id).record.data_hash
  }, { trustedAddresses: [anchor.contract_address], concurrency: 1 })
  const service = setup(async () => ({ lot_id: lotId, status: 'ACTIVE', issuance_transport_id: trip.id }), {
    findLot: async () => publicLot, transports: async () => [trip, other], packaging: async () => [],
    readProofs: async ids => new Map(ids.map(id => [id, proofs.get(id)])),
  }, { read })

  await withPublicRouter(service, async base => {
    const get = async () => (await fetch(`${base}/${traceCode}?verification=progressive`)).json()
    try {
      const responses = await Promise.all([get(), get()])
      for (const { trace } of responses) {
        assert.equal(trace.verificationPending, true)
        assert.equal(trace.proof.status, 'VERIFYING')
        assert.equal(trace.proof.checkedAt, null)
        assert.deepEqual(trace.transports.map(item => item.recipientName), ['Kho A'])
        assert.ok(trace.transports[0].events.every(event => event.integrity.verificationStatus === 'VERIFYING'))
      }
      assert.deepEqual(started, [anchor.event_id])
    } finally { release() }
    // The AI's read strategy waits briefly for the same work, even with a different history selection.
    const ai = await service.publicTrace(traceCode, new WeakMap(), { progressive: 'wait', history: false })
    const { trace } = await get()
    assert.equal(trace.verificationPending, undefined)
    assert.equal(trace.proof.status, 'MATCH')
    assert.equal(trace.transports[0].sourceKey, ai.trace.transports[0].sourceKey)
    assert.deepEqual(trace.transports[0].events.map(event => event.sourceKey),
      ai.trace.transports[0].events.map(event => event.sourceKey))
    assert.deepEqual(trace.transports[0].events.map(event => event.integrity.verificationStatus), ['MATCH', 'MISMATCH'])
    assert.deepEqual(started, [anchor.event_id, ...trip.events.map(event => event.event_id)])

    publicLot = { ...lot, provenance: { ...lot.provenance, farm: { name: 'Changed' } } }
    assert.equal((await get()).trace.originIntegrity.verificationStatus, 'MISMATCH')
    assert.equal(started.length, 3)
  })
})

test('progressive RPC timeout retries once, then reports a match or a real unavailable result', async () => {
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  for (const recovers of [true, false]) {
    let attempts = 0
    const read = createIntegrityReader(async (_id, _address, _chain, { signal }) => {
      if (++attempts === 2 && recovers) return anchor.data_hash
      await once(signal, 'abort')
      signal.throwIfAborted()
    }, { trustedAddresses: [anchor.contract_address], timeoutMs: 25 })
    const service = setup(undefined, { readProofs: async () => new Map([[anchor.event_id, { record: anchor }]]) },
      { read }, { progressiveOptions: { retryMs: 5 } })
    const first = await service.publicTrace(traceCode, undefined, { progressive: true })
    assert.equal(first.trace.proof.status, 'VERIFYING')
    const next = await service.publicTrace(traceCode, undefined, { progressive: 'wait' })
    assert.equal(next.trace.proof.status, recovers ? 'MATCH' : 'UNAVAILABLE')
    assert.equal(next.trace.harvestIntegrity.reason, recovers ? null : 'RPC_TIMEOUT')
    assert.equal(next.trace.verificationPending, undefined)
    const another = await service.publicTrace(traceCode, undefined, { progressive: 'poll' })
    assert.equal(another.trace.proof.status, next.trace.proof.status)
    assert.equal(attempts, 2)
    if (!recovers) {
      const manual = await service.publicTrace(traceCode, undefined, { progressive: true })
      assert.equal(manual.trace.proof.status, 'VERIFYING')
    }
  }
  const pending = await setup().publicTrace(traceCode, undefined, { progressive: true })
  assert.equal(pending.trace.proof.status, 'PENDING')
  assert.equal(pending.trace.verificationPending, undefined)
})

test('progressive QR can recover from the initial proof lookup deadline', async () => {
  const anchor = record(lot.blockchain_event_id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hashData(lot.provenance))
  let lookups = 0
  let reads = 0
  const service = setup(undefined, {
    readProofs: () => ++lookups === 1 ? new Promise(() => {}) : new Map([[anchor.event_id, { record: anchor }]]),
  }, { read: async () => { reads++; return anchor.data_hash } }, { timeoutMs: 25 })
  const first = await service.publicTrace(traceCode, undefined, { progressive: true })
  assert.equal(first.trace.proof.status, 'VERIFYING')
  assert.equal(reads, 0)
  const refreshed = await service.publicTrace(traceCode, undefined, { progressive: 'wait' })
  assert.equal(refreshed.trace.proof.status, 'MATCH')
  assert.equal(reads, 1)
})

test('AI recheck stops submitting at the deadline, cancels queued work and keeps a shared subscriber', async () => {
  const hash = 'a'.repeat(64)
  const ids = Array.from({ length: 9 }, (_, index) => `deadline-${index}`)
  const proofs = new Map(ids.map(id => [id, { record: record(id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hash) }]))
  const { contract_address: address, chain_id: chain } = proofs.get(ids[0]).record
  const gate = Promise.withResolvers()
  const started = [], submitted = []
  let holding = false
  let sharedSignal
  const reader = createIntegrityReader(async (id, _address, _chain, { signal }) => {
    if (holding) {
      started.push(id)
      sharedSignal ??= signal
      await gate.promise
    }
    return id === ids[1] ? 'b'.repeat(64) : hash
  }, { trustedAddresses: [address], concurrency: 1, queueLimit: 8, cacheLimit: ids.length - 1 })
  const read = (id, address, chain, options) => {
    if (holding) submitted.push({ id, ...options })
    return reader(id, address, chain, options)
  }
  read.cached = reader.cached
  const observe = createProgressiveReader(read)
  const tasks = ids.map(id => ({ id, source: { scope: { kind: 'HARVEST_SNAPSHOT', fields: [] }, hashes: new Set([hash]) } }))
  const check = (mode, timeoutMs) => boundedVerification(tasks, async () => proofs, observe, timeoutMs, mode)
  await check('wait', 1000)
  const expected = ids.map(id => id === ids[1] ? 'MISMATCH' : 'MATCH')
  assert.deepEqual(tasks.map(task => task.result.verificationStatus), expected)
  holding = true
  const independent = reader(ids[0], address, chain)
  try {
    await check('recheck', 75)
    assert.equal(submitted.length, 1)
    assert.ok(submitted.every(options => options.signal.aborted && Number.isFinite(options.deadlineAt)))
    assert.deepEqual(started, [ids[0]])
    assert.equal(sharedSignal.aborted, false)
    assert.deepEqual(tasks.map(task => task.result.verificationStatus), ['UNAVAILABLE', ...expected.slice(1)])
  } finally { gate.resolve() }
  assert.equal(await independent, hash)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(started, [ids[0]])
})

test('RPC_BUSY during AI revalidation cannot replace an established MATCH or MISMATCH on QR', async () => {
  const hash = 'a'.repeat(64)
  const ids = ['busy-match', 'busy-mismatch', 'cold']
  const proofs = new Map(ids.map(id => [id, { record: record(id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hash) }]))
  const { contract_address: address, chain_id: chain } = proofs.get(ids[0]).record
  const gate = Promise.withResolvers()
  const reader = createIntegrityReader(async id => {
    if (id === 'occupied') await gate.promise
    return id === ids[1] ? 'b'.repeat(64) : hash
  }, { trustedAddresses: [address], concurrency: 1, queueLimit: 0 })
  const observe = createProgressiveReader(reader)
  const tasks = ids.map(id => ({ id, source: { scope: { kind: 'HARVEST_SNAPSHOT', fields: [] }, hashes: new Set([hash]) } }))
  const check = (checks, mode) => boundedVerification(checks, async () => proofs, observe, 1000, mode)
  const warm = tasks.slice(0, 2)
  for (const task of warm) await check([task], 'wait')
  const expected = ['MATCH', 'MISMATCH', 'UNAVAILABLE']
  const occupied = reader('occupied', address, chain)
  try {
    await check(tasks, 'recheck')
    assert.equal(tasks[2].result.reason, 'RPC_BUSY')
    assert.deepEqual(tasks.map(task => task.result.verificationStatus), expected)
    await check(warm, true)
    assert.deepEqual(warm.map(task => task.result.verificationStatus), expected.slice(0, 2))
  } finally { gate.resolve() }
  await occupied
})

test('a dossier above the former hash cache capacity still shares warm evidence with AI', async () => {
  const hash = 'a'.repeat(64)
  const tasks = Array.from({ length: 520 }, (_, index) => ({ id: `proof-${index}`,
    source: { scope: { kind: 'LOG_VERSION', fields: [] }, hashes: new Set([hash]) } }))
  const proofs = new Map(tasks.map(({ id }) => [id, { record: record(id, 'FARMING_LOG_RECORDED', 'FARMING_LOG', id, hash) }]))
  let calls = 0
  const reader = createIntegrityReader(async () => { calls++; return hash }, {
    trustedAddresses: [proofs.get(tasks[0].id).record.contract_address],
  })
  const observe = createProgressiveReader(reader)
  for (const mode of ['wait', true, 'recheck']) {
    await boundedVerification(tasks, async () => proofs, observe, 2500, mode)
    assert.ok(tasks.every(({ result }) => result.verificationStatus === 'MATCH'))
    assert.equal(calls, tasks.length)
  }
})

test('a late AI recheck cannot replace a newer chain observation on QR', async () => {
  const id = 'recheck-order'
  const hash = 'a'.repeat(64)
  const proof = record(id, 'HARVEST_RECORDED', 'HARVEST', harvest.id, hash)
  const older = Promise.withResolvers()
  const started = Promise.withResolvers()
  let now = 0
  let reads = 0
  const reader = createIntegrityReader(async () => {
    if (++reads === 1) return hash
    if (reads === 2) {
      started.resolve()
      return older.promise
    }
    return 'b'.repeat(64)
  }, { trustedAddresses: [proof.contract_address], ttlMs: 30, now: () => now })
  const observe = createProgressiveReader(reader)
  async function check(mode, timeoutMs = 1000) {
    const task = { id, source: { scope: { kind: 'HARVEST_SNAPSHOT', fields: [] }, hashes: new Set([hash]) } }
    await boundedVerification([task], async () => new Map([[id, { record: proof }]]), observe, timeoutMs, mode)
    return task.result.verificationStatus
  }
  assert.equal(await check('wait'), 'MATCH')
  now = 30
  const recheck = check('recheck', 250)
  await Promise.race([started.promise, recheck.then(() => assert.fail('Recheck expired before RPC started'))])
  try {
    assert.equal(await recheck, 'UNAVAILABLE')
    assert.equal(await check('recheck'), 'MISMATCH')
  } finally { older.resolve(hash) }
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(await check(true), 'MISMATCH')
  assert.equal(reads, 3)
})

test('simultaneous dossiers recheck the same proof once when its hash expires between tasks', async () => {
  const hash = 'a'.repeat(64)
  const ids = ['journal', 'block-1', 'block-2', 'block-3', 'block-4', 'journal']
  const proofs = new Map(ids.map(id => [id, { record: record(id, 'FARMING_LOG_RECORDED', 'FARMING_LOG', id, hash) }]))
  const { contract_address: address, chain_id: chain } = proofs.get('journal').record
  const blocked = Promise.withResolvers()
  const release = Promise.withResolvers()
  let now = 0
  let blockers = 0
  let journalReads = 0
  const reader = createIntegrityReader(async id => {
    if (id === 'journal') return ++journalReads === 1 ? hash : 'b'.repeat(64)
    if (++blockers === 4) blocked.resolve()
    await release.promise
    return hash
  }, { trustedAddresses: [address], now: () => now })
  const observe = createProgressiveReader(reader)
  async function check(mode) {
    const tasks = ids.map(id => ({ id, source: { scope: { kind: 'LOG_VERSION', fields: [] }, hashes: new Set([hash]) } }))
    await boundedVerification(tasks, () => proofs, observe, 2500, mode)
    return [tasks[0].result.verificationStatus, tasks.at(-1).result.verificationStatus]
  }
  await reader('journal', address, chain)
  now = 29_999
  const dossiers = Promise.all([check('wait'), check('recheck')])
  await blocked.promise
  try {
    now++
    assert.equal(reader.cached('journal', address, chain), undefined)
  } finally { release.resolve() }
  assert.deepEqual(await dossiers, [['MATCH', 'MISMATCH'], ['MATCH', 'MISMATCH']])
  assert.equal(journalReads, 2)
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
