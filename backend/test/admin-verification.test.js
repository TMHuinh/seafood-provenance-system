const assert = require('node:assert/strict')
const { test } = require('node:test')
const { verifyEvidence } = require('../src/modules/admin/admin.routes')

const event = {
  event_id: 'HARVEST_RECORDED:test', contract_address: '0x0000000000000000000000000000000000000001',
  chain_id: '31337', data_hash: 'a'.repeat(64), status: 'SUCCESS',
}

test('admin only reports mismatch for a comparable hash on the recorded contract and network', async () => {
  const read = async (...args) => {
    assert.deepEqual(args, [event.event_id, event.contract_address, event.chain_id])
    return 'b'.repeat(64)
  }
  const result = await verifyEvidence(event, read)
  assert.equal(result.status, 'MISMATCH')
  assert.equal(result.onChainHash, 'b'.repeat(64))
  assert.equal((await verifyEvidence(event, async () => event.data_hash)).status, 'MATCH')
})

test('pending, failed recording and unavailable verification are kept separate', async () => {
  const disallowRead = () => assert.fail('should not call RPC without a chain ID')
  const pending = { ...event, chain_id: null, status: 'PENDING' }
  const failed = { ...pending, status: 'FAILED' }
  assert.equal((await verifyEvidence(pending, disallowRead)).status, 'PENDING')
  assert.equal((await verifyEvidence(failed, disallowRead)).status, 'UNAVAILABLE')
  assert.equal((await verifyEvidence(event, async () => '')).status, 'UNAVAILABLE')
  assert.equal((await verifyEvidence(event, async () => { throw new Error('RPC timed out') })).status, 'UNAVAILABLE')
})
