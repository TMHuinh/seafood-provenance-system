const { hashData, hashLegacyData } = require('./blockchain.service')
const { proofPayload } = require('./blockchain.outbox')
const { payloadHashes, revocationPayload } = require('../farming-logs/farming-log-proof')
const { eventEnvelope } = require('../transports/transport-event-proof')

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const creationFields = ['batch_code', 'species', 'seed_source', 'seed_quantity', 'stocking_date',
  'expected_harvest_date', 'status', 'note']

function batchVersionSource(version, { batchId, farmId, pondId }) {
  const { snapshot, version_number: number, blockchain_event_id: actualId } = version
  if (actualId?.startsWith('HARVEST_RECORDED:') && number > 1) {
    return { scope: { kind: 'HARVEST_EVIDENCE', fields: [] }, unavailable: 'HARVEST_EVIDENCE_ONLY' }
  }
  const eventType = number === 1 ? 'BATCH_CREATED' : 'BATCH_CORRECTED'
  const eventId = number === 1 ? `${eventType}:${batchId}` : `${eventType}:${batchId}:v${number}`
  const source = {
    scope: { kind: number === 1 ? 'BATCH_CREATION' : 'BATCH_VERSION', fields: number === 1
      ? ['batchId', 'farmId', 'pondId', 'batchCode', 'species', 'seedSource', 'seedQuantity',
        'stockingDate', 'expectedHarvestDate', 'status', 'note']
      : ['batch', 'correctionReason', 'correctedBy'] },
    expected: { event_id: eventId, event_type: eventType, batch_id: batchId, entity_type: 'BATCH', entity_id: batchId },
  }
  if (!object(snapshot)) return { ...source, unavailable: 'PAYLOAD_UNAVAILABLE' }
  if (actualId !== eventId || version.batch_id !== batchId || snapshot.id !== batchId ||
    snapshot.pond_id !== pondId || snapshot.current_version !== number) {
    return { ...source, invalid: 'VERSION_LINK_MISMATCH' }
  }
  if ((number === 1 && (!farmId || !date(snapshot.stocking_date) ||
      (snapshot.expected_harvest_date != null && !date(snapshot.expected_harvest_date)) ||
      creationFields.some(key => !Object.hasOwn(snapshot, key)))) ||
    (number > 1 && (!version.correction_reason || !Object.hasOwn(version, 'corrected_by')))) {
    return { ...source, unavailable: 'PAYLOAD_UNAVAILABLE' }
  }
  const payload = proofPayload({
    batch_id: batchId, entity_type: 'BATCH', event_type: eventType,
    payload: { format: 'batch_version_v1', snapshot, farm_id: farmId,
      correction_reason: version.correction_reason, corrected_by: version.corrected_by },
  })
  return { ...source, hashes: new Set([hashData(payload)]) }
}

const logFields = ['batchId', 'logType', 'logDate', 'details']
function journalEventId(id, number) {
  const base = `FARMING_LOG_RECORDED:${id}`
  return number === 1 ? base : `${base}:v${number}`
}

function journalProof(log, row, kind, eventId) {
  return {
    scope: { kind, fields: logFields },
    expected: { event_id: eventId, batch_id: log.batch_id, entity_id: log.id,
      entity_type: 'FARMING_LOG', event_type: 'FARMING_LOG_RECORDED' },
    storedHash: row.data_hash, checkStoredHash: true,
    ...(row.log_type && date(row.log_date) && object(row.details)
      ? { hashes: payloadHashes({ ...row, batch_id: log.batch_id }, hashData, hashLegacyData) }
      : { unavailable: 'PAYLOAD_UNAVAILABLE' }),
  }
}

function journalVersionSource(log, version, predecessorId) {
  const source = journalProof(log, version, 'LOG_VERSION', journalEventId(log.id, version.version_number))
  if (!Number.isInteger(version.version_number) || version.version_number < 1 ||
      version.farming_log_id !== log.id || version.blockchain_event_id !== source.expected.event_id ||
      (version.version_number > 1 && (!version.supersedes_version_id ||
        (predecessorId !== undefined && version.supersedes_version_id !== predecessorId))) ||
      (version.version_number === 1 && version.supersedes_version_id != null)) {
    source.invalid = 'VERSION_LINK_MISMATCH'
  } else if (version.version_number > 1 && predecessorId === undefined) {
    source.unavailable = 'VERSION_PREDECESSOR_UNAVAILABLE'
  }
  return source
}

function journalCurrentSource(log, version) {
  const source = journalProof(log, log, 'LOG_CURRENT', journalEventId(log.id, log.current_version))
  if (log.lifecycle_status === 'DRAFT') return { scope: { kind: 'DRAFT', fields: [] }, unavailable: 'NOT_APPLICABLE' }
  const expectedState = log.lifecycle_status === 'REVOKED' ? 'REVOKED' : 'ACTIVE'
  if (!version) {
    if (log.current_version_id) source.invalid = 'VERSION_LINK_MISMATCH'
    else source.unavailable = 'CURRENT_VERSION_MISSING'
  } else if (log.current_version_id !== version.id || log.current_version !== version.version_number ||
      version.farming_log_id !== log.id || version.status !== expectedState) {
    source.invalid = 'VERSION_LINK_MISMATCH'
  }
  return source
}

