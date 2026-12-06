const blockchain = require('../blockchain/blockchain.service')
const outbox = require('../blockchain/blockchain.outbox')
const { createHarvestRepository } = require('./harvests.repository')
const { requirePondAction } = require('../ponds/pond-access')
const repository = createHarvestRepository(require('../../config/postgres'))

function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function scope(profile, farmId, pondId, batchId) {
  for (const [value, label] of [[farmId, 'Mã cơ sở'], [pondId, 'Mã ao'], [batchId, 'Mã vụ nuôi']]) {
    if (!uuid.test(value)) fail(`${label} không hợp lệ`)
  }
  return { actor: profile.id, farmId, pondId, batchId }
}

async function list(profile, farmId, pondId, id) {
  const result = await repository.list(scope(profile, farmId, pondId, id))
  if (!result) fail('Không tìm thấy dữ liệu thu hoạch', 404)
  const records = await blockchain.getRecordsByBatch(id)
  const byEventId = new Map(records.map(record => [record.event_id, record]))
  return {
    ...result,
    items: result.items.map(lot => ({
      ...lot,
      blockchain: byEventId.get(lot.blockchain_event_id) ?? null,
    })),
  }
}

function normalizeHarvest(input) {
  const date = String(input?.harvestDate ?? '')
  const parsed = new Date(`${date}T00:00:00+07:00`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) ||
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed) !== date) fail('Ngày thu hoạch không hợp lệ')
  if (typeof input.quantity !== 'number' || !Number.isFinite(input.quantity) || input.quantity <= 0 ||
    input.quantity > 999999999999.99 || Math.abs(input.quantity * 100 - Math.round(input.quantity * 100)) > 0.001) fail('Khối lượng phải lớn hơn 0 và có tối đa 2 chữ số thập phân')
  if (typeof input.isFinal !== 'boolean') fail('Vui lòng chọn loại thu hoạch')
  const note = String(input.note ?? '').trim()
  if (note.length > 5000) fail('Ghi chú không được vượt quá 5000 ký tự')
  return { date, quantity: input.quantity, final: input.isFinal, note: note || null }
}

function requestId(input) {
  if (!uuid.test(String(input?.requestId))) fail('Mã yêu cầu không hợp lệ')
  return input.requestId
}

function draftVersion(id, input) {
  if (!uuid.test(String(id))) fail('Mã bản nháp không hợp lệ')
  if (!Number.isInteger(input?.expectedVersion) || input.expectedVersion < 1 || input.expectedVersion > 2147483647) {
    fail('Phiên bản bản nháp không hợp lệ')
  }
  return input.expectedVersion
}

async function write(operation) {
  try {
    return await operation()
  } catch (error) {
    if (error.code === 'P0002') fail('Không tìm thấy dữ liệu thu hoạch', 404)
    if (error.constraint === 'batches_occupancy_days_excl') fail('Thời gian nuôi thực tế chồng lấn với vụ khác trong ao', 409)
    if (['40001', 'PT409', '55P03'].includes(error.code)) fail('Dữ liệu thu hoạch đã thay đổi hoặc vụ chưa thể thu hoạch. Vui lòng tải lại', 409)
    if (error.code === '23505') fail('Mã yêu cầu đã được dùng. Vui lòng tải lại các lô hàng', 409)
    if (error.code === '22023') fail('Ngày thu hoạch hoặc dữ liệu không hợp lệ', 400)
    throw error
  }
}

async function withBlockchain(id, data) {
  let proof = { status: 'PENDING', transactionHash: null, dataHash: blockchain.hashData(data.lot.provenance) }
  try {
    // The proof is queued with the harvest before attempting delivery.
    const result = data.replayed ? null : await outbox.deliver(data.lot.blockchain_event_id)
    const record = result?.record ?? (await blockchain.getRecordsByBatch(id)).find((item) => item.event_id === data.lot.blockchain_event_id)
    if (record) proof = { status: record.status, transactionHash: record.transaction_hash, dataHash: record.data_hash }
  } catch (error) { console.error('Không thể lưu kết quả blockchain của thu hoạch:', error) }
  return { ...data, blockchain: proof }
}

async function create(profile, farmId, pondId, id, input) {
  const target = scope(profile, farmId, pondId, id)
  await requirePondAction(profile, pondId, 'HARVEST_CREATE', { farmId })
  const data = await write(() => repository.create(target, requestId(input), normalizeHarvest(input)))
  return withBlockchain(id, data)
}

async function createDraft(profile, farmId, pondId, id, input) {
  const target = scope(profile, farmId, pondId, id)
  await requirePondAction(profile, pondId, 'HARVEST_CREATE', { farmId })
  const draft = await write(() => repository.createDraft(target, requestId(input), normalizeHarvest(input)))
  return { ...draft, author_name: profile.full_name ?? null }
}

async function editDraft(profile, farmId, pondId, id, draftId, input) {
  const target = scope(profile, farmId, pondId, id)
  await requirePondAction(profile, pondId, 'HARVEST_EDIT', { farmId })
  return write(() => repository.editDraft(target, draftId, draftVersion(draftId, input), normalizeHarvest(input)))
}

async function confirmDraft(profile, farmId, pondId, id, draftId, input) {
  const target = scope(profile, farmId, pondId, id)
  await requirePondAction(profile, pondId, 'HARVEST_CONFIRM', { farmId })
  const data = await write(() => repository.confirmDraft(target, draftId, draftVersion(draftId, input)))
  return withBlockchain(id, data)
}

module.exports = { list, create, createDraft, editDraft, confirmDraft }
