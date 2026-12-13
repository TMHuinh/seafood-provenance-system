const supabase = require('../../config/supabase')
const env = require('../../config/env')
const { createAuthClient } = supabase

const authRepository = require('./auth.repository')
const { USER_ROLES } = require('./auth.constants')
const { startStaffSession } = require('../organizations/staff-activation.service')
const {
  validateEmail,
  validateLogin,
  validatePasswordReset,
  validateRegister,
  validateStaffSetup,
} = require('./auth.validation')

function createHttpError(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

function mapAuthError(error) {
  const lower = String(error?.message ?? '').toLowerCase()

  if (lower.includes('already registered')) {
    return createHttpError('Email này đã được đăng ký', 409)
  }
  if (lower.includes('invalid login credentials')) {
    return createHttpError('Email hoặc mật khẩu không đúng', 401)
  }
  if (lower.includes('email not confirmed')) {
    return createHttpError('Email chưa được xác nhận. Vui lòng kiểm tra hộp thư', 400)
  }
  if (lower.includes('rate limit')) {
    return createHttpError('Quá nhiều yêu cầu. Vui lòng thử lại sau', 429)
  }
  if (lower.includes('refresh token') || lower.includes('invalid token') || lower.includes('token has expired')) {
    return createHttpError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới', 400)
  }
  if (lower.includes('database error saving new user')) {
    return createHttpError('Không thể tạo tài khoản do lỗi hệ thống', 500)
  }
  return createHttpError(error?.message || 'Lỗi xác thực', 400)
}

async function register(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {}
  const {
    fullName,
    email,
    password,
    phone,
    role,
    organizationName,
    organizationType,
    organizationAddress,
    walletAddress,
  } = input

  validateRegister(input)

  const authClient = createAuthClient()
  const normalizedEmail = email.trim().toLowerCase()
  const registrationRole = role ?? 'FARMER'
  const signup = await authClient.auth.signUp({
    email: normalizedEmail,
    password,
    options: {
      data: {
        full_name: String(fullName).trim(),
        role: registrationRole,
      },
    },
  })

  let authResult = signup.data
  const retry = authResult?.user?.identities?.length === 0 ||
    ['user_already_exists', 'email_exists'].includes(signup.error?.code) ||
    /already registered/i.test(signup.error?.message ?? '')
  if (retry) {
    if (registrationRole !== 'FARMER') throw createHttpError('Email này đã được đăng ký', 409)
    const recovered = await authClient.auth.signInWithPassword({ email: normalizedEmail, password })
    if (recovered.error || !recovered.data?.user?.email_confirmed_at ||
      recovered.data.user.user_metadata?.role !== registrationRole) {
      throw createHttpError('Email này đã được đăng ký', 409)
    }
    authResult = recovered.data
  } else if (signup.error) throw mapAuthError(signup.error)
  if (!authResult?.user) {
    throw createHttpError('Không thể tạo tài khoản. Vui lòng thử lại', 500)
  }
  if (authResult.user.app_metadata?.staff_provisioned === true ||
      authResult.user.email?.trim().toLowerCase() !== normalizedEmail) {
    throw createHttpError('Email này đã được đăng ký', 409)
  }

  const profile = await authRepository.createProfile(authResult.user, {
    fullName,
    phone,
    role,
    organizationName,
    organizationType,
    organizationAddress,
    walletAddress,
  }, { retry })

  return {
    requiresConfirmation: authResult.session === null,
    accessToken: authResult.session?.access_token ?? null,
    user: profile,
  }
}

async function login(input) {
  validateLogin(input)

  const authClient = createAuthClient()
  const { data, error } = await authClient.auth.signInWithPassword({
    email: String(input.email).trim().toLowerCase(),
    password: String(input.password),
  })

  if (error) {
    throw mapAuthError(error)
  }

  const profile = await authRepository.findProfileById(data.user.id)

  if (!profile || profile.status !== true) throw Object.assign(createHttpError('Tài khoản không hoạt động hoặc chưa có hồ sơ', 403), { code: 'ACCOUNT_DISABLED' })
  return { accessToken: data.session.access_token, user: personalProfile(profile) }
}

function personalProfile(profile) {
  return profile.role === 'FARMER' ? { ...profile, organization_id: null, organization: null } : profile
}

async function staffSetup(input) {
  validateStaffSetup(input)
  const { accessToken, userId, requiresSetup } = await startStaffSession(input)
  if (requiresSetup) return { requiresSetup: true }
  return { accessToken, user: await getMe(userId) }
}

async function forgotPassword(email) {
  validateEmail(email)

  const normalizedEmail = String(email).trim().toLowerCase()
  const profile = await authRepository.findProfileByEmail(normalizedEmail)
  if (!profile) return { registered: false }

  const authClient = createAuthClient()
  const { error } = await authClient.auth.resetPasswordForEmail(
    normalizedEmail,
    { redirectTo: `${env.frontendUrl}/reset-password` },
  )
  if (error) throw mapAuthError(error)
  return { registered: true }
}

async function resetPassword(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {}
  const { accessToken, refreshToken, password } = input
  validatePasswordReset({ accessToken, refreshToken, password })

  const authClient = createAuthClient()
  const { data: session, error: sessionError } = await authClient.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (sessionError) throw mapAuthError(sessionError)

  const { error } = session.user?.app_metadata?.staff_password_pending === true
    ? await supabase.auth.admin.updateUserById(session.user.id, {
      password: String(password), app_metadata: { staff_password_pending: false },
    })
    : await authClient.auth.updateUser({ password: String(password) })
  if (error) throw mapAuthError(error)
}

async function listUsers() {
  return authRepository.listProfiles()
}

async function updateUser(userId, input = {}, actorId, auditReason) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) input = {}
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(userId))) {
    throw createHttpError('Mã người dùng không hợp lệ')
  }

  const changes = {}
  if (Object.hasOwn(input, 'fullName')) {
    const fullName = String(input.fullName ?? '').trim()
    if (!fullName || fullName.length > 255) {
      throw createHttpError('Họ tên không được để trống và tối đa 255 ký tự')
    }
    changes.full_name = fullName
  }
  if (Object.hasOwn(input, 'phone')) {
    const phone = input.phone === null ? null : String(input.phone).trim()
    if (phone && phone.length > 20) throw createHttpError('Số điện thoại tối đa 20 ký tự')
    changes.phone = phone || null
  }
  if (Object.hasOwn(input, 'walletAddress')) {
    const walletAddress = input.walletAddress === null ? null : String(input.walletAddress).trim()
    if (walletAddress && walletAddress.length > 255) throw createHttpError('Địa chỉ ví tối đa 255 ký tự')
    changes.wallet_address = walletAddress || null
  }
  if (Object.hasOwn(input, 'role')) {
    if (!USER_ROLES.includes(input.role)) throw createHttpError('Vai trò không hợp lệ')
    changes.role = input.role
  }
  if (Object.hasOwn(input, 'status')) {
    if (typeof input.status !== 'boolean') throw createHttpError('Trạng thái tài khoản không hợp lệ')
    changes.status = input.status
  }
  if (Object.keys(changes).length === 0) throw createHttpError('Không có thông tin nào để cập nhật')

  if (userId === actorId && (changes.role && changes.role !== 'ADMIN' || changes.status === false)) {
    throw createHttpError('Bạn không thể tự hạ quyền hoặc khóa tài khoản quản trị của mình')
  }

  try {
    return await authRepository.updateProfile(userId, changes, actorId, auditReason)
  } catch (error) {
    if (error.code === 'PT409') throw createHttpError('Đơn vị phải có chủ sở hữu đang hoạt động', 409)
    throw error
  }
}

