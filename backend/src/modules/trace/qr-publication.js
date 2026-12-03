const DAY = 86400000
const choices = new Set(['UNLIMITED', '7', '15', '30', 'CUSTOM'])
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }

function publicStatus(qr, now) {
  if (qr.status !== 'ACTIVE') return 'REVOKED'
  if (qr.public_closed_at) return 'CLOSED'
  if (qr.public_expires_at && Date.parse(qr.public_expires_at) <= Number(now)) return 'EXPIRED'
  return 'ACTIVE'
}

function publicationExpiry(input, now, current = null) {
  if (!input || !choices.has(input.mode)) fail('Chọn thời hạn công khai hợp lệ')
  if (input.mode === 'UNLIMITED') return null
  const min = Math.max(Number(now), current ? Date.parse(current) : 0)
  if (input.mode !== 'CUSTOM') return new Date(min + Number(input.mode) * DAY).toISOString()
  const local = input.vietnamTime
  if (typeof local !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) fail('Nhập ngày và giờ Việt Nam')
  const time = Date.parse(local + ':00+07:00')
  if (!Number.isFinite(time) || new Date(time + 7 * 3600000).toISOString().slice(0, 16) !== local || time <= min) {
    fail('Thời hạn mới phải hợp lệ và sau mốc hiện tại')
  }
  return new Date(time).toISOString()
}

function nextPublication(action, qr, input, now) {
  if (qr.status !== 'ACTIVE') fail('Mã đã thu hồi', 409)
  if (!Number.isInteger(input?.version)) fail('Thiếu phiên bản của mã QR')
  if (input.version !== qr.publication_version) fail('Mã QR đã thay đổi. Vui lòng tải lại', 409)
  const state = publicStatus(qr, now)
  let expiresAt = qr.public_expires_at
  let closedAt = qr.public_closed_at
  if (action === 'CLOSE' && state !== 'CLOSED') closedAt = now.toISOString()
  else if (action === 'REOPEN' && ['CLOSED', 'EXPIRED'].includes(state)) {
    if (input.policy) expiresAt = publicationExpiry(input.policy, now)
    if (expiresAt && Date.parse(expiresAt) <= Number(now)) fail('Chọn thời hạn mới để mở lại mã')
    closedAt = null
  } else if (action === 'SET' || action === 'EXTEND') {
    if (action === 'EXTEND' && !expiresAt) fail('Hãy dùng thiết lập thời hạn cho mã không giới hạn', 409)
    expiresAt = publicationExpiry(input.policy, now, action === 'EXTEND' ? expiresAt : null)
  } else fail('Trạng thái hiện tại không cho phép thao tác này', 409)
  return { expiresAt, closedAt }
}

module.exports = { publicStatus, publicationExpiry, nextPublication }
