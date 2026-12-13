const { test } = require('node:test')
const assert = require('node:assert/strict')
const { hashData } = require('../src/modules/blockchain/blockchain.service')
const { verifyIntegrity } = require('../src/modules/blockchain/integrity.service')
const { harvestSource, transportEventSource, packagingSource, transportEventId } =
  require('../src/modules/blockchain/integrity-payloads')
const { createIntegrityReader } = require('../src/modules/blockchain/integrity-reader')
const { createSupplyIntegrity } = require('../src/modules/blockchain/supply-integrity.service')
const { createSupplyRepository } = require('../src/modules/blockchain/supply-integrity.repository')
const { eventEnvelope } = require('../src/modules/transports/transport-event-proof')

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [transportId, batchId, lotId, farmer, driver, recipient, farmId, pondId, harvestId] =
  Array.from({ length: 9 }, (_, index) => uuid(index + 1))
const address = '0x0000000000000000000000000000000000000001'
const when = '2026-12-12T03:00:00.512846+00:00'
const ids = { transportId, batchId, harvestLotId: lotId, transportCode: 'VC-1', quantity: 100 }
const report = { reportedBy: driver, reportedAt: when, location: 'Kho B', proofImageUrl: 'https://example.test/proof.png' }
const harvestRoute = { farmId, pondId, id: batchId, lotId }
const farmProfile = { role: 'FARMER', status: true, id: farmer }
const distributor = { role: 'DISTRIBUTOR', status: true, id: recipient, organization_id: recipient }

function evidence(expected, hash) {
  return { ...expected, status: 'SUCCESS', data_hash: hash, contract_address: address, chain_id: '31337' }
}

