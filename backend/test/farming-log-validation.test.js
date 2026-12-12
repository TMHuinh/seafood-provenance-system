const { test } = require('node:test')
const assert = require('node:assert/strict')
const { farmingLogIssue, validateFarmingLog } = require('../src/modules/farming-logs/farming-logs.validation')
const { batchPeriod, assertPondPeriod } = require('../src/modules/batches/batch-period')
const { normalizeBatchInput, validateBatchDates } = require('../src/modules/batches/batches.validation')

const batch = { stocking_date: '2025-01-01T12:00:00+07:00', actual_harvest_date: '2025-02-01T00:00:00+07:00' }
const log = { log_date: '2025-01-01T08:00:00+07:00', log_type: 'FEEDING', details: { feedType: 'Thức ăn', feedAmount: 2 } }

test('log validation accepts the stocking day in Vietnam and rejects dates outside the crop', () => {
  assert.equal(farmingLogIssue(log, batch), null)
  assert.match(farmingLogIssue({ ...log, log_date: '2024-12-31T16:59:59Z' }, batch), /ngày thả/)
  assert.match(farmingLogIssue({ ...log, log_date: '2025-02-01T17:00:00Z' }, batch), /thu hoạch/)
})

test('log confirmation rejects incomplete or invalid details with a field-specific error', () => {
  assert.throws(() => validateFarmingLog({ ...log, details: {} }, batch), { status: 400, message: /tên thức ăn/ })
  assert.match(farmingLogIssue({ ...log, log_type: 'WATER_QUALITY', details: { ph: 15 } }, batch), /pH/)
  assert.equal(farmingLogIssue({ ...log, log_type: 'WATER_QUALITY', details: { ph: 7 } }, batch), null)
})

test('confirmation requires stocking and respects the cancellation day in Vietnam', () => {
  const cancelled = { ...batch, status: 'CANCELLED', actual_harvest_date: null, cancelled_end_date: '2025-01-04' }
  assert.match(farmingLogIssue(log, { ...batch, status: 'PREPARING' }), /đã thả giống/)
  assert.match(farmingLogIssue(log, { ...cancelled, cancelled_before_stocking: true }), /trước khi hủy/)
  assert.equal(farmingLogIssue({ ...log, log_date: '2025-01-04T16:59:59Z' }, cancelled), null)
  assert.match(farmingLogIssue({ ...log, log_date: '2025-01-04T17:00:00Z' }, cancelled), /trước khi hủy/)
})

test('pond periods use local dates and leave reservations and unstocked cancellations without a range', () => {
  assert.equal(batchPeriod({ ...batch, status: 'PREPARING' }), null)
  assert.equal(batchPeriod({ ...batch, status: 'CANCELLED', cancelled_before_stocking: true }), null)
  assert.deepEqual(batchPeriod({ ...batch, status: 'GROWING', stocking_date: '2025-01-01T17:00:00Z' }),
    { start: '2025-01-02', end: null })
  assert.deepEqual(batchPeriod({ ...batch, status: 'HARVESTED', actual_harvest_date: '2025-02-01T17:00:00Z' }),
    { start: '2025-01-01', end: '2025-02-02' })
})

test('planned dates can be future, but activating requires stocking today or earlier in Vietnam', () => {
  const { stocking_date } = normalizeBatchInput({ stockingDate: '2026-12-07' }, { partial: true })
  const planned = { status: 'PREPARING', stocking_date, expected_harvest_date: '2026-12-08T00:00:00+07:00' }
  assert.deepEqual(validateBatchDates(planned, '2026-12-06'), { start: '2026-12-07', end: '2026-12-08' })
  assert.throws(() => validateBatchDates(planned, '2026-12-09'), /từ hôm nay/)
  assert.doesNotThrow(() => validateBatchDates(planned, '2026-12-09', planned))
  assert.throws(() => validateBatchDates(planned, '2026-12-09', { stocking_date: '2026-12-08' }), /từ hôm nay/)
  for (const status of ['GROWING', 'READY_FOR_HARVEST']) {
    assert.throws(() => validateBatchDates({ ...planned, status }, '2026-12-06'), { status: 400, message: /sau hôm nay/ })
    assert.doesNotThrow(() => validateBatchDates({ ...planned, status }, '2026-12-07'))
  }
  assert.throws(() => validateBatchDates({ ...planned, expected_harvest_date: '2026-12-07T23:59:59+07:00' }, '2026-12-06'), /phải sau ngày thả/)
  assert.throws(() => normalizeBatchInput({ stockingDate: '2026-02-30T08:30:00+07:00' }, { partial: true }), { status: 400 })
})

test('a planned interval cannot include another batch’s actual closing day', async () => {
  const peer = { status: 'HARVESTED', stocking_date: '2026-06-01', actual_harvest_date: '2026-07-01T17:00:00Z' }
  const tx = { query: async () => ({ rows: [peer] }) }
  await assert.rejects(assertPondPeriod(tx, 'pond', null, null, { start: '2026-07-02', end: '2026-07-04' }),
    { status: 409, message: /dự kiến chồng lấn/ })
  await assert.doesNotReject(assertPondPeriod(tx, 'pond', null, null, { start: '2026-07-03', end: '2026-07-04' }))
})