function journalRevocationSource(log, version) {
  const scope = { kind: 'LOG_REVOCATION', fields: ['targetEventId', 'reason'] }
  const expected = { event_id: `FARMING_LOG_RECORDED:${log.id}:revoke:v${version.version_number}`,
    batch_id: log.batch_id, entity_id: log.id, entity_type: 'FARMING_LOG', event_type: 'FARMING_LOG_RECORDED' }
  if (!version.revocation_reason) return { scope, expected, unavailable: 'PAYLOAD_UNAVAILABLE' }
  const invalid = version.farming_log_id !== log.id || version.status !== 'REVOKED' ||
    log.current_version_id !== version.id || log.lifecycle_status !== 'REVOKED' ? 'VERSION_LINK_MISMATCH' : null
  return { scope, expected, invalid, hashes: new Set([hashData(revocationPayload(version.id, version.revocation_reason))]) }
}

function harvestSource(lot, kind = 'HARVEST_SNAPSHOT') {
  const origin = lot.provenance
  const scope = { kind, fields: ['lotId', 'lotCode', 'batch', 'harvest', 'farm', 'pond'] }
  const id = origin?.harvest?.id
  if (!id || !object(origin?.batch) || !object(origin.farm) || !object(origin.pond) || !origin.lotId || !origin.lotCode) {
    return { scope, lookupId: lot.blockchain_event_id, unavailable: 'PAYLOAD_UNAVAILABLE' }
  }
  const expected = { event_id: 'HARVEST_RECORDED:' + id, batch_id: lot.batch_id, entity_id: id,
    entity_type: 'HARVEST', event_type: 'HARVEST_RECORDED' }
  const invalid = lot.blockchain_event_id !== expected.event_id || origin.lotId !== lot.id ||
    origin.batch.id !== lot.batch_id || origin.harvest.batch_id !== lot.batch_id ? 'HARVEST_LINK_MISMATCH' : null
  return { scope, expected, invalid, lookupId: lot.blockchain_event_id, hashes: new Set([hashData(origin)]) }
}

const transportTypes = new Set(['REQUESTED', 'RECIPIENT_ASSIGNED', 'CLAIMED', 'IN_TRANSIT', 'CHECKPOINT',
  'TRACKING_UPDATE', 'DELIVERY_REPORTED', 'DELIVERED', 'REJECTED', 'CANCELLED'])
const transportEventId = (id, sequence) => `TRANSPORT:${id}:${sequence}`

function transportEventSource(trip, event) {
  const scope = { kind: 'TRANSPORT_EVENT', fields: ['schema', 'eventId', 'eventType', 'transportId', 'sequence',
    'occurredAt', 'actorId', 'previousHash', 'payload'] }
  const expected = { event_id: transportEventId(trip.id, event.sequence), batch_id: event.batch_id, entity_id: trip.id,
    entity_type: 'TRANSPORT', event_type: 'TRANSPORT_RECORDED' }
  const payload = event.payload
  const invalid = !Number.isInteger(event.sequence) || event.sequence < 1 || event.event_id !== expected.event_id
    ? 'TRANSPORT_EVENT_ID_MISMATCH'
    : event.transport_id !== trip.id ||
      [['transportId', trip.id], ['batchId', event.batch_id], ['harvestLotId', trip.harvest_lot_id]]
        .some(([key, value]) => object(payload) && Object.hasOwn(payload, key) && payload[key] !== value)
      ? 'TRANSPORT_LINK_MISMATCH' : null
  const source = { scope, expected, invalid, queuedStatus: event.blockchain_status, storedHash: event.data_hash,
    storedContract: event.contract_address, checkStoredHash: true }
  if (!transportTypes.has(event.event_type) || !date(event.occurred_at) || !object(payload) ||
      (!event.actor_id && event.actor_id !== null) || !Object.hasOwn(event, 'previous_hash')) {
    return { ...source, unavailable: 'PAYLOAD_UNAVAILABLE' }
  }
  return { ...source, hashes: new Set([hashData(eventEnvelope(event, event.previous_hash))]) }
}

function packagingSource(trip, lotBatchId, packaging) {
  const scope = { kind: 'PACKAGING_SNAPSHOT', fields: ['lotId', 'transportId', 'transportCode', 'distributorName',
    'packagedDate', 'quantity', 'specification', 'inspectionDate', 'inspectionUnit', 'inspectionResult', 'confirmedAt'] }
  const expected = { event_id: 'QUALITY_INSPECTION_RECORDED:' + trip.id, batch_id: trip.batch_id, entity_id: trip.id,
    entity_type: 'LOT_PACKAGING', event_type: 'QUALITY_INSPECTION_RECORDED' }
  const snapshot = packaging.snapshot
  const invalid = packaging.event_id !== expected.event_id || packaging.transport_id !== trip.id ||
    packaging.lot_id !== trip.harvest_lot_id || lotBatchId !== trip.batch_id ||
    (object(snapshot) && ((Object.hasOwn(snapshot, 'lotId') && snapshot.lotId !== packaging.lot_id) ||
      (Object.hasOwn(snapshot, 'transportId') && snapshot.transportId !== trip.id))) ? 'PACKAGING_LINK_MISMATCH' : null
  const source = { scope, expected, invalid }
  if (!object(snapshot) || !scope.fields.every(key => Object.hasOwn(snapshot, key))) {
    return { ...source, unavailable: 'PAYLOAD_UNAVAILABLE' }
  }
  return { ...source, hashes: new Set([hashData(snapshot)]) }
}

module.exports = { batchVersionSource, journalVersionSource, journalCurrentSource, journalRevocationSource,
  harvestSource, transportEventSource, transportEventId, packagingSource }