function fixture(outcome = 'PARTIAL', legacy = false) {
  const events = []
  const registry = []
  const records = new Map()
  const onChain = new Map()
  const trip = { id: transportId, batch_id: batchId, harvest_lot_id: lotId, created_by: farmer, handler_id: driver,
    transport_code: ids.transportCode, quantity: ids.quantity, transport_date: when, from_location: 'Ao A',
    to_location: 'Kho B', note: null, recipient_organization_id: recipient, vehicle: 'Xe lạnh', driver: 'Tài xế',
    temperature: 3, claimed_at: when, delivery_report: null, delivery_reported_at: null, delivery_reported_by: null,
    status: 'CANCELLED', receipt_outcome: null, received_quantity: null }
  function anchor(record) {
    registry.push(record.event_id)
    records.set(record.event_id, record)
    onChain.set(record.event_id, record.data_hash)
  }
  function push(eventType, actor, payload) {
    const sequence = events.length + 1
    const event = { transport_id: transportId, batch_id: batchId, event_id: transportEventId(transportId, sequence),
      occurred_at: when, actor_id: actor, event_type: eventType, sequence, payload,
      previous_hash: events.at(-1)?.data_hash ?? null, blockchain_status: 'SUCCESS', contract_address: address }
    event.data_hash = hashData(eventEnvelope(event, event.previous_hash))
    events.push(event)
    anchor(evidence(transportEventSource(trip, event).expected, event.data_hash))
    return event
  }
  push('REQUESTED', farmer, { ...ids, status: 'PLANNING', transportDate: when, fromLocation: 'Ao A', toLocation: 'Kho B',
    recipientOrganizationId: null, vehicle: null, driver: null, temperature: null, note: null })
  push('RECIPIENT_ASSIGNED', farmer, { transportId, transportCode: ids.transportCode, recipientOrganizationId: recipient, toLocation: 'Kho B' })
  push('CLAIMED', driver, { ...ids, status: 'PLANNING', claimedAt: when })
  push('IN_TRANSIT', driver, { ...ids, status: 'IN_TRANSIT', vehicle: trip.vehicle, driver: trip.driver,
    fromLocation: trip.from_location, toLocation: trip.to_location, temperature: 4, evidence: {} })
  push('CHECKPOINT', driver, { ...ids, status: 'IN_TRANSIT', temperature: 3, location: 'Trạm C', note: null, measuredAt: when })
  push('TRACKING_UPDATE', driver, { ...ids, trackingStatus: 'OUT_FOR_DELIVERY', temperature: 2, deliveryReport: null })
  let packaging = null
  if (outcome === 'CANCELLED') {
    push('CANCELLED', driver, { ...ids, status: outcome, vehicle: trip.vehicle, driver: trip.driver,
      temperature: 3, evidence: { cancellationReason: 'Sự cố trên đường' } })
  } else {
    push(legacy ? 'DELIVERY_REPORTED' : 'TRACKING_UPDATE', driver, {
      ...ids, ...(legacy ? { status: 'IN_TRANSIT' } : { trackingStatus: 'DELIVERED_REPORTED' }), deliveryReport: report,
    })
    const status = outcome === 'REJECTED' ? 'REJECTED' : 'DELIVERED'
    const quantity = { FULL: 100, PARTIAL: 75, REJECTED: 0 }[outcome]
    const receiverConfirmation = { organizationId: recipient, confirmedAt: when, note: 'Đã lập biên bản',
      ...(legacy ? {} : { outcome, receivedQuantity: quantity }) }
    push(status, recipient, { ...ids, status, deliveryReport: report, receiverConfirmation })
    Object.assign(trip, { status, receipt_outcome: legacy ? null : outcome, received_quantity: legacy ? null : quantity,
      delivery_report: report, delivery_reported_at: when, delivery_reported_by: driver })
    if (status === 'DELIVERED') {
      const snapshot = { lotId, transportId, transportCode: trip.transport_code, distributorName: 'Kho B',
        quantity: 60, packagedDate: '2026-12-12', inspectionDate: '2026-12-12',
        specification: 'Túi 2 kg', inspectionUnit: 'Phòng kiểm định', inspectionResult: 'Đạt', confirmedAt: when }
      packaging = { lot_id: lotId, transport_id: transportId, event_id: 'QUALITY_INSPECTION_RECORDED:' + transportId, snapshot }
      anchor(evidence(packagingSource(trip, batchId, packaging).expected, hashData(snapshot)))
    }
  }
  const lot = { id: lotId, lot_code: 'LOT-1', harvest_id: harvestId, batch_id: batchId, quantity: 120,
    blockchain_event_id: 'HARVEST_RECORDED:' + harvestId }
  const harvest = { id: harvestId, batch_id: batchId, harvest_date: when, is_final: false, quantity: 120,
    note: null, created_at: when, created_by: farmer }
  lot.provenance = { lotId, lotCode: lot.lot_code, harvest: { ...harvest },
    batch: { id: batchId, status: 'GROWING', species: 'SHRIMP' }, farm: { id: farmId, name: 'Ao lúc thu' }, pond: { id: pondId } }
  anchor(evidence(harvestSource(lot).expected, hashData(lot.provenance)))
  const bundle = { trip, lotBatchId: batchId, events, registry: registry.filter(eventId => eventId.startsWith('TRANSPORT:')), packaging }
  const read = async (eventId, contract, chain) => {
    assert.equal(contract, address)
    assert.equal(chain, '31337')
    return onChain.get(eventId)
  }
  const service = createSupplyIntegrity({
    repo: { transport: async () => bundle, harvestForPond: async () => ({ lot, harvest }),
      harvestByEvent: async () => ({ lot, harvest }) },
    receivingScope: async () => recipient,
    verify: (sources, rpc = read) => Promise.all(sources.map(async source => ({
      result: await verifyIntegrity(source, { record: records.get(source.lookupId ?? source.expected?.event_id) }, rpc),
    }))),
  })
  return { service, bundle, records, read, lot, harvest, onChain }
}

const checkTrip = service => service.transportForProfile(distributor, { transportId })
const status = check => check.verificationStatus

test('transport serializer preserves its version, event fields and nested payload', () => {
  const { bundle } = fixture()
  const event = bundle.events[0]
  assert.deepEqual(eventEnvelope(event, null), {
    schema: 'seafood-transport-event-v1', eventId: 'TRANSPORT:' + transportId + ':1', eventType: 'REQUESTED',
    transportId, sequence: 1, occurredAt: '2026-12-12T03:00:00.512Z', actorId: farmer,
    previousHash: null, payload: event.payload,
  })
})

