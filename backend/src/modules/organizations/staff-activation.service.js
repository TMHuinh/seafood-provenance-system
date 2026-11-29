const { randomBytes, createHash } = require('node:crypto')
const postgres = require('../../config/postgres')
const env = require('../../config/env')
const supabase = require('../../config/supabase')
const { requireOwner } = require('./organizations.service')
const { one, lockProfiles, audit, projectActivation } = require('./organizations.repository')
const { fail, unavailable } = require('./organizations.validation')

const tokenDigest = token => createHash('sha256').update(token, 'utf8').digest('hex')

function invalidLink() {
  fail('Liên kết xác nhận không còn khả dụng', 404, 'ACTIVATION_UNAVAILABLE')
}

function validatedHash(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) invalidLink()
  return tokenDigest(token)
}

function alreadyEmployed(row, organizationId) {
  const same = row?.organization_id === organizationId && row.role === 'EMPLOYEE'
  fail(same ? 'Nhân viên đang làm việc tại đơn vị này' : 'Tài khoản này chưa thể được thêm làm nhân viên',
    409, same ? 'STAFF_ALREADY_ACTIVE' : 'STAFF_UNAVAILABLE')
}

async function authIdentity(db, email) {
  const { rows } = await db.query(`
    SELECT id,email,email_confirmed_at FROM private.staff_auth_accounts
    WHERE lower(btrim(email))=$1 LIMIT 2
  `, [email])
  if (rows.length > 1) alreadyEmployed(null)
  return rows[0] ?? null
}

async function eligible(db, identityId, organizationId, { profileRequired = false } = {}) {
  const profile = await one(db, 'SELECT role,status FROM public.user_profiles WHERE id=$1', [identityId])
  if (profile ? profile.role !== 'FARMER' || !profile.status : profileRequired) alreadyEmployed(null)
  const employment = await one(db, `
    SELECT m.role,m.organization_id FROM public.organization_memberships m
    WHERE m.user_id=$1 AND m.active IS TRUE AND m.role IN ('OWNER','EMPLOYEE')
      AND m.starts_at<=clock_timestamp() AND (m.ends_at IS NULL OR m.ends_at>clock_timestamp())
    ORDER BY (m.role='OWNER') DESC LIMIT 1
  `, [identityId])
  if (employment) alreadyEmployed(employment, organizationId)
  return profile
}

async function requireFarm(db, organizationId, farmId) {
  const farm = await one(db, `
    SELECT id,farm_name FROM public.farms WHERE id=$1 AND organization_id=$2 AND status FOR UPDATE
  `, [farmId, organizationId])
  if (!farm) unavailable('Không tìm thấy cơ sở nuôi')
  return farm
}

function changedRequest() {
  fail('Yêu cầu đã thay đổi. Vui lòng tải lại danh sách', 409)
}

const activeRequest = 'consumed_at IS NULL AND cancelled_at IS NULL'

function sameInput(row, input) {
  return row.farm_id === input.farmId && row.full_name === input.fullName && row.email_normalized === input.email
}

async function reserve(db, actor, organizationId, input, key) {
  return db.withTransaction(async tx => {
    await lockProfiles(tx, [actor])
    await requireOwner(tx, actor, organizationId)
    await requireFarm(tx, organizationId, input.farmId)
    const prior = await one(tx, `
      SELECT * FROM public.staff_activations WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE
    `, [organizationId, key])
    if (prior) {
      if (!sameInput(prior, input)) changedRequest()
      return prior
    }

    const pending = await one(tx, `
      SELECT *,expires_at IS NULL OR expires_at>clock_timestamp() AS open
      FROM public.staff_activations WHERE organization_id=$1 AND email_normalized=$2 AND ${activeRequest}
      ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE
    `, [organizationId, input.email])
    if (pending?.open) {
      if (!sameInput(pending, input)) changedRequest()
      return pending
    }
    const identity = await authIdentity(tx, input.email)
    if (identity) await eligible(tx, identity.id, organizationId)
    if (pending) await tx.query('UPDATE public.staff_activations SET cancelled_at=clock_timestamp() WHERE id=$1', [pending.id])
    const activation = await one(tx, `
      INSERT INTO public.staff_activations(organization_id,farm_id,full_name,email_normalized,created_by,idempotency_key)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *
    `, [organizationId, input.farmId, input.fullName, input.email, actor, key])
    await audit(tx, actor, 'staff_activations', activation.id, 'CREATE', null, projectActivation(activation))
    return activation
  })
}

