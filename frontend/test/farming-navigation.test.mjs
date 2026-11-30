import assert from 'node:assert/strict'
import { test } from 'node:test'
import { farmingNavigation, matchesFarmingRoute } from '../src/components/farming/farming-navigation.ts'

test('shows reporting only to owners and uses pond capabilities for field work', () => {
  const names = member => farmingNavigation(member).map(item => item.name)
  assert.ok(names({ role: 'OWNER', organizationId: 'o', ponds: [] }).includes('lots'))
  assert.deepEqual(names({ role: 'EMPLOYEE', ponds: [] }), ['home', 'organizations'])
  assert.deepEqual(names({ role: 'EMPLOYEE', ponds: [{ actions: ['READ', 'TRANSPORT_CREATE'] }] }), [
    'home', 'farm-ponds', 'farm-batches', 'farm-logs', 'farm-transport', 'organizations',
  ])
})

test('distinguishes seasonal, harvest and transport deep links', () => {
  assert.ok(matchesFarmingRoute('farm-batches', 'pond-batches', {}))
  assert.ok(matchesFarmingRoute('farm-harvest', 'pond-batches', { harvest: 'batch' }))
  assert.ok(matchesFarmingRoute('farm-transport', 'pond-batches', { harvest: 'batch', view: 'lots' }))
  assert.equal(matchesFarmingRoute('farm-harvest', 'pond-batches', { harvest: 'batch', view: 'lots' }), false)
})