for (const outcome of ['FULL', 'PARTIAL', 'REJECTED', 'CANCELLED']) {
  test(`all modern milestones and valid ${outcome} project the recorded journey`, async () => {
    const { service, bundle } = fixture(outcome)
    const check = await checkTrip(service)
    assert.equal(status(check.chain), 'MATCH')
    assert.equal(status(check.current), 'MATCH')
    assert.ok(check.events.every(event => status(event.integrity) === 'MATCH'))
    assert.equal(check.events.length, bundle.events.length)
    if (outcome === 'CANCELLED') assert.equal(check.receipt, null)
    else assert.equal(status(check.receipt), 'MATCH')
    if (outcome === 'FULL' || outcome === 'PARTIAL') {
      assert.equal(status(check.packaging.snapshot), 'MATCH')
      assert.equal(status(check.packaging.receipt), 'MATCH')
    }
  })
}

test('legacy DELIVERY_REPORTED and DELIVERED can match their envelope without inferring receipt amount', async () => {
  const { service } = fixture('FULL', true)
  const check = await checkTrip(service)
  assert.equal(status(check.chain), 'MATCH')
  assert.equal(status(check.current), 'MATCH')
  assert.equal(check.receipt.reason, 'RECEIPT_LEGACY_UNAVAILABLE')
  assert.equal(status(check.receipt), 'UNAVAILABLE')
  assert.equal(status(check.packaging.snapshot), 'MATCH')
  assert.equal(status(check.packaging.receipt), 'UNAVAILABLE')
})

test('tampered envelope payload, actor, timestamp, local and registry hashes, and record metadata each fail', async () => {
  for (const mutate of [
    event => { event.payload.note = 'changed' },
    event => { event.actor_id = uuid(90) },
    event => { event.occurred_at = '2026-12-12T04:00:00Z' },
    event => { event.data_hash = 'a'.repeat(64) },
    (_event, record) => { record.data_hash = 'b'.repeat(64) },
    (_event, record) => { record.entity_id = uuid(99) },
    (_event, record) => { record.event_type = 'OTHER' },
    (_event, record) => { record.batch_id = uuid(98) },
  ]) {
    const { service, bundle, records } = fixture()
    const event = bundle.events[0]
    mutate(event, records.get(event.event_id))
    const checked = await checkTrip(service)
    assert.equal(status(checked.events[0].integrity), 'MISMATCH')
    assert.equal(status(checked.events.at(-1).integrity), 'MATCH')
    assert.equal(status(checked.chain), 'MISMATCH')
  }
})

test('chain reports missing registry entries, sequence gaps/duplicates, genesis and predecessor errors separately', async () => {
  for (const [edit, reason] of [
    [bundle => { bundle.events.pop() }, 'TRANSPORT_EVENT_MISSING'],
    [bundle => { bundle.registry.splice(2, 1); bundle.events.splice(2, 1) }, 'TRANSPORT_SEQUENCE_MISMATCH'],
    [bundle => { bundle.events[2].sequence = 2 }, 'TRANSPORT_SEQUENCE_MISMATCH'],
    [bundle => { bundle.events[0].previous_hash = 'a'.repeat(64) }, 'TRANSPORT_GENESIS_MISMATCH'],
    [bundle => { bundle.events[2].previous_hash = 'a'.repeat(64) }, 'TRANSPORT_PREVIOUS_HASH_MISMATCH'],
  ]) {
    const { service, bundle } = fixture()
    edit(bundle)
    const check = await checkTrip(service)
    assert.equal(check.chain.reason, reason)
    assert.equal(status(check.chain), 'MISMATCH')
    assert.equal(status(check.events.at(-1).integrity), 'MATCH')
  }
})

