function fail(message, status, code) {
  throw Object.assign(new Error(message), { status, ...(code ? { code } : {}) })
}

function invalid(message) { fail(message, 400) }
function unavailable(message) { fail(message, 404) }

function id(value, label = 'Mã định danh') {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    invalid(`${label} không hợp lệ`)
  }
  return value.toLowerCase()
}

function text(value, label, max, { optional = false } = {}) {
  if (optional && (value == null || (typeof value === 'string' && !value.trim()))) return null
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || value.includes('\0')) {
    invalid(`${label} phải có từ 1 đến ${max} ký tự`)
  }
  return value.trim()
}

function email(value) {
  const normalized = text(value, 'Email', 255).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) invalid('Email không hợp lệ')
  return normalized
}

const pondActions = ['READ', 'BATCH_CREATE', 'BATCH_EDIT', 'LOG_CREATE', 'LOG_EDIT', 'LOG_CONFIRM',
  'HARVEST_CREATE', 'HARVEST_EDIT', 'HARVEST_CONFIRM', 'TRANSPORT_CREATE']

function grants(input) {
  if (!Array.isArray(input) || input.length > 200) invalid('Danh sách quyền ao không hợp lệ')
  const seen = new Set()
  return input.map(item => {
    const pondId = id(item?.pondId, 'Mã ao')
    const actions = item?.actions
    if (seen.has(pondId) || !Array.isArray(actions) || actions.length > pondActions.length
      || !actions.includes('READ') || actions.some(action => !pondActions.includes(action))
      || new Set(actions).size !== actions.length) invalid('Quyền ao phải hợp lệ và có quyền xem')
    seen.add(pondId)
    return { pondId, actions: pondActions.filter(action => actions.includes(action)) }
  })
}

function profile(input) {
  return {
    name: text(input?.name, 'Tên đơn vị', 255),
    address: text(input?.address, 'Địa chỉ', 1000, { optional: true }),
    representative: text(input?.representative, 'Người đại diện', 255, { optional: true }),
    phone: text(input?.phone, 'Số điện thoại', 20, { optional: true }),
    email: typeof input?.email === 'string' && input.email.trim() ? email(input.email)
      : text(input?.email, 'Email', 255, { optional: true }),
    taxCode: text(input?.taxCode, 'Mã số thuế', 50, { optional: true }),
  }
}

module.exports = { fail, invalid, unavailable, id, text, email, grants, profile, pondActions }
