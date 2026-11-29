const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const express = require('express')
const { createOrganizationRouter } = require('../src/modules/organizations/organizations.routes')
const { createTransaction } = require('../src/config/postgres')

test('PostgreSQL returns the work result after commit and releases the same client', async () => {
  const calls = []
  const client = {
    async query(sql) { calls.push(sql) },
    release(error) { calls.push(['release', error]) },
  }
  const transaction = createTransaction({ connect: async () => client })
  assert.equal(await transaction(async connection => {
    assert.equal(connection, client)
    await connection.query('WRITE')
    return 'written'
  }), 'written')
  assert.deepEqual(calls, ['BEGIN', 'WRITE', 'COMMIT', ['release', undefined]])
})

test('PostgreSQL rolls back the business error and discards a client whose rollback fails', async () => {
  const error = new Error('write failed')
  const broken = new Error('connection lost')
  const calls = []
  const client = {
    async query(sql) {
      calls.push(sql)
      if (sql === 'ROLLBACK') throw broken
    },
    release(failure) { calls.push(['release', failure]) },
  }
  await assert.rejects(createTransaction({ connect: async () => client })(async () => { throw error }), error)
  assert.deepEqual(calls, ['BEGIN', 'ROLLBACK', ['release', broken]])
})

test('the employee API binds the session identity and validates grant scope and request keys', async () => {
  const actor = '0e69fc92-31e8-4dab-a67b-00bd60702eea'
  const org = '0e69fc92-31e8-4dab-a67b-00bd60702ee1'
  const member = '0e69fc92-31e8-4dab-a67b-00bd60702ee2'
  const farm = '0e69fc92-31e8-4dab-a67b-00bd60702ee3'
  const pond = '0e69fc92-31e8-4dab-a67b-00bd60702ee4'
  const key = '0e69fc92-31e8-4dab-a67b-00bd60702ee5'
  const calls = []
  const app = express()
  app.use(express.json())
  app.use('/api/organizations', createOrganizationRouter((req, res, next) => {
    if (!req.headers.authorization) return res.sendStatus(401)
    req.auth = { profile: { id: actor, role: 'FARMER' }, user: { id: actor } }
    next()
  }, {
    organization: {
      workspace: async id => { calls.push(['workspace', id]); return { memberships: [] } },
    },
    staff: {
      replacePondGrants: async (...args) => { calls.push(['grants', ...args]); return { grants: args[3] } },
      setInactive: async (...args) => { calls.push(['inactive', ...args]); return { active: false } },
    },
    activation: {
      requestStaff: async (...args) => { calls.push(['request', ...args]); return { id: key } },
      confirmStaffActivation: async (...args) => {
        calls.push(['confirm', ...args])
        throw Object.assign(new Error('Liên kết xác nhận không còn khả dụng'), { code: 'ACTIVATION_UNAVAILABLE', status: 404 })
      },
    },
  }))
  app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ message: error.message }))

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = `http://127.0.0.1:${server.address().port}/api/organizations`
    const send = (method, path, body, extraHeaders) => fetch(origin + path, {
      method, body: JSON.stringify(body),
      headers: { authorization: 'Bearer fixture', 'content-type': 'application/json', ...extraHeaders },
    })
    assert.equal((await fetch(origin + '/workspace')).status, 401)
    const workspace = await send('GET', '/workspace?actor=another')
    assert.equal(workspace.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await workspace.json(), { memberships: [] })
    assert.deepEqual(calls, [['workspace', actor]])

    const person = { fullName: ' An Nguyễn ', email: ' AN@Example.test ', farmId: farm, userId: member, active: true }
    assert.equal((await send('POST', `/${org}/staff`, person)).status, 400)
    assert.equal((await send('POST', `/${org}/staff`, person, { 'Idempotency-Key': key })).status, 202)
    assert.deepEqual(calls.at(-1), ['request', actor, org, { fullName: 'An Nguyễn', email: 'an@example.test', farmId: farm }, key])
    assert.equal((await send('POST', `/${org}/staff/invitations`, person)).status, 404)

    const grantPath = `/${org}/staff/${member}/ponds`
    assert.equal((await send('PUT', grantPath, { grants: [{ pondId: pond, actions: ['READ', 'MANAGE'] }] })).status, 400)
    assert.equal((await send('PUT', grantPath, { grants: [{ pondId: pond, actions: ['LOG_EDIT'] }] })).status, 400)
    assert.equal((await send('PUT', grantPath, { grants: [{ pondId: pond, actions: ['LOG_EDIT', 'READ'] }] })).status, 200)
    assert.deepEqual(calls.at(-1), ['grants', actor, org, member, [{ pondId: pond, actions: ['READ', 'LOG_EDIT'] }]])
    assert.equal((await send('PATCH', `/${org}/staff/${member}`, { active: true })).status, 400)
    assert.equal((await send('PATCH', `/${org}/staff/${member}`, { active: false })).status, 200)
    assert.deepEqual(calls.at(-1), ['inactive', actor, org, member])
    const rejected = await send('POST', '/staff-activation/confirm', { token: 'old', userId: member })
    assert.equal(rejected.status, 404)
    assert.equal((await rejected.json()).code, 'ACTIVATION_UNAVAILABLE')
    assert.deepEqual(calls.at(-1), ['confirm', { id: actor }, 'old'])
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
