const { ORG_TYPES, REGISTRATION_ROLES } = require('./auth.constants')

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function createValidationError(message) {
  const error = new Error(message)
  error.status = 400
  return error
}

function validateRegister({ fullName, email, password, role, organizationName, organizationType, organizationAddress, phone, walletAddress }) {
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.length > 255 || fullName.includes('\0')) {
    throw createValidationError('Vui lòng nhập họ và tên')
  }
  validateEmail(email)
  if (typeof password !== 'string' || password.length < 8) {
    throw createValidationError('Mật khẩu phải có ít nhất 8 ký tự')
  }
  if (role !== undefined && role !== null && !REGISTRATION_ROLES.includes(role)) {
    throw createValidationError('Vai trò không hợp lệ')
  }
  if ((role ?? 'FARMER') === 'FARMER') {
    if (typeof organizationName !== 'string' || !organizationName.trim()) {
      throw createValidationError('Vui lòng nhập tên đơn vị nuôi trồng')
    }
    if (organizationType != null && organizationType !== '') throw createValidationError('Loại hình nuôi trồng không hợp lệ')
  }
  for (const [value, max, name] of [
    [organizationName, 255, 'Tên đơn vị'], [organizationAddress, 1000, 'Địa chỉ'],
    [phone, 20, 'Số điện thoại'], [walletAddress, 255, 'Địa chỉ ví'],
  ]) {
    if (value != null && (typeof value !== 'string' || value.trim().length > max || value.includes('\0'))) {
      throw createValidationError(`${name} không hợp lệ`)
    }
  }
  if (organizationType && !ORG_TYPES.includes(organizationType)) {
    throw createValidationError('Loại tổ chức không hợp lệ')
  }
}

function validateLogin({ email, password }) {
  if (!email || !password) {
    throw createValidationError('Vui lòng nhập email và mật khẩu')
  }
}

function validateEmail(email) {
  if (typeof email !== 'string' || email.trim().length > 255 || email.includes('\0') || !EMAIL_PATTERN.test(email.trim())) {
    throw createValidationError('Email không hợp lệ')
  }
}

function validatePasswordReset({ accessToken, refreshToken, password }) {
  if (!accessToken || !refreshToken) {
    throw createValidationError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn')
  }
  if (!password || String(password).length < 8) {
    throw createValidationError('Mật khẩu phải có ít nhất 8 ký tự')
  }
}

function validateStaffSetup(input) {
  const { accessToken, tokenHash, password } = input ?? {}
  const magicLink = typeof accessToken === 'string' && accessToken.length <= 8192 &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken)
  const legacy = accessToken === undefined && typeof tokenHash === 'string' && /^[A-Za-z0-9_-]{20,256}$/.test(tokenHash)
  if (!magicLink && !legacy) {
    throw Object.assign(new Error('Liên kết xác nhận không còn khả dụng'), { status: 404, code: 'ACTIVATION_UNAVAILABLE' })
  }
  if (magicLink && password === undefined) return
  if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
    throw createValidationError('Mật khẩu phải có từ 8 đến 256 ký tự')
  }
}

module.exports = { validateEmail, validateLogin, validatePasswordReset, validateRegister, validateStaffSetup }
