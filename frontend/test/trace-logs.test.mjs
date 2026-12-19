import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarizeLogs } from '../src/pages/trace/trace-logs.ts'
import { traceSourceTarget } from '../src/pages/trace/trace-sources.ts'

test('header and aggregate citations resolve only with matching evidence', () => {
  const trace = { sourceKey: 'origin-v1', snapshotKey: 'current-v1', historySnapshotKey: 'history-v2' }
  const origin = { section: 'origin', sourceKeys: ['origin-v1'] }
  assert.deepEqual(traceSourceTarget(trace, origin), { id: 'origin' })
  assert.equal(traceSourceTarget({ ...trace, sourceKey: 'origin-v2' }, origin), undefined)
  const summary = { section: 'verification', sectionSummary: true, dossierKey: 'history-v2' }
  assert.deepEqual(traceSourceTarget(trace, summary), { id: 'integrity-overview' })
  assert.equal(traceSourceTarget(trace, { ...summary, dossierKey: 'history-v1' }), undefined)
})
import { finishVerification, refreshVerification } from '../src/pages/trace/trace-verification.ts'
import { traceIntegritySummary } from '../src/pages/trace/trace-integrity-summary.ts'
import { integrityCounts, integrityState } from '../src/components/integrity-status.ts'

test('public integrity totals count distinct scopes and keep a historical mismatch visible', () => {
  const check = verificationStatus => ({ verificationStatus })
  const { groups, statuses } = traceIntegritySummary({
    originIntegrity: check('MATCH'),
    harvestIntegrity: check('MATCH'),
    proof: { status: 'MATCH' },
    batchIntegrity: check('VERIFYING'),
    harvestCurrentIntegrity: check('MATCH'),
    logs: [{
      integrity: check('MATCH'), currentIntegrity: check('MATCH'),
      history: { versions: [
        { status: 'ACTIVE', integrity: check('MATCH') },
        { status: 'SUPERSEDED', integrity: check('MISMATCH') },
      ] },
    }],
    transports: [{
      chainIntegrity: check('MATCH'), receiptIntegrity: check('UNAVAILABLE'),
      receiptConfirmationIntegrity: check('MATCH'), events: [{ integrity: check('MATCH') }],
    }],
    packaging: [{ integrity: check('PENDING') }],
  })
  assert.equal(statuses.length, 10)
  assert.deepEqual(integrityCounts(statuses), {
    MATCH: 6, VERIFYING: 1, MISMATCH: 1, PENDING: 1, UNAVAILABLE: 1, UNCHECKED: 0,
  })
  assert.deepEqual(groups.map(({ statuses }) => integrityState(statuses)), [
    'VERIFYING', 'MISMATCH', 'UNAVAILABLE', 'MATCH', 'PENDING',
  ])
  assert.equal(groups[2].target, 'harvest')
})

test('polling stops on a final result and respects the retry budget', async () => {
  const pending = { status: 'ACTIVE', trace: { verificationPending: true } }
  const settled = { status: 'ACTIVE', trace: { proof: { status: 'MATCH' } } }
  const responses = [pending, settled]
  const accepted = []
  await refreshVerification(async () => responses.shift(), response => accepted.push(response), new AbortController().signal, [0, 0, 0])
  assert.deepEqual(accepted, [pending, settled])

  let calls = 0
  await refreshVerification(async () => { calls++; throw new Error('offline') },
    assert.fail, new AbortController().signal, [0, 0, 0])
  assert.equal(calls, 3)
  await refreshVerification(assert.fail, assert.fail, new AbortController().signal, [0], () => false)
  const unavailable = finishVerification({ verificationPending: true, proof: { status: 'VERIFYING' },
    logs: [{ verificationStatus: 'MISMATCH', currentIntegrity: {
      verificationStatus: 'VERIFYING', reason: 'VERIFICATION_IN_PROGRESS',
    } }] })
  assert.equal(unavailable.verificationPending, undefined)
  assert.equal(unavailable.proof.status, 'UNAVAILABLE')
  assert.equal(unavailable.logs[0].verificationStatus, 'MISMATCH')
  assert.equal(unavailable.logs[0].currentIntegrity.verificationStatus, 'UNAVAILABLE')
})

test('switching QR discards a late polling response', async () => {
  const previous = new AbortController()
  const started = Promise.withResolvers()
  const oldResponse = Promise.withResolvers()
  const refresh = refreshVerification(() => {
    started.resolve()
    return oldResponse.promise
  }, assert.fail, previous.signal, [0, 0])
  await started.promise
  previous.abort()
  oldResponse.resolve({ status: 'ACTIVE', trace: { lotCode: 'OLD' } })
  await refresh
})

