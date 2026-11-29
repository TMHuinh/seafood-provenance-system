const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createClient } = require('@supabase/supabase-js')
const { requirePondAction } = require('../src/modules/ponds/pond-access')

test('each action checks current DB grants even for an actor with an unexpired admin session', async () => {
  const calls = []
  const permissions = new Set(['READ', 'LOG_CREATE'])
  const db = { query: async (sql, [actorId, pondId]) => {
    calls.push(actorId)
    assert.match(sql, /FROM pond_scope/)
    return { rows: pondId === 'pond-a' ? [{ permissions: Array.from(permissions) }] : [] }
  } }
  const actor = { id: 'member', role: 'ADMIN', organization_id: 'farm' }
  await requirePondAction(actor, 'pond-a', 'LOG_CREATE', { db })
  await assert.rejects(requirePondAction(actor, 'pond-a', 'LOG_CONFIRM', { db }), { status: 404 })
  await assert.rejects(requirePondAction(actor, 'pond-b', 'READ', { db }), { status: 404 })
  permissions.clear()
  await assert.rejects(requirePondAction(actor, 'pond-a', 'READ', { db }), { status: 404 })
  assert.deepEqual(calls, Array(4).fill(actor.id))
})

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('production API binds nested IDs to their parents and rechecks the same session after revocation', async () => {
  const actor = id(1)
  const farmA = id(2), farmB = id(3), pondA = id(4), pondB = id(5)
  const batchA = id(6), batchB = id(7)
  const organizationId = id(31)
  const ponds = [
    { id: pondA, farm_id: farmA, organization_id: organizationId },
    { id: pondB, farm_id: farmB, organization_id: id(32) },
  ]
  const farms = [{ id: farmA, organization_id: organizationId, can_manage: false }]
  const batches = [
    { id: batchA, pond_id: pondA, pond: { id: pondA, farm_id: farmA, pond_name: 'Pond', status: 'ACTIVE',
      farm: { id: farmA, farm_name: 'Farm', owner_id: id(30), address: 'PRIVATE_FARM_ADDRESS',
        organization: { id: organizationId, name: 'Đơn vị A', type: 'FARMING_UNIT', tax_code: 'PRIVATE_TAX' },
      },
    } },
    { id: batchB, pond_id: pondB },
  ]
  let permissions = ['READ']
  const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
  const db = createClient('https://example.supabase.co', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input)
      const idFilter = url.searchParams.get('id')?.slice(3)
      if (url.pathname === '/auth/v1/user') {
        return json({ id: actor, aud: 'authenticated', role: 'authenticated', email: 'fixture@example.test' })
      }
      switch (url.pathname.slice('/rest/v1/'.length)) {
        case 'user_profiles': return json({ id: actor, role: 'FARMER', status: true })
        case 'batches': {
          const batch = batches.find(item => item.id === idFilter)
          return batch ? json(batch) : new Response(JSON.stringify({ code: 'PGRST116' }), {
            status: 406, headers: { 'content-type': 'application/json' },
          })
        }
        case 'farming_logs':
        case 'blockchain_records':
        case 'harvests':
        case 'transport_logs':
        case 'distribution_logs': return json([])
        default: assert.fail(`Unexpected PostgREST call ${url.pathname}`)
      }
    } },
  })
  const pg = { async query(sql, params) {
    const [actorId, first, second, fourth] = params
    if (sql.startsWith('SELECT id, farm_id')) {
      const pond = ponds.find(p => p.id === actorId && p.farm_id === first)
      return { rows: pond ? [pond] : [] }
    }
    assert.equal(actorId, actor)
    if (sql.includes('SELECT EXISTS (') && sql.includes('AS allowed')) return { rows: [{ allowed: false }] }
    if (sql.includes('FROM farm_scope farm WHERE')) return {
      rows: farms.filter(f => (!first || f.id === first) && (!second || f.organization_id === second)),
    }
    const read = p => ({ ...p, permissions: p.id === pondA ? permissions : [] })
    if (sql.includes('FROM pond_scope') && sql.includes('WHERE id = $2')) return {
      rows: ponds.filter(p => p.id === first && (!second || p.farm_id === second)).map(read),
    }
    if (sql.includes('FROM pond_scope') && sql.includes('WHERE farm_id = $2')) return {
      rows: ponds.filter(p => p.farm_id === first && (!second || p.id === second)).map(read)
        .filter(p => p.permissions.includes('READ')),
    }
    if (sql.includes('FROM visible') && sql.includes('can_create_transport')) return {
      rows: first === farmA && second === pondA && fourth === batchA && permissions.includes('READ')
        ? [{ items: [], drafts: [], can_create_transport: permissions.includes('TRANSPORT_CREATE') }] : [],
    }
    if (sql.includes('FROM public.batches batch') && sql.includes('WHERE batch.id=$2')) return { rows: [] }
    assert.fail(`Unexpected SQL query ${sql}`)
  } }
  const modulePath = require.resolve('../src/config/supabase')
  const pgPath = require.resolve('../src/config/postgres')
  require.cache[modulePath] = { exports: db }
  require.cache[pgPath] = { loaded: true, exports: pg }
  Object.assign(process.env, { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-key', SUPABASE_ANON_KEY: 'test-key' })
  const app = require('../src/app')
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = `http://127.0.0.1:${server.address().port}/api`
    const request = async (path, status, method = 'GET', payload) => {
      const response = await fetch(base + path, {
        method, headers: { authorization: 'Bearer same-valid-session', 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      })
      const result = await response.json()
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`)
      return result
    }
    const farm = `/farms/${farmA}`
    const pond = `${farm}/ponds/${pondA}`
    const wrongFarm = `/farms/${farmB}/ponds/${pondA}`
    const wrongPond = `${farm}/ponds/${pondB}`
    assert.equal((await request(pond, 200)).pond.id, pondA)
    assert.deepEqual((await request(`${farm}/ponds`, 200)).items.map(item => item.id), [pondA])
    assert.equal((await request(`/farms?organizationId=${organizationId}`, 200)).can_create, false)
    assert.deepEqual((await request(`/farms?organizationId=${id(32)}`, 200)).items, [])
    await request('/farms', 400, 'POST', { farmName: 'New' })
    await request(wrongPond, 404)
    assert.deepEqual(await request(`${wrongFarm}/batches`, 404), await request(`${wrongPond}/batches`, 404))
    await request(`${pond}/batches/${batchB}/history`, 404)
    assert.deepEqual(await request(`/batches/${batchB}`, 404), await request(`/batches/${id(100)}`, 404))
    const readableBatch = await request(`/batches/${batchA}`, 200)
    assert.deepEqual(readableBatch.batch.pond.farm, {
      id: farmA, farm_name: 'Farm', organization: { id: organizationId, name: 'Đơn vị A', type: 'FARMING_UNIT' },
    })
    await request(`${pond}/batches/${batchB}/harvests`, 404)
    assert.equal((await request(`${pond}/batches/${batchA}/harvests`, 200)).can_create_transport, false)
    permissions = ['READ', 'TRANSPORT_CREATE']
    assert.equal((await request(`${pond}/batches/${batchA}/harvests`, 200)).can_create_transport, true)
    permissions = []
    await request(pond, 404)
    await request(`/batches/${batchA}`, 404)
    await request(`${pond}/batches/${batchA}/harvests`, 404)
  } finally {
    if (server.listening) {
      server.closeAllConnections()
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
    delete require.cache[modulePath]
    delete require.cache[pgPath]
  }
})
