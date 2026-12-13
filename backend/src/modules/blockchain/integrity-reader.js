const { isAddress } = require('ethers')
const { getDataHashFromContract } = require('./blockchain.service')

const RPC_CONCURRENCY = 4
const RPC_CACHE_TTL_MS = 30000
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
const unavailable = integrityReason => Object.assign(new Error(integrityReason), { integrityReason })

function createIntegrityReader(read, {
  trustedAddresses = [], concurrency = RPC_CONCURRENCY, queueLimit = 32,
  timeoutMs = 4000, ttlMs = RPC_CACHE_TTL_MS, cacheLimit = 512,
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

  return async function readHash(eventId, address, chainId, { signal } = {}) {
    if (signal?.aborted) throw unavailable('DOSSIER_DEADLINE')
    if (!chainId || !address) throw unavailable('CHAIN_METADATA_MISSING')
    if (!isAddress(address) || !trusted.has(address.toLowerCase())) {
      throw unavailable('UNTRUSTED_CONTRACT')
    }
    const key = JSON.stringify([String(chainId), address.toLowerCase(), eventId])
    const cached = cache.get(key)
    if (cached && cached.expires > now()) return cached.hash
    cache.delete(key)
    if (pending.has(key)) return subscribe(pending.get(key), signal)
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
      for (const listener of job.listeners) listener(error)
    }, async run() {
        try {
          const hash = await read(eventId, address, chainId, {
            signal: controller.signal, timeoutMs: Math.max(1, deadline - now()),
          })
          if (!controller.signal.aborted && isHash(hash)) {
            if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value)
            cache.set(key, { hash, expires: now() + ttlMs })
          }
          for (const listener of job.listeners) listener(null, hash)
        } catch (error) {
          for (const listener of job.listeners) listener(error)
        } finally {
          job.stop()
        }
    } }
    const timer = setTimeout(() => job.stop(unavailable('RPC_TIMEOUT'), true), timeoutMs)
    pending.set(key, job)
    queue.push(job)
    const result = subscribe(job, signal)
    drain()
    return result
  }
}

function subscribe(job, signal) {
  return new Promise((resolve, reject) => {
    function finish(error, hash) {
      job.listeners.delete(finish)
      signal?.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve(hash)
    }
    function cancel() {
      finish(unavailable('DOSSIER_DEADLINE'))
      if (!job.listeners.size) job.stop(undefined, true)
    }
    job.listeners.add(finish)
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

let reader
function readIntegrityHash(...args) {
  const { blockchainContractAddress, blockchainIntegrityLegacyContracts } = require('../../config/env')
  // ponytail: one configured RPC network; add a trusted chain-to-provider map for cross-network history.
  reader ??= createIntegrityReader(getDataHashFromContract, {
    trustedAddresses: [blockchainContractAddress, ...blockchainIntegrityLegacyContracts],
  })
  return reader(...args)
}

module.exports = { createIntegrityReader, readIntegrityHash, isHash, RPC_CONCURRENCY, RPC_CACHE_TTL_MS }
