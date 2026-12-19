const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const { root, docker, sql, ready, gateway, rpcGateway, migrate, jwt } = require('./local-stack')

// Public Hardhat development keys, exclusively for this disposable local network.
const ownerKey = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const writerKey = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
const rpcUrl = 'http://127.0.0.1:6546'
const apiUrl = 'http://127.0.0.1:6544/api'
const webUrl = 'http://127.0.0.1:6545'
const staffActivationPath = '/staff-activation'
let proxy, rpcProxy, apiServer, frontend, frontendBuild, browser, provider, worker, transportWorker
const checks = []
const pass = (label) => {
  checks.push(label)
  console.log(`PASS ${label}`)
}
async function distributorScreenshot(page, name) {
  const directory = process.env.DISTRIBUTOR_UI_SCREENSHOT_DIR
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  await page.waitForFunction(() => !document.querySelector('.dist .loading-state'))
  await page.evaluate(async () => { await document.fonts.ready })
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    document.querySelector('.label-studio-content')?.scrollTo(0, 0)
  })
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true })
}
async function waitDistributorView(page, name) {
  const selector = name === 'receipt-detail' ? '.steps'
    : name === 'qr-detail' ? '.qr-figure img'
      : name === 'label-editor' ? '#label-live-preview svg' : '.dist-kpi'
  await page.locator(selector).first().waitFor({ timeout: 12000 })
}
async function checkDistributorDateFilters(page, android = false) {
  await page.goto(`${webUrl}/receipts?from=2026-02-10&to=2026-02-20`)
  await page.getByRole('button', { name: 'Bộ lọc', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Bộ lọc' })
  const from = sheet.getByRole('textbox', { name: 'Ngày chuyển từ', exact: true })
  const to = sheet.getByRole('textbox', { name: 'Đến ngày', exact: true })
  assert.equal(await from.inputValue(), '10/02/2026')
  assert.equal(await to.inputValue(), '20/02/2026')
  async function dismiss() {
    if (!android) return page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('farmer-android-back', { cancelable: true }))), false)
  }
  for (const [field, key, selected, unavailable] of [[from, 'from', 12, 21], [to, 'to', 18, 11]]) {
    await field.click()
    const calendar = sheet.locator('.va-date-picker')
    await calendar.waitFor()
    assert.ok(await calendar.evaluate(element => {
      const dialog = element.closest('dialog:modal')
      const bounds = element.getBoundingClientRect()
      const sheet = dialog?.getBoundingClientRect()
      return sheet && bounds.left >= sheet.left && bounds.right <= sheet.right && dialog.scrollWidth <= dialog.clientWidth
    }), 'date picker must fit inside the modal sheet')
    const days = calendar.locator('.va-date-picker-cell:not(.va-date-picker-cell_other-month)')
    assert.match(await days.filter({ hasText: new RegExp(`^${unavailable}$`) }).getAttribute('class'), /va-date-picker-cell_disabled/)
    await days.getByText(String(selected), { exact: true }).click()
    await page.waitForURL(url => url.searchParams.get(key) === `2026-02-${selected}`)
    assert.equal(await field.inputValue(), `${selected}/02/2026`)
    await calendar.waitFor({ state: 'hidden' })
    await field.click()
    await calendar.waitFor()
    await dismiss()
    await calendar.waitFor({ state: 'hidden' })
    assert.equal(await sheet.isVisible(), true)
  }
  if (android) await dismiss()
  else await sheet.getByRole('button', { name: 'Xong', exact: true }).click()
  await sheet.waitFor({ state: 'hidden' })
  assert.match(page.url(), /from=2026-02-12/)
  assert.match(page.url(), /to=2026-02-18/)
  await page.getByRole('button', { name: 'Xóa bộ lọc', exact: true }).click()
  await page.waitForURL(`${webUrl}/receipts`)
}
async function api(method, endpoint, token, body, expected = 200, headers = {}) {
  const response = await fetch(`${apiUrl}${endpoint}`, {
    method,
    headers: {
      'content-type': 'application/json',
      connection: 'close',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  })
  const value = response.status === 204 ? null : await response.json()
  assert.ok([expected].flat().includes(response.status),
    `${method} ${endpoint}: expected ${expected}, got ${response.status}: ${JSON.stringify(value)}`)
  return value
}

async function staffLink(email, previous) {
  let received = 0
  const destinations = new Set()
  for (let attempt = 0; attempt < 30; attempt++) {
    const { messages } = await (await fetch(`http://127.0.0.1:6549/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json()
    received = messages?.length ?? 0
    for (const message of messages ?? []) {
      const { HTML, Text } = await (await fetch(`http://127.0.0.1:6549/api/v1/message/${message.ID}`)).json()
      for (const [, value] of (HTML ?? '').matchAll(/href=["']([^"']+)["']/gi)) {
        const link = new URL(value.replaceAll('&amp;', '&'))
        const destination = new URL(link.searchParams.get('redirect_to') ?? webUrl)
        destinations.add(`${link.origin}${link.pathname} → ${destination.pathname}`)
        if (link.href === previous?.href || link.origin !== 'http://127.0.0.1:6541' || link.pathname !== '/auth/v1/verify') continue
        if (destination.pathname === staffActivationPath) return link
      }
      if (!HTML && Text) {
        const verify = Text.match(/http:\/\/127\.0\.0\.1:6541\/auth\/v1\/verify\?[^\s<>]+/)
        if (verify) {
          const link = new URL(verify[0])
          if (link.href !== previous?.href && new URL(link.searchParams.get('redirect_to') ?? webUrl).pathname === staffActivationPath) return link
        }
      }
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`Mailpit received ${received} messages for the staff account. Redirects: ${[...destinations].join(', ')}`)
}

async function followStaffLink(link) {
  const response = await fetch(link, { redirect: 'manual' })
  assert.ok([302, 303].includes(response.status), 'Supabase Auth must redirect the verified staff link')
  const callback = new URL(response.headers.get('location'))
  assert.equal(callback.origin, webUrl)
  assert.equal(callback.pathname, staffActivationPath)
  const token = callback.searchParams.get('staff_token')
  const params = new URLSearchParams(callback.hash.slice(1))
  const accessToken = params.get('access_token')
  assert.ok(['magiclink', 'signup', 'email'].includes(params.get('type')), `Unexpected Supabase callback type ${params.get('type')}`)
  assert.ok(token && accessToken, 'Supabase must return a session and retain the work confirmation token')
  return { token, accessToken }
}
async function main() {
  // Reject accidental execution against any external database or preconfigured application.
  Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: '6544',
    FRONTEND_URL: webUrl,
    SUPABASE_URL: 'http://127.0.0.1:6541',
    SUPABASE_SECRET_KEY: jwt('service_role'),
    SUPABASE_ANON_KEY: jwt('anon'),
    DATABASE_URL: 'postgres://seafood_api:local-test-api-password@127.0.0.1:6540/seafood_test?sslmode=disable',
    BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:6547',
    BLOCKCHAIN_PRIVATE_KEY: writerKey,
    CLOUDINARY_NAME: 'seafood-test',
    CLOUDINARY_API_KEY: '',
    CLOUDINARY_API_SECRET: '',
  })
  // Build once so Vite dependency discovery and reloads cannot interrupt browser navigation.
  const frontendDir = path.join(root, 'frontend')
  const vite = path.join(frontendDir, 'node_modules/vite/bin/vite.js')
  frontendBuild = mkdtempSync(path.join(tmpdir(), 'seafood-system-web-'))
  const frontendEnv = { ...process.env, NODE_ENV: 'production', VITE_API_URL: new URL(apiUrl).origin, VITE_PUBLIC_WEB_ORIGIN: webUrl }
  execFileSync(process.execPath, [vite, 'build', '--outDir', frontendBuild], { cwd: frontendDir, env: frontendEnv })
  console.log('Starting isolated services on localhost ports 6540–6549')
  docker(['up', '-d', '--wait'])
  await ready('http://127.0.0.1:6543/health')
  await ready('http://127.0.0.1:6549/api/v1/messages')
  await ready(rpcUrl, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
  await migrate()
  proxy = await gateway()
  rpcProxy = await rpcGateway()
  const { ethers } = require('ethers')
  provider = new ethers.JsonRpcProvider(rpcUrl)
  provider.pollingInterval = 100
  const owner = new ethers.Wallet(ownerKey, provider),
    writer = new ethers.Wallet(writerKey, provider)
  const artifact = JSON.parse(
    readFileSync(path.join(root, 'backend/artifacts/contracts/SeafoodProvenance.sol/SeafoodProvenance.json')),
  )
  const contract = await new ethers.ContractFactory(artifact.abi, artifact.bytecode, owner).deploy()
  await contract.waitForDeployment()
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS = await contract.getAddress()
  // Leave writer unauthorized initially to exercise recovery from a real contract rejection.
  const app = require('../src/app')
  worker = require('../src/modules/blockchain/blockchain.outbox')
  transportWorker = require('../src/modules/transports/transports.outbox')
  apiServer = await new Promise((resolve) => {
    const server = app.listen(6544, '127.0.0.1', () => resolve(server))
  })
  const db = require('../src/config/supabase')
  const pg = require('../src/config/postgres')
  const blockchainRepository = require('../src/modules/blockchain/blockchain.repository')
  const harvestRepository = require('../src/modules/harvests/harvests.repository').createHarvestRepository(pg)
  async function rows(table, filter = {}) {
    let query = db.from(table).select('*')
    for (const [key, value] of Object.entries(filter)) query = query.eq(key, value)
    const { data, error } = await query
    if (error) throw error
    return data
  }
  async function retry() {
    const deadline = Date.now() + 120000
    let pending
    do {
      sql(
        "UPDATE public.blockchain_outbox SET retry_after = '-infinity'; UPDATE public.transport_events SET retry_after = '-infinity';",
      )
      await worker.processBatch()
      await transportWorker.processBatch()
      pending = [
        ...(await rows('blockchain_outbox')).filter((row) => row.status !== 'SUCCESS'),
        ...(await rows('transport_events')).filter((row) => row.blockchain_status !== 'SUCCESS'),
      ]
      if (!pending.length) return
      await new Promise((resolve) => setTimeout(resolve, 250))
    } while (Date.now() < deadline)
    assert.fail(`Workers did not recover: ${JSON.stringify(pending)}`)
  }
  async function register(role) {
    const email = `${role.toLowerCase()}-${randomUUID()}@seafood.test`
    const password = 'Local-test-password-123!'
    const result = await api(
      'POST',
      '/auth/register',
      null,
      {
        fullName: `Test ${role}`,
        email,
        password,
        role,
        organizationName: role === 'FARMER' ? `Đơn vị nuôi ${email.split('@')[0]}` : `Test organization ${role}`,
        ...(role !== 'FARMER' && { organizationType: role === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'COMPANY' }),
      },
      201,
    )
    const session = await api('POST', '/auth/login', null, { email, password })
    assert.ok(session.accessToken)
    return { token: session.accessToken, user: result.user, email, password }
  }
  const farmer = await register('FARMER'),
    stranger = await register('FARMER')
  const transporter = await register('TRANSPORTER'),
    distributor = await register('DISTRIBUTOR'),
    wrongDistributor = await register('DISTRIBUTOR')
  const admin = await register('TRANSPORTER')
  sql(`UPDATE public.user_profiles SET role='ADMIN', organization_id=NULL WHERE id='${admin.user.id}'`)
  pass('real Auth registration and login for all workflow roles')
  async function currentOrganization(owner) {
    const { memberships } = await api('GET', '/organizations/workspace', owner.token)
    assert.deepEqual(memberships.map(({ role }) => role), ['OWNER'])
    return { id: memberships[0].organizationId, name: memberships[0].organizationName }
  }
  const org = await currentOrganization(farmer)
  const otherOrg = await currentOrganization(stranger)
  await api('GET', '/organizations/invitations', farmer.token, undefined, 404)
  async function requestStaff(owner, organization, facility, email, fullName) {
    return api('POST', `/organizations/${organization.id}/staff`, owner.token,
      { email, fullName, farmId: facility.id }, 202, { 'Idempotency-Key': randomUUID() })
  }
  async function activateStaff(owner, organization, facility, fullName) {
    const email = `staff-${randomUUID()}@seafood.test`
    const password = 'Local-staff-password-123!'
    await requestStaff(owner, organization, facility, email, fullName)
    const mailLink = await staffLink(email)
    const { token, accessToken } = await followStaffLink(mailLink)
    assert.equal((await api('POST', '/auth/staff-setup', null, { token, accessToken })).requiresSetup, true)
    await api('POST', '/organizations/staff-activation/confirm', accessToken, { token }, 409)
    const session = await api('POST', '/auth/staff-setup', null, { token, accessToken, password })
    assert.deepEqual((await api('GET', '/organizations/workspace', session.accessToken)).memberships, [])
    assert.deepEqual(await api('POST', '/organizations/staff-activation/preview', session.accessToken, { token }), {
      organizationName: organization.name, farmName: facility.farm_name,
    })
    const { membershipId } = await api('POST', '/organizations/staff-activation/confirm', session.accessToken, { token })
    await api('POST', '/organizations/staff-activation/confirm', session.accessToken, { token }, 404)
    const workspace = await api('GET', '/organizations/workspace', session.accessToken)
    assert.deepEqual(workspace.memberships.map(({ role }) => role), ['EMPLOYEE'])
    assert.deepEqual(workspace.memberships[0].ponds, [])
    return { email, password, user: session.user, token: session.accessToken, membershipId, mailLink }
  }
  function grantPond(owner, organization, employee, pondId, actions) {
    return api('PUT', `/organizations/${organization.id}/staff/${employee.membershipId}/ponds`,
      owner.token, { grants: [{ pondId, actions }] })
  }
  const farm = (
    await api('POST', '/farms', farmer.token, {
      organizationId: org.id, farmName: 'Cơ sở E2E', address: 'Cà Mau', area: 1000,
    }, 201)
  ).farm
  const foreignFarm = (
    await api('POST', '/farms', stranger.token, {
      organizationId: otherOrg.id, farmName: 'Cơ sở ngoài phạm vi', address: 'Cà Mau', area: 100,
    }, 201)
  ).farm
  const pond = (
    await api(
      'POST',
      `/farms/${farm.id}/ponds`,
      farmer.token,
      { pondCode: 'AO-E2E', pondName: 'Ao E2E', area: 100 },
      201,
    )
  ).pond
  const batchPath = `/farms/${farm.id}/ponds/${pond.id}/batches`
  const employee = await activateStaff(farmer, org, farm, 'Nhân viên nhật ký')
  const shipmentStaff = await activateStaff(farmer, org, farm, 'Nhân viên giao hàng')
  await api('GET', batchPath, employee.token, undefined, 404)
  await grantPond(farmer, org, employee, pond.id, ['READ'])
  await grantPond(farmer, org, shipmentStaff, pond.id, ['READ'])
  await api('GET', batchPath, employee.token)
  await api('GET', `/farms/${foreignFarm.id}/ponds`, shipmentStaff.token, undefined, 404)
  pass('registered owners provision verified employees with explicit, facility-bound pond grants')
  const batch = (
    await api(
      'POST',
      batchPath,
      farmer.token,
      {
        species: 'SHRIMP',
        seedSource: 'Giống E2E',
        seedQuantity: 1000,
        stockingDate: '2026-01-01T00:00:00+07:00',
        status: 'GROWING',
      },
      201,
    )
  ).batch
  const [batchJob] = await rows('blockchain_outbox', { batch_id: batch.id })
  assert.equal(batchJob.status, 'FAILED')
  assert.equal(batchJob.payload.format, 'batch_version_v1')
  assert.equal(batchJob.payload.snapshot.batch_code, batch.batch_code)
  assert.equal((await rows('batches', { id: batch.id })).length, 1)
  const failedProofs = await api('GET', '/admin/blockchain?status=FAILED', admin.token)
  assert.ok(failedProofs.items.some(event => event.event_id === batchJob.event_id))
  await (await contract.setWriter(writer.address, true)).wait()
  await retry()
  assert.equal((await rows('blockchain_outbox', { batch_id: batch.id }))[0].status, 'SUCCESS')
  const expectedBatchHash = require('../src/modules/blockchain/blockchain.service').hashData({
    batchId: batch.id, farmId: farm.id, pondId: pond.id, batchCode: batch.batch_code, species: 'SHRIMP',
    seedSource: 'Giống E2E', seedQuantity: 1000, stockingDate: '2025-12-31T17:00:00.000Z',
    expectedHarvestDate: null, status: 'GROWING', note: null,
  })
  assert.equal(await contract.getDataHash(batchJob.event_id), expectedBatchHash)
  pass('farm → pond → batch; denied writer leaves durable job, authorized retry recovers')

  const logInput = {
    batchId: batch.id,
    logType: 'FEEDING',
    logDate: '2026-02-01T00:00:00+07:00',
    details: { feedType: 'Thức ăn E2E', feedAmount: 2 },
  }
  await api('GET', '/admin/overview', null, undefined, 401)
  for (const session of [farmer, stranger, employee, transporter, distributor]) {
    await api('GET', '/admin/farming', session.token, undefined, 403)
    await api('PATCH', `/admin/users/${admin.user.id}/status`, session.token, { status: false, reason: 'Test' }, 403)
  }
  const allFarms = await api('GET', '/admin/farming', admin.token)
  assert.ok(allFarms.items.some(item => item.id === farm.id))
  assert.ok(allFarms.items.some(item => item.id === foreignFarm.id))
  assert.ok((await api('GET', `/admin/farming/farms/${farm.id}`, admin.token)).items.some(item => item.id === pond.id))
  assert.ok((await api('GET', `/admin/farming/ponds/${pond.id}`, admin.token)).items.some(item => item.id === batch.id))
  assert.equal((await api('GET', `/admin/farming/batches/${batch.id}`, admin.token)).item.id, batch.id)
  assert.equal((await api('GET', `/admin/units/${org.id}`, admin.token)).item.name, org.name)
  assert.ok((await api('GET', `/admin/users?unitId=${org.id}`, admin.token)).items.some(row => row.id === employee.user.id))
  await api('POST', '/farming-logs', admin.token, logInput, 404)
  await api('POST', batchPath, admin.token, { ...logInput, species: 'CRAB', seedQuantity: 10, stockingDate: '2026-01-01' }, 404)
  await api('PATCH', `/admin/users/${admin.user.id}/status`, admin.token, { status: false, reason: 'Kiểm thử' }, 400)
  await api('PATCH', `/admin/users/${farmer.user.id}/status`, admin.token, { status: false, reason: 'Kiểm thử' }, 409)
  await api('PATCH', `/admin/users/${employee.user.id}/status`, admin.token, { status: false, reason: 'Kiểm thử khóa', role: 'ADMIN' })
  await api('GET', '/auth/me', employee.token, undefined, 403)
  await api('PATCH', `/admin/users/${employee.user.id}/status`, admin.token, { status: true, reason: 'Kiểm thử mở khóa' })
  assert.equal((await api('GET', '/auth/me', employee.token)).user.role, 'FARMER')
  const accountAudit = await api('GET', `/admin/users/${employee.user.id}/history`, admin.token)
  assert.deepEqual(accountAudit.items.map(row => [row.status, row.reason]), [[true, 'Kiểm thử mở khóa'], [false, 'Kiểm thử khóa']])
  pass('admin reads across both farming units; role guards, protected owners and audited account locks')
  await api('POST', '/farming-logs', employee.token, logInput, 404)
  await grantPond(farmer, org, employee, pond.id, ['READ', 'LOG_CREATE'])
  const draft = (await api('POST', '/farming-logs', employee.token, logInput, 201)).log
  assert.equal((await rows('blockchain_outbox', { entity_id: draft.id })).length, 0)
  await api('POST', `/farming-logs/${draft.id}/confirm`, stranger.token, {}, 404)
  await api('POST', `/farming-logs/${draft.id}/confirm`, employee.token, {}, 404)
  await api('POST', `/farming-logs/${draft.id}/confirm`, shipmentStaff.token, {}, 404)
  await api('POST', `/farming-logs/${draft.id}/confirm`, farmer.token, {})
  await api('POST', `/farming-logs/${draft.id}/confirm`, farmer.token, {}, 409)
  await retry()
  assert.equal((await rows('farming_log_versions', { farming_log_id: draft.id })).length, 1)
  await api('PATCH', `/organizations/${org.id}/staff/${employee.membershipId}`, farmer.token, { active: false })
  await api('GET', batchPath, employee.token, undefined, 404)
  assert.equal((await api('GET', '/auth/me', employee.token)).user.id, employee.user.id)
  assert.equal((await rows('farming_logs', { id: draft.id }))[0].created_by, employee.user.id)
  await requestStaff(stranger, otherOrg, foreignFarm, employee.email, employee.user.full_name)
  const transfer = await followStaffLink(await staffLink(employee.email, employee.mailLink))
  const reused = await api('POST', '/auth/staff-setup', null, transfer)
  assert.equal(reused.user.id, employee.user.id)
  await api('POST', '/organizations/staff-activation/confirm', reused.accessToken, { token: transfer.token })
  assert.equal((await api('GET', '/organizations/workspace', employee.token)).memberships[0].organizationId, otherOrg.id)
  pass('separate confirmation grants, durable author attribution and immediate access revocation')

  // Force the final queue insert to fail and prove the business transaction rolls back.
  sql(
    "ALTER TABLE public.blockchain_outbox ADD CONSTRAINT test_reject_queue CHECK (event_type <> 'HARVEST_RECORDED' AND COALESCE(payload->'details'->>'feedType', '') <> 'REJECT-OUTBOX') NOT VALID;",
  )
  const harvestScope = { actor: farmer.user.id, farmId: farm.id, pondId: pond.id, batchId: batch.id }
  await assert.rejects(harvestRepository.create(harvestScope, randomUUID(), {
    date: '2026-02-02', quantity: 1, final: false, note: null,
  }), { code: '23514' })
  assert.equal((await rows('harvests', { batch_id: batch.id })).length, 0)
  await api(
    'POST',
    `/farming-logs/${draft.id}/corrections`,
    farmer.token,
    {
      ...logInput,
      expectedVersion: 1,
      correctionReason: 'Kiểm tra rollback',
      details: { feedType: 'REJECT-OUTBOX', feedAmount: 3 },
    },
    503,
  )
  assert.equal((await rows('farming_logs', { id: draft.id }))[0].current_version, 1)
  assert.equal((await rows('farming_log_versions', { farming_log_id: draft.id })).length, 1)
  assert.equal((await rows('batch_versions', { batch_id: batch.id })).length, 1)
  sql('ALTER TABLE public.blockchain_outbox DROP CONSTRAINT test_reject_queue;')
  pass('queue insertion failure rolls back harvest, batch version and log correction together')

  const harvestPath = `${batchPath}/${batch.id}/harvests`
  const pendingHarvest = { requestId: randomUUID(), harvestDate: '2026-02-02', quantity: 2.5, isFinal: false }
  await grantPond(farmer, org, shipmentStaff, pond.id, ['READ', 'HARVEST_CREATE'])
  const pending = await api('POST', `${harvestPath}/drafts`, shipmentStaff.token, pendingHarvest, 201)
  const pendingPath = `${harvestPath}/drafts/${pending.draft.id}`
  await api('PATCH', pendingPath, shipmentStaff.token, { ...pendingHarvest, expectedVersion: 1 }, 404)
  await api('POST', `${pendingPath}/confirm`, shipmentStaff.token, { expectedVersion: 1 }, 404)
  await grantPond(farmer, org, shipmentStaff, pond.id, ['READ', 'HARVEST_CREATE', 'HARVEST_EDIT'])
  assert.equal((await api('PATCH', pendingPath, shipmentStaff.token, {
    ...pendingHarvest, quantity: 3, expectedVersion: 1,
  })).draft.version, 2)
  await api('POST', `${pendingPath}/confirm`, farmer.token, { expectedVersion: 1 }, 409)
  assert.equal((await api('GET', harvestPath, farmer.token)).drafts[0].author_name, 'Nhân viên giao hàng')
  pass('harvest draft creation, editing and confirmation have independent pond permissions')

  // Block application RPC access while preserving all existing EVM state.
  rpcProxy.setOffline(true)
  const firstRequest = { requestId: randomUUID(), harvestDate: '2026-02-02', quantity: 12.5, isFinal: false, note: '' }
  const harvested = await api('POST', `${batchPath}/${batch.id}/harvests`, farmer.token, firstRequest, 201)
  assert.notEqual(harvested.blockchain.status, 'SUCCESS')
  const replay = await api('POST', `${batchPath}/${batch.id}/harvests`, farmer.token, firstRequest)
  assert.equal(replay.lot.id, harvested.lot.id)
  await api('POST', `${batchPath}/${batch.id}/harvests`, farmer.token, { ...firstRequest, quantity: 13 }, 409)
  assert.equal((await rows('harvests', { batch_id: batch.id })).length, 1)
  const correction = {
    ...logInput,
    expectedVersion: 1,
    correctionReason: 'Sửa lượng thức ăn',
    details: { feedType: 'Thức ăn E2E', feedAmount: 3 },
  }
  await api('POST', `/farming-logs/${draft.id}/corrections`, farmer.token, correction)
  await api('POST', `/farming-logs/${draft.id}/corrections`, farmer.token, correction, 409)
  const revokedDraft = (await api('POST', '/farming-logs', farmer.token, logInput, 201)).log
  await api('POST', `/farming-logs/${revokedDraft.id}/confirm`, farmer.token, {})
  await api('POST', `/farming-logs/${revokedDraft.id}/revoke`, farmer.token, { reason: 'Thu hồi khi RPC lỗi' })
  assert.equal((await rows('farming_logs', { id: revokedDraft.id }))[0].lifecycle_status, 'REVOKED')
  const pendingVerify = await api('GET', `/farming-logs/batch/${batch.id}/verify`, farmer.token)
  assert.equal(pendingVerify.summary.pending, 1)
  assert.equal(pendingVerify.summary.revoked, 1)
  assert.equal(pendingVerify.summary.desynced, 0)
  pass('offline log correction/revocation commits independently; stale correction is rejected')

  const queuedEvent = harvested.lot.blockchain_event_id
  const tampered = await db
    .from('blockchain_outbox')
    .update({ payload: { tampered: true } })
    .eq('event_id', queuedEvent)
  assert.equal(tampered.error?.code, '42501')
  // Make the fixture due and expired regardless of clock adjustments in the Docker VM.
  sql("UPDATE public.blockchain_outbox SET retry_after = '-infinity';")
  const claim = () => blockchainRepository.claimBlockchainJob(queuedEvent)
  const [claimedOne, claimedTwo] = await Promise.all([claim(), claim()])
  assert.equal([claimedOne, claimedTwo].filter(Boolean).length, 1)
  const oldLease = (claimedOne ?? claimedTwo).lease_token
  sql("UPDATE public.blockchain_outbox SET lease_until = '-infinity' WHERE lease_until IS NOT NULL;")
  const replacement = await claim()
  assert.ok(replacement, 'the expired outbox lease can be claimed again')
  assert.notEqual(replacement.lease_token, oldLease)
  const staleFinish = await blockchainRepository.finishBlockchainJob({
    eventId: queuedEvent,
    leaseToken: oldLease,
    status: 'FAILED',
    error: 'stale',
    retrySeconds: 15,
  })
  assert.equal(staleFinish, false)
  sql("UPDATE public.blockchain_outbox SET lease_until = '-infinity' WHERE lease_until IS NOT NULL;")
  assert.equal(
    sql(
      "SELECT to_regprocedure('public.claim_blockchain_outbox(text)') IS NULL, has_table_privilege('authenticated','public.blockchain_outbox','update');",
    ).trim(),
    't|f',
  )
  pass('real SQL enforces immutable queue, exclusive/expired leases and service-only access')
  rpcProxy.setOffline(false)
  await retry()
  assert.equal((await rows('blockchain_outbox', { event_id: harvested.lot.blockchain_event_id }))[0].status, 'SUCCESS')
  const correctedLog = (await rows('farming_logs', { id: draft.id }))[0]
  assert.equal(correctedLog.current_version, 2)
  assert.equal(
    correctedLog.data_hash,
    require('../src/modules/blockchain/blockchain.service').hashData({
      batchId: batch.id,
      logType: 'FEEDING',
      logDate: new Date(logInput.logDate).toISOString(),
      details: correction.details,
    }),
  )
  assert.ok(correctedLog.tx_hash)
  rpcProxy.setOffline(true)
  assert.equal((await api('GET', `/farming-logs/batch/${batch.id}/verify`, farmer.token)).summary.unavailable, 1)
  rpcProxy.setOffline(false)
  assert.equal((await api('GET', `/farming-logs/batch/${batch.id}/verify`, farmer.token)).summary.verified, 1)
  pass('RPC outage → harvest remains saved → request replay/conflict → retry recovers proof')

  // Simulate a crash after the SQL harvest transaction, before API proof submission.
  const interrupted = await harvestRepository.create(harvestScope, randomUUID(), {
    date: '2026-02-03', quantity: 7.5, final: true, note: null,
  })
  const finalLot = interrupted.lot
  assert.equal((await rows('blockchain_records', { event_id: finalLot.blockchain_event_id })).length, 0)
  const { createBlockchainOutbox } = worker
  const restartedWorker = createBlockchainOutbox(blockchainRepository, require('../src/modules/blockchain/blockchain.service'))
  const competingWorker = createBlockchainOutbox(blockchainRepository, require('../src/modules/blockchain/blockchain.service'))
  await Promise.all([restartedWorker.processBatch(), competingWorker.processBatch()])
  assert.equal((await rows('blockchain_outbox', { event_id: finalLot.blockchain_event_id }))[0].status, 'SUCCESS')
  const production = await api('GET', '/lots/production', farmer.token)
  assert.equal(production.summary.quantity, 20)
  await api('GET', `/lots/${finalLot.id}/report`, stranger.token, undefined, 404)
  pass('SQL commit survives API/worker restart; partial/final harvest totals and owner scope')

  const legacyCode = randomUUID()
  sql(`INSERT INTO public.lot_trace_codes(lot_id,trace_code) VALUES ('${finalLot.id}','${legacyCode}');`)
  const legacyPath = `${batchPath}/${batch.id}/lots/${finalLot.id}/qr`
  assert.equal((await api('GET', legacyPath, shipmentStaff.token)).canRevoke, false)
  await api('POST', legacyPath + '/revoke', shipmentStaff.token, { reason: 'Quản lý không phát hành mã cũ' }, 403)
  assert.equal((await api('GET', `/public/trace/${legacyCode}`, null)).trace.proof.status, 'MATCH')
  await api('POST', legacyPath + '/revoke', farmer.token, { reason: 'Thu hồi mã fixture lịch sử' })
  assert.equal((await api('GET', `/public/trace/${legacyCode}`, null)).status, 'REVOKED')
  pass('scoped farm reads and owner-only revocation preserve legacy QR verification')

  await api('POST', `${batchPath}/${batch.id}/lots/${finalLot.id}/transports`, shipmentStaff.token, {
    requestId: randomUUID(),
    recipientOrganizationId: distributor.user.organization_id,
    quantity: 1,
    transportDate: '2026-02-04T01:00:00Z',
    fromLocation: 'Cơ sở E2E',
    toLocation: 'Kho E2E',
  }, 404)
  await grantPond(farmer, org, shipmentStaff, pond.id, ['READ', 'TRANSPORT_CREATE'])
  const trip = (
    await api(
      'POST',
      `${batchPath}/${batch.id}/lots/${finalLot.id}/transports`,
      shipmentStaff.token,
      {
        requestId: randomUUID(),
        recipientOrganizationId: distributor.user.organization_id,
        quantity: 6,
        transportDate: '2026-02-04T01:00:00Z',
        fromLocation: 'Cơ sở E2E',
        toLocation: 'Kho E2E',
      },
      201,
    )
  ).transport
  assert.equal(trip.created_by, shipmentStaff.user.id)
  await api('POST', `/transports/${trip.id}/qr`, distributor.token, {}, 409)
  await api('POST', `/transports/${trip.id}/claim`, transporter.token, {})
  await api('PATCH', `/transports/${trip.id}/status`, transporter.token, {
    status: 'IN_TRANSIT',
    vehicle: 'XE-E2E',
    driver: 'Tài xế E2E',
  })
  await api(
    'POST',
    `/transports/${trip.id}/tracking-updates`,
    transporter.token,
    { trackingStatus: 'PICKED_UP', location: 'Cơ sở E2E', temperature: 4 },
    201,
  )
  await api(
    'POST',
    `/transports/${trip.id}/tracking-updates`,
    transporter.token,
    {
      trackingStatus: 'DELIVERED_REPORTED',
      location: 'Kho E2E',
      temperature: 4,
      deliveryProofUrl: 'https://res.cloudinary.com/seafood-test/image/upload/v1/evidence.jpg',
    },
    201,
  )
  await api('POST', `/transports/${trip.id}/confirm-delivery`, wrongDistributor.token, {}, 404)
  await api('POST', `/transports/${trip.id}/confirm-delivery`, distributor.token, {}, 400)
  const received = await api('POST', `/transports/${trip.id}/confirm-delivery`, distributor.token, {
    receiptOutcome: 'PARTIAL', receivedQuantity: 5.5, note: 'Thiếu 0,5 kg tại điểm giao',
  })
  assert.equal(received.transport.receipt_outcome, 'PARTIAL')
  assert.equal(Number(received.transport.received_quantity), 5.5)
  await retry()
  const events = await rows('transport_events', { transport_id: trip.id })
  assert.ok(events.length >= 5)
  assert.ok(events.every((event) => event.blockchain_status === 'SUCCESS'))
  pass('transport claim → departure → tracking → delivery → correct recipient confirmation → ordered chain events')

  const qrPath = `/transports/${trip.id}/qr`
  const packagingPath = `/transports/${trip.id}/packaging`
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const packagingInput = {
    packagedDate: today, quantity: 5, specification: 'Túi 500 g',
    inspectionDate: today, inspectionUnit: 'Phòng kiểm định E2E', inspectionResult: 'Cảm quan đạt',
  }
  await api('POST', qrPath, distributor.token, {}, 412)
  await api('POST', packagingPath, wrongDistributor.token, packagingInput, 404)
  await api('POST', packagingPath, distributor.token, { ...packagingInput, quantity: 5.51 }, 400)
  sql("ALTER TABLE public.blockchain_outbox ADD CONSTRAINT test_packaging_rollback CHECK (entity_type <> 'LOT_PACKAGING') NOT VALID;")
  await api('POST', packagingPath, distributor.token, packagingInput, 400)
  assert.equal((await api('GET', packagingPath, distributor.token)).packaging, null)
  sql('ALTER TABLE public.blockchain_outbox DROP CONSTRAINT test_packaging_rollback;')
  const packaged = await api('POST', packagingPath, distributor.token, packagingInput)
  assert.deepEqual(await api('POST', packagingPath, distributor.token, packagingInput), packaged)
  await api('POST', packagingPath, distributor.token, { ...packagingInput, quantity: 4 }, 409)
  await retry()
  const [packagingJob] = await rows('blockchain_outbox', { event_id: `QUALITY_INSPECTION_RECORDED:${trip.id}` })
  assert.equal(packagingJob.status, 'SUCCESS')
  assert.equal(await contract.getDataHash(packagingJob.event_id),
    require('../src/modules/blockchain/blockchain.service').hashData(packaged.packaging))
  const issued = await api('POST', qrPath, distributor.token, { policy: { mode: '30' } })
  const code = issued.qr.trace_code
  assert.ok(Date.parse(issued.qr.public_expires_at) > Date.now() + 29 * 86400000)
  assert.equal((await api('POST', `/transports/${trip.id}/qr`, distributor.token, {})).qr.trace_code, code)
  const distributorReceipts = await api('GET', '/distributor/receipts', distributor.token)
  assert.ok(distributorReceipts.items.some(item => item.id === trip.id))
  assert.equal((await api('GET', `/distributor/receipts/${trip.id}`, distributor.token)).trip.id, trip.id)
  const distributorPackaging = await api('GET', '/distributor/packaging', distributor.token)
  assert.ok(distributorPackaging.items.some(item => item.id === trip.id && item.packaging))
  const distributorQr = await api('GET', `/distributor/qr/${code}`, distributor.token)
  let publicationVersion = distributorQr.qr.publication_version
  const publicationPath = `/distributor/qr/${code}/publication`
  const publication = action => api('POST', publicationPath, distributor.token, {
    action, version: publicationVersion, transportId: trip.id,
    ...(action === 'CLOSE' ? {} : { policy: { mode: '15' } }),
  })
  let updatedPublication = await publication('SET')
  publicationVersion = updatedPublication.qr.publication_version
  assert.ok(Date.parse(updatedPublication.qr.public_expires_at) > Date.now() + 14 * 86400000)
  updatedPublication = await publication('CLOSE')
  publicationVersion = updatedPublication.qr.publication_version
  assert.equal(updatedPublication.qr.display_status, 'CLOSED')
  assert.equal((await api('GET', `/public/trace/${code}`, null)).status, 'CLOSED')
  const evidencePath = `/admin/blockchain/${encodeURIComponent(packagingJob.event_id)}/verification`
  rpcProxy.setOffline(true)
  try {
    assert.equal((await api('GET', evidencePath, admin.token)).verification.verificationStatus, 'UNAVAILABLE')
    const uncachedPath = `/admin/blockchain/${encodeURIComponent('BATCH_CREATED:' + batch.id)}/verification`
    assert.equal((await api('GET', uncachedPath, admin.token)).verification.verificationStatus, 'UNAVAILABLE')
  } finally { rpcProxy.setOffline(false) }
  const adminClosed = await api('GET', `/admin/trace?code=${code}`, admin.token)
  assert.equal(adminClosed.selectedQr.status, 'CLOSED')
  assert.equal(adminClosed.lotId, finalLot.id)
  assert.equal(adminClosed.trace.packaging[0].inspectionResult, packagingInput.inspectionResult)
  assert.equal(adminClosed.trace.transports.find(item => item.code === trip.transport_code).receiptOutcome, 'PARTIAL')
  assert.equal((await api('GET', `/admin/trace?code=${finalLot.lot_code}`, admin.token)).lotId, finalLot.id)
  const adminLots = await api('GET', `/admin/lots?organizationId=${org.id}`, admin.token)
  assert.ok(adminLots.items.some(item => item.id === finalLot.id && item.codes.some(qr => qr.status === 'CLOSED')))
  assert.equal((await api('GET', `/admin/lots?organizationId=${otherOrg.id}`, admin.token)).count, 0)
  const datedReport = `?organizationId=${org.id}&from=2026-02-01&to=2026-02-28`
  const adminReport = await api('GET', '/admin/reports' + datedReport, admin.token)
  const ownerReport = await api('GET', '/lots/production' + datedReport, farmer.token)
  assert.deepEqual(adminReport.summary, ownerReport.summary)
  assert.ok(adminReport.unitActivity.some(item => item.organization_id === org.id && item.harvests > 0))
  assert.ok((await api('GET', '/admin/overview?from=2026-02-01&to=2026-02-28', admin.token)).metrics.lots > 0)
  const packagingCheck = (await api('GET', evidencePath, admin.token)).verification
  assert.equal(packagingCheck.verificationStatus, 'MATCH')
  assert.equal(packagingCheck.recordComparison.status, 'MATCH')
  assert.equal(packagingCheck.hashes.recomputed, packagingCheck.hashes.onChain)
  assert.equal(packagingCheck.currentIntegrity.verificationStatus, 'MATCH')
  const harvestCheck = (await api('GET', `${batchPath}/${batch.id}/lots/${finalLot.id}/verification`, farmer.token)).integrity
  assert.equal(harvestCheck.snapshot.verificationStatus, 'MATCH')
  assert.equal(harvestCheck.current.verificationStatus, 'MATCH')
  pass('admin lot, report and private QR reads preserve public closure; blockchain match and RPC outage')
  updatedPublication = await publication('EXTEND')
  publicationVersion = updatedPublication.qr.publication_version
  assert.equal(updatedPublication.qr.display_status, 'CLOSED', 'extending a closed QR does not reopen it')
  updatedPublication = await publication('REOPEN')
  publicationVersion = updatedPublication.qr.publication_version
  assert.equal(updatedPublication.qr.display_status, 'ACTIVE')
  assert.equal((await api('GET', `/public/trace/${code}`, null)).status, 'ACTIVE')
  assert.ok((await api('GET', '/distributor/qr?search=' + encodeURIComponent(code), distributor.token)).items.some(item => item.trace_code === code))
  pass('distributor receipt/packaging/QR workspaces; QR expiry SET → CLOSE → EXTEND → REOPEN and public status')

  const labelConfiguration = {
    commercialName: 'Tôm sú tươi sống', netKg: 0.5, expiry: '', storage: 'Bảo quản lạnh từ 0–4 °C',
    template: 'classic', width: 60, height: 80, showHarvest: true, showPackaging: true,
  }
  const saveRequestId = randomUUID()
  const savedLabel = await api('POST', `/distributor/labels/${code}/versions`, distributor.token,
    { requestId: saveRequestId, configuration: labelConfiguration })
  assert.equal(savedLabel.version.snapshot.groups[0].name, 'STANDARD')
  assert.equal((await api('POST', `/distributor/labels/${code}/versions`, distributor.token,
    { requestId: saveRequestId, configuration: labelConfiguration })).version.id, savedLabel.version.id)
  assert.equal((await api('GET', `/distributor/labels/${code}`, distributor.token)).versions[0].id, savedLabel.version.id)
  const printItems = [{ versionId: savedLabel.version.id, group: 'STANDARD', copies: 2 }]
  const printPath = '/distributor/labels/print-requests'
  const pdfRequestId = randomUUID()
  const pdfInput = { requestId: pdfRequestId, operation: 'PDF', pdfMode: 'all-copies', items: printItems }
  const pdfRequest = await api('POST', printPath, distributor.token, pdfInput)
  assert.equal((await api('POST', printPath, distributor.token, pdfInput)).id, pdfRequest.id)
  await api('POST', printPath, distributor.token, { ...pdfInput, pdfMode: 'templates' }, 409)
  const legacyPdfRequest = await api('POST', printPath, distributor.token,
    { requestId: randomUUID(), operation: 'PDF', items: printItems })
  const printRequest = await api('POST', printPath, distributor.token,
    { requestId: randomUUID(), operation: 'PRINT', items: printItems })
  const printHistory = await api('GET', printPath, distributor.token)
  assert.ok(printHistory.items.some(item => item.id === pdfRequest.id && item.pdfMode === 'all-copies' && item.items[0].versionId === savedLabel.version.id))
  assert.equal(printHistory.items.find(item => item.id === legacyPdfRequest.id)?.pdfMode, null)
  assert.ok(printHistory.items.some(item => item.id === printRequest.id && item.operation === 'PRINT'))
  pass('save label version → idempotent PDF request → browser print request → print history/reprint data')
  async function assertPrintBlocked(status) {
    assert.equal((await api('GET', `/distributor/qr/${code}`, distributor.token)).qr.display_status, status)
    await api('POST', printPath, distributor.token, { ...pdfInput, requestId: randomUUID() }, 409)
    await api('POST', printPath, distributor.token, { requestId: randomUUID(), operation: 'PRINT', items: printItems }, 409)
    assert.ok((await api('GET', printPath, distributor.token)).items.some(item => item.id === pdfRequest.id))
  }
  updatedPublication = await publication('CLOSE')
  publicationVersion = updatedPublication.qr.publication_version
  await assertPrintBlocked('CLOSED')
  updatedPublication = await publication('REOPEN')
  publicationVersion = updatedPublication.qr.publication_version
  sql(`UPDATE public.lot_trace_codes SET public_expires_at = clock_timestamp() - interval '1 minute' WHERE trace_code = '${code}'`)
  await assertPrintBlocked('EXPIRED')
  updatedPublication = await publication('REOPEN')
  publicationVersion = updatedPublication.qr.publication_version
  pass('closed and expired QR reject PDF and print requests while preserving print history')
  const trace = await api('GET', `/public/trace/${code}`, null)
  assert.equal(trace.status, 'ACTIVE')
  assert.equal(trace.trace.proof.status, 'MATCH')
  assert.equal(trace.trace.logs.length, 1)
  assert.equal(trace.trace.logs[0].verificationStatus, 'MATCH')
  assert.equal(trace.trace.logs[0].currentIntegrity.verificationStatus, 'MATCH')
  assert.deepEqual(trace.trace.logs[0].history.versions.map(row => [row.number, row.verificationStatus]), [[2, 'MATCH'], [1, 'MATCH']])
  const { createTraceRepository } = require('../src/modules/trace/trace.repository')
  const [journal] = await createTraceRepository(db).logs(batch.id, '2026-02-04T00:00:00+07:00')
  assert.deepEqual(journal.version.predecessor, {
    id: journal.version.supersedes_version_id, farming_log_id: correctedLog.id, version_number: 1,
  })
  assert.equal(trace.trace.transports[0].recipientName, distributor.user.organization.name)
  assert.equal(Number(trace.trace.transports[0].quantity), 6)
  assert.equal(Number(trace.trace.transports[0].receivedQuantity), 5.5)
  assert.equal(trace.trace.transports[0].receiptOutcome, 'PARTIAL')
  assert.equal(Number(trace.trace.packaging[0].quantity), 5)
  assert.equal(trace.trace.packaging[0].inspectionResult, packagingInput.inspectionResult)
  assert.equal(trace.trace.packaging[0].blockchainStatus, 'SUCCESS')
  assert.equal(trace.trace.packaging[0].verificationStatus, 'MATCH')
  assert.equal(Object.hasOwn(trace.trace.packaging[0], 'transactionHash'), false)
  assert.equal(Object.hasOwn(trace.trace.proof, 'transactionHash'), false)

  const secondTrip = (await api('POST', `${batchPath}/${batch.id}/lots/${finalLot.id}/transports`, farmer.token, {
    requestId: randomUUID(), recipientOrganizationId: wrongDistributor.user.organization_id, quantity: 1.5,
    transportDate: '2026-02-04T02:00:00Z', fromLocation: 'Cơ sở E2E', toLocation: 'Kho thứ hai',
  }, 201)).transport
  const secondPath = `/transports/${secondTrip.id}`
  await api('POST', `${secondPath}/claim`, transporter.token, {})
  await api('PATCH', `${secondPath}/status`, transporter.token, { status: 'IN_TRANSIT', vehicle: 'XE-E2E', driver: 'Tài xế E2E' })
  await api('POST', `${secondPath}/tracking-updates`, transporter.token, {
    trackingStatus: 'PICKED_UP', location: 'Cơ sở E2E', temperature: 4,
  }, 201)
  await api('POST', `${secondPath}/tracking-updates`, transporter.token, {
    trackingStatus: 'DELIVERED_REPORTED', location: 'Kho thứ hai', temperature: 4,
    deliveryProofUrl: 'https://res.cloudinary.com/seafood-test/image/upload/v1/evidence.jpg',
  }, 201)
  await api('POST', `${secondPath}/confirm-delivery`, wrongDistributor.token, { receiptOutcome: 'FULL', receivedQuantity: 1.5 })
  assert.equal((await api('GET', `${secondPath}/qr`, wrongDistributor.token)).qr, null)
  await api('POST', `${secondPath}/packaging`, wrongDistributor.token, { ...packagingInput, quantity: 1.5, specification: 'Hộp 750 g' })
  const secondIssue = () => api('POST', `${secondPath}/qr`, wrongDistributor.token, {})
  const [secondIssued, secondReplay] = await Promise.all([secondIssue(), secondIssue()])
  const secondCode = secondIssued.qr.trace_code
  assert.notEqual(secondCode, code)
  assert.equal(secondReplay.qr.trace_code, secondCode)
  const secondTrace = (await api('GET', `/public/trace/${secondCode}`, null)).trace
  assert.deepEqual(secondTrace.transports.map(item => item.code), [secondTrip.transport_code])
  assert.deepEqual(secondTrace.packaging.map(item => item.specification), ['Hộp 750 g'])
  const firstTrace = (await api('GET', `/public/trace/${code}`, null)).trace
  assert.deepEqual(firstTrace.transports.map(item => item.code), [trip.transport_code])
  assert.deepEqual(firstTrace.packaging.map(item => item.specification), ['Túi 500 g'])
  await api('POST', `${secondPath}/qr/revoke`, wrongDistributor.token, { traceCode: code, reason: 'Mã của chuyến khác' }, 409)
  const privateReport = await api('GET', `/lots/${finalLot.id}/report`, farmer.token)
  assert.ok(privateReport.history.length)
  const publicReport = await api('GET', `/public/trace/${code}/report`, null)
  assert.equal(publicReport.history, undefined)
  pass('QR publication is idempotent; public proof MATCH and private/public report boundaries')

  const [storedProof] = await rows('blockchain_records', { event_id: finalLot.blockchain_event_id })
  assert.ok(storedProof.signed_transaction)
  const batchDetail = await api('GET', `/batches/${batch.id}`, farmer.token)
  const batchProof = batchDetail.blockchain.find((record) => record.event_id === finalLot.blockchain_event_id)
  const harvestList = await api('GET', `${batchPath}/${batch.id}/harvests`, farmer.token)
  const harvestProof = harvestList.items.find((lot) => lot.id === finalLot.id)?.blockchain
  for (const proof of [batchProof, harvestProof]) {
    assert.ok(proof)
    assert.equal(proof.transaction_hash, storedProof.transaction_hash)
    assert.equal(Object.hasOwn(proof, 'signed_transaction'), false)
    assert.equal(Object.hasOwn(proof, 'signer_address'), false)
  }
  for (const [role, token] of [['anon', jwt('anon')], ['authenticated', farmer.token]]) {
    const direct = await fetch('http://127.0.0.1:6541/rest/v1/blockchain_records?select=id&limit=1', {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000),
    })
    const body = await direct.json()
    assert.equal(direct.status, role === 'anon' ? 401 : 403)
    assert.equal(body.code, '42501')
  }
  pass('proof APIs omit signed transactions and direct browser roles cannot read blockchain_records')

  // Real browser renders production/list/report pages and produces an actual PDF.
  frontend = spawn(
    process.execPath,
    [
      vite, 'preview', '--outDir', frontendBuild,
      '--host',
      '127.0.0.1',
      '--port',
      '6545',
      '--strictPort',
    ],
    {
      cwd: frontendDir,
      env: frontendEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  )
  frontend.stderr.on('data', (value) => process.stderr.write(value))
  frontend.stdout.on('data', () => {})
  await ready(webUrl)
  const { chromium } = require('@playwright/test')
  browser = await chromium.launch(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {})
  const page = await browser.newPage()
  const errors = []
  function watchBrowser(target) {
    target.on('pageerror', (error) => errors.push(error.message))
    target.on('response', response => {
      if (response.status() >= 500 && response.url().startsWith(apiUrl)) {
        errors.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`)
      }
    })
  }
  watchBrowser(page)
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 850 } })
  try {
    await adminContext.addInitScript(token => localStorage.setItem('seafood_provenance_token', token), admin.token)
    const adminPage = await adminContext.newPage()
    watchBrowser(adminPage)
    const adminViews = [
      ['/admin', 'Tổng quan hệ thống'],
      ['/admin/users', 'Quản lý tài khoản'],
      ['/admin/units', 'Quản lý đơn vị'],
      ['/admin/farming', 'Giám sát nuôi trồng'],
      ['/admin/lots', 'Giám sát lô thủy sản'],
      [`/admin/trace?code=${code}`, 'Truy xuất nguồn gốc'],
      ['/admin/blockchain', 'Giám sát Blockchain'],
      ['/admin/reports?from=2026-02-01&to=2026-02-28', 'Báo cáo & thống kê'],
    ]
    for (const [route, title] of adminViews) {
      await adminPage.goto(webUrl + route)
      const view = adminPage.locator('.admin-page')
      await view.getByRole('heading', { name: title, exact: true }).waitFor()
      await adminPage.waitForFunction(() => {
        const page = document.querySelector('.admin-page')
        return page && !page.querySelector('[aria-busy="true"]')
      })
      assert.equal(await view.getByRole('alert').count(), 0, title)
    }
    const downloaded = adminPage.waitForEvent('download')
    await adminPage.getByRole('button', { name: 'Xuất CSV' }).click()
    assert.equal((await downloaded).suggestedFilename(), 'san-luong-2026-02-01-2026-02-28.csv')
    await adminPage.goto(webUrl + '/admin/units')
    await adminPage.getByRole('row').filter({ hasText: org.name }).getByRole('cell').last().click()
    await adminPage.waitForURL(`**/admin/units/${org.id}`)
    await adminPage.getByRole('link', { name: 'Xem cơ sở' }).click()
    await adminPage.getByRole('row').filter({ hasText: farm.farm_name }).getByRole('cell').last().click()
    await adminPage.waitForURL(`**/admin/farming/farms/${farm.id}`)
    await adminPage.getByRole('row').filter({ hasText: pond.pond_name }).getByRole('cell').last().click()
    await adminPage.waitForURL(`**/admin/farming/ponds/${pond.id}`)
    await adminPage.getByRole('row').filter({ hasText: batch.batch_code }).getByRole('cell').last().click()
    await adminPage.waitForURL(`**/admin/farming/batches/${batch.id}`)
    await adminPage.setViewportSize({ width: 390, height: 844 })
    await adminPage.goto(webUrl + '/admin/lots')
    await adminPage.locator('.admin-page .admin-table').waitFor()
    assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    const lotRow = adminPage.getByRole('row').filter({ has: adminPage.getByRole('link', { name: `Xem hồ sơ ${finalLot.lot_code}`, exact: true }) })
    await lotRow.locator('a').filter({ hasText: 'Đang công khai' }).first().click()
    await adminPage.waitForURL(/\/admin\/trace\?code=/)
    await adminPage.goBack()
    await lotRow.getByRole('cell').filter({ hasText: '7,5 kg' }).click()
    await adminPage.waitForURL(`**/admin/trace/${finalLot.id}`)
  } finally {
    await adminContext.close()
  }
  pass('all eight admin browser views, filtered CSV export and mobile lot layout')
  await page.goto(`${webUrl}/login`)
  assert.ok(await page.locator('.auth-brand img').evaluate(image => image.naturalWidth > 0))
  const favicon = new URL(await page.locator('link[rel="icon"]').getAttribute('href'), page.url())
  assert.equal(favicon.origin, new URL(webUrl).origin)
  assert.equal(favicon.pathname, '/logo.png')
  await page.locator('input[type=email]').fill(farmer.email)
  await page.locator('input[type=password]').fill(farmer.password)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL(`${webUrl}/`)
  await page.getByRole('heading', { name: 'Xin chào, Test FARMER', exact: true }).waitFor()
  assert.ok(await page.locator('.brand-badge img').evaluate(image => image.naturalWidth > 0))
  await page.goto(`${webUrl}/quan-ly/ao-nuoi?from=bookmark`)
  await page.waitForURL(`${webUrl}/management/ponds?from=bookmark`)
  await page.getByRole('heading', { name: 'Ao nuôi', exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  const staffPath = `${webUrl}/organizations/${org.id}/staff`
  const browserEmployeeEmail = `staff-ui-${randomUUID()}@seafood.test`
  const browserEmployeeName = 'Nhân viên qua trình duyệt'
  const browserEmployeePassword = 'Browser-staff-password-123!'
  await page.goto(staffPath)
  await page.getByRole('heading', { name: 'Quản lý nhân viên', exact: true }).waitFor()
  const addEmployee = page.getByRole('button', { name: 'Thêm nhân viên', exact: true })
  await addEmployee.click()
  const staffDialog = page.getByRole('dialog')
  await staffDialog.getByRole('button', { name: 'Thêm và gửi email' }).waitFor()
  await page.keyboard.press('Escape')
  await staffDialog.waitFor({ state: 'hidden' })
  await addEmployee.click()
  await staffDialog.getByLabel('Họ và tên').fill(browserEmployeeName)
  await staffDialog.getByLabel('Email nhân viên').fill(browserEmployeeEmail)
  await staffDialog.getByLabel('Cơ sở làm việc').selectOption(farm.id)
  await staffDialog.getByRole('button', { name: 'Thêm và gửi email' }).click()
  const browserEmployeeRow = page.getByRole('listitem').filter({ hasText: browserEmployeeEmail })
  await browserEmployeeRow.getByText('Chờ xác nhận', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

  const employeeContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const employeePage = await employeeContext.newPage()
  watchBrowser(employeePage)
  try {
    const link = await staffLink(browserEmployeeEmail)
    const activationPath = `${webUrl}${staffActivationPath}`
    await employeePage.goto(link.href)
    await employeePage.waitForURL(activationPath)
    const passwordBox = employeePage.getByLabel('Mật khẩu mới', { exact: true })
    await passwordBox.waitFor({ timeout: 8000 }).catch(async error => {
      throw new Error(`Staff password step missing. ${await employeePage.locator('.activation-card').innerText({ timeout: 1000 })}`, { cause: error })
    })
    await employeePage.reload()
    await passwordBox.fill(browserEmployeePassword)
    await employeePage.getByLabel('Nhập lại mật khẩu', { exact: true }).fill(browserEmployeePassword)
    await employeePage.getByRole('button', { name: 'Đặt mật khẩu và tiếp tục' }).click()
    await employeePage.getByText(org.name, { exact: true }).waitFor()
    await employeePage.getByText(farm.farm_name, { exact: true }).waitFor()
    await employeePage.getByRole('button', { name: 'Xác nhận', exact: true }).click()
    await employeePage.waitForURL(`${webUrl}/`)
    await employeePage.getByRole('heading', { name: `Xin chào, ${browserEmployeeName}`, exact: true }).waitFor()
    await employeePage.getByRole('heading', { name: 'Chưa được giao ao', exact: true }).waitFor()
    const browserToken = await employeePage.evaluate(() => localStorage.getItem('seafood_provenance_token'))
    assert.ok(browserToken)
    await api('GET', batchPath, browserToken, undefined, 404)

    await page.goto(`${staffPath}?farm=${farm.id}&pond=${pond.id}`)
    await browserEmployeeRow.getByRole('button', { name: 'Quyền theo ao', exact: true }).click()
    const pondGrants = page.getByRole('group', { name: `Quyền tại ${pond.pond_name}`, exact: true })
    await page.locator('details > summary').filter({ hasText: pond.pond_name }).first().waitFor()
    if (!(await pondGrants.isVisible())) {
      await page.locator('details > summary').filter({ hasText: pond.pond_name }).first().click()
    }
    await pondGrants.getByLabel('Xem hồ sơ ao').check()
    assert.equal(await pondGrants.getByLabel('Sửa nhật ký').isChecked(), false)
    await pondGrants.getByLabel('Xem hồ sơ ao').click()
    const removeRead = page.getByRole('dialog', { name: 'Bỏ quyền xem ao' })
    await removeRead.waitFor()
    await page.keyboard.press('Escape')
    await removeRead.waitFor({ state: 'hidden' })
    assert.equal(await pondGrants.getByLabel('Xem hồ sơ ao').isChecked(), true)
    await page.getByRole('button', { name: 'Lưu quyền', exact: true }).click()
    await page.getByText('Đã cập nhật quyền theo ao.', { exact: true }).waitFor()
    await api('GET', batchPath, browserToken)
    await api('POST', '/farming-logs', browserToken, logInput, 404)
    await employeePage.reload()
    await employeePage.getByRole('navigation', { name: 'Điều hướng nhanh' })
      .getByRole('button', { name: 'Sản xuất', exact: true }).click()
    await employeePage.getByRole('dialog', { name: 'Sản xuất', exact: true })
      .getByRole('link', { name: 'Ao được giao', exact: true }).click()
    await employeePage.waitForURL(`${webUrl}/farms/${farm.id}/ponds`)
    await employeePage.getByRole('heading', { name: 'Ao nuôi', exact: true }).waitFor()
    await employeePage.goto(`${webUrl}/lots/${finalLot.id}/report`)
    await employeePage.getByRole('heading', { name: 'Báo cáo kết quả truy xuất' }).waitFor()

    await page.getByRole('button', { name: 'Kết thúc việc làm', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận kết thúc', exact: true }).click()
    await page.getByText('Đã nghỉ', { exact: true }).waitFor()
    await api('GET', batchPath, browserToken, undefined, 404)
    await employeePage.goto(`${webUrl}/profile`)
    await employeePage.getByRole('heading', { name: 'Hồ sơ cá nhân', exact: true }).waitFor()
    await employeePage.getByText(browserEmployeeEmail, { exact: true }).last().waitFor()

    await requestStaff(stranger, otherOrg, foreignFarm, browserEmployeeEmail, browserEmployeeName)
    const transferLink = await staffLink(browserEmployeeEmail, link)
    const legacyCallback = new URL(transferLink.searchParams.get('redirect_to'))
    legacyCallback.pathname = '/xac-nhan-noi-lam-viec'
    transferLink.searchParams.set('redirect_to', legacyCallback.href)
    await employeePage.evaluate(() => localStorage.removeItem('seafood_provenance_token'))
    await employeePage.goto(transferLink.href)
    await employeePage.waitForURL(activationPath)
    await employeePage.getByText(otherOrg.name, { exact: true }).waitFor()
    await employeePage.getByText(foreignFarm.farm_name, { exact: true }).waitFor()
    await employeePage.getByRole('button', { name: 'Xác nhận', exact: true }).click()
    await employeePage.waitForURL(`${webUrl}/`)
    await employeePage.getByRole('heading', { name: 'Chưa được giao ao', exact: true }).waitFor()
  } finally {
    await employeeContext.close()
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  pass('mobile staff UI delivers and activates an account, grants pond READ, ends employment and accepts a transfer')
  await page.goto(`${webUrl}/farms/${farm.id}/ponds/${pond.id}/batches/${batch.id}/logs`)
  const logStatusTabs = page.getByRole('group', { name: 'Lọc theo trạng thái' })
  const confirmedTab = logStatusTabs.getByRole('button', { name: 'Đã xác nhận', exact: true })
  await confirmedTab.click()
  assert.equal(await confirmedTab.getAttribute('aria-pressed'), 'true')
  await logStatusTabs.getByRole('button', { name: 'Tất cả', exact: true }).click()
  await page.getByRole('button', { name: /Kiểm tra Blockchain/ }).click()
  await page.getByRole('heading', { name: 'Đối soát Blockchain', exact: true }).waitFor()
  await page.getByText('Khớp dữ liệu', { exact: true }).first().waitFor()
  const recheck = page.waitForResponse(response => response.url().endsWith(`/farming-logs/batch/${batch.id}/verify`) && response.ok())
  await page.getByRole('button', { name: 'Kiểm tra lại Blockchain', exact: true }).click()
  await recheck
  await page.getByText('Khớp dữ liệu', { exact: true }).first().waitFor()

  const { RPC_CACHE_TTL_MS } = require('../src/modules/blockchain/integrity-reader')
  // The local proof must be cold before taking the RPC offline.
  await delay(RPC_CACHE_TTL_MS)
  const batchCheck = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Đối soát Blockchain', exact: true }),
  })
  const batchVerifyUrl = `${apiUrl}/farming-logs/batch/${batch.id}/verify`
  const retryBatchCheck = batchCheck.getByRole('button', { name: 'Kiểm tra lại Blockchain', exact: true })
  const requestGate = Promise.withResolvers()
  await page.route(batchVerifyUrl, async route => {
    await requestGate.promise
    await route.continue()
  }, { times: 1 })
  rpcProxy.setOffline(true)
  try {
    const offline = page.waitForResponse(response => response.url() === batchVerifyUrl && response.ok())
    try {
      await retryBatchCheck.click()
      const loading = batchCheck.locator('button.va-button--loading')
      await loading.waitFor()
      assert.equal(await loading.isDisabled(), true)
    } finally { requestGate.resolve() }
    const result = await (await offline).json()
    assert.equal(result.summary.unavailable, 1)
    assert.equal(result.details.find(item => item.id === correctedLog.id).currentIntegrity.verificationStatus, 'UNAVAILABLE')
    await batchCheck.getByText('Không thể xác thực', { exact: true }).first().waitFor()
    await batchCheck.locator('.internal-counts > div').filter({ hasText: 'Chưa xác thực' })
      .locator('dd').filter({ hasText: /^[1-9]\d*$/ }).waitFor()
    assert.equal(await retryBatchCheck.isEnabled(), true)
  } finally { rpcProxy.setOffline(false) }
  await ready(process.env.BLOCKCHAIN_RPC_URL, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
  const recovery = page.waitForResponse(response => response.url() === batchVerifyUrl && response.ok())
  await retryBatchCheck.click()
  const recovered = await (await recovery).json()
  assert.equal(recovered.summary.verified, 1)
  assert.equal(recovered.details.find(item => item.id === correctedLog.id).currentIntegrity.verificationStatus, 'MATCH')
  await batchCheck.locator('.internal-counts > div').filter({ hasText: 'Khớp dữ liệu' })
    .locator('dd').filter({ hasText: /^([1-9]\d*)\/\1$/ }).waitFor()
  await batchCheck.locator('.verify-entry').getByText('Khớp dữ liệu', { exact: true }).first().waitFor()

  await page.goto(`${webUrl}/farms/${farm.id}/ponds/${pond.id}/batches/${batch.id}/logs?logId=${correctedLog.id}`)
  await page.locator('dialog.log-drawer[open]').getByRole('button', { name: 'Lịch sử', exact: true }).click()
  const logHistory = page.getByRole('dialog').filter({ hasText: 'Lịch sử phiên bản' })
  rpcProxy.setOffline(true)
  try {
    async function checkHistory(name) {
      const response = page.waitForResponse(result =>
        result.url().endsWith(`/farming-logs/${correctedLog.id}/history?verify=true`) && result.ok())
      await logHistory.getByRole('button', { name, exact: true }).click()
      return (await (await response).json()).items.find(version => version.version_number === 1).integrity.verificationStatus
    }
    let verified = await checkHistory('Kiểm tra Blockchain')
    if (verified === 'MATCH') {
      // A report can share this proof until the 30-second cache expires.
      await delay(RPC_CACHE_TTL_MS)
      verified = await checkHistory('Kiểm tra lại Blockchain')
    }
    assert.equal(verified, 'UNAVAILABLE')
    await logHistory.getByText('Không thể xác thực', { exact: true }).first().waitFor()
  } finally { rpcProxy.setOffline(false) }
  await ready(process.env.BLOCKCHAIN_RPC_URL, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
  pass('browser log verification distinguishes a matching version, recheck and an unavailable RPC')
  pass('browser batch verification shows loading and RPC outage, then recovers on recheck')
  await page.setViewportSize({ width: 390, height: 844 })
  const pondBatchesUrl = `${webUrl}/farms/${farm.id}/ponds/${pond.id}/batches`
  await page.goto(`${pondBatchesUrl}/${batch.id}/logs?logId=${correctedLog.id}`)
  const logDrawer = page.locator('dialog.log-drawer[open]')
  await logDrawer.getByRole('heading', { name: 'Nội dung nhật ký' }).waitFor()
  await page.keyboard.press('Escape')
  await logDrawer.waitFor({ state: 'hidden' })
  await page.goto(`${pondBatchesUrl}?harvest=${batch.id}&view=lots`)
  const harvestLot = page.locator('.lot-list > details').filter({
    has: page.locator('summary').getByText(finalLot.lot_code, { exact: true }),
  })
  await harvestLot.locator(':scope > summary').click()
  const lotTransport = harvestLot.getByRole('button', { name: /Vận chuyển lô|Lịch sử vận chuyển/ })
  await lotTransport.click()
  const transportHero = page.locator('#lot-transport-hero')
  await transportHero.getByRole('heading', { name: /^(Vận chuyển lô|Lịch sử vận chuyển)$/ }).waitFor()
  await transportHero.getByText(`Lô ${finalLot.lot_code}`, { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 1)
  await page.getByRole('button', { name: 'Quay lại lô hàng', exact: true }).click()
  await lotTransport.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  pass('mobile deep links open the selected log and lot transport returns on a single dialog surface')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${webUrl}/lots`)
  await page.getByTitle(finalLot.lot_code, { exact: true }).waitFor()
  await page.getByRole('searchbox').fill(finalLot.lot_code)
  await page.getByRole('button', { name: /Tìm lô hàng/ }).click()
  await page.waitForURL(/search=/)
  const reportLot = page.locator('.lot-results > details').filter({
    has: page.getByTitle(finalLot.lot_code, { exact: true }),
  })
  await reportLot.locator(':scope > summary').click()
  await reportLot.getByRole('link', { name: 'Báo cáo truy xuất', exact: true }).click()
  await page.getByRole('heading', { name: 'Báo cáo kết quả truy xuất' }).waitFor()
  await page.getByRole('navigation', { name: 'Các mục báo cáo' }).waitFor()
  assert.match(await page.getByRole('link', { name: /Danh sách lô hàng/ }).getAttribute('href'), /search=/)
  const reportHarvest = page.locator('#report-harvest .integrity-row').filter({ hasText: 'Hồ sơ lúc thu hoạch' })
  await reportHarvest.getByText('Khớp dữ liệu', { exact: true }).waitFor()
  await reportHarvest.getByText(/^Kiểm tra lúc/).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  const reportBottomNav = page.locator('.farming-workspace .farmer-bottom-nav')
  await reportBottomNav.waitFor()
  await page.emulateMedia({ media: 'print' })
  try {
    await reportBottomNav.waitFor({ state: 'hidden' })
  } finally {
    await page.emulateMedia({ media: null })
  }
  await reportBottomNav.waitFor()
  await page.setViewportSize({ width: 1280, height: 900 })
  const pdf = await page.pdf({ format: 'A4', printBackground: true })
  assert.ok(pdf.length > 1000)
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.ok(pdf.toString('latin1').includes('/Subtype /Image'), 'report PDF embeds the official logo image')
  await page.goto(`${webUrl}/statistics/production`)
  await page.getByText('20 kg', { exact: true }).first().waitFor()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: /Xuất CSV/ }).click()
  const download = await downloading
  const stream = await download.createReadStream(),
    chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  assert.match(Buffer.concat(chunks).toString('utf8'), /"Tổng sản lượng \(kg\)","20"/)
  await page.setViewportSize({ width: 390, height: 844 })
  const publicPage = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await publicPage.clock.install()
  watchBrowser(publicPage)
  const harvest = publicPage.locator('#harvest')
  const harvestSnapshot = harvest.locator('.integrity-row').filter({
    has: publicPage.getByText('Hồ sơ lúc thu hoạch', { exact: true }),
  })
  await delay(RPC_CACHE_TTL_MS)
  const releaseRpc = rpcProxy.hold()
  const coldQr = `${apiUrl}/public/trace/${code}?verification=progressive`
  const pollQr = coldQr.replace('progressive', 'poll')
  let qrReads = 0
  let coldPollReads = 0
  const countReads = request => { if (request.url() === coldQr) qrReads++ }
  const countPolls = request => { if (request.url() === pollQr) coldPollReads++ }
  publicPage.on('request', countReads)
  publicPage.on('request', countPolls)
  try {
    await publicPage.goto(`${webUrl}/trace/${code}`)
    await publicPage.getByRole('heading', { name: 'Hành trình của sản phẩm' }).waitFor()
    await harvest.locator(':scope > summary').click()
    await harvestSnapshot.getByText('Đang đối soát', { exact: true }).waitFor()
    await publicPage.evaluate(() => { window.qrLoaded = true })
  } finally { releaseRpc() }
  await harvestSnapshot.getByText('Khớp dữ liệu', { exact: true }).waitFor()
  assert.deepEqual(await publicPage.locator('.trace-item').evaluateAll(items => items.map(item => item.id)),
    ['origin', 'care', 'harvest', 'journey', 'packaging-title'])
  const harvestReceipt = harvest.locator('.trip')
  assert.equal(await harvestReceipt.count(), 1)
  await harvestReceipt.getByRole('heading', { name: trip.transport_code, exact: true }).waitFor()
  const receiptWeights = [['Khối lượng gửi', '6 kg'], ['Khối lượng thực nhận', '5,5 kg']]
  for (const [label, weight] of receiptWeights) {
    const field = harvestReceipt.locator('.receipt-facts > div').filter({
      has: publicPage.getByText(label, { exact: true }),
    })
    await field.getByText(weight, { exact: true }).waitFor()
  }
  assert.match(await harvestReceipt.innerText(), /Chênh lệch \(thực nhận trừ gửi\)\s*-0,5 kg/)
  await harvestReceipt.getByText('Xác thực thực nhận trên Blockchain', { exact: true }).waitFor()
  assert.equal(await harvestReceipt.getByText(secondTrip.transport_code, { exact: true }).count(), 0)
  assert.equal(await publicPage.evaluate(() => window.qrLoaded), true)
  assert.equal(qrReads, 1)
  assert.ok(coldPollReads >= 1 && coldPollReads <= 5)
  publicPage.off('request', countReads)
  publicPage.off('request', countPolls)
  pass('cold public QR renders while RPC is held and updates proof in place without reload')
  assert.ok(await publicPage.locator('.trace-header .trace-brand img').evaluate(image => image.naturalWidth > 0))
  await publicPage.goto(`${webUrl}/trace/${code}/report`)
  await publicPage.waitForURL(`${webUrl}/trace/${code}`)
  await publicPage.getByRole('heading', { name: 'Hành trình của sản phẩm' }).waitFor()
  assert.ok(await publicPage.locator('.trace-header .trace-brand img').evaluate(image => image.naturalWidth > 0))
  assert.equal(await publicPage.locator('.report-document').count(), 0)
  assert.equal(await publicPage.getByRole('link', { name: /Lưu báo cáo|PDF/i }).count(), 0)
  assert.equal(await publicPage.getByRole('button', { name: /Lưu báo cáo|PDF/i }).count(), 0)
  const publicPackaging = publicPage.locator('#packaging-title')
  await publicPackaging.locator(':scope > summary').click()
  await publicPackaging.getByText(packagingInput.inspectionResult, { exact: true }).waitFor()
  const publicJourney = publicPage.locator('#journey')
  await publicJourney.locator(':scope > summary').click()
  const publicTrip = publicJourney.locator('.trip')
  assert.equal(await publicTrip.count(), 1)
  await publicTrip.getByRole('heading', { name: trip.transport_code, exact: true }).waitFor()
  for (const [label, weight] of receiptWeights) {
    await publicTrip.locator(':scope > p').filter({ hasText: label }).getByText(weight, { exact: true }).waitFor()
  }
  await publicTrip.locator('.timeline').waitFor()
  pass('browser login → lot search → private report/PDF → production; public report URL redirects on mobile')

  const visibility = hidden => publicPage.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)

  const statusUrl = `${apiUrl}/public/trace/${code}/status`
  const checkAgain = publicPage.getByRole('button', { name: 'Kiểm tra lại', exact: true })
  const nextQr = () => publicPage.waitForResponse(response => response.url() === coldQr)
  const nextStatus = () => publicPage.waitForResponse(response => response.url() === statusUrl)
  const prompt = publicPage.getByRole('textbox', { name: 'Câu hỏi của bạn' })
  const questionsUrl = `${apiUrl}/public/trace/${code}/questions`
  const sourceKey = (await api('GET', `/public/trace/${code}`, null)).trace.sourceKey
  await publicPage.route(questionsUrl, route => route.fulfill({ json: {
    status: 'ACTIVE', outcome: 'ANSWERED', answer: 'Câu trả lời kiểm thử.', dossierChanged: true,
    references: [{ section: 'lot-title', label: 'Lô thu hoạch', text: 'Nguồn kiểm thử', sourceKeys: [sourceKey] }],
  } }))
  let statusReads = 0
  let pollReads = 0
  const countPublic = request => {
    countReads(request)
    if (request.url() === statusUrl) statusReads++
    if (request.url() === pollQr) pollReads++
  }
  publicPage.on('request', countPublic)
  const afterInitial = qrReads
  const afterInitialPoll = pollReads
  const lastCheck = publicPage.locator('#integrity-overview > summary time')
  const checkedAt = await lastCheck.getAttribute('datetime')
  assert.ok(checkedAt)
  await publicPage.clock.pauseAt(new Date(await publicPage.evaluate(() => Date.now()) + 1000))

  // Advance the browser clock in intervals so each lightweight request completes.
  let statusMs = 0
  let backgroundRpc = 0
  const countRpc = () => { backgroundRpc++ }
  rpcProxy.on('request', countRpc)
  try {
    for (let i = 0; i < 18; i++) {
      const started = performance.now()
      const response = nextStatus()
      await publicPage.clock.fastForward(34_000)
      assert.equal((await response).ok(), true)
      statusMs += performance.now() - started
    }
  } finally {
    rpcProxy.off('request', countRpc)
  }
  assert.equal(qrReads, afterInitial)
  assert.equal(pollReads, afterInitialPoll)
  assert.equal(statusReads, 18)
  assert.equal(backgroundRpc, 0)
  assert.equal(await lastCheck.getAttribute('datetime'), checkedAt)
  console.log('QA QR', JSON.stringify({ elapsedBrowserMs: 612_000, dossierReads: qrReads - afterInitial,
    statusReads, backgroundRpc, meanStatusMs: Math.round(statusMs / statusReads) }))
  await visibility(true)
  const hiddenReads = statusReads
  await publicPage.clock.fastForward(34_000)
  assert.equal(statusReads, hiddenReads)
  const visible = nextStatus()
  await visibility(false)
  assert.equal((await visible).ok(), true)

  await publicPage.getByRole('button', { name: 'Hỏi AI về sản phẩm' }).click()
  for (let i = 0; i < 3; i++) {
    const response = publicPage.waitForResponse(questionsUrl)
    await prompt.fill('Lô này nặng bao nhiêu?')
    await publicPage.getByRole('button', { name: 'Gửi câu hỏi' }).click()
    await response
    await publicPage.getByText('Câu trả lời kiểm thử.').waitFor()
  }
  await publicPage.getByText('Hồ sơ cần cập nhật theo bằng chứng trợ lý vừa kiểm tra.').waitFor()
  await publicPage.getByRole('link', { name: 'Lô thu hoạch', exact: true }).click()
  await publicPage.waitForFunction(() => document.activeElement?.id === 'harvest')
  assert.equal(qrReads, afterInitial)
  assert.equal(pollReads, afterInitialPoll)
  await publicPage.getByRole('button', { name: 'Hỏi AI về sản phẩm' }).click()
  await prompt.fill('Câu hỏi đang nhập')
  await publicPage.getByRole('button', { name: 'Đóng trợ lý AI' }).click()

  await publicPage.route(coldQr, route => route.abort('connectionfailed'), { times: 1 })
  const failed = publicPage.waitForEvent('requestfailed', request => request.url() === coldQr)
  await checkAgain.click()
  assert.equal((await failed).failure().errorText, 'net::ERR_CONNECTION_FAILED')
  await publicPage.getByText('Cập nhật chưa hoàn tất. Đang hiển thị kết quả cũ.').waitFor()
  const staleTime = await lastCheck.getAttribute('datetime')
  assert.equal(staleTime, checkedAt)

  sql(`UPDATE public.harvest_lots SET quantity = quantity + 1 WHERE id = '${finalLot.id}'`)
  try {
    const settled = publicPage.waitForResponse(async response => {
      if (![coldQr, pollQr].includes(response.url()) || !response.ok()) return false
      const { trace } = await response.json()
      return Boolean(trace?.verificationCheckedAt)
    })
    // Start the update and check the visible section after its response arrives.
    const hold = Promise.withResolvers()
    await publicPage.route(coldQr, async route => {
      await hold.promise
      await route.continue()
    }, { times: 1 })
    await checkAgain.click()
    await publicJourney.evaluate(element => element.scrollIntoView({ behavior: 'instant' }))
    const before = await publicJourney.evaluate(element => element.getBoundingClientRect().top)
    hold.resolve()
    await publicPage.clock.resume()
    const { trace: refreshed } = await (await settled).json()
    assert.equal(refreshed.harvestCurrentIntegrity.verificationStatus, 'MISMATCH')
    await publicPage.waitForFunction(value => document.querySelector('#integrity-overview > summary time')?.dateTime === value, refreshed.verificationCheckedAt)
    assert.notEqual(await lastCheck.getAttribute('datetime'), staleTime)
    assert.equal(await publicJourney.getAttribute('open'), '')
    assert.equal(await publicPackaging.getAttribute('open'), '')
    const after = await publicJourney.evaluate(element => element.getBoundingClientRect().top)
    assert.ok(Math.abs(after - before) <= 1, `Journey moved from ${before} to ${after}`)
    await publicPage.getByRole('button', { name: 'Hỏi AI về sản phẩm' }).click()
    assert.equal(await prompt.inputValue(), 'Câu hỏi đang nhập')
    await publicPage.getByText('Câu trả lời kiểm thử.').waitFor()
    await publicPage.getByRole('link', { name: 'Lô thu hoạch', exact: true }).click()
    await publicPage.getByText('Nguồn tham chiếu chưa khớp hồ sơ đang hiển thị. Bấm Kiểm tra lại để cập nhật hồ sơ.', { exact: true }).waitFor()
    await publicPage.getByRole('button', { name: 'Đóng trợ lý AI' }).click()
  } finally {
    sql(`UPDATE public.harvest_lots SET quantity = quantity - 1 WHERE id = '${finalLot.id}'`)
  }
  const late = Promise.withResolvers()
  const captured = Promise.withResolvers()
  await publicPage.route(coldQr, async route => {
    const response = await route.fetch()
    captured.resolve()
    await late.promise
    await route.fulfill({ response }).catch(() => {})
  }, { times: 1 })
  await checkAgain.click()
  await captured.promise
  updatedPublication = await publication('CLOSE')
  publicationVersion = updatedPublication.qr.publication_version
  try {
    const closed = nextStatus()
    await publicPage.clock.fastForward(34_000)
    assert.equal((await (await closed).json()).status, 'CLOSED')
    await publicPage.getByRole('heading', { name: 'QR đã được đóng' }).waitFor()
    assert.equal(await publicPage.locator('#harvest, .trace-assistant').count(), 0)
  } finally {
    late.resolve()
    updatedPublication = await publication('REOPEN')
    publicationVersion = updatedPublication.qr.publication_version
  }
  const reopened = nextStatus()
  await publicPage.clock.fastForward(34_000)
  assert.equal((await (await reopened).json()).status, 'ACTIVE')
  await publicPage.getByRole('heading', { name: 'QR đang công khai' }).waitFor()
  assert.equal(await publicPage.locator('#harvest').count(), 0)
  const reopenedDossier = nextQr()
  await checkAgain.click()
  assert.equal((await (await reopenedDossier).json()).status, 'ACTIVE')
  await publicPage.getByRole('heading', { name: 'Hành trình của sản phẩm' }).waitFor()
  await publicPage.getByRole('button', { name: 'Hỏi AI về sản phẩm' }).waitFor()
  await publicPage.unroute(questionsUrl)
  publicPage.off('request', countPublic)
  pass('QR uses only publication status in the background, preserves context on explicit checks and discards late dossiers')

  const expiryPage = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await expiryPage.clock.install()
  await expiryPage.clock.pauseAt(new Date(await expiryPage.evaluate(() => Date.now()) + 1000))
  const activeQr = await api('GET', `/public/trace/${code}`, null)
  const expiresAt = new Date(await expiryPage.evaluate(() => Date.now()) + 10_000).toISOString()
  const releaseExpiry = Promise.withResolvers()
  const releaseAnswer = Promise.withResolvers()
  let expiryReads = 0
  await expiryPage.route(coldQr, async route => {
    if (++expiryReads === 1) return route.fulfill({ json: { ...activeQr, expiresAt } })
    return route.fulfill({ json: { ...activeQr, publicationVersion: activeQr.publicationVersion + 1 } })
  })
  await expiryPage.route(statusUrl, async route => {
    await releaseExpiry.promise
    return route.fulfill({ json: { status: 'ACTIVE', publicationVersion: activeQr.publicationVersion + 1 } })
  })
  await expiryPage.route(questionsUrl, async route => {
    await releaseAnswer.promise
    await route.fulfill({ json: { status: 'ACTIVE', publicationVersion: activeQr.publicationVersion,
      outcome: 'ANSWERED', answer: 'Câu trả lời đến sau khi hết hạn.', references: [] } }).catch(() => {})
  })
  try {
    await expiryPage.goto(`${webUrl}/trace/${code}`)
    await expiryPage.locator('#harvest').waitFor()
    await expiryPage.locator('.trace-assistant').waitFor()
    const aiInFlight = expiryPage.waitForRequest(questionsUrl)
    await expiryPage.getByRole('button', { name: 'Lô này được nuôi ở đâu?' }).click()
    await aiInFlight
    await expiryPage.clock.fastForward(10_000)
    await expiryPage.getByRole('heading', { name: 'QR đã hết hạn công khai' }).waitFor()
    assert.equal(await expiryPage.locator('#harvest, .trace-assistant').count(), 0)
    const expiredAnswer = expiryPage.waitForResponse(questionsUrl)
    releaseAnswer.resolve()
    await expiredAnswer
    assert.equal(await expiryPage.getByText('Câu trả lời đến sau khi hết hạn.').count(), 0)
    assert.equal(expiryReads, 1)
    const renewed = expiryPage.waitForResponse(statusUrl)
    await expiryPage.clock.fastForward(34_000)
    releaseExpiry.resolve()
    assert.equal((await (await renewed).json()).status, 'ACTIVE')
    await expiryPage.getByRole('heading', { name: 'QR đang công khai' }).waitFor()
    await expiryPage.getByRole('button', { name: 'Kiểm tra lại', exact: true }).click()
    await expiryPage.locator('#harvest').waitFor()
    await expiryPage.locator('.trace-assistant').waitFor()
  } finally {
    releaseExpiry.resolve()
    releaseAnswer.resolve()
    await expiryPage.close()
  }
  pass('QR hides its dossier and assistant at expiry while the server decides whether to show a renewed publication')

  const distributorPage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  watchBrowser(distributorPage)
  await distributorPage.goto(`${webUrl}/login`)
  await distributorPage.locator('input[type=email]').fill(distributor.email)
  await distributorPage.locator('input[type=password]').fill(distributor.password)
  await distributorPage.locator('button[type="submit"]').click()
  await distributorPage.waitForURL(`${webUrl}/distributor`)
  await distributorPage.getByRole('heading', { name: 'Tổng quan vận hành', exact: true }).waitFor()
  await waitDistributorView(distributorPage, 'overview')
  assert.equal(await distributorPage.locator('.dist-kpi').count(), 5)
  await distributorPage.getByRole('link', { name: /Chờ đóng gói/ }).waitFor()
  await distributorPage.getByRole('link', { name: /QR sắp hết hạn/ }).waitFor()
  await distributorScreenshot(distributorPage, '01-overview-desktop')
  await distributorPage.goto(`${webUrl}/receipts`)
  await distributorPage.getByRole('heading', { name: 'Hàng nhận', exact: true }).waitFor()
  await waitDistributorView(distributorPage, 'receipts')
  await distributorScreenshot(distributorPage, '02-receipts-desktop')
  const planned = distributorPage.getByRole('button', { name: /Chờ vận chuyển/ })
  await planned.click()
  await distributorPage.waitForURL(url => url.searchParams.get('status') === 'PLANNING')
  assert.equal(await planned.getAttribute('aria-pressed'), 'true')
  const statusFilter = distributorPage.getByLabel('Trạng thái', { exact: true })
  assert.equal(await statusFilter.inputValue(), 'PLANNING')
  await statusFilter.selectOption('DELIVERED')
  await distributorPage.waitForURL(url => url.searchParams.get('status') === 'DELIVERED')
  assert.equal(await distributorPage.getByRole('button', { name: /Đã nhận/ }).getAttribute('aria-pressed'), 'true')
  await distributorPage.getByRole('button', { name: 'Xóa bộ lọc' }).click()
  await distributorPage.waitForURL(url => !url.searchParams.has('status'))
  await distributorPage.goto(`${webUrl}/receipts/${trip.id}`)
  await distributorPage.getByRole('heading', { name: 'Chi tiết chuyến hàng', exact: true }).waitFor()
  await waitDistributorView(distributorPage, 'receipt-detail')
  await distributorScreenshot(distributorPage, '03-receipt-detail-desktop')
  await distributorPage.goto(`${webUrl}/distributor/packaging`)
  await distributorPage.getByRole('heading', { name: 'Đóng gói & kiểm định', exact: true }).waitFor()
  await waitDistributorView(distributorPage, 'packaging')
  await distributorScreenshot(distributorPage, '04-packaging-desktop')
  await distributorPage.goto(`${webUrl}/distributor/qr`)
  await distributorPage.getByRole('heading', { name: 'Danh sách mã QR', exact: true }).waitFor()
  await waitDistributorView(distributorPage, 'qr-list')
  await distributorScreenshot(distributorPage, '05-qr-list-desktop')
  await distributorPage.goto(`${webUrl}/distributor/qr/${code}`)
  await distributorPage.getByRole('heading', { name: 'Chi tiết mã QR', exact: true }).waitFor()
  await distributorPage.locator('.qr-figure img').waitFor()
  const qrNavigation = distributorPage.getByRole('navigation', { name: 'Điều hướng chính' })
  assert.equal(await qrNavigation.getByRole('link', { name: 'Danh sách mã QR', exact: true }).getAttribute('aria-current'), 'location')
  const qrDownloadPromise = distributorPage.waitForEvent('download')
  await distributorPage.getByRole('link', { name: 'Tải QR SVG' }).click()
  assert.equal((await qrDownloadPromise).suggestedFilename(), `qr-${code}.svg`)
  await distributorScreenshot(distributorPage, '06-qr-detail-desktop')

  const distributorViewports = [
    ['desktop-wide', { width: 1920, height: 1080 }], ['desktop', { width: 1440, height: 900 }],
    ['laptop', { width: 1366, height: 900 }], ['laptop-compact', { width: 1280, height: 900 }],
    ['tablet-wide', { width: 1024, height: 768 }], ['tablet', { width: 768, height: 1024 }],
    ['mobile', { width: 390, height: 844 }],
  ]
  const viewportEvents = []
  const requestPath = (url) => new URL(url).pathname
  distributorPage.on('console', message => {
    if (['warning', 'error'].includes(message.type())) {
      viewportEvents.push(`console ${message.type()}: ${message.text().slice(0, 300)}`)
    }
  })
  distributorPage.on('pageerror', error => viewportEvents.push(`pageerror: ${error.message}`))
  distributorPage.on('response', response => {
    if (response.status() >= 400 && response.url().startsWith(apiUrl + '/')) {
      viewportEvents.push(`API ${response.status()} ${response.request().method()} ${requestPath(response.url())}`)
    }
  })
  distributorPage.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') {
      viewportEvents.push(`request failed ${request.method()} ${requestPath(request.url())}: ${request.failure()?.errorText}`)
    }
  })
  for (const [viewportName, viewport] of distributorViewports) {
    await distributorPage.setViewportSize(viewport)
    for (const [name, route] of [
      ['overview', '/distributor'], ['receipts', '/receipts'], ['receipt-detail', `/receipts/${trip.id}`],
      ['packaging', '/distributor/packaging'], ['qr-list', '/distributor/qr'], ['qr-detail', `/distributor/qr/${code}`],
    ]) {
      viewportEvents.length = 0
      const navigation = []
      try {
        const response = await distributorPage.goto(`${webUrl}${route}`)
        for (let request = response?.request(); request; request = request.redirectedFrom()) {
          navigation.unshift(requestPath(request.url()))
        }
        await distributorPage.locator('.dist').waitFor()
        await waitDistributorView(distributorPage, name)
        assert.ok(await distributorPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${viewportName} layout has no page-level horizontal overflow`)
      } catch (cause) {
        const render = await distributorPage.evaluate(() => {
          const root = document.querySelector('.dist')
          const text = selector => [...document.querySelectorAll(selector)].map(node => node.textContent.trim().slice(0, 150)).slice(0, 5)
          return {
            ready: document.readyState,
            workspace: document.querySelector('#app > div')?.className,
            root: root && { display: getComputedStyle(root).display, visible: root.getClientRects().length > 0 },
            loading: !!document.querySelector('.loading-state'),
            headings: text('h1, h2'),
            alerts: text('[role="alert"]'),
          }
        }).catch(error => ({ error: error.message }))
        throw new Error(`Distributor ${name} ${viewportName} (${viewport.width}×${viewport.height}) failed: ${JSON.stringify({
          route, actualUrl: distributorPage.url(), navigation, render, events: viewportEvents.slice(-15),
        })}`, { cause })
      }
      if (['tablet', 'mobile'].includes(viewportName)) await distributorScreenshot(distributorPage, `${viewportName}-${name}`)
    }
  }
  const mobileNavigation = distributorPage.getByRole('navigation', { name: 'Điều hướng nhanh' })
  assert.equal(await mobileNavigation.getByRole('link').count(), 4)
  assert.equal(await mobileNavigation.getByRole('button').count(), 1)
  assert.equal(await mobileNavigation.getByRole('link', { name: 'QR', exact: true }).getAttribute('aria-current'), 'location')
  for (const [name, pathname, heading] of [
    ['Tổng quan', '/distributor', 'Tổng quan vận hành'], ['Hàng nhận', '/receipts', 'Hàng nhận'],
    ['Đóng gói', '/distributor/packaging', 'Đóng gói & kiểm định'], ['QR', '/distributor/qr', 'Danh sách mã QR'],
  ]) {
    const tab = mobileNavigation.getByRole('link', { name, exact: true })
    await tab.click()
    await distributorPage.waitForURL(`${webUrl}${pathname}`)
    await distributorPage.getByRole('heading', { name: heading, exact: true }).waitFor()
    assert.equal(await tab.getAttribute('aria-current'), 'location')
    assert.match(await tab.getAttribute('class'), /\bactive\b/)
    assert.equal(await mobileNavigation.locator('.active').count(), 1)
  }
  const more = mobileNavigation.getByRole('button', { name: 'Thêm', exact: true })
  const moreSheet = distributorPage.getByRole('dialog', { name: 'Thêm', exact: true })
  await more.click()
  await moreSheet.getByRole('link', { name: 'In nhãn sản phẩm', exact: true }).waitFor()
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
  await distributorPage.keyboard.press('Escape')
  await moreSheet.waitFor({ state: 'hidden' })
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  await more.click()
  await moreSheet.getByRole('link', { name: 'In nhãn sản phẩm', exact: true }).click()
  await distributorPage.waitForURL(`${webUrl}/distributor/labels`)
  await distributorPage.getByRole('heading', { name: 'In nhãn sản phẩm' }).waitFor()
  await moreSheet.waitFor({ state: 'hidden' })
  assert.equal(await more.getAttribute('aria-current'), 'location')
  assert.match(await more.getAttribute('class'), /\bactive\b/)
  await checkDistributorDateFilters(distributorPage)
  const androidPage = await browser.newPage({ viewport: { width: 390, height: 844 }, storageState: await distributorPage.context().storageState() })
  await androidPage.addInitScript(() => { window.androidBridge = {} })
  watchBrowser(androidPage)
  try { await checkDistributorDateFilters(androidPage, true) } finally { await androidPage.close() }

  await distributorPage.setViewportSize({ width: 1440, height: 900 })
  await mobileNavigation.waitFor({ state: 'hidden' })
  const desktopReceipts = qrNavigation.getByRole('link', { name: 'Hàng nhận', exact: true })
  assert.equal(await desktopReceipts.getAttribute('aria-current'), 'page')
  await qrNavigation.getByRole('link', { name: 'Đóng gói & kiểm định', exact: true }).click()
  await distributorPage.waitForURL(`${webUrl}/distributor/packaging`)
  await desktopReceipts.click()
  await distributorPage.waitForURL(`${webUrl}/receipts`)
  pass('distributor renders 42 route and viewport combinations, navigates on desktop and mobile, and applies date filters inside the mobile sheet')

  await distributorPage.goto(`${webUrl}/distributor/labels?qr=${code}`)
  await distributorPage.getByRole('heading', { name: 'In nhãn sản phẩm' }).waitFor()
  await distributorPage.locator('summary').filter({ hasText: 'Cài đặt nâng cao' }).click()
  await distributorPage.getByLabel('Tên thương mại (tùy chọn)').waitFor({ timeout: 30000 })
  const labelPreview = distributorPage.locator('#label-live-preview svg')
  await labelPreview.waitFor({ timeout: 30000 })
  assert.ok(await labelPreview.locator('image').count())
  await distributorPage.getByRole('combobox', { name: 'Khổ nhãn' }).selectOption({ label: '100 × 150 mm' })
  await distributorScreenshot(distributorPage, '07-label-editor-desktop')
  for (const [viewportName, viewport] of distributorViewports) {
    await distributorPage.setViewportSize(viewport)
    assert.ok(await distributorPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `label editor ${viewportName} layout has no page-level horizontal overflow`)
    if (['tablet', 'mobile'].includes(viewportName)) await distributorScreenshot(distributorPage, `${viewportName}-label-editor`)
  }
  await distributorPage.setViewportSize({ width: 1280, height: 900 })
  await distributorPage.getByLabel('Tên thương mại (tùy chọn)').fill('Tôm sú E2E qua trình duyệt')
  const saveButton = distributorPage.getByRole('button', { name: 'Lưu phiên bản', exact: true })
  assert.ok(await saveButton.isEnabled(), 'label should fit before saving: ' +
    (await distributorPage.locator('[role="alert"]').allTextContents()).join(' | '))
  const labelPosts = []
  const trackLabelPost = request => {
    if (request.method() === 'POST' && request.url().includes('/distributor/labels/')) labelPosts.push(request.url())
  }
  distributorPage.on('request', trackLabelPost)
  const saveResponsePromise = distributorPage.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().includes(`/distributor/labels/${encodeURIComponent(code)}/versions`),
  { timeout: 30000 }).catch(() => null)
  await saveButton.click()
  distributorPage.off('request', trackLabelPost)
  const addToPrint = distributorPage.getByRole('button', { name: /Thêm vào danh sách in/ })
  const saveResponse = await saveResponsePromise
  assert.ok(saveResponse, `saving the label version should send and receive the version API request; POSTs: ${labelPosts.join(' | ')}; page errors: ${errors.join(' | ')}`)
  const saveBody = await saveResponse.json().catch(() => null)
  assert.equal(saveResponse.status(), 200, `saving label API returned ${saveResponse.status()}: ${JSON.stringify(saveBody)}`)
  assert.equal(saveBody?.version?.version, 2)
  await distributorPage.waitForFunction(() => {
    const button = [...document.querySelectorAll('button')].find(item => item.textContent?.includes('Thêm vào danh sách in'))
    return !!button && !button.disabled
  }, null, { timeout: 10000 })
  assert.ok(await addToPrint.isEnabled(), 'saved label version is available to add to print queue')
  const browserSavedLabels = await api('GET', `/distributor/labels/${code}`, distributor.token)
  assert.equal(browserSavedLabels.versions[0].version, 2)
  assert.equal(browserSavedLabels.versions[0].configuration.commercialName, 'Tôm sú E2E qua trình duyệt')
  await addToPrint.click()
  await distributorScreenshot(distributorPage, '07-label-editor-ready')
  const pdfMenu = distributorPage.locator('summary[aria-label="Chế độ xuất PDF"]')
  const allCopies = distributorPage.getByRole('radio', { name: 'Xuất PDF đủ số bản' })
  const pdfButton = distributorPage.getByRole('button', { name: 'Xuất PDF', exact: true })
  await pdfMenu.click()
  await allCopies.check()
  const pdfDownloadPromise = distributorPage.waitForEvent('download', { timeout: 60000 }).catch(() => null)
  await pdfButton.click()
  const labelDownload = await pdfDownloadPromise
  assert.ok(labelDownload, 'PDF export should download; visible UI errors: ' +
    (await distributorPage.locator('[role="alert"]').allTextContents()).join(' | '))
  assert.equal(labelDownload.suggestedFilename(), 'nhan-thuy-san-xanh.pdf')
  const labelPdfPath = await labelDownload.path()
  assert.ok(labelPdfPath && readFileSync(labelPdfPath).length > 1000)
  await distributorPage.getByText(/^Đã tạo PDF .+ trang\.$/).waitFor()
  const historyButton = distributorPage.getByRole('button', { name: 'Lịch sử phiên bản', exact: true })
  const pdfHistoryRows = distributorPage.getByRole('dialog', { name: 'Lịch sử phiên bản' }).getByRole('row').filter({ hasText: 'Xuất PDF' })
  await historyButton.click()
  await pdfHistoryRows.nth(2).waitFor()
  await pdfHistoryRows.first().getByRole('button', { name: 'Mở lại yêu cầu' }).click()
  await distributorPage.getByText('Đã mở lại các mẫu nhãn và số bản của yêu cầu in.', { exact: true }).waitFor()
  await pdfMenu.click()
  assert.equal(await allCopies.isChecked(), true)
  await distributorPage.keyboard.press('Escape')
  await distributorPage.getByRole('button', { name: 'In nhãn', exact: true }).click()
  await distributorPage.getByText('Đã gửi yêu cầu mở hộp thoại in. Số bản thực tế đã in chưa được xác minh.', { exact: true }).waitFor()
  await historyButton.click()
  const legacyHistoryRow = pdfHistoryRows.nth(1)
  await legacyHistoryRow.getByRole('button', { name: 'Mở lại yêu cầu' }).click()
  await distributorPage.getByText(/Yêu cầu cũ chưa lưu chế độ xuất PDF/).waitFor()
  const printButton = distributorPage.getByRole('button', { name: 'In nhãn', exact: true })
  assert.equal(await pdfButton.isDisabled(), true)
  assert.equal(await printButton.isEnabled(), true)
  await distributorPage.getByRole('radio', { name: 'Một trang mỗi mẫu' }).check()
  assert.equal(await pdfButton.isEnabled(), true)

  updatedPublication = await publication('CLOSE')
  publicationVersion = updatedPublication.qr.publication_version
  await pdfButton.click()
  await distributorPage.getByText('Chỉ có thể in hoặc xuất PDF khi tất cả mã QR được chọn đang công khai.', { exact: true }).waitFor()
  assert.equal(await pdfButton.isDisabled(), true)
  assert.equal(await printButton.isDisabled(), true)
  updatedPublication = await publication('REOPEN')
  publicationVersion = updatedPublication.qr.publication_version
  assert.deepEqual(errors, [])
  pass('distributor browser exports PDF, restores known mode, prompts for legacy mode, and blocks output after QR closure')

  await api(
    'POST',
    `/transports/${trip.id}/qr/revoke`,
    wrongDistributor.token,
    { reason: 'Sai tổ chức phát hành' },
    404,
  )
  await publicPage.reload()
  await checkAgain.waitFor()
  const lateRevokedDossier = Promise.withResolvers()
  const beforeRevoke = Promise.withResolvers()
  await publicPage.route(coldQr, async route => {
    const response = await route.fetch()
    beforeRevoke.resolve()
    await lateRevokedDossier.promise
    await route.fulfill({ response }).catch(() => {})
  }, { times: 1 })
  await checkAgain.click()
  await beforeRevoke.promise
  await visibility(true)
  await distributorPage.goto(`${webUrl}/distributor/qr/${code}`)
  await distributorPage.getByRole('button', { name: 'Thu hồi QR', exact: true }).click()
  const qrDialog = distributorPage.getByRole('dialog')
  const confirmRevoke = qrDialog.getByRole('button', { name: 'Xác nhận thu hồi' })
  assert.equal(await confirmRevoke.isDisabled(), true)
  await qrDialog.getByRole('textbox', { name: /Lý do thu hồi/ }).fill('  Thu hồi thử nghiệm  ')
  await confirmRevoke.click()
  await distributorPage.getByText('Đã thu hồi mã QR.', { exact: true }).waitFor()
  await assertPrintBlocked('REVOKED')
  assert.equal((await api('GET', qrPath, distributor.token)).qr.revocation_reason, 'Thu hồi thử nghiệm')
  assert.equal((await api('GET', `/public/trace/${secondCode}`, null)).status, 'ACTIVE')
  assert.equal((await api('GET', `/public/trace/${code}/report`, null)).trace, undefined)
  const revokedStatus = nextStatus()
  await visibility(false)
  await publicPage.clock.fastForward(34_000)
  assert.equal((await (await revokedStatus).json()).status, 'REVOKED')
  lateRevokedDossier.resolve()
  await publicPage.getByRole('heading', { name: 'QR đã được thu hồi' }).waitFor()
  assert.equal(await publicPage.locator('.trace-item, .report-document').count(), 0)
  assert.equal(await publicPage.getByRole('button', { name: /In \/ Lưu PDF/ }).count(), 0)
  const revokedReads = qrReads
  publicPage.on('request', countReads)
  await visibility(false)
  await publicPage.clock.fastForward(30_000)
  publicPage.off('request', countReads)
  assert.equal(qrReads, revokedReads)
  assert.equal(await publicPage.locator('#harvest, .trace-assistant').count(), 0)
  assert.deepEqual(errors, [])
  pass('QR revoke authorization; same public URL stops returning dossier and has no PDF controls')
  await api('POST', `/transports/${trip.id}/qr/reissue`, distributor.token, { traceCode: randomUUID() }, 409)
  await distributorPage.getByRole('button', { name: 'Phát hành mã mới', exact: true }).click()
  assert.equal((await api('GET', qrPath, distributor.token)).qr.trace_code, code)
  const replacementResponse = distributorPage.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/qr/reissue'))
  await qrDialog.getByRole('button', { name: 'Xác nhận phát hành' }).click()
  const replacementQr = await (await replacementResponse).json()
  const replacementCode = replacementQr.qr.trace_code
  await distributorPage.waitForURL(`${webUrl}/distributor/qr/${replacementCode}`)
  assert.notEqual(replacementCode, code)
  assert.equal((await api('GET', `/public/trace/${code}`, null)).status, 'REVOKED')
  assert.equal((await api('GET', `/public/trace/${replacementCode}`, null)).trace.proof.status, 'MATCH')
  assert.equal((await api('GET', `/transports/${trip.id}/qr`, distributor.token)).qr.trace_code, replacementCode)
  await api('POST', `/transports/${trip.id}/qr/revoke`, distributor.token, { traceCode: code, reason: 'Mã cũ đã thu hồi' }, 409)
  await publicPage.goto(`${webUrl}/trace/${replacementCode}/report`)
  await publicPage.waitForURL(`${webUrl}/trace/${replacementCode}`)
  await publicPage.getByRole('heading', { name: 'Hành trình của sản phẩm' }).waitFor()
  assert.equal(await publicPage.locator('.report-document').count(), 0)
  await harvest.locator(':scope > summary').click()
  await harvestSnapshot.getByText('Khớp dữ liệu', { exact: true }).waitFor()
  await publicPage.goto(`${webUrl}/trace/${code}/report`)
  await publicPage.waitForURL(`${webUrl}/trace/${code}`)
  await publicPage.getByRole('heading', { name: 'QR đã được thu hồi' }).waitFor()
  assert.deepEqual(errors, [])
  pass('QR reissue keeps the old URL revoked, publishes a new code and rejects stale mutations')

  const occupancyPond = (await api('POST', `/farms/${farm.id}/ponds`, farmer.token, {
    pondCode: 'AO-OCCUPANCY', pondName: 'Ao kiểm tra lượt nuôi',
  }, 201)).pond
  const occupancyPath = `/farms/${farm.id}/ponds/${occupancyPond.id}/batches`
  const stock = { species: 'SHRIMP', seedQuantity: 100, stockingDate: '2026-01-01', status: 'GROWING' }
  const createBatch = (input, expected = 201) => api('POST', occupancyPath, farmer.token, input, expected)
  const correctBatch = (target, changes, expected = 200) => api('PATCH', `${occupancyPath}/${target.id}`, farmer.token, {
    expectedVersion: target.current_version, correctionReason: 'Kiểm tra nghiệp vụ ao', ...changes,
  }, expected)
  const harvestBatch = (target, fields) => api('POST', `${occupancyPath}/${target.id}/harvests`, farmer.token, {
    requestId: randomUUID(), quantity: 5, ...fields,
  }, 201)
  const competing = await Promise.all([createBatch(stock, [201, 409]), createBatch(stock, [201, 409])])
  assert.equal(competing.filter(result => result.batch).length, 1)
  const activeBatch = competing.find(result => result.batch).batch
  assert.match((await createBatch(stock, 409)).message, /Ao đang có vụ nuôi/)
  // The original pond remains usable while the test pond is occupied.
  const otherPreparing = (await api('POST', batchPath, farmer.token, {
    ...stock, status: 'PREPARING', stockingDate: today,
  }, 201)).batch
  await api('POST', '/farming-logs', farmer.token, { ...logInput, batchId: otherPreparing.id }, 409)
  await api('POST', `${batchPath}/${otherPreparing.id}/harvests/drafts`, farmer.token, {
    requestId: randomUUID(), harvestDate: today, quantity: 1, isFinal: false,
  }, 409)
  const started = (await api('PATCH', `${batchPath}/${otherPreparing.id}`, farmer.token, {
    expectedVersion: otherPreparing.current_version, correctionReason: 'Xác nhận ngày thả giống thực tế',
    status: 'GROWING', stockingDate: today,
  })).batch
  assert.equal(started.status, 'GROWING')
  assert.equal(started.current_version, otherPreparing.current_version + 1)
  const partial = await harvestBatch(activeBatch, { harvestDate: '2026-02-01', isFinal: false })
  assert.equal(partial.batch.status, 'GROWING')
  await createBatch(stock, 409)
  await correctBatch(partial.batch, {
    status: 'CANCELLED', cancelledEndDate: '2026-02-02', pondEmptyConfirmed: true,
  }, 409)

  const nextStock = { ...stock, stockingDate: '2026-02-03' }
  const [closed, competingCreate] = await Promise.all([
    harvestBatch(activeBatch, { harvestDate: '2026-02-02', isFinal: true }),
    createBatch(nextStock, [201, 409]),
  ])
  assert.equal(closed.batch.status, 'HARVESTED')
  const nextBatch = competingCreate.batch ?? (await createBatch(nextStock)).batch
  await correctBatch(closed.batch, { status: 'COMPLETED' })
  await correctBatch(nextBatch, { stockingDate: '2026-02-02T23:59:59+07:00' }, 409)
  await correctBatch(nextBatch, { status: 'CANCELLED' }, 400)
  const cancelled = (await correctBatch(nextBatch, {
    status: 'CANCELLED', cancelledEndDate: '2026-02-03', pondEmptyConfirmed: true,
  })).batch
  assert.equal(cancelled.cancelled_end_date, '2026-02-03')
  await correctBatch(cancelled, { status: 'GROWING' }, 409)
  assert.match((await createBatch(nextStock, 409)).message, /chồng lấn/)
  await createBatch({ ...nextStock, status: 'PREPARING' }, 400)
  const preparing = (await createBatch({ ...nextStock, status: 'PREPARING', stockingDate: today })).batch
  await correctBatch(preparing, { status: 'GROWING' }, 409)
  await correctBatch(preparing, { status: 'READY_FOR_HARVEST', stockingDate: today }, 409)
  const neverStocked = (await correctBatch(preparing, { status: 'CANCELLED' })).batch
  assert.equal(neverStocked.cancelled_end_date, null)
  await correctBatch(neverStocked, { status: 'PREPARING' }, 409)
  const following = (await createBatch({ ...stock, stockingDate: '2026-02-04' })).batch
  await page.goto(webUrl + occupancyPath)
  const occupancyNotice = page.locator('#pond-occupancy').and(page.getByRole('status'))
  await occupancyNotice.getByText('Ao đang có vụ nuôi', { exact: true }).waitFor()
  await occupancyNotice.getByText(following.batch_code, { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Thêm vụ nuôi', exact: true }).isDisabled(), true)
  pass('one batch per pond, concurrent create and final harvest, cancellation and inclusive Vietnam calendar days')

  await api('PATCH', '/auth/me', null, { fullName: 'Không có phiên' }, 401)
  const alternate = (await api('GET', '/auth/me', stranger.token)).user
  for (const changes of [{ id: alternate.id }, { role: 'ADMIN' }, { status: false },
    { email: 'other@seafood.test' }, { organizationId: otherOrg.id }, { fullName: ' ' }, { phone: 123 }]) {
    await api('PATCH', '/auth/me', farmer.token, { fullName: 'Tên không được lưu', ...changes }, 400)
  }
  assert.deepEqual((await api('GET', '/auth/me', stranger.token)).user, alternate)
  for (const session of [farmer, employee, transporter, distributor, admin]) {
    const previous = (await api('GET', '/auth/me', session.token)).user
    const { user } = await api('PATCH', '/auth/me', session.token, { fullName: '  Hồ sơ đã cập nhật  ', phone: '  0912345678 ' })
    assert.equal(user.id, previous.id)
    assert.equal(user.role, previous.role)
    assert.equal(user.email, previous.email)
    assert.equal(user.organization_id, previous.organization_id)
    assert.equal(user.full_name, 'Hồ sơ đã cập nhật')
    assert.equal(user.phone, '0912345678')
    assert.equal((await api('PATCH', '/auth/me', session.token, { phone: null })).user.phone, null)
    assert.equal((await api('GET', '/auth/me', session.token)).user.full_name, user.full_name)
  }
  pass('authenticated users can only edit their own name and phone across all account roles')

  await page.goto(webUrl + '/profile')
  // The farmer route remounts when the workspace resolves its active organization.
  await page.getByRole('region', { name: 'Nơi làm việc hiện tại' }).waitFor()
  const profile = page.getByRole('region', { name: 'Thông tin tài khoản' })
  await profile.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click()
  await profile.getByLabel('Họ và tên').fill('Chủ cơ sở đã cập nhật')
  await profile.getByLabel('Số điện thoại').fill('0987654321')
  await profile.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await profile.getByRole('status').getByText('Đã cập nhật thông tin cá nhân.').waitFor()
  await page.getByLabel('Tài khoản · Chủ cơ sở đã cập nhật').waitFor()
  await page.reload()
  await profile.getByText('0987654321', { exact: true }).waitFor()
  pass('personal profile saves edits, updates the workspace header and survives reload')

  console.log(`\n${checks.length} system checks passed (real local PostgreSQL/Auth/PostgREST/EVM/browser).`)
  if (process.env.E2E_TRACE_AI === '1') {
    const { checkTraceAi } = require('./trace-ai-checks')
    await checkTraceAi({ api, sql, retry, farmer, farm, browser, apiUrl, webUrl, rpcProxy })
  }
}
let runFinished = false
process.once('beforeExit', () => {
  if (!runFinished) {
    console.error('Integration suite exited before completing its checks and cleanup')
    process.exitCode = 1
  }
})
main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
    try {
      console.error(docker(['logs', '--tail', '12', 'db', 'rest', 'auth', 'chain']))
    } catch {
      /* startup may have failed */
    }
  })
  .finally(async () => {
    worker?.stop()
    transportWorker?.stop()
    if (browser) await browser.close()
    if (frontend) {
      frontend.kill()
      await new Promise((resolve) => {
        if (frontend.exitCode !== null || frontend.signalCode !== null) resolve()
        else frontend.once('exit', resolve)
      })
    }
    for (const server of [apiServer, proxy, rpcProxy])
      if (server) {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
    provider?.destroy()
    try {
      docker(['down', '--volumes', '--remove-orphans'])
    } catch (error) {
      console.error('Test stack cleanup:', error.message)
      process.exitCode = 1
    }
    if (frontendBuild) rmSync(frontendBuild, { recursive: true, force: true })
  })
  .finally(() => { runFinished = true })
