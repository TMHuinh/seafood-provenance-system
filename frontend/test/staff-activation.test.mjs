import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseStaffActivation, STAFF_ACTIVATION_PATH } from '../src/pages/organizations/staff-activation.ts'

const token = 'a'.repeat(43)

test('reads activation credentials only from the fragment', () => {
  assert.equal(STAFF_ACTIVATION_PATH, '/xac-nhan-noi-lam-viec')
  assert.deepEqual(parseStaffActivation('#token=' + token), { token, authTokenHash: null })
  assert.deepEqual(parseStaffActivation('#token=' + token + '&authTokenHash=hash'), { token, authTokenHash: 'hash' })
  assert.equal(parseStaffActivation('?token=' + token), null)
  assert.equal(parseStaffActivation('#token=bad'), null)
})

test('reads a Supabase mail callback and never treats the work token alone as authenticated', () => {
  assert.deepEqual(parseStaffActivation('#type=magiclink&access_token=session&refresh_token=ignored', token), {
    token, authTokenHash: null, accessToken: 'session',
  })
  assert.deepEqual(parseStaffActivation('#type=signup&access_token=session', token), {
    token, authTokenHash: null, accessToken: 'session',
  })
  assert.deepEqual(parseStaffActivation('', token), { token, authTokenHash: null })
  assert.equal(parseStaffActivation('#type=magiclink&access_token=session', 'invalid'), null)
  assert.deepEqual(parseStaffActivation('#access_token=session', token), { token, authTokenHash: null })
})
