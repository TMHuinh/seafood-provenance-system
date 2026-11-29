const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createReceivingService } = require('../src/modules/transports/receiving.service')

const input = {
  packagedDate: '2026-11-29',
  inspectionDate: '2026-11-29',
  quantity: 1.25,
  specification: 'Túi 250 g',
  inspectionUnit: 'Đơn vị kiểm định',
  inspectionResult: 'Đạt',
}

function fixture() {
  const trip = {
    id: 'trip', status: 'DELIVERED', recipient_organization_id: 'org', harvest_lot_id: 'lot',
    batch_id: 'batch', transport_code: 'TRIP-1', received_quantity: '1.50',
  }
  const state = {
    profile: { role: 'DISTRIBUTOR', status: true, organization_id: 'org' },
    org: { name: 'Đơn vị nhận', status: true },
    receipt: { occurred_at: '2026-11-29T02:00:00Z' },
    packaging: null,
    proof: null,
    tripQr: null,
    legacyQr: null,
    failProof: false,
    allowLegacy: true,
  }
  const calls = []
  let code = 1
  const tx = {
    async query(sql, values) {
      calls.push(sql.replace(/\s+/g, ' ').trim())
      let row
      if (sql.includes('FROM public.user_profiles')) row = state.profile
      else if (sql.includes('FROM public.organizations')) row = state.org
      else if (sql.includes('FROM public.transport_logs')) row = values[1] === trip.recipient_organization_id ? trip : null
      else if (sql.includes('FROM public.transport_events')) row = state.receipt
      else if (sql.includes('FROM public.lot_packaging')) row = state.packaging
      else if (sql.includes('INSERT INTO public.lot_packaging')) state.packaging = { snapshot: values[3] }
      else if (sql.includes('INSERT INTO public.blockchain_outbox')) {
        if (state.failProof) throw new Error('proof failure')
        state.proof = values
      } else if (sql.includes('INSERT INTO public.lot_trace_codes')) {
        state.tripQr = { trace_code: 'code-' + code++, status: 'ACTIVE', issuer_organization_id: 'org', issuance_transport_id: 'trip', issued_by: 'actor' }
        row = { qr: state.tripQr }
      } else if (sql.includes('UPDATE public.lot_trace_codes')) {
        const qr = state.legacyQr?.trace_code === values[0] ? state.legacyQr : state.tripQr
        Object.assign(qr, { status: 'REVOKED', revocation_reason: values[1] })
        row = { qr }
      } else if (sql.includes('FROM public.lot_trace_codes')) {
        const qr = sql.includes('issuance_transport_id IS NULL') ? state.legacyQr : state.tripQr
        if (qr && !sql.includes('trace_code <>')) row = { qr }
      } else if (sql.includes('FROM public.harvest_lots')) row = { pond_id: 'pond', farm_id: 'farm' }
      else throw new Error('Unexpected SQL: ' + sql)
      return { rows: row ? [row] : [] }
    },
  }
  const db = {
    query: tx.query,
    async withTransaction(run) {
      const before = structuredClone(state)
      try { return await run(tx) }
      catch (error) {
        Object.assign(state, before)
        throw error
      }
    },
  }
  const service = createReceivingService({
    db,
    now: () => new Date('2026-11-29T10:00:00Z'),
    lockAction(db, actor, pond, action, farm) {
      assert.deepEqual([db, actor, pond, action, farm], [tx, 'actor', 'pond', 'MANAGE', 'farm'])
      if (!state.allowLegacy) throw Object.assign(new Error('denied'), { code: 'P0002' })
    },
  })
  return { service, state, calls }
}

test('packaging and immutable proof share a transaction with the live distributor and receipt', async () => {
  const { service, state, calls } = fixture()
  state.failProof = true
  await assert.rejects(service.packaging('actor', 'trip', input), /proof failure/)
  assert.equal(state.packaging, null)
  state.failProof = false
  const saved = await service.packaging('actor', 'trip', input)
  assert.deepEqual(state.proof, ['QUALITY_INSPECTION_RECORDED:trip', 'batch', 'trip', saved])
  assert.equal(saved.distributorName, 'Đơn vị nhận')
  assert.equal(saved.confirmedAt, '2026-11-29T10:00:00.000Z')
  assert.deepEqual(await service.packaging('actor', 'trip', input), saved)
  await assert.rejects(service.packaging('actor', 'trip', { ...input, quantity: 1 }), { status: 409 })
  assert.match(calls[0], /FOR SHARE/)
  assert.match(calls[1], /FOR SHARE/)
  assert.match(calls[2], /FOR NO KEY UPDATE/)
  state.receipt = null
  await assert.rejects(service.packaging('actor', 'trip', input), { status: 409 })
})

test('trip codes require packaging, preserve retry, and reject stale revocation or reissue', async () => {
  const { service } = fixture()
  await assert.rejects(service.receivingQr('actor', 'trip', 'ISSUE'), { status: 412 })
  await service.packaging('actor', 'trip', input)
  const issued = await service.receivingQr('actor', 'trip', 'ISSUE')
  assert.equal(issued.qr.trace_code, 'code-1')
  assert.equal(Object.hasOwn(issued.qr, 'issued_by'), false)
  assert.equal((await service.receivingQr('actor', 'trip', 'ISSUE')).qr.trace_code, 'code-1')
  const revoked = await service.receivingQr('actor', 'trip', 'REVOKE', 'Thu hồi để in lại', 'code-1')
  assert.equal(revoked.canReissue, true)
  assert.equal((await service.receivingQr('actor', 'trip', 'REISSUE', null, 'code-1')).qr.trace_code, 'code-2')
  await assert.rejects(service.receivingQr('actor', 'trip', 'REVOKE', 'Mã đã thay đổi', 'code-1'), { status: 409 })
})

test('legacy codes require a live pond owner grant and reject foreign issuers', async () => {
  const { service, state } = fixture()
  state.legacyQr = { trace_code: 'old-code', status: 'ACTIVE', issuer_organization_id: null }
  state.allowLegacy = false
  await assert.rejects(service.revokeLegacy('actor', 'lot', 'Thu hồi'), { status: 403 })
  state.allowLegacy = true
  state.legacyQr.issuer_organization_id = 'other'
  await assert.rejects(service.revokeLegacy('actor', 'lot', 'Thu hồi'), { status: 403 })
  state.legacyQr.issuer_organization_id = null
  assert.deepEqual(await service.revokeLegacy('actor', 'lot', ' Thu hồi '), {
    trace_code: 'old-code', status: 'REVOKED', issuer_organization_id: null, revocation_reason: 'Thu hồi', issuer: null,
  })
})
