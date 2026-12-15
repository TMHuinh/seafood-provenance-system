const assert = require('node:assert/strict')
const { test } = require('node:test')
const { setImmediate, setTimeout } = require('node:timers/promises')
const postgres = require('../src/config/postgres')
const { hashData, hashLegacyData, createBlockchainService } = require('../src/modules/blockchain/blockchain.service')
const { blockchainPayload, revocationPayload } = require('../src/modules/farming-logs/farming-log-proof')
const { verifyIntegrity, verifySources } = require('../src/modules/blockchain/integrity.service')
const { createIntegrityReader } = require('../src/modules/blockchain/integrity-reader')
const { batchVersionSource, journalCurrentSource, journalVersionSource, journalRevocationSource } =
  require('../src/modules/blockchain/integrity-payloads')

const address = '0x0000000000000000000000000000000000000001'
const legacyAddress = '0x0000000000000000000000000000000000000002'
const batchScope = { batchId: 'batch', pondId: 'pond', farmId: 'farm' }
const time = '2026-01-01T00:00:00.123456+07:00'
const batchSnapshot = { id: 'batch', current_version: 1, pond_id: 'pond', batch_code: 'VU-1', species: 'SHRIMP',
  seed_source: null, seed_quantity: 105, stocking_date: time, expected_harvest_date: null, status: 'GROWING', note: null }
const initialVersion = { batch_id: 'batch', version_number: 1, blockchain_event_id: 'BATCH_CREATED:batch', snapshot: batchSnapshot }
const initialPayload = { batchId: 'batch', farmId: 'farm', pondId: 'pond', batchCode: 'VU-1', species: 'SHRIMP',
  seedSource: null, seedQuantity: 105, stockingDate: '2025-12-31T17:00:00.123Z', expectedHarvestDate: null,
  status: 'GROWING', note: null }

function proof(source, dataHash) {
  return { ...source.expected, status: 'SUCCESS', data_hash: dataHash, contract_address: address, chain_id: '31337' }
}
function compare(source, record, onChainHash = record?.data_hash) {
  return verifyIntegrity(source, { record }, async () => onChainHash)
}

function batchSources(prefix, size) {
  return Array.from({ length: size }, (_, index) => {
    const id = `${prefix}:${index}`
    return { scope: { kind: 'BATCH_VERSION', fields: [] }, expected: { event_id: id }, hashes: new Set([hashData(id)]) }
  })
}

function mockBatchProofs(t) {
  t.mock.method(postgres, 'query', async (_sql, [ids]) => ({
    rows: ids.map(id => ({ lookup_id: id, ...proof({ expected: { event_id: id } }, hashData(id)) })),
  }))
}

function journal(lifecycle = 'CONFIRMED') {
  const revoked = lifecycle === 'REVOKED'
  const log = { id: 'log', batch_id: 'batch', lifecycle_status: lifecycle, current_version_id: 'v1',
    current_version: 1, log_type: 'FEEDING', log_date: time, details: { feedAmount: 9, feedType: 'original' } }
  const hash = hashData(blockchainPayload(log))
  return { log: { ...log, data_hash: hash }, hash, version: {
    id: 'v1', farming_log_id: 'log', version_number: 1, log_type: log.log_type, log_date: log.log_date, details: log.details,
    supersedes_version_id: null, status: revoked ? 'REVOKED' : 'ACTIVE', blockchain_event_id: 'FARMING_LOG_RECORDED:log',
    data_hash: hash, revocation_reason: revoked ? 'Original revocation reason' : null,
  } }
}

