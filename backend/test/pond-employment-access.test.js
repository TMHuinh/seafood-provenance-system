const { test } = require('node:test')
const assert = require('node:assert/strict')
const { hasPondAction, lockPondAction } = require('../src/modules/ponds/pond-access')

test('pond permissions come from the current scoped row and never infer edits from READ', async () => {
  let permissions = ['READ']
  const db = { query: async (sql, values) => {
    assert.deepEqual(values, ['staff', 'pond', null])
    assert.match(sql, /membership\.active IS TRUE/)
    assert.match(sql, /assignment\.farm_id = farm\.id/)
    return { rows: permissions.length ? [{ permissions }] : [] }
  } }
  assert.equal(await hasPondAction({ id: 'staff' }, 'pond', 'READ', db), true)
  assert.equal(await hasPondAction({ id: 'staff' }, 'pond', 'LOG_EDIT', db), false)
  permissions = []
  assert.equal(await hasPondAction({ id: 'staff' }, 'pond', 'READ', db), false)
})

test('mutation checks employment after locking the actor and pond ownership chain', async () => {
  const statements = []
  const db = { query: async (sql) => {
    statements.push(sql)
    if (sql.includes('ponds WHERE id')) return { rows: [{ id: 'pond', farm_id: 'farm' }] }
    if (sql.includes('farms WHERE id')) return { rows: [{ id: 'farm', organization_id: 'org' }] }
    if (sql.includes('pond_scope AS')) return { rows: [{ permissions: ['READ'] }] }
    return { rows: [{ id: 'actor' }] }
  } }
  await assert.rejects(lockPondAction(db, 'actor', 'pond', 'LOG_EDIT'), { code: 'P0002' })
  const actorLock = statements.findIndex(sql => /user_profiles.*FOR SHARE/s.test(sql))
  const pondLock = statements.findIndex(sql => /ponds WHERE.*FOR UPDATE/s.test(sql))
  const scope = statements.findIndex(sql => sql.includes('pond_scope AS'))
  assert.ok(actorLock >= 0 && actorLock < pondLock && pondLock < scope)
})