async function getMe(userId) {
  const profile = await authRepository.findProfileById(userId)
  if (!profile) {
    throw createHttpError('Hồ sơ người dùng chưa được khởi tạo', 404)
  }
  if (profile.status !== true) throw Object.assign(createHttpError('Tài khoản đã bị khóa hoặc ngừng hoạt động', 403), { code: 'ACCOUNT_DISABLED' })
  return personalProfile(profile)
}

async function updateMe(userId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw createHttpError('Thông tin hồ sơ không hợp lệ')
  }
  const fields = Object.keys(input)
  if (!fields.length || fields.some(field => field !== 'fullName' && field !== 'phone')) {
    throw createHttpError('Chỉ được cập nhật họ tên và số điện thoại')
  }
  const changes = {}
  if (Object.hasOwn(input, 'fullName')) {
    if (typeof input.fullName !== 'string' || !input.fullName.trim() || input.fullName.trim().length > 255) {
      throw createHttpError('Họ tên không được để trống và tối đa 255 ký tự')
    }
    changes.fullName = input.fullName.trim()
  }
  if (Object.hasOwn(input, 'phone')) {
    if (input.phone !== null && (typeof input.phone !== 'string' || input.phone.trim().length > 20)) {
      throw createHttpError('Số điện thoại phải là văn bản và tối đa 20 ký tự')
    }
    changes.phone = input.phone?.trim() || null
  }
  const profile = await authRepository.updateOwnProfile(userId, changes)
  if (!profile) throw Object.assign(createHttpError('Tài khoản đã bị khóa hoặc ngừng hoạt động', 403), { code: 'ACCOUNT_DISABLED' })
  return personalProfile(profile)
}

async function logout(token) {
  const { error } = await supabase.auth.admin.signOut(token, 'local')
  if (error) throw mapAuthError(error)
  return true
}

module.exports = {
  getMe,
  forgotPassword,
  listUsers,
  login,
  logout,
  register,
  resetPassword,
  staffSetup,
  updateMe,
  updateUser,
  USER_ROLES,
}