test('batch history uses the writer payload for both legacy rows and batch_version_v1', async () => {
  const source = batchVersionSource(initialVersion, batchScope)
  const hash = hashData(initialPayload)
  const record = proof(source, hash)
  assert.equal((await compare(source, record)).verificationStatus, 'MATCH')
  assert.equal((await compare(source, { ...record, batch_id: 'unrelated' })).reason, 'RECORD_METADATA_MISMATCH')
  for (const key of ['event_type', 'event_id', 'entity_id', 'entity_type']) {
    assert.equal((await compare(source, { ...record, [key]: 'other' })).reason, 'RECORD_METADATA_MISMATCH')
  }
  for (const snapshot of [{ ...batchSnapshot, seed_quantity: '105' }, { ...batchSnapshot, species: 'CRAB' }]) {
    assert.equal((await compare(batchVersionSource({ ...initialVersion, snapshot }, batchScope), record)).reason,
      'PAYLOAD_HASH_MISMATCH')
  }
  const { seed_quantity: _quantity, ...incompleteSnapshot } = batchSnapshot
  assert.equal((await compare(batchVersionSource({ ...initialVersion, snapshot: incompleteSnapshot }, batchScope), record))
    .verificationStatus, 'UNAVAILABLE')
  assert.equal((await compare(batchVersionSource(initialVersion, { ...batchScope, pondId: 'other' }), record)).reason,
    'VERSION_LINK_MISMATCH')

  const snapshot = { ...batchSnapshot, current_version: 2, status: 'CANCELLED', cancelled_before_stocking: false }
  const correction = { ...initialVersion, snapshot, version_number: 2, blockchain_event_id: 'BATCH_CORRECTED:batch:v2',
    correction_reason: 'cancelled', corrected_by: 'actor' }
  const corrected = batchVersionSource(correction, batchScope)
  const correctedRecord = proof(corrected, hashData({ batch: snapshot, correctionReason: 'cancelled', correctedBy: 'actor' }))
  assert.equal((await compare(corrected, correctedRecord)).verificationStatus, 'MATCH')
  for (const key of ['correction_reason', 'corrected_by']) {
    const altered = batchVersionSource({ ...correction, [key]: 'altered' }, batchScope)
    assert.equal((await compare(altered, correctedRecord)).reason, 'PAYLOAD_HASH_MISMATCH')
  }
  assert.equal((await compare(source, record)).verificationStatus, 'MATCH')
  const harvest = batchVersionSource({ ...correction, blockchain_event_id: 'HARVEST_RECORDED:harvest' }, batchScope)
  const harvestResult = await verifyIntegrity(harvest, { record }, async () => assert.fail('Do not read harvest proof'))
  assert.equal(harvestResult.scope.kind, 'HARVEST_EVIDENCE')
  assert.equal(harvestResult.verificationStatus, 'UNAVAILABLE')
})

for (const lifecycle of ['CONFIRMED', 'REVOKED']) {
  test(`fixture ${lifecycle} has feedType drift on current row while its version and contract still match`, async () => {
    const { log, version, hash } = journal(lifecycle)
    const current = journalCurrentSource({ ...log, details: { ...log.details, feedType: 'changed' } }, version)
    const original = journalVersionSource(log, version)
    const record = proof(original, hash)
    const result = await compare(current, record)
    assert.equal(result.verificationStatus, 'MISMATCH')
    assert.equal(result.reason, 'PAYLOAD_HASH_MISMATCH')
    assert.equal(result.recordingStatus, 'SUCCESS')
    assert.equal(result.recordComparison.status, 'MATCH')
    assert.equal((await compare(original, record)).verificationStatus, 'MATCH')
  })
}

test('legacy journal replay preserves all details and exact types', async () => {
  const { log, version } = journal()
  const oldHash = hashLegacyData({ ...blockchainPayload(log), details: { feedType: 'original', feedAmount: 9 } })
  const source = journalVersionSource(log, { ...version, data_hash: oldHash })
  const record = proof(source, oldHash)
  assert.equal((await compare(source, record)).verificationStatus, 'MATCH')
  for (const details of [{ ...version.details, extra: true }, { ...version.details, feedAmount: '9' }]) {
    assert.equal((await compare(journalVersionSource(log, { ...version, details, data_hash: oldHash }), record)).verificationStatus,
      'MISMATCH')
  }
  assert.equal((await compare(journalVersionSource(log, { ...version, data_hash: null }), record)).reason, 'SOURCE_HASH_MISSING')
  assert.equal((await compare(journalVersionSource(log, { ...version, data_hash: 'a'.repeat(64) }), record)).reason,
    'SOURCE_HASH_MISMATCH')
  assert.equal((await compare(journalVersionSource(log, { ...version, details: null }), record)).verificationStatus, 'UNAVAILABLE')
})

test('valid older versions and revocation are independent of current content and of each other', async () => {
  const { log, version, hash } = journal('REVOKED')
  const v2 = { ...version, id: 'v2', version_number: 2, blockchain_event_id: 'FARMING_LOG_RECORDED:log:v2',
    supersedes_version_id: 'v1', details: { feedType: 'corrected' } }
  v2.data_hash = hashData(blockchainPayload({ ...v2, batch_id: 'batch' }))
  const latest = { ...log, current_version_id: 'v2', current_version: 2, details: v2.details, data_hash: v2.data_hash }
  const original = journalVersionSource(latest, { ...version, status: 'SUPERSEDED', image_url: 'changed' })
  assert.equal((await compare(original, proof(original, hash))).verificationStatus, 'MATCH')
  const corrected = journalVersionSource(latest, v2, 'v1')
  const correctedRecord = proof(corrected, v2.data_hash)
  assert.equal((await compare(corrected, correctedRecord)).verificationStatus, 'MATCH')
  const missingPredecessor = await compare(journalVersionSource(latest, v2), correctedRecord)
  assert.equal(missingPredecessor.verificationStatus, 'UNAVAILABLE')
  assert.equal(missingPredecessor.reason, 'VERSION_PREDECESSOR_UNAVAILABLE')
  assert.equal((await compare(journalVersionSource(latest, v2, 'wrong'), correctedRecord)).reason, 'VERSION_LINK_MISMATCH')
  assert.equal((await compare(journalCurrentSource({ ...latest, current_version_id: 'v1' }, v2), correctedRecord))
    .reason, 'VERSION_LINK_MISMATCH')
  const revocation = journalRevocationSource(latest, v2)
  const revokedRecord = proof(revocation, hashData(revocationPayload(v2.id, v2.revocation_reason)))
  assert.equal((await compare(revocation, revokedRecord)).verificationStatus, 'MATCH')
  const altered = journalRevocationSource(latest, { ...v2, revocation_reason: 'altered reason' })
  assert.equal((await compare(altered, revokedRecord)).reason, 'PAYLOAD_HASH_MISMATCH')
  assert.equal((await compare(corrected, correctedRecord)).verificationStatus, 'MATCH')
})

