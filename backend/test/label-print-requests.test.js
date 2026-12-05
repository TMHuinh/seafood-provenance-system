const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { test } = require('node:test')

Object.assign(process.env, {
  NODE_ENV: 'production', FRONTEND_URL: 'https://web.example.test',
  SUPABASE_URL: 'https://supabase.example.test', SUPABASE_SECRET_KEY: 'test-secret', SUPABASE_ANON_KEY: 'test-anon',
})

const { db } = require('../src/modules/distributor/distributor.repository')
const { printHistory, printRequest } = require('../src/modules/distributor/labels.service')
const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const code = uuid(1)
const versionId = uuid(2)
const org = uuid(3)
const profile = { id: uuid(4), organization_id: org, role: 'DISTRIBUTOR', status: true }
const otherOrg = uuid(5)
const source = {
  traceCode: code, publicUrl: `https://web.example.test/trace/${code}`,
  lotCode: 'LOT-1', transportCode: 'TRIP-1', species: 'SHRIMP', origin: 'Cơ sở A',
  distributor: 'Nhà phân phối', harvestDate: '2026-12-01', packagedDate: '2026-12-02',
  totalKg: 11.5, specification: '2 kg',
}
const config = { template: 'classic', width: 80, height: 100, netKg: 2, commercialName: '  Tôm thẻ  ' }
const sourceHash = createHash('sha256').update(JSON.stringify(source, Object.keys(source).sort())).digest('hex')
const draft = { versionId: null, code, configuration: config, sourceHash, group: 'STANDARD', copies: 5 }
const saved = { versionId, group: 'STANDARD', copies: 2 }

function fixture(t) {
  const qr = { status: 'ACTIVE', public_closed_at: null, public_expires_at: null }
  const lot = {
    trace_code: code, lot_code: source.lotCode, transport_code: source.transportCode,
    provenance: { batch: { species: source.species }, farm: { name: source.origin }, harvest: { harvest_date: source.harvestDate } },
    snapshot: { distributorName: source.distributor, packagedDate: source.packagedDate, quantity: source.totalKg, specification: source.specification },
  }
  const version = {
    id: versionId, trace_code: code, configuration: { ...config, width: 60, height: 80 },
    snapshot: { source: { ...source, publicUrl: 'http://localhost:5173/trace/old' },
      templateVersion: 1, groups: [{ name: 'STANDARD', netKg: 2, suggested: 5 }] },
  }
  const requests = new Map()
  const byId = id => [...requests.values()].find(row => row.id === id)
  t.mock.method(db, 'withTransaction', async work => work(db))
  t.mock.method(db, 'query', async (sql, args) => {
    assert.doesNotMatch(sql, /INSERT INTO public\.product_label_versions/)
    let rows
    if (sql.includes('SELECT o.id')) rows = [{ id: args[1] }]
    else if (sql.includes('SELECT v.id,v.configuration')) {
      assert.match(sql, /q\.issuer_organization_id = \$2 AND t\.recipient_organization_id = \$2/)
      rows = args[1] === org && args[0].includes(versionId) ? [{ ...version, ...qr }] : []
    } else if (sql.includes('SELECT q.trace_code,l.lot_code')) {
      assert.match(sql, /FOR SHARE OF t, q/)
      rows = args[1] === org && args[0].includes(code) ? [{ ...lot, ...qr }] : []
    } else if (sql.includes('jsonb_to_recordset')) {
      rows = JSON.parse(args[1]).flatMap(ref => {
        const request = byId(ref.requestId)
        const row = request?.items[ref.position]
        return request?.org === args[0] && row?.draft ? [{ ...ref, ...row }] : []
      })
    } else if (sql.includes('INSERT INTO public.product_label_print_requests')) {
      const [org, requestId, operation, , pdf_mode] = args
      const key = org + '/' + requestId
      if (requests.has(key)) return { rows: [] }
      const row = { id: uuid(100 + requests.size), org, operation, pdf_mode }
      requests.set(key, row)
      rows = [row]
    } else if (sql.includes('INSERT INTO public.product_label_print_items')) {
      byId(args[0]).items = JSON.parse(args[1])
      rows = []
    } else if (sql.includes('WHERE r.organization_id = $1 AND r.request_id = $2')) {
      rows = [requests.get(args[0] + '/' + args[1])]
    } else if (sql.includes('LIMIT 16 OFFSET')) {
      assert.match(sql, /LEFT JOIN public\.product_label_versions/)
      rows = [...requests.values()].reverse().filter(row => row.org === args[0]).map(row => ({
        id: row.id, operation: row.operation, pdfMode: row.pdf_mode,
        items: row.items.map((item, position) => ({
          ...item, position, code: item.code ?? code, version: item.versionId ? 1 : null,
        })),
      }))
    } else assert.fail(sql)
    return { rows }
  })
  return { requests, lot, qr }
}

