const { isDeepStrictEqual } = require('node:util')
const { validateReceipt } = require('./transports.validation')

const requestFields = {
  transport_code: 'transportCode', batch_id: 'batchId', harvest_lot_id: 'harvestLotId', quantity: 'quantity',
  transport_date: 'transportDate', from_location: 'fromLocation', to_location: 'toLocation',
  recipient_organization_id: 'recipientOrganizationId', vehicle: 'vehicle', driver: 'driver', temperature: 'temperature', note: 'note',
}
const departureFields = { vehicle: 'vehicle', driver: 'driver', temperature: 'temperature',
  from_location: 'fromLocation', to_location: 'toLocation' }
const timestamps = new Set(['transport_date', 'claimed_at', 'delivery_reported_at', 'harvest_date', 'created_at'])
const numerics = new Set(['quantity', 'received_quantity', 'temperature', 'average_weight'])
const microseconds = value => (value.match(/\.(\d+)(?:Z|[+-])/i)?.[1] ?? '').padEnd(6, '0').slice(3)

function fieldEqual(key, actual, expected) {
  if (actual == null || expected == null) return actual === expected
  if (timestamps.has(key) && typeof actual === 'string' && typeof expected === 'string') {
    return Date.parse(actual) === Date.parse(expected) && microseconds(actual) === microseconds(expected)
  }
  if (numerics.has(key)) {
    const decimal = value => (typeof value === 'number' || (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value))) &&
      Number.isFinite(Number(value))
    return decimal(actual) && decimal(expected) && Number(actual) === Number(expected)
  }
  return isDeepStrictEqual(actual, expected)
}

function projectedFields(actual, expected) {
  return Object.keys(expected).filter(key => !fieldEqual(key, actual[key], expected[key]))
}

function inspectTransportProjection(trip, lotBatchId, events) {
  const expected = {}
  let requested = false
  let receipt = null
  let cancelled = null
  let report = null
  function apply(payload, map) {
    for (const [field, key] of Object.entries(map)) if (Object.hasOwn(payload, key)) expected[field] = payload[key]
  }
  for (const event of events) {
    const payload = event.payload ?? {}
    switch (event.event_type) {
      case 'REQUESTED':
        requested = true
        apply(payload, requestFields)
        Object.assign(expected, { created_by: event.actor_id, status: 'PLANNING', handler_id: null, claimed_at: null,
          receipt_outcome: null, received_quantity: null, delivery_report: null, delivery_reported_by: null, delivery_reported_at: null })
        break
      case 'RECIPIENT_ASSIGNED':
        apply(payload, { recipient_organization_id: 'recipientOrganizationId', to_location: 'toLocation' })
        break
      case 'CLAIMED':
        expected.handler_id = event.actor_id
        apply(payload, { claimed_at: 'claimedAt' })
        break
      case 'IN_TRANSIT':
      case 'CANCELLED':
        expected.status = event.event_type
        apply(payload, departureFields)
        if (event.event_type === 'CANCELLED') cancelled = event
        break
      case 'CHECKPOINT':
        apply(payload, { temperature: 'temperature' })
        break
      case 'TRACKING_UPDATE':
        if (payload.trackingStatus !== 'DELIVERED_REPORTED') break
        // A tracking report and a legacy standalone report update the same projection.
      case 'DELIVERY_REPORTED':
        if (payload.deliveryReport) {
          report = payload.deliveryReport
          expected.delivery_report = report
          expected.delivery_reported_by = event.actor_id
          if (report.reportedAt) expected.delivery_reported_at = report.reportedAt
        }
        break
      case 'DELIVERED':
      case 'REJECTED':
        expected.status = event.event_type
        receipt = event
        if (!report && payload.deliveryReport) expected.delivery_report = payload.deliveryReport
        if (payload.receiverConfirmation?.outcome) expected.receipt_outcome = payload.receiverConfirmation.outcome
        if (Object.hasOwn(payload.receiverConfirmation ?? {}, 'receivedQuantity')) {
          expected.received_quantity = payload.receiverConfirmation.receivedQuantity
        }
        break
    }
  }
  const fields = Object.keys(expected)
  const differences = projectedFields(trip, expected)
  if (trip.harvest_lot_id && trip.batch_id !== lotBatchId) differences.push('lot.batch_id')
  if (events.some(event => event.batch_id !== trip.batch_id ||
    (Object.hasOwn(event.payload ?? {}, 'harvestLotId') && event.payload.harvestLotId !== trip.harvest_lot_id))) {
    differences.push('batch_lot_transport')
  }
  if (cancelled && (typeof cancelled.payload?.evidence?.cancellationReason !== 'string' ||
    cancelled.payload.evidence.cancellationReason.trim().length < 3)) differences.push('cancellationReason')
  return { fields, differences, incomplete: !requested || fields.length === 0, receipt, report }
}

function inspectReceiptProjection(trip, event, report) {
  const fields = ['status', 'recipient_organization_id', 'receipt_outcome', 'received_quantity', 'delivery_report']
  const payload = event.payload ?? {}
  const receiver = payload.receiverConfirmation
  if (!receiver?.organizationId) return { fields, differences: [], incomplete: true }
  const expected = { status: event.event_type, recipient_organization_id: receiver.organizationId }
  if (Object.hasOwn(payload, 'deliveryReport')) expected.delivery_report = payload.deliveryReport
  const incomplete = !Object.hasOwn(receiver, 'outcome') || !Object.hasOwn(receiver, 'receivedQuantity')
  if (!incomplete) Object.assign(expected, { receipt_outcome: receiver.outcome, received_quantity: receiver.receivedQuantity })
  const differences = projectedFields(trip, expected)
  if (report && !isDeepStrictEqual(report, payload.deliveryReport)) differences.push('deliveryReport')
  if (!incomplete) {
    try {
      validateReceipt({ receiptOutcome: receiver.outcome, receivedQuantity: receiver.receivedQuantity, note: receiver.note },
        payload.quantity ?? trip.quantity)
      if ((event.event_type === 'REJECTED') !== (receiver.outcome === 'REJECTED')) differences.push('receipt_outcome')
    } catch { differences.push('receipt_quantity_rule') }
  }
  return { fields, differences: [...new Set(differences)], incomplete }
}

module.exports = { fieldEqual, projectedFields, inspectTransportProjection, inspectReceiptProjection }
