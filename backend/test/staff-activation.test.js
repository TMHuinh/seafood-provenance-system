const { test } = require('node:test')
const assert = require('node:assert/strict')

const { randomUUID, createHash } = require('node:crypto')
const { createStaffActivationService } = require('../src/modules/organizations/staff-activation.service')

function fixture({ existing = true, mailFails = false } = {}) {
  const actor = randomUUID()
  const organization = randomUUID()
  const user = { id: randomUUID(), email: 'employee@example.test', email_confirmed_at: existing ? new Date() : null,
    app_metadata: existing ? {} : { staff_provisioned: true, staff_password_pending: true } }
  const farm = randomUUID()
  const key = randomUUID()
  const input = { fullName: 'Staff', email: user.email, farmId: farm }
  const requests = new Map()
  const messages = []
  const employers = new Map()
  const state = { mailFails, createCalls: 0, setPasswordCalls: 0, authExists: existing, profileExists: existing }
  let transaction = Promise.resolve()
  const result = row => ({ rows: row ? [{ ...row }] : [] })
  const db = {
    withTransaction(work) {
      const next = transaction.then(() => work(db))
      transaction = next.catch(() => {})
      return next
    },
    async query(sql, args = []) {
      const [first, second, third, fourth, fifth, sixth] = args
      const statement = sql.trim().replace(/\s+/g, ' ')
      if (statement.startsWith('SELECT id FROM public.user_profiles WHERE id=ANY')) return result()
      if (statement.includes('FROM public.organizations o WHERE o.id=$2') || statement.startsWith('SELECT id FROM public.organizations WHERE id=$1')) {
        return result({ id: first === actor ? second : first })
      }
      if (statement.startsWith('SELECT id,farm_name FROM public.farms')) return result({ id: first, farm_name: 'Farm' })
      if (statement.includes('FROM private.staff_auth_accounts')) return result(state.authExists ? user : null)
      if (statement.startsWith('SELECT role,status FROM public.user_profiles')) return result(state.profileExists ? { role: 'FARMER', status: true } : null)
      if (statement.startsWith('SELECT m.role,m.organization_id')) return result(employers.get(first))
      if (statement.startsWith('INSERT INTO public.audit_logs')) {
        assert.ok(!JSON.stringify(args).includes('token_hash'))
        return result()
      }
      if (statement.startsWith('SELECT a.*,o.name AS')) {
        const row = [...requests.values()].find(item => item.token_hash === first && item.expires_at > new Date()
          && !item.cancelled_at && !item.consumed_at)
        return result(row ? { ...row, organizationName: 'Unit', farmName: 'Farm' } : null)
      }
      if (statement.startsWith('SELECT *,expires_at IS NULL')) {
        const pending = [...requests.values()].find(row => row.organization_id === first && row.email_normalized === second
          && !row.consumed_at && !row.cancelled_at)
        return result(pending ? { ...pending, open: !pending.expires_at || pending.expires_at > new Date() } : null)
      }
      if (statement.startsWith('SELECT * FROM public.staff_activations WHERE organization_id=$1 AND idempotency_key=$2')) {
        return result([...requests.values()].find(row => row.organization_id === first && row.idempotency_key === second))
      }
      if (statement.startsWith('SELECT * FROM public.staff_activations WHERE id=$1')) {
        const row = requests.get(first)
        const active = statement.includes('consumed_at IS NULL')
        return result((!second || row?.organization_id === second) && (!active || (!row.cancelled_at && !row.consumed_at)) ? row : null)
      }
      if (statement.startsWith('SELECT farm_id FROM public.staff_activations')) {
        const row = requests.get(first)
        return result(row?.organization_id === second ? { farm_id: row.farm_id } : null)
      }
      if (statement.startsWith('INSERT INTO public.staff_activations')) {
        const row = { id: randomUUID(), organization_id: first, farm_id: second, full_name: third, email_normalized: fourth,
          created_by: fifth, idempotency_key: sixth, token_hash: null, expires_at: null, delivery_status: 'PENDING' }
        requests.set(row.id, row)
        return result(row)
      }
      if (statement.startsWith('INSERT INTO public.user_profiles')) {
        state.profileExists = true
        return result()
      }
      if (statement.startsWith('UPDATE public.staff_activations SET user_id=')) {
        const row = requests.get(first)
        Object.assign(row, { user_id: second, token_hash: third, expires_at: new Date(Date.now() + 172800000), requires_setup: fourth })
        return result(row)
      }
      if (statement.startsWith('UPDATE public.staff_activations SET delivery_status=')) {
        const row = requests.get(first)
        if (row?.token_hash !== second || row.cancelled_at || row.consumed_at) return result()
        row.delivery_status = third ?? 'RETRY'
        return result(row)
      }
      if (statement.startsWith('UPDATE public.staff_activations SET requires_setup=false')) {
        const row = requests.get(first)
        if (row?.token_hash !== second || row.cancelled_at || row.consumed_at) return { rowCount: 0 }
        row.requires_setup = false
        return { rowCount: 1 }
      }
      if (statement.startsWith('UPDATE public.staff_activations SET cancelled_at=')) {
        requests.get(first).cancelled_at = new Date()
        return result()
      }
      if (statement.startsWith('INSERT INTO public.organization_memberships')) {
        const row = { id: randomUUID(), organization_id: first, user_id: second, role: 'EMPLOYEE' }
        employers.set(second, row)
        return result(row)
      }
      if (statement.startsWith('UPDATE public.staff_activations SET consumed_at=')) {
        Object.assign(requests.get(first), { consumed_at: new Date(), membership_id: second })
        return result()
      }
      assert.fail('Unexpected workflow SQL: ' + statement)
    },
  }
  const service = createStaffActivationService({
    db, frontendUrl: 'https://seafood.example',
    auth: {
      async getUserById(id) {
        assert.equal(id, user.id)
        return { data: { user: { ...user, app_metadata: { ...user.app_metadata } } } }
      },
      async createUser(input) {
        state.createCalls++
        assert.equal(input.email_confirm, false)
        assert.equal(input.app_metadata.staff_provisioned, true)
        assert.equal(input.app_metadata.staff_password_pending, true)
        state.authExists = true
        return { data: { user: { ...user, app_metadata: input.app_metadata } } }
      },
      async updateUserById(id, { password, app_metadata }) {
        assert.equal(id, user.id)
        state.setPasswordCalls++
        assert.equal(password, 'new-password')
        Object.assign(user.app_metadata, app_metadata)
        return { data: { user } }
      },
    },
    createAuthClient: () => ({ auth: {
      async signInWithOtp({ email, options }) {
        assert.equal(email, user.email)
        assert.equal(options.shouldCreateUser, false)
        const redirect = new URL(options.emailRedirectTo)
        assert.equal(redirect.origin, 'https://seafood.example')
        assert.equal(redirect.pathname, '/xac-nhan-noi-lam-viec')
        assert.equal(redirect.hash, '')
        messages.push({ token: redirect.searchParams.get('staff_token') })
        return state.mailFails ? { error: new Error('Supabase could not send email') } : { error: null }
      },
      async verifyOtp({ token_hash }) {
        if (token_hash !== 'otp') return { error: new Error('bad OTP') }
        user.email_confirmed_at = new Date()
        return { data: { user, session: { access_token: 'access' } } }
      },
      async getUser(accessToken) {
        if (accessToken === 'wrong-user') return { data: { user: { ...user, id: randomUUID() } } }
        if (accessToken !== 'access') return { error: new Error('invalid session') }
        user.email_confirmed_at = new Date()
        return { data: { user: { ...user, app_metadata: { ...user.app_metadata } } } }
      },
      async signInWithPassword({ email, password }) {
        assert.equal(email, user.email)
        assert.equal(password, 'new-password')
        assert.equal(user.app_metadata.staff_password_pending, false)
        return { data: { user, session: { access_token: 'password-session' } } }
      },
    } }),
    async sendMail() { assert.fail('The backend must delegate delivery to Supabase Auth') },
  })
  return { service, actor, organization, user, farm, key, input, requests, messages, employers, state }
}

