const blockchainService = require('../blockchain/blockchain.service')
const outbox = require('../blockchain/blockchain.outbox')
const batchesRepository = require('./batches.repository')
const { requirePondAction } = require('../ponds/pond-access')
const pondsRepository = require('../ponds/ponds.repository')
const { normalizeBatchInput, normalizeCancellation } = require('./batches.validation')
const { generateBusinessCode } = require('../../shared/utils/business-code')
const { batchVersionSource } = require('../blockchain/integrity-payloads')
const { presentIntegrity, verifySources } = require('../blockchain/integrity.service')
const { harvestVersionSources } = require('../blockchain/supply-integrity.service')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function httpError(message, status) { const error = new Error(message); error.status = status; return error }
function validId(id, label) { if (!UUID.test(String(id))) throw httpError(`${label} không hợp lệ`, 400) }
async function requireOwnedPond(profile, farmId, pondId, action) {
  validId(farmId, 'Mã cơ sở'); validId(pondId, 'Mã ao')
  await requirePondAction(profile, pondId, action, { farmId })
  const pond = await pondsRepository.findByIdAndFarm(pondId, farmId)
  if (!pond) throw httpError('Không tìm thấy ao nuôi', 404)
  return pond
}
function mapWriteError(error) {
  if (error.constraint === 'batches_one_open_per_pond') throw httpError('Ao đang có vụ nuôi hoạt động. Vui lòng tải lại danh sách vụ nuôi', 409)
  if (error.constraint === 'batches_occupancy_days_excl') throw httpError('Thời gian nuôi thực tế chồng lấn với vụ khác trong ao', 409)
  if (error.constraint === 'batches_occupancy_state_check') throw httpError('Mốc thời gian nuôi thực tế không hợp lệ', 400)
  if (error.code === '55P03') throw httpError('Ao đang được cập nhật. Vui lòng tải lại và thử lại', 409)
  if (error.code === '23505') throw httpError('Mã vụ nuôi đã tồn tại', 409)
  if (error.code === '23503') throw httpError('Không thể xóa vụ nuôi đang có dữ liệu liên quan', 409)
  if (error.code === 'P0002') throw httpError('Không tìm thấy vụ nuôi hoặc ao nuôi', 404)
  if (error.code === '22023') throw httpError('Dữ liệu vụ nuôi không hợp lệ', 400)
  throw error
}

function createNotFound(message = 'Không tìm thấy lô hàng') {
  const error = new Error(message)
  error.status = 404
  return error
}

function pagination(input = {}) {
  const page = Number(input.page ?? 1)
  const pageSize = Number(input.pageSize ?? 12)
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw httpError('Phân trang không hợp lệ (tối đa 100 mục mỗi trang)', 400)
  }
  if (input.search !== undefined && (typeof input.search !== 'string' || input.search.length > 100)) throw httpError('Từ khóa tìm kiếm tối đa 100 ký tự', 400)
  const status = input.status ?? ''
  if (status && !batchesRepository.BATCH_STATUSES.includes(status)) throw httpError('Trạng thái vụ nuôi không hợp lệ', 400)
  const { organizationId = '', farmId = '' } = input
  for (const [id, label] of [[organizationId, 'Mã đơn vị nuôi trồng'], [farmId, 'Mã cơ sở nuôi']]) {
    if (id !== '' && (typeof id !== 'string' || !UUID.test(id))) throw httpError(`${label} không hợp lệ`, 400)
  }
  return { page, pageSize, search: (input.search ?? '').trim(), status, organizationId, farmId }
}
async function list(profile, input) {
  const options = pagination(input)
  const result = await batchesRepository.findPage(profile, options)
  const items = result.items.map(batch => ({ ...batch, pond: batch.pond ? {
    id: batch.pond.id, pond_code: batch.pond.pond_code, pond_name: batch.pond.pond_name,
    status: batch.pond.status, farm_id: batch.pond.farm_id, farm_name: batch.pond.farm?.farm_name ?? null,
  } : null }))
  return { count: result.count, items, summary: result.summary, page: options.page, pageSize: options.pageSize, totalPages: Math.ceil(result.count / options.pageSize) }
}
async function detail(profile, id) {
  if (!UUID.test(String(id))) throw createNotFound()
  const batch = await batchesRepository.findById(id)
  if (!batch) {
    throw createNotFound()
  }

  await requirePondAction(profile, batch.pond_id, 'READ', { notFound: 'Không tìm thấy lô hàng' })
  const [blockchain, farmingLogs, harvests, transports, distributions] = await Promise.all([
    blockchainService.getRecordsByBatch(id),
    batchesRepository.countFarmingLogs(id),
    batchesRepository.findHarvests(id),
    batchesRepository.findTransports(id),
    batchesRepository.findDistributions(id),
  ])

  return {
    batch: projectBatchDetail(batch, profile.id),
    summary: { farmingLogs },
    blockchain,
    harvests,
    transports,
    distributions,
  }
}

function projectBatchDetail(batch, actorId) {
  const pond = batch.pond
  const farm = pond?.farm
  if (!farm || farm.owner_id === actorId) return batch

  const { organization } = farm
  return {
    ...batch,
    pond: {
      id: pond.id, farm_id: pond.farm_id, pond_code: pond.pond_code, pond_name: pond.pond_name,
      area: pond.area, depth: pond.depth, water_type: pond.water_type, status: pond.status,
      farm: {
        id: farm.id,
        farm_name: farm.farm_name,
        organization: organization ? { id: organization.id, name: organization.name, type: organization.type } : null,
      },
    },
  }
}

