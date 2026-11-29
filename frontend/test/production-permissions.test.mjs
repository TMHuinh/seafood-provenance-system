import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canEditFarmingLog } from '../src/pages/batches/farming-log-permissions.ts'

const manager = { managesPond: true, isAuthor: false }

test('recording or confirming a draft does not grant editing', () => {
  assert.equal(canEditFarmingLog('DRAFT', ['LOG_CREATE', 'LOG_CONFIRM'], manager), false)
  assert.equal(canEditFarmingLog('DRAFT', ['LOG_EDIT'], manager), true)
})

test('correcting a confirmed log requires editing and confirmation', () => {
  assert.equal(canEditFarmingLog('CONFIRMED', ['LOG_EDIT'], manager), false)
  assert.equal(canEditFarmingLog('CONFIRMED', ['LOG_CONFIRM'], manager), false)
  assert.equal(canEditFarmingLog('CONFIRMED', ['LOG_EDIT', 'LOG_CONFIRM'], manager), true)
  assert.equal(canEditFarmingLog('REVOKED', ['LOG_EDIT', 'LOG_CONFIRM'], manager), false)
})

test('an employee can edit only their own draft and cannot correct confirmed logs', () => {
  const permissions = ['LOG_EDIT', 'LOG_CONFIRM']
  assert.equal(canEditFarmingLog('DRAFT', permissions, { managesPond: false, isAuthor: true }), true)
  assert.equal(canEditFarmingLog('DRAFT', permissions, { managesPond: false, isAuthor: false }), false)
  assert.equal(canEditFarmingLog('CONFIRMED', permissions, { managesPond: false, isAuthor: true }), false)
  assert.equal(canEditFarmingLog('CONFIRMED', permissions, { managesPond: true, isAuthor: false }), true)
})