test('recording status and missing or inconsistent chain proof remain independent', async () => {
  const source = batchVersionSource(initialVersion, batchScope)
  const record = proof(source, hashData(initialPayload))
  assert.equal((await compare(source, { ...record, status: 'PENDING' })).verificationStatus, 'PENDING')
  assert.equal((await verifyIntegrity(source, { queuedStatus: 'PENDING' })).verificationStatus, 'PENDING')
  assert.equal((await compare(source, { ...record, status: 'FAILED' })).verificationStatus, 'UNAVAILABLE')
  const retry = await verifyIntegrity(source, { record: { ...record, status: 'FAILED' }, queuedStatus: 'FAILED' }, async () => '')
  assert.equal(retry.recordingStatus, 'FAILED')
  assert.equal(retry.verificationStatus, 'PENDING')
  assert.equal(retry.reason, 'AWAITING_RETRY')
  assert.equal((await compare(source, { ...record, chain_id: null })).reason, 'CHAIN_METADATA_MISSING')
  assert.equal((await compare(source, record, '')).reason, 'CHAIN_PROOF_MISSING')
  assert.equal((await compare(source, record, 'b'.repeat(64))).reason, 'RECORD_CHAIN_MISMATCH')
})

test('RPC cache deduplicates and expires per network, contract and event while DB hashes are recomputed', async () => {
  let timeMs = 0
  let reads = 0
  const hash = hashData(initialPayload)
  const reader = createIntegrityReader(async () => { reads++; return hash }, {
    trustedAddresses: [address, legacyAddress], ttlMs: 100, now: () => timeMs,
  })
  const source = batchVersionSource(initialVersion, batchScope)
  const record = proof(source, hash)
  const changed = batchVersionSource({ ...initialVersion, snapshot: { ...batchSnapshot, batch_code: 'other' } }, batchScope)
  const [match, mismatch] = await Promise.all([verifyIntegrity(source, { record }, reader),
    verifyIntegrity(changed, { record }, reader)])
  assert.equal(reads, 1)
  assert.equal(match.verificationStatus, 'MATCH')
  assert.equal(mismatch.verificationStatus, 'MISMATCH')
  await reader(record.event_id, legacyAddress, record.chain_id)
  await reader(record.event_id, address, '777')
  await reader('another-event', address, record.chain_id)
  assert.equal(reads, 4)
  timeMs = 100
  await reader(record.event_id, address, record.chain_id)
  assert.equal(reads, 5)
  await assert.rejects(reader(record.event_id, '0x0000000000000000000000000000000000000003', record.chain_id),
    { integrityReason: 'UNTRUSTED_CONTRACT' })
})

test('cold verification batches of 37 and 100 proofs keep order and complete with fast RPC', async t => {
  mockBatchProofs(t)
  let active = 0, peak = 0, reads = 0
  const reader = createIntegrityReader(async id => {
    reads++
    peak = Math.max(peak, ++active)
    await setImmediate()
    active--
    return hashData(id)
  }, { trustedAddresses: [address] })
  for (const size of [37, 100]) {
    const sources = batchSources(`fast-${size}`, size)
    const checks = await verifySources(sources, reader)
    assert.deepEqual(checks.map(({ record }) => record.event_id), sources.map(source => source.expected.event_id))
    assert.ok(checks.every(({ result }) => result.verificationStatus === 'MATCH' && result.reason === null))
  }
  assert.equal(reads, 137)
  assert.equal(peak, 4)
})

