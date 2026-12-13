const { UUID } = require('../lots/lots.validation')
const { scope: distributorScope } = require('../distributor/distributor.repository')
const { inspectTransportProjection, inspectReceiptProjection, projectedFields } = require('../transports/transport-projection')
const { toVietnamDay } = require('../batches/batch-period')
const { harvestSource, transportEventSource, transportEventId, packagingSource } = require('./integrity-payloads')
const { verifySources, presentIntegrity } = require('./integrity.service')
const { createSupplyRepository } = require('./supply-integrity.repository')

const fail = (message, status) => { throw Object.assign(new Error(message), { status }) }
function identifiers(values) {
  if (values.some(value => !UUID.test(String(value)))) fail('Không tìm thấy hồ sơ xác thực', 404)
}

function result(kind, fields, status, reason, checkedAt, differences = []) {
  return { scope: { kind, fields }, recordingStatus: null, verificationStatus: status, reason,
    checkedAt: status === 'VERIFYING' ? null : checkedAt ?? new Date().toISOString(), differences }
}

function projection(kind, { fields, differences, incomplete }, anchor, mismatch, missing) {
  if (differences.length) return result(kind, fields, 'MISMATCH', mismatch, anchor?.checkedAt, differences)
  if (incomplete || !anchor) return result(kind, fields, 'UNAVAILABLE', missing, anchor?.checkedAt)
  return result(kind, fields, anchor.verificationStatus === 'MISMATCH' ? 'UNAVAILABLE' : anchor.verificationStatus,
    anchor.verificationStatus === 'MISMATCH' ? 'DEPENDENT_PROOF_MISMATCH' : anchor.reason, anchor.checkedAt)
}

const harvestFields = ['id', 'batch_id', 'harvest_date', 'quantity', 'is_final', 'created_by',
  'note', 'average_weight', 'quality_grade', 'created_at']
function harvestProjection({ lot, harvest }, anchor) {
  const origin = lot.provenance
  const fields = ['lot_code', 'quantity', ...harvestFields.map(key => 'harvest.' + key)]
  if (!origin?.harvest || !harvest) {
    return projection('HARVEST_CURRENT', { fields, differences: harvest ? [] : ['harvest_id'], incomplete: true },
      anchor, 'HARVEST_CURRENT_MISMATCH', 'PAYLOAD_UNAVAILABLE')
  }
  const expected = Object.fromEntries(harvestFields.filter(key => Object.hasOwn(origin.harvest, key))
    .map(key => [key, origin.harvest[key]]))
  const lotFields = Object.fromEntries(Object.entries({ lot_code: origin.lotCode, quantity: origin.harvest.quantity,
    harvest_id: origin.harvest.id }).filter(([, value]) => value !== undefined))
  const differences = projectedFields(lot, lotFields).concat(projectedFields(harvest, expected).map(key => 'harvest.' + key))
  return projection('HARVEST_CURRENT', { fields, differences,
    incomplete: !['id', 'batch_id', 'harvest_date', 'quantity', 'is_final'].every(key => Object.hasOwn(expected, key)) },
  anchor, 'HARVEST_CURRENT_MISMATCH', 'PAYLOAD_UNAVAILABLE')
}

function transportChain(trip, events, registry, evidence) {
  const scope = ['event_id', 'sequence', 'previous_hash', 'blockchain_records']
  const legacyId = 'TRANSPORT_RECORDED:' + trip.id
  const ids = new Set(events.map(event => event.event_id))
  let issue = registry.some(id => id !== legacyId && !ids.has(id)) ? 'TRANSPORT_EVENT_MISSING' : null
  for (const [index, event] of events.entries()) {
    const previous = events[index - 1]
    if (!previous && (event.sequence !== 1 || event.previous_hash !== null)) issue ??= 'TRANSPORT_GENESIS_MISMATCH'
    if (previous && event.sequence !== previous.sequence + 1) issue ??= 'TRANSPORT_SEQUENCE_MISMATCH'
    if (event.event_id !== transportEventId(trip.id, event.sequence)) issue ??= 'TRANSPORT_EVENT_ID_MISMATCH'
    if (previous && (event.previous_hash != null || event.data_hash || event.blockchain_status === 'SUCCESS')) {
      const prior = evidence[index - 1]
      const previousHash = prior.verificationStatus === 'MATCH' ? prior.hashes.onChain : previous.data_hash
      if ((previousHash && event.previous_hash !== previousHash) ||
          (!event.previous_hash && (event.data_hash || event.blockchain_status === 'SUCCESS'))) {
        issue ??= 'TRANSPORT_PREVIOUS_HASH_MISMATCH'
      }
    }
  }
  if (issue) return result('TRANSPORT_CHAIN', scope, 'MISMATCH', issue)
  if (!events.length) return result('TRANSPORT_CHAIN', scope, 'UNAVAILABLE', registry.includes(legacyId)
    ? 'TRANSPORT_LEGACY_UNAVAILABLE' : 'TRANSPORT_EVENTS_UNAVAILABLE')
  for (const status of ['MISMATCH', 'UNAVAILABLE', 'VERIFYING', 'PENDING']) {
    const event = evidence.find(check => check.verificationStatus === status)
    if (event) return result('TRANSPORT_CHAIN', scope, status, event.reason)
  }
  return result('TRANSPORT_CHAIN', scope, 'MATCH', null)
}