test('pending writes and unavailable reads cannot make a complete MATCH', async () => {
  for (const recordingStatus of ['PENDING', 'FAILED']) {
    const { service, bundle, records } = fixture()
    const newest = bundle.events.at(-1)
    records.delete(newest.event_id)
    bundle.registry.pop()
    newest.blockchain_status = recordingStatus
    newest.data_hash = null
    newest.previous_hash = null
    const check = await checkTrip(service)
    assert.equal(status(check.chain), 'PENDING')
    assert.equal(check.events.at(-1).integrity.recordingStatus, recordingStatus)
  }
  const { service, bundle } = fixture()
  const newest = bundle.events.at(-1)
  const check = await service.adminSupplyEvidence(newest.event_id, async () => {
    throw Object.assign(new Error('timed out'), { integrityReason: 'RPC_TIMEOUT' })
  })
  assert.equal(check.reason, 'RPC_TIMEOUT')
  assert.equal(status(check.chainIntegrity), 'UNAVAILABLE')
})

test('missing legacy payload is unavailable and a cached chain hash still detects changed DB data', async () => {
  const { service, bundle, read } = fixture('FULL', true)
  let requests = 0
  const reader = createIntegrityReader(async (...args) => { requests++; return read(...args) }, { trustedAddresses: [address] })
  const event = bundle.events.at(-2)
  assert.equal(status(await service.adminSupplyEvidence(event.event_id, reader)), 'MATCH')
  const initial = requests
  event.payload = { ...event.payload, note: 'changed after cache' }
  const changed = await service.adminSupplyEvidence(event.event_id, reader)
  assert.equal(changed.reason, 'PAYLOAD_HASH_MISMATCH')
  assert.equal(changed.recordComparison.status, 'MATCH')
  event.payload = null
  const check = await service.adminSupplyEvidence(event.event_id, reader)
  assert.equal(check.reason, 'PAYLOAD_UNAVAILABLE')
  assert.equal(status(check), 'UNAVAILABLE')
  assert.equal(requests, initial)
  const legacy = await service.adminSupplyEvidence('TRANSPORT_RECORDED:' + transportId)
  assert.equal(legacy.reason, 'TRANSPORT_LEGACY_UNAVAILABLE')
})

test('shipment and receipt projection can differ from an intact sequence of proofs', async () => {
  const { service, bundle } = fixture()
  Object.assign(bundle.trip, { transport_code: 'Modified', quantity: 120, vehicle: 'Other', driver: 'Other',
    handler_id: uuid(50), recipient_organization_id: uuid(51), received_quantity: 40 })
  const check = await checkTrip(service)
  assert.equal(status(check.chain), 'MATCH')
  assert.equal(check.current.reason, 'TRANSPORT_CURRENT_MISMATCH')
  for (const field of ['transport_code', 'quantity', 'vehicle', 'driver', 'handler_id', 'recipient_organization_id']) {
    assert.ok(check.current.differences.includes(field), field)
  }
  assert.equal(check.receipt.reason, 'RECEIPT_CURRENT_MISMATCH')
  assert.ok(check.receipt.differences.includes('received_quantity'))
  assert.equal(status(check.packaging.snapshot), 'MATCH')
  assert.equal(check.packaging.receipt.reason, 'PACKAGING_RECEIPT_MISMATCH')
  bundle.lotBatchId = uuid(52)
  const badLink = await checkTrip(service)
  assert.equal(status(badLink.chain), 'MATCH')
  assert.ok(badLink.current.differences.includes('lot.batch_id'))
  assert.equal(badLink.packaging.snapshot.reason, 'PACKAGING_LINK_MISMATCH')
})

