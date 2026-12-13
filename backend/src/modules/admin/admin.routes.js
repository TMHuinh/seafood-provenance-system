const express = require('express')
const db = require('../../config/postgres')
const { requireAuth, requireAdmin } = require('../auth/auth.middleware')
const { updateUser } = require('../auth/auth.service')
const { createLotsRepository } = require('../lots/lots.repository')
const { createLotsService } = require('../lots/lots.service')
const { dateBounds, fail, filters, UUID } = require('../lots/lots.validation')
const { dossier } = require('../trace/trace.routes')
const { publicStatus } = require('../trace/qr-publication')
const { getDataHashFromContract } = require('../blockchain/blockchain.service')
const { createAdminRepository, administratorReadScope } = require('./admin.repository')

const vnDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
const repo = createAdminRepository(db)
const adminLots = client => createLotsService(createLotsRepository(client, administratorReadScope), {
  dossier: lot => dossier(lot, undefined, undefined, { history: true }),
})
const lots = adminLots(db)
const sha256 = /^[a-f0-9]{64}$/i

function identifier(value) {
  if (typeof value !== 'string' || !UUID.test(value)) fail('Không tìm thấy hồ sơ', 404)
  return value
}

function required(value) {
  if (!value) fail('Không tìm thấy hồ sơ', 404)
  return value
}

function text(value, max = 100) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f]/.test(value)) fail('Bộ lọc không hợp lệ')
  return value.trim()
}

function pageFilters(query) {
  return {
    ...filters({ page: query.page, pageSize: query.pageSize }, { paginated: true }),
    search: text(query.search),
    role: text(query.role),
    status: text(query.status),
    type: text(query.type),
    unitId: query.unitId === undefined ? null : identifier(query.unitId),
    active: query.status === 'active' ? true : query.status === 'disabled' ? false : null,
  }
}

function qrState(qr) {
  return { code: qr.trace_code, status: publicStatus(qr, Date.now()), expiresAt: qr.public_expires_at }
}

async function verifyEvidence(event, read = getDataHashFromContract) {
  const checkedAt = new Date().toISOString()
  if (!sha256.test(event.data_hash ?? '') || !event.contract_address || !event.chain_id) return {
    status: event.status === 'PENDING' ? 'PENDING' : 'UNAVAILABLE', checkedAt, onChainHash: null,
  }
  try {
    const observed = await read(event.event_id, event.contract_address, event.chain_id)
    if (typeof observed !== 'string' || !sha256.test(observed)) {
      return { status: 'UNAVAILABLE', checkedAt, onChainHash: null }
    }
    return { status: observed.toLowerCase() === event.data_hash.toLowerCase() ? 'MATCH' : 'MISMATCH',
      checkedAt, onChainHash: observed }
  } catch {
    return { status: 'UNAVAILABLE', checkedAt, onChainHash: null }
  }
}

function createAdminRouter() {
  const router = express.Router()
  router.use(requireAuth, requireAdmin)
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

  function get(path, read) {
    router.get(path, async (req, res) => res.json({ success: true, ...await read(req) }))
  }

  get('/overview', async ({ query }) => {
    const today = vnDay.format(new Date())
    const period = filters({ from: query.from ?? today.slice(0, 7) + '-01', to: query.to ?? today })
    if (!period.from || !period.to) fail('Chọn đầy đủ khoảng thời gian')
    return { period, metrics: await repo.overview(dateBounds(period)) }
  })
  get('/users', ({ query }) => repo.users(pageFilters(query)))
  get('/users/:id/history', ({ params, query }) => repo.accountHistory(identifier(params.id), pageFilters(query)))
  router.patch('/users/:id/status', async (req, res) => {
    const { status, reason } = req.body ?? {}
    if (typeof status !== 'boolean') fail('Trạng thái tài khoản không hợp lệ')
    const explanation = text(reason, 500)
    if (explanation.length < 3) fail('Nhập lý do từ 3 đến 500 ký tự')
    const result = await updateUser(identifier(req.params.id), { status }, req.auth.profile.id, explanation)
    res.json({ success: true, user: { id: result.id, status: result.status } })
  })
  get('/units', ({ query }) => repo.units(pageFilters(query)))
  get('/units/:id', async ({ params }) => ({ item: required(await repo.unit(identifier(params.id))) }))
  get('/farming', ({ query }) => repo.farms(pageFilters(query)))
  get('/farming/farms/:id', async ({ params, query }) => {
    const farmId = identifier(params.id)
    const item = required(await repo.farm(farmId))
    return { item, ...await repo.ponds({ ...pageFilters(query), farmId }) }
  })
  get('/farming/ponds/:id', async ({ params, query }) => {
    const pondId = identifier(params.id)
    const item = required(await repo.pond(pondId))
    return { item, ...await repo.batches({ ...pageFilters(query), pondId }) }
  })
  get('/farming/batches/:id', async ({ params, query }) => {
    const id = identifier(params.id)
    const item = required(await repo.batch(id))
    const readers = new Map([['journal', 'batchJournal'], ['harvests', 'batchHarvests'], ['history', 'batchHistory']])
    const reader = readers.get(query.section ?? 'journal')
    if (!reader) fail('Mục hồ sơ không hợp lệ')
    return { item, ...await repo[reader](id, pageFilters(query)) }
  })

  async function report(profile, id, selectedQr) {
    const result = await lots.report(profile, id)
    const [state] = await repo.lotStates([id])
    return { ...result, lotId: id, selectedQr: selectedQr ? qrState(selectedQr) : null,
      codes: (state?.codes ?? []).map(qrState) }
  }
  get('/lots', async ({ auth, query }) => {
    const result = await lots.list(auth.profile, query)
    const states = result.items.length ? await repo.lotStates(result.items.map(lot => lot.id)) : []
    const byId = new Map(states.map(state => [state.id, state]))
    return { ...result, items: result.items.map(lot => {
      const state = byId.get(lot.id)
      return { ...lot, trips: state?.trips ?? [], codes: (state?.codes ?? []).map(qrState) }
    }) }
  })
  get('/lots/options', ({ auth, query }) => lots.options(auth.profile, query))
  get('/lots/:id', ({ auth, params }) => report(auth.profile, identifier(params.id)))
  get('/trace', async ({ auth, query }) => {
    const code = text(query.code, 120)
    if (!/^[A-Za-z0-9_-]+$/.test(code)) fail('Nhập mã lô hoặc mã QR hợp lệ')
    const qr = UUID.test(code) ? await repo.qr(code) : null
    if (qr) return report(auth.profile, qr.lot_id, qr)
    const lot = required(await repo.lotByCode(code))
    return report(auth.profile, lot.id)
  })
  get('/blockchain', ({ query }) => repo.evidence(pageFilters(query)))
  get('/blockchain/:eventId/verification', async ({ params }) => {
    const event = required(await repo.evidenceEvent(text(params.eventId, 255)))
    return { verification: await verifyEvidence(event) }
  })
  get('/reports', ({ auth, query }) => {
    const reportFilters = filters(query)
    return db.withTransaction(async client => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const report = await adminLots(client).production(auth.profile, query)
      const unitActivity = await createAdminRepository(client).unitActivity(reportFilters, dateBounds(reportFilters))
      return { ...report, unitActivity }
    })
  })
  return router
}

module.exports = { createAdminRouter, verifyEvidence }
