import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedScope, chooseScope, scopeDestination } from '../src/pages/farms/production-scope-navigation.ts'

test('scope selection restores a valid choice or selects the only candidate', () => {
  const items = [{ id: 'a' }, { id: 'b' }]
  assert.equal(chooseScope(items, 'b'), 'b')
  assert.equal(chooseScope(items, 'missing'), '')
  assert.equal(chooseScope([{ id: 'a' }], 'missing'), '')
  assert.equal(chooseScope([{ id: 'a' }], ''), 'a')
  assert.equal(chooseScope([], 'a'), '')
})

test('destinations require complete scope and preserve query', () => {
  assert.equal(scopeDestination('logs', 'f', 'p', '', {}), null)
  assert.deepEqual(scopeDestination('ponds', 'f', '', '', { filter: 'x' }), { name: 'ponds', params: { farmId: 'f' }, query: { filter: 'x' } })
  assert.deepEqual(scopeDestination('logs', 'f', 'p', 'b', { filter: 'x' }, true), { name: 'farming-logs', params: { farmId: 'f', pondId: 'p', batchId: 'b' }, query: { filter: 'x', create: 'log' } })
  assert.deepEqual(scopeDestination('transport', 'f', 'p', 'b', { filter: 'x' }), { name: 'pond-batches', params: { farmId: 'f', pondId: 'p' }, query: { filter: 'x', harvest: 'b', view: 'lots' } })
})

test('route query scope chooses the canonical value and falls back to aliases', async () => {
  const { queryScope } = await import('../src/pages/farms/production-scope-navigation.ts')
  assert.equal(queryScope({ farm: 'new', farmId: 'old' }, 'farm'), 'new')
  assert.equal(queryScope({ pondId: 'p' }, 'pond'), 'p')
  assert.equal(queryScope({ batch: ['invalid'], batchId: 'b' }, 'batch'), 'b')
  assert.equal(queryScope({}, 'batch'), '')
})

test('history changes invalidate the changed stage and its descendants', () => {
  assert.equal(changedScope(['f2', 'p2', 'b2'], ['f1', 'p1', 'b1']), 0)
  assert.equal(changedScope(['f1', 'p2', 'b2'], ['f1', 'p1', 'b1']), 1)
  assert.equal(changedScope(['f1', 'p1', 'b2'], ['f1', 'p1', 'b1']), 2)
  assert.equal(changedScope(['f1', 'p1', 'b1'], ['f1', 'p1', 'b1']), -1)
  assert.equal(changedScope(['', '', ''], ['f1', 'p1', 'b1']), 0)
})
