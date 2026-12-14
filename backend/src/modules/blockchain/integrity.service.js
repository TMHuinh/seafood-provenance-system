const { readIntegrityHash, isHash, RPC_CONCURRENCY } = require('./integrity-reader')
const { readProofs } = require('./integrity.repository')

const equalHash = (a, b) => isHash(a) && isHash(b) && a.toLowerCase() === b.toLowerCase()

async function verifyIntegrity(source, { record, queuedStatus } = {}, read = readIntegrityHash, progressive) {
  queuedStatus ??= source.queuedStatus
  const recordingStatus = record?.status ?? queuedStatus ?? null
  const result = {
    recordingStatus, verificationStatus: 'UNAVAILABLE', reason: null, checkedAt: null,
    scope: source.scope,
    hashes: { recomputed: source.hashes?.values().next().value ?? null,
      source: source.storedHash ?? null, record: record?.data_hash ?? null, onChain: null },
    recordComparison: { status: 'UNAVAILABLE', reason: null },
  }
  const finish = (status, reason) => ({
    ...result, verificationStatus: status, reason, checkedAt: new Date().toISOString(),
  })
  const comparison = (status, reason) => { result.recordComparison = { status, reason } }

  if (source.unavailable === 'HARVEST_EVIDENCE_ONLY') return finish('UNAVAILABLE', source.unavailable)
  if (source.invalid) return finish('MISMATCH', source.invalid)
  if (record && source.expected && Object.entries(source.expected).some(([key, value]) => record[key] !== value)) {
    return finish('MISMATCH', 'RECORD_METADATA_MISMATCH')
  }
  if (source.storedContract && record?.contract_address &&
      source.storedContract.toLowerCase() !== record.contract_address.toLowerCase()) {
    return finish('MISMATCH', 'RECORD_METADATA_MISMATCH')
  }
  async function compareChain() {
    if (!record || !isHash(record.data_hash)) {
      return comparison(recordingStatus === 'PENDING' ? 'PENDING' : 'UNAVAILABLE',
        record ? 'RECORD_HASH_INVALID' : 'RECORD_MISSING')
    }
    if (!record.chain_id || !record.contract_address) {
      return comparison(recordingStatus === 'PENDING' ? 'PENDING' : 'UNAVAILABLE', 'CHAIN_METADATA_MISSING')
    }
    try {
      const observed = await read(record.event_id, record.contract_address, record.chain_id)
      if (!observed) comparison('UNAVAILABLE', 'CHAIN_PROOF_MISSING')
      else if (!isHash(observed)) comparison('UNAVAILABLE', 'CHAIN_HASH_INVALID')
      else {
        result.hashes.onChain = observed
        const match = equalHash(observed, record.data_hash)
        comparison(match ? 'MATCH' : 'MISMATCH', match ? null : 'RECORD_CHAIN_MISMATCH')
      }
    } catch (error) {
      const reason = error.integrityReason ?? 'RPC_UNAVAILABLE'
      comparison(reason === 'VERIFICATION_IN_PROGRESS' ? 'VERIFYING' : 'UNAVAILABLE', reason)
    }
  }

  if (!progressive) await compareChain()
  if (source.unavailable || !source.hashes?.size) return finish('UNAVAILABLE', source.unavailable ?? 'PAYLOAD_UNAVAILABLE')
  const matchingHash = [...source.hashes].find(hash => equalHash(hash, record?.data_hash))
  if (record && isHash(record.data_hash) && !matchingHash) return finish('MISMATCH', 'PAYLOAD_HASH_MISMATCH')
  if (matchingHash) result.hashes.recomputed = matchingHash
  if (source.checkStoredHash && !source.storedHash && recordingStatus === 'SUCCESS') {
    return finish('UNAVAILABLE', 'SOURCE_HASH_MISSING')
  }
  if (source.storedHash && (matchingHash
    ? !equalHash(source.storedHash, matchingHash)
    : ![...source.hashes].some(hash => equalHash(hash, source.storedHash)))) {
    return finish('MISMATCH', 'SOURCE_HASH_MISMATCH')
  }
  if (progressive) await compareChain()
  if (result.recordComparison.status === 'MISMATCH') return finish('MISMATCH', result.recordComparison.reason)
  if (recordingStatus === 'PENDING') return finish('PENDING', 'AWAITING_RECORDING')
  if (recordingStatus === 'FAILED' && ['FAILED', 'PENDING'].includes(queuedStatus)) {
    return finish('PENDING', 'AWAITING_RETRY')
  }
  if (recordingStatus !== 'SUCCESS') {
    return finish('UNAVAILABLE', recordingStatus === 'FAILED' ? 'RECORDING_FAILED' : 'RECORD_MISSING')
  }
  if (result.recordComparison.status === 'VERIFYING') {
    return { ...result, verificationStatus: 'VERIFYING', reason: result.recordComparison.reason }
  }
  return finish(result.recordComparison.status, result.recordComparison.reason)
}

function presentIntegrity({ hashes: _hashes, recordComparison: _comparison, ...result }) {
  return result
}

async function verifyProofs(tasks, proofs, read, progressive) {
  const checks = new Array(tasks.length)
  let next = 0
  // A batch submits at most one proof per worker to the shared RPC reader.
  await Promise.all(Array.from({ length: Math.min(RPC_CONCURRENCY, tasks.length) }, async () => {
    while (next < tasks.length) {
      const index = next++
      const { source, id } = tasks[index]
      const evidence = proofs.get(id)
      const result = await verifyIntegrity(source, evidence, read, progressive)
      checks[index] = { result, record: evidence?.record ?? null }
    }
  }))
  return checks
}

async function verifySources(sources, read) {
  const tasks = sources.map(source => ({ source, id: source.lookupId ?? source.expected?.event_id }))
  const proofs = await readProofs(tasks.map(task => task.id).filter(Boolean))
  return verifyProofs(tasks, proofs, read)
}

module.exports = { verifyIntegrity, presentIntegrity, verifySources, verifyProofs }