async function resolveIdentity(db, admin, request) {
  const email = request.email_normalized
  let identity = await authIdentity(db, email)
  let authUser
  if (!identity) {
    let signup
    try {
      signup = await admin.createUser({
        email,
        password: randomBytes(32).toString('base64url'),
        email_confirm: false,
        app_metadata: { staff_provisioned: true, staff_password_pending: true },
        user_metadata: { full_name: request.full_name },
      })
    } catch {
      // GoTrue may have committed before the client lost the response.
    }
    authUser = signup?.error ? null : signup?.data?.user
    identity = await authIdentity(db, email)
    if (!identity || (authUser && identity.id !== authUser.id)) {
      fail('Không thể chuẩn bị tài khoản nhân viên', 503)
    }
  }
  if (!authUser) {
    const result = await admin.getUserById(identity.id)
    if (result.error || !result.data?.user) fail('Không thể kiểm tra tài khoản nhân viên', 503)
    authUser = result.data.user
  }
  if (authUser.id !== identity.id || authUser.email?.trim().toLowerCase() !== email) alreadyEmployed(null)
  return { identity, provisioned: authUser.app_metadata?.staff_provisioned === true,
    passwordPending: authUser.app_metadata?.staff_password_pending }
}

async function saveToken(db, actor, request, authLink, hash, resend) {
  const { identity, provisioned, passwordPending } = authLink
  return db.withTransaction(async tx => {
    await lockProfiles(tx, [actor, identity.id])
    await requireOwner(tx, actor, request.organization_id)
    await requireFarm(tx, request.organization_id, request.farm_id)
    const current = await one(tx, `
      SELECT * FROM public.staff_activations WHERE id=$1 AND organization_id=$2 AND ${activeRequest} FOR UPDATE
    `, [request.id, request.organization_id])
    if (!current) changedRequest()
    if (current.token_hash !== request.token_hash || (!resend && current.token_hash)) return null
    if (current.user_id && current.user_id !== identity.id) alreadyEmployed(null)

    const currentIdentity = await authIdentity(tx, request.email_normalized)
    if (!currentIdentity || currentIdentity.id !== identity.id) alreadyEmployed(null)
    const profile = await eligible(tx, identity.id, request.organization_id)
    if (!profile && !provisioned) alreadyEmployed(null)
    if (!profile) {
      await tx.query(`
        INSERT INTO public.user_profiles(id,full_name,email,role) VALUES($1,$2,$3,'FARMER') ON CONFLICT (id) DO NOTHING
      `, [identity.id, current.full_name, current.email_normalized])
      await eligible(tx, identity.id, request.organization_id, { profileRequired: true })
    }
    const requiresSetup = provisioned && (passwordPending === true ||
      (passwordPending !== false && (current.requires_setup || !currentIdentity.email_confirmed_at)))
    const saved = await one(tx, `
      UPDATE public.staff_activations SET user_id=$2,token_hash=$3,expires_at=clock_timestamp()+interval '48 hours',
        requires_setup=$4,delivery_status='PENDING' WHERE id=$1 RETURNING *
    `, [current.id, identity.id, hash, requiresSetup])
    await audit(tx, actor, 'staff_activations', saved.id, 'UPDATE', projectActivation(current), projectActivation(saved))
    return saved
  })
}

