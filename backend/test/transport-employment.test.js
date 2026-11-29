const { test } = require('node:test')
const assert = require('node:assert/strict')

test('a transport request replay binds the original actor, lot, recipient and request details', () => {
  const { matchesRequest } = require('../src/modules/transports/transports.repository')
  const request = { batch_id: 'batch', harvest_lot_id: 'lot', created_by: 'staff', recipient_organization_id: 'recipient',
    quantity: 2.5, transport_code: 'VC-1', transport_date: '2026-11-29T03:00:00.000Z', from_location: 'A', to_location: 'B', note: null }
  assert.equal(matchesRequest({ ...request, quantity: '2.50', transport_date: '2026-11-29T10:00:00+07:00' }, request), true)
  for (const key of ['created_by', 'harvest_lot_id', 'recipient_organization_id', 'quantity', 'to_location']) {
    assert.equal(matchesRequest({ ...request, [key]: 'other' }, request), false)
  }
})
