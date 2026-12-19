const { test } = require('node:test')
const assert = require('node:assert/strict')
const { publicStatus, publicationExpiry, nextPublication } = require('../src/modules/trace/qr-publication')
const { createTraceService } = require('../src/modules/trace/trace.service')

const now = new Date('2026-12-02T09:00:00Z')
const code = '00000000-0000-4000-8000-000000000123'
const qr = { status: 'ACTIVE', public_expires_at: '2026-12-05T09:00:00Z', public_closed_at: null, publication_version: 0 }

test('publication dates use the issue, current expiry or renewal clock as appropriate', () => {
  assert.equal(publicationExpiry({ mode: 'UNLIMITED' }, now), null)
  for (const days of [7, 15, 30]) {
    const policy = { mode: String(days) }
    assert.equal(Date.parse(publicationExpiry(policy, now)) - Number(now), days * 86400000)
    assert.equal(Date.parse(nextPublication('EXTEND', qr, { version: 0, policy }, now).expiresAt)
      - Date.parse(qr.public_expires_at), days * 86400000)
  }
  assert.equal(publicationExpiry({ mode: 'CUSTOM', vietnamTime: '2026-12-03T00:00' }, now), '2026-12-02T17:00:00.000Z')
  assert.throws(() => publicationExpiry({ mode: 'CUSTOM', vietnamTime: '2027-02-29T00:00' }, now), { status: 400 })
  const expired = { ...qr, public_expires_at: now.toISOString() }
  assert.equal(publicStatus(expired, Number(now) - 1), 'ACTIVE')
  assert.equal(publicStatus(expired, now), 'EXPIRED')
  assert.equal(publicStatus(expired, Number(now) + 1), 'EXPIRED')
  assert.equal(nextPublication('EXTEND', expired, { version: 0, policy: { mode: '7' } }, now).expiresAt, '2026-12-09T09:00:00.000Z')
})

test('manual closure stays closed during extension and reopening preserves the valid expiry', () => {
  const closed = { ...qr, public_closed_at: nextPublication('CLOSE', qr, { version: 0 }, now).closedAt }
  assert.equal(publicStatus(closed, now), 'CLOSED')
  assert.equal(nextPublication('EXTEND', closed, { version: 0, policy: { mode: '7' } }, now).closedAt, closed.public_closed_at)
  assert.deepEqual(nextPublication('REOPEN', closed, { version: 0 }, now), { expiresAt: qr.public_expires_at, closedAt: null })
  assert.throws(() => nextPublication('REOPEN', closed, { version: 1 }, now), { status: 409 })
})

test('closed and exactly expired QR stop before loading the dossier or image URLs', async () => {
  for (const fields of [{ public_closed_at: now.toISOString() }, { public_expires_at: now.toISOString() }]) {
    const service = createTraceService({
      findQr: async () => ({ ...qr, ...fields }),
      findLot: () => assert.fail('Unexpected dossier read'),
    }, {}, { now: () => now })
    const expected = { status: 'public_closed_at' in fields ? 'CLOSED' : 'EXPIRED',
      publicationVersion: 0, expiresAt: fields.public_expires_at ?? qr.public_expires_at }
    assert.deepEqual(await service.publicTrace(code), expected)
    assert.deepEqual(await service.publicTraceStatus(code, { metadata: true }), expected)
  }
})
