const { isHash, proofKey, deadlineExpired, RPC_CONCURRENCY, RPC_CACHE_TTL_MS } = require('../blockchain/integrity-reader')

const transient = new Set(['RPC_BUSY', 'RPC_TIMEOUT', 'RPC_UNAVAILABLE'])
const failure = integrityReason => Object.assign(new Error(integrityReason), { integrityReason })
const expired = Symbol('expired recheck')

function createProgressiveReader(read, { budgetMs = 10000, retryMs = 500 } = {}) {
  const jobs = new Map()
  const queue = []
  let active = 0
  const expiresAt = job => job.expires ?? job.deadline + RPC_CACHE_TTL_MS

  function complete(job, hash, error) {
    if (error && jobs.get(job.key) === job) {
      job.error = error
      job.expires = performance.now() + RPC_CACHE_TTL_MS
    } else if (jobs.get(job.key) === job) {
      jobs.delete(job.key)
    }
    job.complete({ hash, error })
  }

  function enqueue(job) {
    if (performance.now() >= job.deadline) return complete(job, undefined, failure('DOSSIER_DEADLINE'))
    queue.push(job)
    drain()
  }

  async function run(job) {
    const signal = AbortSignal.timeout(Math.max(1, Math.ceil(job.deadline - performance.now())))
    try {
      const hash = await read(...job.args, { signal, deadlineAt: job.deadline })
      if (deadlineExpired(signal, job.deadline)) throw failure('DOSSIER_DEADLINE')
      complete(job, hash, isHash(hash) ? undefined : failure(hash ? 'CHAIN_HASH_INVALID' : 'CHAIN_PROOF_MISSING'))
    } catch (error) {
      const reason = error?.integrityReason ?? 'RPC_UNAVAILABLE'
      if (!job.retried && transient.has(reason) && performance.now() + retryMs < job.deadline) {
        job.retried = true
        setTimeout(() => enqueue(job), retryMs)
        return
      }
      complete(job, undefined, failure(deadlineExpired(signal, job.deadline) ? 'DOSSIER_DEADLINE' : reason))
    }
  }

  function drain() {
    while (active < RPC_CONCURRENCY && queue.length) {
      const job = queue.shift()
      if (performance.now() >= job.deadline) {
        complete(job, undefined, failure('DOSSIER_DEADLINE'))
        continue
      }
      active++
      void run(job).finally(() => {
        active--
        drain()
      })
    }
  }

  async function refresh(args, key, job, { signal, deadlineAt, waitUntil }) {
    if (deadlineExpired(signal, deadlineAt)) throw failure('DOSSIER_DEADLINE')
    const hash = await Promise.race([read(...args, { signal, deadlineAt }), waitUntil.then(() => expired)])
    if (hash === expired || deadlineExpired(signal, deadlineAt)) throw failure('DOSSIER_DEADLINE')
    if (isHash(hash) && jobs.get(key) === job) jobs.delete(key)
    return hash
  }

  return async function observe(event, address, chain, options) {
    const args = [event, address, chain]
    const { signal, deadlineAt, waitUntil, recheck, poll, restart } = options
    if (poll && typeof address !== 'string') throw failure('CHAIN_METADATA_MISSING')
    if (typeof address !== 'string') return read(...args, options)
    const key = proofKey(...args)
    // Every check uses the chain reader's expiry, including repeated proofs in the same dossier.
    const cached = read.cached?.(...args)
    if (cached) return cached
    const now = performance.now()
    let job = jobs.get(key)
    if (job && expiresAt(job) <= now) {
      jobs.delete(key)
      job = undefined
    }
    if (recheck && (!job || job.expires)) return refresh(args, key, job, options)
    if (poll && !job) throw failure('VERIFICATION_REFRESH_FAILED')
    if (restart && job?.error) job = undefined
    if (!job) {
      if (deadlineExpired(signal, deadlineAt)) throw failure('DOSSIER_DEADLINE')
      // ponytail: process-local background work. Share observations across replicas if needed.
      if (jobs.size >= 4096) {
        for (const [id, entry] of jobs) {
          if (expiresAt(entry) <= now) jobs.delete(id)
        }
      }
      if (jobs.size >= 4096) throw failure('RPC_BUSY')
      const { promise: completed, resolve: complete } = Promise.withResolvers()
      job = { args, key, deadline: now + budgetMs, completed, complete }
      jobs.set(key, job)
      enqueue(job)
    }
    if (job.error) throw job.error
    if (waitUntil) {
      const result = await Promise.race([job.completed, waitUntil.then(() => expired)])
      if (result !== expired) {
        if (!result.error) return read.cached ? read.cached(...args) ?? refresh(args, key, job, options) : result.hash
        if (recheck && !deadlineExpired(signal, deadlineAt)) return refresh(args, key, job, options)
        throw result.error
      }
    }
    throw failure(performance.now() < job.deadline ? 'VERIFICATION_IN_PROGRESS' : 'DOSSIER_DEADLINE')
  }
}

module.exports = { createProgressiveReader }
