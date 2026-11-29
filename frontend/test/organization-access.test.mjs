import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectMembership, organizationCapabilities } from '../src/pages/organizations/access.ts'

const employee = {
  id: 'employee-membership', organizationId: 'employee-org', role: 'EMPLOYEE',
  farmId: 'farm-1', farms: [{ id: 'farm-1', name: 'Cơ sở 1' }],
  ponds: [{ pondId: 'pond-1', farmId: 'farm-1', actions: ['READ'] }],
}
const owner = { organizationId: 'owner-org', role: 'OWNER', ponds: [] }

test('selects an organization using current camelCase memberships', () => {
  assert.equal(selectMembership([employee, owner], 'owner-org'), owner)
  assert.equal(selectMembership([employee], 'owner-org'), employee)
  assert.equal(selectMembership([], 'unknown'), undefined)
})

test('only owners can manage staff and facilities and their permissions are complete', () => {
  assert.deepEqual(organizationCapabilities(employee), {
    facilities: false, production: true, staff: false, harvest: false, transport: false,
  })
  assert.deepEqual(organizationCapabilities(owner), {
    facilities: true, production: true, staff: true, harvest: true, transport: true,
  })
  assert.equal(organizationCapabilities({ ...employee, ponds: [] }).production, false)
  assert.equal(organizationCapabilities(undefined).production, false)
})

test('employee capabilities follow actions on assigned ponds', () => {
  const scoped = organizationCapabilities({
    ...employee, ponds: [{ pondId: 'pond-1', actions: ['READ', 'TRANSPORT_CREATE'] }],
  })
  assert.equal(scoped.transport, true)
  assert.equal(scoped.harvest, false)
  assert.equal(scoped.staff, false)
  assert.equal(organizationCapabilities({
    ...employee, ponds: [{ pondId: 'pond-1', actions: ['READ', 'HARVEST_CONFIRM'] }],
  }).harvest, true)
})
