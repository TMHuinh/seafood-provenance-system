const farmsRepository = require('./farms.repository')
const { normalizeFarmInput } = require('./farms.validation')

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function createHttpError(message, status) {
  const error = new Error(message)
  error.status = status
  return error
}

function validateId(id, label = 'Mã cơ sở nuôi') {
  if (!UUID_PATTERN.test(String(id))) {
    throw createHttpError(`${label} không hợp lệ`, 400)
  }
}

async function create(profile, input) {
  const farm = normalizeFarmInput(input)
  const organizationId = Object.hasOwn(input ?? {}, 'organizationId') ? input.organizationId
    : profile.role === 'ADMIN' ? profile.organization_id : null
  if (profile.role === 'FARMER' && organizationId == null) {
    throw createHttpError('Chọn đơn vị nuôi trồng để tạo cơ sở', 400)
  }
  if (organizationId != null) validateId(organizationId, 'Mã đơn vị')
  if (!(await canCreate(profile, organizationId))) {
    throw createHttpError('Bạn không có quyền tạo cơ sở cho đơn vị này', 403)
  }
  try {
    return { ...await farmsRepository.create(profile.id, organizationId ?? null, farm), can_manage: true }
  } catch (error) {
    if (error.code === '42501') throw createHttpError('Bạn không có quyền tạo cơ sở cho đơn vị này', 403)
    throw error
  }
}

function canCreate(profile, organizationId) {
  if (organizationId) return farmsRepository.canCreateIn(profile, organizationId)
  return profile.role === 'ADMIN'
}

async function list(profile, { organizationId } = {}) {
  if (organizationId !== undefined) validateId(organizationId, 'Mã đơn vị')
  const creationOrg = organizationId ?? (profile.role === 'ADMIN' ? profile.organization_id : null)
  const [items, can_create] = await Promise.all([
    farmsRepository.visible(profile, undefined, organizationId), canCreate(profile, creationOrg),
  ])
  return { count: items.length, items, can_create }
}

async function detail(profile, id) {
  validateId(id)
  const farm = await farmsRepository.visible(profile, id)
  if (!farm) throw createHttpError('Không tìm thấy cơ sở nuôi', 404)
  return farm
}

async function update(profile, id, input) {
  validateId(id)
  const changes = normalizeFarmInput(input, { partial: true })
  const farm = await mutate(profile, id, 'UPDATE', changes)
  return { ...farm, can_manage: true }
}

async function remove(profile, id) {
  validateId(id)
  await mutate(profile, id, 'DELETE')
}

async function mutate(profile, id, operation, changes) {
  try {
    return await farmsRepository.mutate(profile.id, id, operation, changes)
  } catch (error) {
    if (error.code === 'P0002') throw createHttpError('Không tìm thấy cơ sở nuôi', 404)
    if (error.code === '23503') {
      throw createHttpError('Không thể xóa cơ sở đang có ao nuôi hoặc lịch sử phân công', 409)
    }
    throw error
  }
}

module.exports = { create, detail, list, remove, update }
