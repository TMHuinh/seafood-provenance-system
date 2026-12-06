const { test } = require('node:test')
const assert = require('node:assert/strict')

const actor = 'abbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb'
const farm = 'accccccc-cccc-4ccc-accc-cccccccccccc'
const pond = 'addddddd-dddd-4ddd-addd-dddddddddddd'
const batchId = 'aeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee'
const logId = 'afffffff-ffff-4fff-afff-ffffffffffff'
const oldLog = {
  id: logId, batch_id: batchId, created_by: actor, current_version: 1,
  lifecycle_status: 'DRAFT', updated_at: '2026-11-28T00:00:00.123456+00:00',
}

function database({ permissions = ['READ', 'LOG_EDIT'], before = oldLog, stale = false, role = 'FARMER' } = {}) {
  const steps = []
  const db = { async query(sql, args) {
    const statement = sql.trim().replace(/\s+/g, ' ')
    steps.push([statement, args])
    let rows
    if (statement.startsWith('SELECT l.batch_id,b.pond_id')) rows = [{ batch_id: batchId, pond_id: pond, farm_id: farm,
      updated_at: before.updated_at, current_version: before.current_version }]
    else if (statement.startsWith('SELECT id FROM public.user_profiles')) rows = [{ id: actor }]
    else if (statement.startsWith('SELECT organization_id FROM public.farms')) rows = [{ organization_id: null }]
    else if (statement.startsWith('SELECT id, organization_id FROM public.farms')) rows = [{ id: farm, organization_id: null }]
    else if (statement.startsWith('SELECT id FROM public.ponds')) rows = [{ id: pond }]
    else if (statement.startsWith('WITH actor AS')) rows = [{ id: pond, farm_id: farm, organization_id: null, permissions }]
    else if (statement.startsWith('SELECT to_jsonb(b) AS batch')) rows = [{ batch: { id: batchId } }]
    else if (statement.startsWith('SELECT to_jsonb(l) AS log')) rows = stale ? [] : [{ log: before }]
    else if (statement.startsWith('SELECT role FROM public.user_profiles')) rows = [{ role }]
    else assert.fail(statement)
    return { rows }
  } }
  return { db, steps }
}

test('log writes lock current pond permissions before the batch and compare the exact log timestamp', async () => {
  const { lockLogChange } = require('../src/modules/farming-logs/farming-logs.repository')
  const { db, steps } = database()
  assert.deepEqual(await lockLogChange(db, actor, logId, 'EDIT'), { log: oldLog, batch: { id: batchId } })
  const actorStep = steps.findIndex(([sql]) => sql.includes('user_profiles') && sql.includes('FOR SHARE'))
  const batchStep = steps.findIndex(([sql]) => sql.includes('to_jsonb(b)') && sql.includes('FOR UPDATE'))
  const logStep = steps.findIndex(([sql]) => sql.includes('to_jsonb(l)') && sql.includes('FOR UPDATE'))
  assert.ok(actorStep >= 0 && actorStep < batchStep && batchStep < logStep)
  assert.ok(steps[logStep][1].includes('2026-11-28T00:00:00.123456+00:00'))
  await assert.rejects(lockLogChange(database({ stale: true }).db, actor, logId, 'EDIT'), { status: 409 })
})

test('an employee may edit their drafts and may not correct or revoke records without management rights', async () => {
  const { lockLogChange } = require('../src/modules/farming-logs/farming-logs.repository')
  const other = { ...oldLog, created_by: 'unknown' }
  await assert.rejects(lockLogChange(database({ before: other }).db, actor, logId, 'EDIT'), { status: 404 })
  const confirmed = { ...oldLog, lifecycle_status: 'CONFIRMED', current_version_id: logId }
  await assert.rejects(lockLogChange(database({ before: confirmed, permissions: ['READ', 'LOG_EDIT', 'LOG_CONFIRM'] }).db,
    actor, logId, 'CORRECT'), { status: 404 })
  await assert.rejects(lockLogChange(database({ before: confirmed, permissions: ['READ', 'LOG_CONFIRM'] }).db,
    actor, logId, 'REVOKE'), { status: 404 })
  assert.deepEqual(await lockLogChange(database({ permissions: ['READ', 'LOG_CONFIRM'] }).db, actor, logId, 'CONFIRM'),
    { log: oldLog, batch: { id: batchId } })
})

test('new logs check the locked batch state before writing', async t => {
  const db = require('../src/config/postgres')
  const repository = require('../src/modules/farming-logs/farming-logs.repository')
  const tx = {}
  let status = 'PREPARING'
  t.mock.method(db, 'withTransaction', work => work(tx))
  const locked = t.mock.method(repository, 'lockBatch', async () => ({
    batch: { id: batchId, status, stocking_date: '2025-01-01' },
  }))
  const insert = t.mock.method(repository, 'create', async () => oldLog)
  const servicePath = require.resolve('../src/modules/farming-logs/farming-logs.service')
  const { create } = require(servicePath)
  t.after(() => { delete require.cache[servicePath] })
  const input = { batchId, logType: 'FEEDING', logDate: '2025-01-01T02:00:00Z', details: { feedType: 'Thức ăn' } }
  await assert.rejects(create({ id: actor }, input), { status: 409, message: /Bắt đầu nuôi/ })
  status = 'HARVESTED'
  await assert.rejects(create({ id: actor }, input), { status: 409 })
  assert.equal(insert.mock.callCount(), 0)
  assert.deepEqual(locked.mock.calls[0].arguments, [tx, actor, batchId, 'LOG_CREATE'])
  status = 'READY_FOR_HARVEST'
  assert.equal((await create({ id: actor }, input)).id, logId)
  assert.equal(insert.mock.callCount(), 1)
})