function packagingReceipt(trip, packaging, receiptEvent, receipt, snapshot) {
  const fields = ['transportCode', 'quantity', 'packagedDate', 'inspectionDate', 'receiverConfirmation']
  const data = packaging.snapshot ?? {}
  const differences = []
  const quantity = Number(data.quantity)
  if (data.transportCode != null && data.transportCode !== trip.transport_code) differences.push('transportCode')
  if (!Number.isFinite(quantity) || quantity <= 0 || Math.round(quantity * 100) / 100 !== quantity) differences.push('quantity')
  const received = receiptEvent?.payload?.receiverConfirmation?.receivedQuantity
  if (received != null && quantity > Number(received)) differences.push('quantity')
  if (trip.status !== 'DELIVERED' || receiptEvent?.event_type === 'REJECTED') differences.push('receipt_outcome')
  if (receipt?.verificationStatus === 'MISMATCH') differences.push('receiverConfirmation')
  const date = Date.parse(receiptEvent?.occurred_at)
  if (Number.isFinite(date)) {
    const day = toVietnamDay(new Date(date))
    for (const key of ['packagedDate', 'inspectionDate']) {
      if (typeof data[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data[key]) || data[key] < day) differences.push(key)
    }
  }
  const anchor = snapshot.verificationStatus === 'MATCH' ? receipt : snapshot
  return projection('PACKAGING_RECEIPT', { fields, differences: [...new Set(differences)],
    incomplete: !receiptEvent || received == null }, anchor,
  'PACKAGING_RECEIPT_MISMATCH', 'PACKAGING_RECEIPT_UNAVAILABLE')
}

function transportSources({ trip, lotBatchId, events, packaging }) {
  const sources = events.map(event => transportEventSource(trip, event))
  if (packaging) sources.push(packagingSource(trip, lotBatchId, packaging))
  return sources
}

function transportResults({ trip, lotBatchId, events, registry, packaging }, results) {
  const eventResults = results.slice(0, events.length)
  const chain = transportChain(trip, events, registry, eventResults)
  const current = inspectTransportProjection(trip, lotBatchId, events)
  const receipt = current.receipt ? projection('TRANSPORT_RECEIPT',
    inspectReceiptProjection(trip, current.receipt, current.report), eventResults[events.indexOf(current.receipt)],
    'RECEIPT_CURRENT_MISMATCH', 'RECEIPT_LEGACY_UNAVAILABLE') : null
  const pack = packaging ? { snapshot: results.at(-1),
    receipt: packagingReceipt(trip, packaging, current.receipt, receipt, results.at(-1)) } : null
  return {
    events: events.map((event, index) => ({ eventId: event.event_id, sequence: event.sequence, integrity: eventResults[index] })),
    chain,
    current: projection('TRANSPORT_CURRENT', current, chain, 'TRANSPORT_CURRENT_MISMATCH', 'TRANSPORT_PROJECTION_UNAVAILABLE'),
    receipt, packaging: pack,
  }
}