test('new employee sets a password after the Supabase email and activates only on confirmation', async () => {
  const { service, actor, organization, user, key, input, employers, requests, messages, state } = fixture({ existing: false })
  const pending = await service.requestStaff(actor, organization, input, key)
  const { token } = messages[0]
  assert.equal(state.createCalls, 1)
  assert.equal(employers.size, 0)
  assert.notEqual(requests.get(pending.id).token_hash, token)
  assert.equal(requests.get(pending.id).token_hash, createHash('sha256').update(token).digest('hex'))
  assert.equal(pending.status, 'PENDING_CONFIRMATION')
  await assert.rejects(service.previewStaffActivation(user, token), { code: 'ACTIVATION_UNAVAILABLE' })
  await assert.rejects(service.startStaffSession({ token, accessToken: 'wrong-user', password: 'new-password' }), {
    code: 'ACTIVATION_UNAVAILABLE',
  })
  assert.equal(state.setPasswordCalls, 0)
  assert.deepEqual(await service.startStaffSession({ token, accessToken: 'access' }), { requiresSetup: true })
  await assert.rejects(service.confirmStaffActivation(user, token), { status: 409 })
  assert.deepEqual(await service.startStaffSession({ token, accessToken: 'access', password: 'new-password' }), {
    userId: user.id, accessToken: 'password-session',
  })
  assert.deepEqual(await service.previewStaffActivation(user, token), { organizationName: 'Unit', farmName: 'Farm' })
  await assert.rejects(service.confirmStaffActivation({ ...user, id: randomUUID() }, token), { code: 'ACTIVATION_UNAVAILABLE' })
  const completed = await service.confirmStaffActivation(user, token)
  assert.equal(completed.membershipId, employers.get(user.id).id)
  await assert.rejects(service.confirmStaffActivation(user, token), { code: 'ACTIVATION_UNAVAILABLE' })
  assert.equal((await service.requestStaff(actor, organization, input, key)).id, pending.id)
  assert.equal(state.createCalls, 1)
  assert.equal(messages.length, 1)
})