async function listByPond(profile, farmId, pondId) { await requireOwnedPond(profile, farmId, pondId, 'READ'); const items = await batchesRepository.findAllByPond(pondId); return { count: items.length, items } }
async function createForPond(profile, farmId, pondId, input) {
  await requireOwnedPond(profile, farmId, pondId, 'BATCH_CREATE')
  let batch
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const normalized = normalizeBatchInput({ ...input, batchCode: generateBusinessCode('VU') })
      batch = await batchesRepository.create(pondId, normalized, profile.id)
      break
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'batches_batch_code_key' && attempt < 2) continue
      mapWriteError(error)
    }
  }

  // The batch version and its proof job are already committed together.
  try {
    const result = await outbox.deliver(`BATCH_CREATED:${batch.id}`)
    return { batch, blockchain: { status: result?.record.status ?? 'PENDING', transactionHash: result?.record.transaction_hash ?? null } }
  } catch (error) {
    // The batch already exists, and the chain may have accepted the transaction.
    // Do not return a creation error that would encourage a duplicate submission.
    console.error('Không thể lưu kết quả blockchain cho vụ nuôi:', error)
    return { batch, blockchain: { status: 'PENDING', transactionHash: null } }
  }
}
async function updateForPond(profile, farmId, pondId, id, input) {
  await requireOwnedPond(profile, farmId, pondId, 'BATCH_EDIT')
  validId(id, 'Mã vụ nuôi')
  const existing = await batchesRepository.findById(id)
  if (!existing || existing.pond_id !== pondId) throw httpError('Không tìm thấy vụ nuôi', 404)
  const reason = String(input?.correctionReason ?? '').trim()
  if (reason.length < 3 || reason.length > 1000) throw httpError('Lý do đính chính phải có từ 3 đến 1000 ký tự', 400)
  if (!Number.isInteger(input?.expectedVersion) || input.expectedVersion !== existing.current_version) {
    throw httpError('Vụ nuôi đã thay đổi hoặc thiếu phiên bản. Vui lòng tải lại danh sách trước khi đính chính', 409)
  }
  const { batchCode, ...requestedChanges } = input && typeof input === 'object' ? input : {}
  void batchCode
  const changes = normalizeBatchInput({
    ...requestedChanges, currentStatus: existing.status,
  }, { partial: true })
  const cancelledEndDate = normalizeCancellation(requestedChanges)
  let batch
  try {
    batch = await batchesRepository.correctByPond(id, pondId, changes, input.expectedVersion, reason, profile.id, cancelledEndDate)
  } catch (error) {
    if (['40001', 'PT409'].includes(error.code)) throw httpError('Vụ nuôi đã có phiên bản mới. Vui lòng tải lại danh sách', 409)
    if (error.code === 'P0002') throw httpError('Không tìm thấy vụ nuôi', 404)
    if (error.code === '22023') throw httpError('Thông tin thu hoạch được quản lý theo các lần thu. Không thể sửa sản lượng, mở lại vụ đã kết thúc hoặc đổi ngày thả sau ngày thu hoạch', 400)
    mapWriteError(error)
  }
  const eventId = `BATCH_CORRECTED:${id}:v${batch.current_version}`
  // The snapshot is already durable before sending a transaction. Preserve it
  // even if the chain is unavailable so a later reconciliation remains possible.
  try {
    const result = await outbox.deliver(eventId)
    return { batch, blockchain: { status: result?.record.status ?? 'PENDING', transactionHash: result?.record.transaction_hash ?? null } }
  } catch (error) {
    console.error('Không thể lưu kết quả blockchain cho đính chính vụ nuôi:', error)
    return { batch, blockchain: { status: 'PENDING', transactionHash: null } }
  }
}

async function historyForPond(profile, farmId, pondId, id, { verify = false } = {}) {
  await requireOwnedPond(profile, farmId, pondId, 'READ')
  validId(id, 'Mã vụ nuôi')
  const batch = await batchesRepository.findById(id)
  if (!batch || batch.pond_id !== pondId) throw httpError('Không tìm thấy vụ nuôi', 404)
  const [items, records] = await Promise.all([
    batchesRepository.findVersions(id), blockchainService.getRecordsByBatch(id),
  ])
  const harvestSources = verify ? await harvestVersionSources(id, items) : new Map()
  const checks = verify ? await verifySources(items.map(version => harvestSources.get(version.blockchain_event_id)
    ?? batchVersionSource(version, { batchId: id, farmId, pondId }))) : null
  return { items: items.map((version, index) => ({
    ...version, blockchain: records.find((record) => record.event_id === version.blockchain_event_id) ?? null,
    ...(checks ? { integrity: presentIntegrity(checks[index].result) } : {}),
  })) }
}

async function removeForPond(profile, farmId, pondId, id) {
  await requireOwnedPond(profile, farmId, pondId, 'MANAGE')
  validId(id, 'Mã vụ nuôi')
  try {
    await batchesRepository.removeByPond(id, pondId, profile.id)
  } catch (error) {
    mapWriteError(error)
  }
}

module.exports = { requireOwnedPond, historyForPond, createForPond, detail, list, listByPond, removeForPond, updateForPond }
