const test = require('node:test')
const assert = require('node:assert/strict')

test('batch list applies organization filters to page count and status totals in one query', async () => {
  const actor = '00000000-0000-4000-8000-000000000001'
  const organizationId = '00000000-0000-4000-8000-000000000002'
  const farmId = '00000000-0000-4000-8000-000000000003'
  const queries = []
  Object.assign(process.env, { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-key', SUPABASE_ANON_KEY: 'test-key' })
  const modulePath = require.resolve('../src/config/postgres')
  require.cache[modulePath] = { exports: { async query(sql, params) {
    queries.push({ sql, params })
    return { rows: [{ items: [], count: 0, totals: { GROWING: 2, CANCELLED: 1 } }] }
  } } }
  const { list } = require('../src/modules/batches/batches.service')
  try {
    const profile = { id: actor, role: 'FARMER' }
    await assert.rejects(list(profile, { organizationId: 'invalid' }), { status: 400 })
    const result = await list(profile, { organizationId, farmId, status: 'GROWING', search: 'VU%', page: 3 })
    assert.equal(queries.length, 1)
    assert.deepEqual(queries[0].params, [actor, organizationId, farmId, 'VU%', 'GROWING', 12, 24])
    const { sql } = queries[0]
    assert.match(sql, /pond.organization_id = \$2/)
    assert.match(sql, /pond.farm_id = \$3/)
    assert.match(sql, /count\(\*\)::int FROM matched/)
    assert.match(sql, /FROM visible GROUP BY status/)
    assert.equal(result.summary.total, 3)
    assert.equal(result.summary.byStatus.HARVESTED, 0)
    await list(profile, { farmId })
    assert.equal(queries[1].params[1], null)
  } finally {
    delete require.cache[modulePath]
  }
})
