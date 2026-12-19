const { isAddress } = require('ethers')
const { getDataHashFromContract } = require('./blockchain.service')

const RPC_CONCURRENCY = 4
const RPC_CACHE_TTL_MS = 30000
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
const unavailable = integrityReason => Object.assign(new Error(integrityReason), { integrityReason })
const deadlineExpired = (signal, deadlineAt = Infinity) => signal?.aborted || performance.now() >= deadlineAt
const proofKey = (eventId, address, chainId) => JSON.stringify([String(chainId), address.toLowerCase(), eventId])

function createIntegrityReader(read, {
  trustedAddresses = [], concurrency = RPC_CONCURRENCY, queueLimit = 32,
  // A public dossier can contain 500 journal entries, 150 revisions and 500 milestones.
  timeoutMs = 4000, ttlMs = RPC_CACHE_TTL_MS, cacheLimit = 4096,
  now = Date.now,
} = {}) {
  const trusted = new Set(trustedAddresses.filter(isAddress).map(address => address.toLowerCase()))
  const cache = new Map()
  const pending = new Map()
  const queue = []
  let active = 0

  function drain() {
    while (active < concurrency && queue.length) {
      const job = queue.shift()
      active++
      job.run().finally(() => { active--; drain() })
    }
  }

  function cachedHash(key) {
    const cached = cache.get(key)
    if (cached?.expires > now()) return cached.hash
    if (cached) cache.delete(key)
  }

  async function readHash(eventId, address, chainId, { signal, deadlineAt } = {}) {
    if (deadlineExpired(signal, deadlineAt)) throw unavailable('DOSSIER_DEADLINE')
    if (!chainId || !address) throw unavailable('CHAIN_METADATA_MISSING')
    if (!isAddress(address) || !trusted.has(address.toLowerCase())) {
      throw unavailable('UNTRUSTED_CONTRACT')
    }
    const key = proofKey(eventId, address, chainId)
    const cached = cachedHash(key)
    if (cached) return cached
    if (pending.has(key)) return subscribe(pending.get(key), signal, deadlineAt)
    if (active >= concurrency && queue.length >= queueLimit) throw unavailable('RPC_BUSY')

    const controller = new AbortController()
    const deadline = now() + timeoutMs
    const job = { listeners: new Set(), stop(error, cancel = false) {
      clearTimeout(timer)
      if (pending.get(key) === job) pending.delete(key)
      if (cancel) {
        const waiting = queue.indexOf(job)
        if (waiting !== -1) queue.splice(waiting, 1)
        controller.abort()
      }
      for (const listener of job.listeners) listener.finish(error)
    }, async run() {
        try {
          for (const listener of job.listeners) listener.expire()
          if (controller.signal.aborted) return
          if (now() >= deadline) return job.stop(unavailable('RPC_TIMEOUT'), true)
          const hash = await read(eventId, address, chainId, {
            signal: controller.signal, timeoutMs: Math.max(1, deadline - now()),
          })
          for (const listener of job.listeners) listener.expire()
          if (controller.signal.aborted) return
          if (now() >= deadline) return job.stop(unavailable('RPC_TIMEOUT'), true)
          if (isHash(hash)) {
            if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value)
            cache.set(key, { hash, expires: now() + ttlMs })
          }
          for (const listener of job.listeners) listener.finish(null, hash)
        } catch (error) {
          for (const listener of job.listeners) listener.finish(error)
        } finally {
          job.stop()
        }
    } }
    const timer = setTimeout(() => job.stop(unavailable('RPC_TIMEOUT'), true), timeoutMs)
    pending.set(key, job)
    queue.push(job)
    const result = subscribe(job, signal, deadlineAt)
    drain()
    return result
  }
  readHash.cached = (eventId, address, chainId) => chainId && isAddress(address)
    ? cachedHash(proofKey(eventId, address, chainId)) : undefined
  return readHash
}

function subscribe(job, signal, deadlineAt) {
  return new Promise((resolve, reject) => {
    function finish(error, hash) {
      job.listeners.delete(listener)
      signal?.removeEventListener('abort', cancel)
      if (deadlineExpired(signal, deadlineAt)) reject(unavailable('DOSSIER_DEADLINE'))
      else if (error) reject(error)
      else resolve(hash)
    }
    function cancel() {
      finish(unavailable('DOSSIER_DEADLINE'))
      if (!job.listeners.size) job.stop(undefined, true)
    }
    const listener = { finish, expire() { if (deadlineExpired(signal, deadlineAt)) cancel() } }
    job.listeners.add(listener)
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

let reader
function integrityReader() {
  if (reader) return reader
  const { blockchainContractAddress, blockchainIntegrityLegacyContracts } = require('../../config/env')
  // ponytail: one configured RPC network; add a trusted chain-to-provider map for cross-network history.
  reader = createIntegrityReader(getDataHashFromContract, {
    trustedAddresses: [blockchainContractAddress, ...blockchainIntegrityLegacyContracts],
  })
  return reader
}
const readIntegrityHash = (...args) => integrityReader()(...args)
readIntegrityHash.cached = (...args) => integrityReader().cached(...args)

module.exports = { createIntegrityReader, readIntegrityHash, isHash, proofKey, deadlineExpired, RPC_CONCURRENCY, RPC_CACHE_TTL_MS }
