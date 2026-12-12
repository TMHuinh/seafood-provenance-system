import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizeYield } from '../src/pages/organizations/overview-yield.ts'

test('overview summarizes plotted months and compares adjacent months with a usable baseline', () => {
  const january = { month: '2027-01', quantity: 1200 }
  assert.deepEqual(summarizeYield([]), { total: 0, average: 0, change: null })
  assert.deepEqual(summarizeYield([january]), { total: 1200, average: 1200, change: null })
  assert.deepEqual(summarizeYield([{ month: '2026-12', quantity: 800 }, january]), {
    total: 2000, average: 1000, change: 0.5,
  })
  assert.equal(summarizeYield([{ month: '2026-11', quantity: 800 }, january]).change, null)
  assert.equal(summarizeYield([{ month: '2026-12', quantity: 0 }, january]).change, null)
})