test('concurrent cold batches share four slow RPC slots and retain each proof result', async t => {
  mockBatchProofs(t)
  let active = 0, peak = 0, reads = 0
  const reader = createIntegrityReader(async id => {
    reads++
    peak = Math.max(peak, ++active)
    const index = Number(id.split(':').at(-1))
    await setTimeout(2 + index % 4)
    active--
    return index === 0 ? 'b'.repeat(64) : index === 1 ? '' : hashData(id)
  }, { trustedAddresses: [address] })
  const batches = [257, 129, 73].map(size => batchSources(`slow-${size}`, size))
  const results = await Promise.all(batches.map(sources => verifySources(sources, reader)))
  for (const [index, checks] of results.entries()) {
    const sources = batches[index]
    assert.deepEqual(checks.map(({ record }) => record.event_id), sources.map(source => source.expected.event_id))
    assert.equal(checks[0].result.verificationStatus, 'MISMATCH')
    assert.equal(checks[0].result.reason, 'RECORD_CHAIN_MISMATCH')
    assert.equal(checks[1].result.verificationStatus, 'UNAVAILABLE')
    assert.equal(checks[1].result.reason, 'CHAIN_PROOF_MISSING')
    assert.ok(checks.slice(2).every(({ result }) => result.verificationStatus === 'MATCH'))
  }
  assert.equal(reads, 459)
  assert.equal(peak, 4)
})

test('verification reports RPC_BUSY only when all four slots and 32 waiting entries are occupied', async t => {
  mockBatchProofs(t)
  const gate = Promise.withResolvers()
  let started = 0
  const reader = createIntegrityReader(async id => {
    started++
    await gate.promise
    return hashData(id)
  }, { trustedAddresses: [address] })
  const occupied = Array.from({ length: 36 }, (_, index) => reader(`occupied:${index}`, address, '31337'))
  try {
    const [{ result }] = await verifySources(batchSources('overflow', 1), reader)
    assert.equal(started, 4)
    assert.equal(result.verificationStatus, 'UNAVAILABLE')
    assert.equal(result.reason, 'RPC_BUSY')
  } finally { gate.resolve() }
  await Promise.all(occupied)
  assert.equal(started, 36)
  const [{ result }] = await verifySources(batchSources('overflow', 1), reader)
  assert.equal(result.verificationStatus, 'MATCH')
})

test('RPC queue bounds active reads, queued reads and repeated attempts after timeout', async () => {
  let finish
  let reads = 0
  let signal
  const reader = createIntegrityReader(async (_event, _address, _chain, options) => {
    reads++
    signal = options.signal
    await new Promise(resolve => { finish = resolve })
    return 'a'.repeat(64)
  }, { trustedAddresses: [address], concurrency: 1, queueLimit: 1, timeoutMs: 25 })
  const first = assert.rejects(reader('first', address, '1'), { integrityReason: 'RPC_TIMEOUT' })
  const second = assert.rejects(reader('second', address, '1'), { integrityReason: 'RPC_TIMEOUT' })
  await assert.rejects(reader('third', address, '1'), { integrityReason: 'RPC_BUSY' })
  await Promise.all([first, second])
  assert.equal(reads, 1)
  assert.equal(signal.aborted, true)
  finish()
})

test('RPC dequeue drops expired subscribers before reading and keeps independent subscribers', async () => {
  const gate = Promise.withResolvers()
  const started = []
  const hash = 'a'.repeat(64)
  const reader = createIntegrityReader(async id => {
    started.push(id)
    if (id === 'occupied') await gate.promise
    return hash
  }, { trustedAddresses: [address], concurrency: 1 })
  const active = reader('occupied', address, '1')
  const controller = new AbortController()
  const options = { signal: controller.signal, deadlineAt: performance.now() + 30 }
  const expired = assert.rejects(reader('expired', address, '1', options), { integrityReason: 'DOSSIER_DEADLINE' })
  const short = assert.rejects(reader('shared', address, '1', options), { integrityReason: 'DOSSIER_DEADLINE' })
  const shared = reader('shared', address, '1')
  await setTimeout(40)
  gate.resolve()
  await Promise.all([active, expired, short])
  assert.equal(await shared, hash)
  assert.deepEqual(started, ['occupied', 'shared'])
})

test('the shared reader checks the actual network and deployed contract', async () => {
  let chainId = 1n
  let releases = 0
  const blockchain = createBlockchainService({ db: {}, config: { blockchainRpcUrl: 'mock' },
    providerFactory: () => ({ getNetwork: async () => ({ chainId }), getCode: async () => '0x', destroy() { releases++ } }) })
  const reader = createIntegrityReader(blockchain.getDataHashFromContract, { trustedAddresses: [address] })
  await assert.rejects(reader('event', address, '2'), { integrityReason: 'WRONG_CHAIN' })
  chainId = 2n
  await assert.rejects(reader('event', address, '2'), { integrityReason: 'CONTRACT_NOT_FOUND' })
  assert.equal(releases, 2)
})
