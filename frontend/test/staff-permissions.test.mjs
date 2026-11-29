import assert from 'node:assert/strict'
import { test } from 'node:test'
import { updatePondGrants, staffSearch } from '../src/pages/organizations/staff-permissions.ts'

test('the first grant adds only explicit Read and the one selected action', () => {
  assert.deepEqual(updatePondGrants([], 'pond-1', 'LOG_CONFIRM', true), [
    { pondId: 'pond-1', actions: ['READ', 'LOG_CONFIRM'] },
  ])
  assert.deepEqual(updatePondGrants([], 'pond-1', 'READ', true), [
    { pondId: 'pond-1', actions: ['READ'] },
  ])
})

test('removing Read removes the entire grant and preserves other ponds', () => {
  const grants = [
    { pondId: 'pond-1', actions: ['READ', 'LOG_EDIT'] },
    { pondId: 'pond-2', actions: ['READ', 'LOG_CONFIRM'] },
  ]
  const next = updatePondGrants(grants, 'pond-1', 'READ', false)
  assert.deepEqual(next, [{ pondId: 'pond-2', actions: ['READ', 'LOG_CONFIRM'] }])
  assert.equal(grants.length, 2)
})

test('staff search matches Vietnamese names without diacritics', () => {
  assert.equal(staffSearch('  Đặng Nguyễn A '), 'dang nguyen a')
})