test('harvest provenance and current rows remain independent for both partial and final harvests', async () => {
  for (const isFinal of [false, true]) {
    const { service, lot, harvest, records, onChain } = fixture()
    lot.provenance.harvest.is_final = isFinal
    harvest.is_final = isFinal
    const hash = hashData(lot.provenance)
    records.get(lot.blockchain_event_id).data_hash = hash
    onChain.set(lot.blockchain_event_id, hash)
    const same = await service.harvestForPond(farmProfile, harvestRoute)
    assert.equal(status(same.snapshot), 'MATCH')
    assert.equal(status(same.current), 'MATCH')
    lot.lot_code = 'changed'
    lot.quantity = 111
    harvest.harvest_date = '2026-12-12T03:00:00.512847+00:00'
    harvest.is_final = !isFinal
    const changed = await service.harvestForPond(farmProfile, harvestRoute)
    assert.equal(status(changed.snapshot), 'MATCH')
    assert.deepEqual(changed.current.differences, ['lot_code', 'quantity', 'harvest.harvest_date', 'harvest.is_final'])
    const admin = await service.adminSupplyEvidence(lot.blockchain_event_id)
    assert.equal(status(admin), 'MATCH')
    assert.equal(admin.hashes.recomputed, admin.hashes.record)
    assert.equal(admin.hashes.record, admin.hashes.onChain)
    assert.equal(status(admin.currentIntegrity), 'MISMATCH')
  }
})

test('packaging snapshot edits, incorrect linkage and signed excessive weight have distinct diagnoses', async () => {
  const { service, bundle, records, onChain } = fixture()
  const { packaging } = bundle
  const initial = await service.adminSupplyEvidence(packaging.event_id)
  assert.equal(status(initial), 'MATCH')
  assert.equal(initial.hashes.recomputed, initial.hashes.onChain)
  packaging.snapshot.inspectionResult = 'Edited'
  assert.equal((await checkTrip(service)).packaging.snapshot.reason, 'PAYLOAD_HASH_MISMATCH')
  packaging.snapshot.inspectionResult = 'Đạt'
  packaging.lot_id = uuid(99)
  assert.equal((await checkTrip(service)).packaging.snapshot.reason, 'PACKAGING_LINK_MISMATCH')
  packaging.lot_id = lotId
  packaging.snapshot.quantity = 76
  const hash = hashData(packaging.snapshot)
  records.get(packaging.event_id).data_hash = hash
  onChain.set(packaging.event_id, hash)
  const check = await checkTrip(service)
  assert.equal(status(check.packaging.snapshot), 'MATCH')
  assert.equal(check.packaging.receipt.reason, 'PACKAGING_RECEIPT_MISMATCH')
  assert.deepEqual(check.packaging.receipt.differences, ['quantity'])
})

test('scope checks for producer, assigned transporter and receiving organization run before proof reads', async () => {
  const queries = []
  const repo = createSupplyRepository({ query: async (sql, values) => { queries.push({ sql, values }); return { rows: [] } } })
  const service = createSupplyIntegrity({ repo, receivingScope: async profile => profile.organization_id,
    verify: async () => assert.fail('an unauthorized caller must not get to the verifier') })
  await assert.rejects(service.harvestForPond(farmProfile, harvestRoute), { status: 404 })
  await assert.rejects(service.transportForProfile(farmProfile, { ...harvestRoute, transportId }), { status: 404 })
  await assert.rejects(service.transportForProfile({ role: 'TRANSPORTER', id: driver }, { transportId }), { status: 404 })
  await assert.rejects(service.transportForProfile(distributor, { transportId }), { status: 404 })
  await assert.rejects(service.transportForProfile(farmProfile, { transportId }), { status: 403 })
  await assert.rejects(service.transportForProfile(distributor, { ...harvestRoute, transportId }), { status: 403 })
  assert.equal(queries.length, 4)
  assert.match(queries[0].sql, /'READ'=ANY\(pond.permissions\)/)
  assert.deepEqual(queries[0].values, [farmer, farmId, pondId, batchId, lotId])
  assert.match(queries[1].sql, /'READ'=ANY\(pond.permissions\)/)
  assert.deepEqual(queries[1].values, [farmer, transportId, farmId, pondId, batchId, lotId])
  assert.match(queries[2].sql, /trip.handler_id=\$2/)
  assert.deepEqual(queries[2].values, [transportId, driver])
  assert.match(queries[3].sql, /trip.recipient_organization_id=\$2/)
  assert.deepEqual(queries[3].values, [transportId, recipient])
})