function createSupplyIntegrity({ repo = createSupplyRepository(), verify = verifySources, receivingScope = distributorScope } = {}) {
  async function harvestEvidence(row, read) {
    const [{ result: snapshot }] = await verify([harvestSource(row.lot)], read)
    return { snapshot, current: harvestProjection(row, snapshot) }
  }

  async function transportEvidence(row, read) {
    const checks = await verify(transportSources(row), read)
    return transportResults(row, checks.map(check => check.result))
  }

  function presentTransport({ events, packaging, ...evidence }) {
    return { ...evidence, events: events.map(event => ({ ...event, integrity: presentIntegrity(event.integrity) })),
      packaging: packaging ? { ...packaging, snapshot: presentIntegrity(packaging.snapshot) } : null }
  }

  return {
    async harvestForPond(profile, { farmId, pondId, id, lotId }) {
      identifiers([farmId, pondId, id, lotId])
      const row = await repo.harvestForPond(profile.id, farmId, pondId, id, lotId)
      if (!row) fail('Không tìm thấy lô thu hoạch', 404)
      const { snapshot, current } = await harvestEvidence(row)
      return { snapshot: presentIntegrity(snapshot), current }
    },
    async transportForProfile(profile, { farmId, pondId, id, lotId, transportId }) {
      identifiers([transportId])
      let access
      if (pondId) {
        identifiers([farmId, pondId, id, lotId])
        if (!['FARMER', 'ADMIN'].includes(profile.role)) fail('Không có quyền xem chuyến vận chuyển', 403)
        access = { actor: profile.id, farmId, pondId, batchId: id, lotId }
      } else if (profile.role === 'TRANSPORTER') {
        access = { handlerId: profile.id }
      } else if (profile.role === 'DISTRIBUTOR') {
        access = { recipientId: await receivingScope(profile) }
      } else fail('Không có quyền xem chuyến vận chuyển', 403)
      const row = await repo.transport(transportId, access)
      if (!row) fail('Không tìm thấy chuyến vận chuyển', 404)
      return presentTransport(await transportEvidence(row))
    },
    async adminSupplyEvidence(eventId, read) {
      const [type, id, sequence, ...extra] = eventId.split(':')
      if (!UUID.test(id ?? '') || extra.length) return null
      if (type === 'TRANSPORT_RECORDED' && sequence === undefined) {
        const [check] = await verify([{ scope: { kind: 'TRANSPORT_EVENT', fields: [] }, lookupId: eventId,
          unavailable: 'TRANSPORT_LEGACY_UNAVAILABLE' }], read)
        return check.result
      }
      if (type === 'HARVEST_RECORDED' && sequence === undefined) {
        const row = await repo.harvestByEvent(eventId, id)
        if (!row) return null
        const { snapshot, current } = await harvestEvidence(row, read)
        return { ...snapshot, currentIntegrity: current }
      }
      if ((type === 'QUALITY_INSPECTION_RECORDED' && sequence === undefined) ||
          (type === 'TRANSPORT' && /^[1-9]\d*$/.test(sequence ?? ''))) {
        const row = await repo.transport(id)
        if (!row) return null
        const evidence = await transportEvidence(type === 'TRANSPORT' ? { ...row, packaging: null } : row, read)
        if (type === 'QUALITY_INSPECTION_RECORDED') return evidence.packaging
          ? { ...evidence.packaging.snapshot, currentIntegrity: evidence.packaging.receipt } : null
        const event = evidence.events.find(item => item.eventId === eventId || item.sequence === Number(sequence))
        if (event) return { ...event.integrity, chainIntegrity: evidence.chain,
          currentIntegrity: evidence.current, receiptIntegrity: evidence.receipt }
        const [check] = await verify([{ scope: { kind: 'TRANSPORT_EVENT', fields: [] }, lookupId: eventId,
          invalid: 'TRANSPORT_EVENT_MISSING' }], read)
        return { ...check.result, chainIntegrity: evidence.chain }
      }
      return null
    },
    async harvestVersionSources(batchId, versions) {
      const ids = versions.filter(version => version.version_number > 1 && version.blockchain_event_id.startsWith('HARVEST_RECORDED:'))
        .map(version => version.blockchain_event_id)
      const rows = await repo.harvestsForVersions(batchId, ids)
      return new Map(rows.map(({ lot }) => [lot.blockchain_event_id, harvestSource(lot, 'HARVEST_EVIDENCE')]))
    },
  }
}

module.exports = { ...createSupplyIntegrity(), createSupplyIntegrity, transportChain, harvestProjection, transportSources, transportResults }