test('existing accounts use the verified Magic Link without changing their password', async () => {
  const { service, actor, organization, user, key, input, messages, state, employers } = fixture()
  await service.requestStaff(actor, organization, input, key)
  const { token } = messages[0]
  assert.deepEqual(await service.startStaffSession({ token, accessToken: 'access' }), {
    accessToken: 'access', userId: user.id,
  })
  await assert.rejects(service.startStaffSession({ token, accessToken: 'access', password: 'new-password' }), {
    code: 'ACTIVATION_UNAVAILABLE',
  })
  assert.equal(state.setPasswordCalls, 0)
  assert.equal(employers.size, 0)
})

test('previously sent setup links and resends after email verification still allow first password setup', async () => {
  const { service, actor, organization, key, input, user, messages, requests } = fixture({ existing: false })
  const pending = await service.requestStaff(actor, organization, input, key)
  await service.startStaffSession({ token: messages[0].token, accessToken: 'access' })
  assert.ok(user.email_confirmed_at)
  await service.resend(actor, organization, pending.id)
  assert.equal(requests.get(pending.id).requires_setup, true)
  assert.deepEqual(await service.startStaffSession({ token: messages[1].token, tokenHash: 'otp', password: 'new-password' }), {
    userId: user.id, accessToken: 'password-session',
  })
})

test('concurrent submissions of the first password only set it once', async () => {
  const { service, actor, organization, key, input, messages, state } = fixture({ existing: false })
  await service.requestStaff(actor, organization, input, key)
  const submission = { token: messages[0].token, accessToken: 'access', password: 'new-password' }
  const outcomes = await Promise.allSettled([service.startStaffSession(submission), service.startStaffSession(submission)])
  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1)
  assert.equal(state.setPasswordCalls, 1)
})

test('Auth delivery failure is visible, same key is idempotent, and resend invalidates the old token', async () => {
  const { service, actor, organization, user, key, input, messages, state } = fixture({ mailFails: true })
  const first = await service.requestStaff(actor, organization, input, key)
  assert.equal(first.status, 'DELIVERY_RETRY')
  assert.deepEqual(await service.requestStaff(actor, organization, input, key), first)
  await assert.rejects(service.requestStaff(actor, organization, { ...input, farmId: randomUUID() }, key), { status: 409 })
  assert.equal(messages.length, 1)
  state.mailFails = false
  assert.equal((await service.resend(actor, organization, first.id)).status, 'PENDING_CONFIRMATION')
  assert.equal(messages.length, 2)
  await assert.rejects(service.previewStaffActivation(user, messages[0].token), { code: 'ACTIVATION_UNAVAILABLE' })
  await service.cancel(actor, organization, first.id)
  await assert.rejects(service.previewStaffActivation(user, messages[1].token), { code: 'ACTIVATION_UNAVAILABLE' })
  assert.equal(state.createCalls, 0)
})

test('expired links and conflicting concurrent employers cannot create two periods', async () => {
  const { service, actor, organization, user, input, requests, employers, messages } = fixture()
  const expired = await service.requestStaff(actor, organization, input, randomUUID())
  requests.get(expired.id).expires_at = new Date(Date.now() - 1)
  await assert.rejects(service.previewStaffActivation(user, messages[0].token), { code: 'ACTIVATION_UNAVAILABLE' })
  await service.requestStaff(actor, organization, input, randomUUID())
  await service.requestStaff(actor, randomUUID(), { ...input, farmId: randomUUID() }, randomUUID())
  const replies = await Promise.allSettled(messages.slice(-2).map(({ token }) => service.confirmStaffActivation(user, token)))
  assert.equal(replies.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(replies.find(result => result.status === 'rejected').reason.code, 'STAFF_UNAVAILABLE')
  assert.equal(employers.size, 1)
})

test('an account with an active owner role or employment cannot be enrolled', async () => {
  const { service, actor, organization, user, input, requests, employers, messages } = fixture()
  employers.set(user.id, { role: 'OWNER', organization_id: organization })
  await assert.rejects(service.requestStaff(actor, organization, input, randomUUID()), { code: 'STAFF_UNAVAILABLE' })
  employers.set(user.id, { role: 'EMPLOYEE', organization_id: randomUUID() })
  await assert.rejects(service.requestStaff(actor, organization, input, randomUUID()), { code: 'STAFF_UNAVAILABLE' })
  employers.set(user.id, { role: 'EMPLOYEE', organization_id: organization })
  await assert.rejects(service.requestStaff(actor, organization, input, randomUUID()), { code: 'STAFF_ALREADY_ACTIVE' })
  assert.equal(requests.size, 0)
  assert.equal(messages.length, 0)
})
