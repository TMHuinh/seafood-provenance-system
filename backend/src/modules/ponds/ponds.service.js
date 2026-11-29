const farmsRepository = require('../farms/farms.repository')
const pondsRepository = require('./ponds.repository')
const { normalizePondInput } = require('./ponds.validation')
const { generateBusinessCode } = require('../../shared/utils/business-code')

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function httpError(message, status) { const error = new Error(message); error.status = status; return error }
function validId(id, label) { if (!UUID.test(String(id))) throw httpError(`${label} không hợp lệ`, 400) }
async function requireFarm(profile, farmId) {
  validId(farmId, 'Mã cơ sở nuôi')
  const farm = await farmsRepository.visible(profile, farmId)
  if (!farm) throw httpError('Không tìm thấy cơ sở nuôi', 404)
  return farm
}
function mapDatabaseError(error, notFound = 'Không tìm thấy ao nuôi') {
  if (error.code === 'P0002') throw httpError(notFound, 404)
  if (error.code === '23505') throw httpError('Mã ao đã tồn tại trong cơ sở này', 409)
  if (error.code === '23503') throw httpError('Không thể xóa ao đang có vụ nuôi hoặc lịch sử phân công', 409)
  throw error
}

async function list(profile, farmId) { await requireFarm(profile, farmId); const items = await pondsRepository.visible(profile, farmId); return { count: items.length, items } }
async function detail(profile, farmId, pondId) {
  validId(farmId, 'Mã cơ sở')
  validId(pondId, 'Mã ao')
  const pond = await pondsRepository.visible(profile, farmId, pondId)
  if (!pond) throw httpError('Không tìm thấy ao nuôi', 404)
  return pond
}
async function create(profile, farmId, input) {
  validId(farmId, 'Mã cơ sở')
  let pond
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const normalized = normalizePondInput({ ...input, pondCode: generateBusinessCode('AO') })
      pond = await pondsRepository.mutate(profile.id, farmId, null, 'CREATE', normalized)
      break
    } catch (error) {
      if (error.code === '23505' && attempt < 2) continue
      mapDatabaseError(error, 'Không tìm thấy cơ sở nuôi')
    }
  }
  return withPermissions(profile, pond)
}
async function update(profile, farmId, id, input) {
  validId(farmId, 'Mã cơ sở'); validId(id, 'Mã ao nuôi')
  const { pondCode, ...changes } = input && typeof input === 'object' ? input : {}
  void pondCode
  try {
    const normalized = normalizePondInput(changes, { partial: true })
    const pond = await pondsRepository.mutate(profile.id, farmId, id, 'UPDATE', normalized)
    return withPermissions(profile, pond)
  } catch (error) { mapDatabaseError(error) }
}
async function withPermissions(profile, pond) {
  const visible = await pondsRepository.visible(profile, pond.farm_id, pond.id)
  return { ...pond, permissions: visible?.permissions ?? [] }
}
async function remove(profile, farmId, id) {
  validId(farmId, 'Mã cơ sở')
  validId(id, 'Mã ao nuôi')
  try {
    await pondsRepository.mutate(profile.id, farmId, id, 'DELETE')
  } catch (error) { mapDatabaseError(error) }
}

module.exports = { create, detail, list, remove, update }