function createStaffActivationService({
  db = postgres, auth = supabase.auth.admin, createAuthClient = supabase.createAuthClient,
  frontendUrl = env.frontendUrl,
} = {}) {
  async function deliver(actor, request, { resend = false } = {}) {
    if (!resend && (request.token_hash || request.cancelled_at || request.consumed_at)) return projectActivation(request)
    let identity
    try {
      identity = await resolveIdentity(db, auth, request)
    } catch (error) {
      if (error.status && error.status < 500) throw error
      const retry = await one(db, `
        UPDATE public.staff_activations SET delivery_status='RETRY'
        WHERE id=$1 AND token_hash IS NOT DISTINCT FROM $2 AND ${activeRequest} RETURNING *
      `, [request.id, request.token_hash])
      return projectActivation(retry ?? request)
    }

    const token = randomBytes(32).toString('base64url')
    const hash = tokenDigest(token)
    const saved = await saveToken(db, actor, request, identity, hash, resend)
    if (!saved) return projectActivation(await one(db, 'SELECT * FROM public.staff_activations WHERE id=$1', [request.id]))
    let status = 'SENT'
    try {
      const redirect = new URL('/xac-nhan-noi-lam-viec', frontendUrl)
      // GoTrue uses the fragment for its session. The work token still needs a matching verified identity.
      redirect.searchParams.set('staff_token', token)
      const { error } = await createAuthClient().auth.signInWithOtp({
        email: saved.email_normalized,
        options: { emailRedirectTo: redirect.toString(), shouldCreateUser: false },
      })
      if (error) throw error
    } catch {
      status = 'RETRY'
    }
    const updated = await one(db, `
      UPDATE public.staff_activations SET delivery_status=$3 WHERE id=$1 AND token_hash=$2 AND ${activeRequest} RETURNING *
    `, [saved.id, hash, status])
    return projectActivation(updated ?? await one(db, 'SELECT * FROM public.staff_activations WHERE id=$1', [saved.id]))
  }

  async function requestStaff(actor, organizationId, input, key) {
    return deliver(actor, await reserve(db, actor, organizationId, input, key))
  }

  function authorizedRequest(actor, organizationId, activationId, work) {
    return db.withTransaction(async tx => {
      await lockProfiles(tx, [actor])
      await requireOwner(tx, actor, organizationId)
      const preview = await one(tx, `
        SELECT farm_id FROM public.staff_activations WHERE id=$1 AND organization_id=$2
      `, [activationId, organizationId])
      if (!preview) unavailable('Không tìm thấy yêu cầu xác nhận')
      await requireFarm(tx, organizationId, preview.farm_id)
      const row = await one(tx, `
        SELECT * FROM public.staff_activations WHERE id=$1 AND organization_id=$2 FOR UPDATE
      `, [activationId, organizationId])
      return work(tx, row)
    })
  }

  async function resend(actor, organizationId, activationId) {
    const request = await authorizedRequest(actor, organizationId, activationId, (_tx, row) => {
      if (row.consumed_at || row.cancelled_at) changedRequest()
      return row
    })
    return deliver(actor, request, { resend: true })
  }

  function cancel(actor, organizationId, activationId) {
    return authorizedRequest(actor, organizationId, activationId, async (tx, row) => {
      if (row.consumed_at) changedRequest()
      if (row.cancelled_at) return
      await tx.query('UPDATE public.staff_activations SET cancelled_at=clock_timestamp() WHERE id=$1', [row.id])
      await audit(tx, actor, 'staff_activations', row.id, 'UPDATE', projectActivation(row), { status: 'CANCELLED' })
    })
  }

  async function findToken(connection, hash, { lock = false } = {}) {
    const row = await one(connection, `
      SELECT a.*,o.name AS "organizationName",f.farm_name AS "farmName" FROM public.staff_activations a
      JOIN public.organizations o ON o.id=a.organization_id AND o.type='FARMING_UNIT' AND o.status
      JOIN public.farms f ON f.id=a.farm_id AND f.organization_id=o.id AND f.status
      WHERE a.token_hash=$1 AND a.expires_at>clock_timestamp() AND a.consumed_at IS NULL AND a.cancelled_at IS NULL
      ${lock ? 'FOR UPDATE OF a' : ''}
    `, [hash])
    if (!row) invalidLink()
    return row
  }

  async function requireMatchingUser(connection, row, user) {
    if (!user?.email_confirmed_at || user.id !== row.user_id || user.email?.trim().toLowerCase() !== row.email_normalized) {
      invalidLink()
    }
    const identity = await one(connection, `
      SELECT id FROM private.staff_auth_accounts
      WHERE id=$1 AND lower(btrim(email))=$2 AND email_confirmed_at IS NOT NULL
    `, [row.user_id, row.email_normalized])
    if (!identity) invalidLink()
  }

  async function previewStaffActivation(user, token) {
    const row = await findToken(db, validatedHash(token))
    await requireMatchingUser(db, row, user)
    return { organizationName: row.organizationName, farmName: row.farmName }
  }

  async function confirmStaffActivation(user, token) {
    const hash = validatedHash(token)
    const candidate = await findToken(db, hash)
    await requireMatchingUser(db, candidate, user)
    try {
      return await db.withTransaction(async tx => {
        await lockProfiles(tx, [user.id])
        const org = await one(tx, `
          SELECT id FROM public.organizations WHERE id=$1 AND type='FARMING_UNIT' AND status FOR UPDATE
        `, [candidate.organization_id])
        if (!org) invalidLink()
        await requireFarm(tx, org.id, candidate.farm_id)
        const row = await findToken(tx, hash, { lock: true })
        await requireMatchingUser(tx, row, user)
        if (user.app_metadata?.staff_password_pending === true) {
          fail('Đặt mật khẩu trước khi xác nhận nơi làm việc', 409)
        }
        await eligible(tx, user.id, org.id, { profileRequired: true })
        const membership = await one(tx, `
          INSERT INTO public.organization_memberships(organization_id,user_id,role,farm_id,active,granted_by)
          VALUES($1,$2,'EMPLOYEE',$3,true,$4) RETURNING *
        `, [org.id, user.id, row.farm_id, row.created_by])
        await tx.query(`
          UPDATE public.staff_activations SET consumed_at=clock_timestamp(),membership_id=$2 WHERE id=$1
        `, [row.id, membership.id])
        await audit(tx, user.id, 'organization_memberships', membership.id, 'CREATE', null, membership)
        await audit(tx, user.id, 'staff_activations', row.id, 'UPDATE', projectActivation(row), {
          status: 'CONSUMED', membershipId: membership.id,
        })
        return { membershipId: membership.id }
      })
    } catch (error) {
      if (error.code === '23505' || error.code === '23P01') alreadyEmployed(null, candidate.organization_id)
      throw error
    }
  }

  async function startStaffSession({ token, accessToken, tokenHash, password }) {
    const hash = validatedHash(token)
    const row = await findToken(db, hash)
    const client = createAuthClient()
    if (!accessToken && !row.requires_setup) invalidLink()
    const verified = accessToken ? await client.auth.getUser(accessToken)
      : await client.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' })
    const sessionToken = accessToken || verified.data?.session?.access_token
    if (verified.error || !sessionToken) invalidLink()
    const user = verified.data?.user
    await requireMatchingUser(db, row, user)
    const latest = await findToken(db, hash)
    if (latest.user_id !== row.user_id) invalidLink()
    const requiresSetup = latest.requires_setup && user.app_metadata?.staff_password_pending !== false
    if (password === undefined && requiresSetup) return { requiresSetup: true }
    if (password === undefined) return { accessToken: sessionToken, userId: row.user_id }
    if (!requiresSetup || user.app_metadata?.staff_provisioned !== true) invalidLink()
    await db.withTransaction(async tx => {
      await lockProfiles(tx, [row.user_id])
      const current = await findToken(tx, hash, { lock: true })
      const account = await auth.getUserById(row.user_id)
      if (account.error || !account.data?.user) fail('Không thể kiểm tra tài khoản nhân viên', 503)
      const verifiedUser = account.data.user
      await requireMatchingUser(tx, current, verifiedUser)
      if (!current.requires_setup || verifiedUser.app_metadata?.staff_provisioned !== true ||
          verifiedUser.app_metadata?.staff_password_pending === false) invalidLink()
      const updated = await auth.updateUserById(row.user_id, {
        password, app_metadata: { staff_password_pending: false },
      })
      if (updated.error || !updated.data?.user) fail('Không thể đặt mật khẩu. Vui lòng dùng chức năng quên mật khẩu để thử lại', 400)
      await tx.query('UPDATE public.staff_activations SET requires_setup=false WHERE id=$1 AND token_hash=$2', [row.id, hash])
    })
    // Supabase revokes the email session when the password changes.
    const signedIn = await client.auth.signInWithPassword({ email: row.email_normalized, password })
    const passwordSession = signedIn.data?.session?.access_token
    if (signedIn.error || !passwordSession || signedIn.data.user?.id !== row.user_id) {
      fail('Mật khẩu đã được lưu. Vui lòng đăng nhập để tiếp tục.', 503, 'STAFF_PASSWORD_SET')
    }
    return { accessToken: passwordSession, userId: row.user_id }
  }

  return { requestStaff, resend, cancel, previewStaffActivation, confirmStaffActivation, startStaffSession }
}

module.exports = { ...createStaffActivationService(), createStaffActivationService }