test('product summary includes mismatched logs and counts them separately', () => {
  const summary = summarizeLogs([
    { type: 'MEDICINE', date: '2026-11-01T00:00:00Z', details: { medicineName: 'Vitamin C' }, verificationStatus: 'MATCH' },
    { type: 'MEDICINE', date: '2026-11-02T00:00:00Z', details: { medicineName: 'Vitamin C', dose: '2000l' }, verificationStatus: 'MISMATCH' },
    { type: 'FEEDING', date: '2026-11-02T00:00:00Z', details: { feedType: 'Thức ăn A' }, verificationStatus: 'MATCH' },
  ])
  assert.equal(summary.medicine.recordCount, 2)
  assert.deepEqual(summary.medicine.products.map(({ name, count, mismatchCount }) => ({ name, count, mismatchCount })),
    [{ name: 'Vitamin C', count: 2, mismatchCount: 1 }])
  assert.equal(summary.feeding.products[0].mismatchCount, 0)
})

test('product summaries retain entered names, including case, spacing and Unicode form', () => {
  const names = ['Vitamin C', ' vitamin  c ', 'Trùn quế', 'Trùn quế'.normalize('NFD')]
  const summary = summarizeLogs(names.map(feedType => ({
    type: 'FEEDING', date: '2026-11-01T00:00:00Z', details: { feedType },
  })))
  assert.deepEqual(new Set(summary.feeding.products.map(product => product.name)), new Set(names))
  assert.ok(summary.feeding.products.every(product => product.count === 1))
})

test('trace references use stable keys when same-day journals move or disappear', () => {
  const date = '2026-12-03T02:00:00Z'
  const old = { type: 'MEDICINE', date, sourceKey: 'old', history: { versions: [{ number: 1, sourceKey: 'old-v1' }] } }
  const added = { type: 'MEDICINE', date, sourceKey: 'added', history: { versions: [{ number: 1, sourceKey: 'added-v1' }] } }
  const source = { section: 'journal', label: 'Thuốc và hóa chất · Phiên bản 1', text: '', sourceKeys: ['added-v1'] }
  assert.equal(traceSourceTarget({ logs: [old] }, source), undefined)
  for (const logs of [[old, added], [added, old]]) {
    assert.deepEqual(traceSourceTarget({ logs }, source), { id: 'source-added-v1', log: added })
    assert.equal(traceSourceTarget({ logs }, { ...source, sourceKeys: ['added'] }).id, 'source-added')
  }
  const corrected = { ...added, history: { versions: [{ number: 1, sourceKey: 'superseded-v1' }] } }
  assert.equal(traceSourceTarget({ logs: [old, corrected] }, source), undefined)
  assert.equal(traceSourceTarget({ logs: [added] }, { ...source, sourceKeys: undefined }), undefined)
  assert.equal(traceSourceTarget({ logs: [added] }, { section: 'journal', sectionSummary: true }), undefined)
  assert.equal(traceSourceTarget({ logs: [] }, { section: 'journal', sectionSummary: true, sourceKeys: [] }), undefined)
})

test('summary links require all cited keys and ignore unrelated summary changes', () => {
  const label = 'Tổng hợp cho ăn'
  const source = { section: 'journal', sectionSummary: true, label, sourceKeys: ['feed-total', 'scope'] }
  const trace = { summaryKeys: { [label]: { total: 'feed-total', scope: 'scope', count: 'new-count' },
    'Tổng hợp hao hụt': { total: 'new-mortality' } } }
  assert.deepEqual(traceSourceTarget(trace, source), { id: 'care' })
  assert.equal(traceSourceTarget(trace, { ...source, sourceKeys: undefined }), undefined)
  assert.equal(traceSourceTarget({ summaryKeys: { [label]: { total: 'corrected', scope: 'scope' } } }, source), undefined)
  assert.equal(traceSourceTarget({ summaryKeys: { [label]: { total: 'feed-total' } } }, source), undefined)
  assert.equal(traceSourceTarget({ summaryKeys: { unrelated: { total: 'feed-total', scope: 'scope' } } }, source), undefined)
})

test('trace references require every grouped source key and distinguish equal trip labels', () => {
  const trip = { code: 'VC-A', sourceKey: 'trip-a', events: [{ sourceKey: 'event-a' }, { sourceKey: 'event-b' }] }
  const unrelated = { code: 'VC-A', sourceKey: 'other-trip', events: [{ sourceKey: 'event-c' }] }
  const trace = {
    transports: [unrelated, trip],
    packaging: [{ transportCode: 'VC-A', sourceKey: 'other-pack' }, { transportCode: 'VC-A', sourceKey: 'pack-a' }],
  }
  const journey = { section: 'journey', label: 'Chuyến VC-A', sourceKeys: ['event-b', 'trip-a'] }
  assert.equal(traceSourceTarget(trace, journey).id, 'source-event-b')
  assert.equal(traceSourceTarget({ transports: [{ ...trip, events: [] }, unrelated] }, journey), undefined)
  assert.equal(traceSourceTarget(trace, { ...journey, sourceKeys: ['event-c', 'trip-a'] }), undefined)
  assert.equal(traceSourceTarget(trace, { section: 'packaging-title', sourceKeys: ['pack-a'] }).id, 'source-pack-a')
  assert.equal(traceSourceTarget(trace, { section: 'packaging-title', sourceKeys: ['stale-pack'] }), undefined)
})
