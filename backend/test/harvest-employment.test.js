const { test } = require('node:test')
const assert = require('node:assert/strict')

test('harvest rules validate Vietnam calendar dates and current batch state', () => {
  const { validateHarvest } = require('../src/modules/harvests/harvests.repository')
  const batch = { status: 'GROWING', stocking_day: '2026-05-05', current_day: '2026-05-10' }
  const input = { date: '2026-05-05', quantity: '2.15', final: false, note: null }
  assert.doesNotThrow(() => validateHarvest(batch, input))
  assert.throws(() => validateHarvest(batch, { ...input, date: '2026-05-04' }), { code: '22023' })
  assert.throws(() => validateHarvest(batch, { ...input, date: '2026-05-11' }), { code: '22023' })
  assert.throws(() => validateHarvest({ ...batch, status: 'HARVESTED' }, input), { code: 'PT409' })
  assert.throws(() => validateHarvest({ ...batch, status: 'PREPARING' }, input), { status: 409, message: /Bắt đầu nuôi/ })
})