test('records draft-only, saved-only and mixed output with canonical server designs and stable retries', async t => {
  const { requests } = fixture(t)
  const draftPdf = await printRequest(profile, { requestId: uuid(11), operation: 'PDF', items: [
    { ...draft, snapshot: { source: { publicUrl: 'https://untrusted.example' } } },
  ] })
  assert.equal(draftPdf.documents[0].template.configuration.commercialName, 'Tôm thẻ')
  assert.deepEqual(draftPdf.documents[0].template.snapshot.source, source)
  assert.deepEqual(draftPdf.documents[0].template.snapshot.groups, [
    { name: 'STANDARD', netKg: 2, suggested: 5 }, { name: 'REMAINDER', netKg: 1.5, suggested: 1 },
  ])

  const savedPrint = await printRequest(profile, { requestId: uuid(12), operation: 'PRINT', items: [saved] })
  assert.equal(savedPrint.documents[0].template.configuration.width, 60)
  assert.equal(savedPrint.documents[0].template.snapshot.source.publicUrl, source.publicUrl)
  const body = { requestId: uuid(13), operation: 'PDF', pdfMode: 'all-copies', items: [
    { ...draft, group: 'REMAINDER', copies: 1 }, saved, draft,
  ] }
  const mixed = await printRequest(profile, body)
  assert.deepEqual(mixed.documents.map(doc => [doc.template.configuration.width, doc.template.group.name, doc.copies]), [
    [80, 'REMAINDER', 1], [60, 'STANDARD', 2], [80, 'STANDARD', 5],
  ])
  assert.deepEqual(await printRequest(profile, body), mixed)
  assert.equal(requests.size, 3)
  await assert.rejects(printRequest(profile, { ...body, pdfMode: 'templates' }), { status: 409 })
})

test('restores historical drafts and legacy versions while rechecking scope and QR publication', async t => {
  const { lot, qr, requests } = fixture(t)
  const earlier = await printRequest(profile, { requestId: uuid(21), operation: 'PRINT', items: [draft, saved] })
  const { items: [history] } = await printHistory(org)
  assert.equal(history.id, earlier.id)
  assert.deepEqual(history.items.map(item => [item.versionId, item.version, item.position]), [
    [null, null, 0], [versionId, 1, 1],
  ])
  assert.equal(history.items[0].draft.snapshot.source.publicUrl, source.publicUrl)
  assert.equal(history.items[1].draft, null)
  const previous = { versionId: null, draftFrom: { requestId: history.id, position: 0 }, group: 'STANDARD', copies: 7 }
  lot.snapshot.quantity = 7
  const reprinted = await printRequest(profile, { requestId: uuid(22), operation: 'PRINT', items: [previous, saved] })
  assert.deepEqual(reprinted.documents[0].template, earlier.documents[0].template)
  assert.equal(reprinted.documents[0].copies, 7)
  assert.equal(reprinted.documents[1].template.configuration.width, 60)
  await assert.rejects(printRequest({ ...profile, organization_id: otherOrg }, {
    requestId: uuid(23), operation: 'PRINT', items: [previous],
  }), { status: 404 })
  qr.public_expires_at = '2000-01-01T00:00:00Z'
  await assert.rejects(printRequest(profile, { requestId: uuid(24), operation: 'PRINT', items: [previous, saved] }), { status: 409 })
  assert.equal(requests.size, 2)
})

test('rejects bad drafts, duplicate groups and revoked QR before writing print history', async t => {
  const { qr, requests } = fixture(t)
  const output = items => printRequest(profile, { requestId: uuid(31), operation: 'PDF', items })
  await assert.rejects(output([{ ...draft, code: uuid(99) }]), { status: 404 })
  await assert.rejects(output([{ ...draft, configuration: { ...config, width: 6 } }]), { status: 400 })
  await assert.rejects(output([{ ...draft, configuration: { ...config, netKg: 1 }, group: 'REMAINDER', copies: 5000 }, saved]), { status: 400 })
  await assert.rejects(output([{ ...draft, sourceHash: '0'.repeat(64) }]), { status: 409 })
  await assert.rejects(output([draft, { ...draft, copies: 1 }]), { status: 400 })
  qr.status = 'REVOKED'
  await assert.rejects(output([draft]), { status: 409 })
  assert.equal(requests.size, 0)
})
