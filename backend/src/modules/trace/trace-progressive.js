const { isHash, deadlineExpired, RPC_CONCURRENCY, RPC_CACHE_TTL_MS } = require('../blockchain/integrity-reader')

const transient = new Set(['RPC_BUSY', 'RPC_TIMEOUT', 'RPC_UNAVAILABLE'])
const failure = integrityReason => Object.assign(new Error(integrityReason), { integrityReason })
const proofKey = (event, address, chain) => JSON.stringify([String(chain), String(address).toLowerCase(), event])
const expired = Symbol('expired recheck')

function createProgressiveReader(read, { budgetMs = 10000, retryMs = 500 } = {}) {
  const jobs = new Map()
  const queue = []
  let active = 0
  let readOrder = 0
  const expiresAt = job => job.expires ?? job.deadline + RPC_CACHE_TTL_MS

  function complete(job, error) {
    job.error = error
    job.expires = performance.now() + RPC_CACHE_TTL_MS
    job.complete()
  }

  function enqueue(job) {
    if (performance.now() >= job.deadline) return complete(job, failure('DOSSIER_DEADLINE'))
    queue.push(job)
    drain()
  }

  async function run(job) {
    const signal = AbortSignal.timeout(Math.max(1, Math.ceil(job.deadline - performance.now())))
    try {
      const hash = await read(...job.args, { signal, deadlineAt: job.deadline })
      if (deadlineExpired(signal, job.deadline)) throw failure('DOSSIER_DEADLINE')
      job.hash = hash
      complete(job)
    } catch (error) {
      const reason = error?.integrityReason ?? 'RPC_UNAVAILABLE'
      if (!job.retried && transient.has(reason) && performance.now() + retryMs < job.deadline) {
        job.retried = true
        setTimeout(() => enqueue(job), retryMs)
        return
      }
      complete(job, failure(deadlineExpired(signal, job.deadline) ? 'DOSSIER_DEADLINE' : reason))
    }
  }

  function drain() {
    while (active < RPC_CONCURRENCY && queue.length) {
      const job = queue.shift()
      if (performance.now() >= job.deadline) {
        complete(job, failure('DOSSIER_DEADLINE'))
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
    const order = ++readOrder
    try {
      if (deadlineExpired(signal, deadlineAt)) throw failure('DOSSIER_DEADLINE')
      // The RPC queue deduplicates subscribers and keeps their deadlines independent.
      const hash = await Promise.race([read(...args, { signal, deadlineAt }), waitUntil.then(() => expired)])
      if (hash === expired || deadlineExpired(signal, deadlineAt)) throw failure('DOSSIER_DEADLINE')
      if (!job || jobs.get(key) !== job) return hash
      if (order < (job.readOrder ?? 0)) return job.hash
      if (job.error || job.hash !== hash) job.expires = performance.now() + RPC_CACHE_TTL_MS
      job.readOrder = order
      job.error = undefined
      job.hash = hash
      return hash
    } catch (error) {
      // Recompare the last valid hash with fresh DB evidence on transient failures.
      const current = jobs.get(key)
      const reason = error?.integrityReason ?? 'RPC_UNAVAILABLE'
      if ((transient.has(reason) || reason === 'DOSSIER_DEADLINE') &&
          current?.expires > performance.now() && !current.error && isHash(current.hash)) return current.hash
      throw error
    }
  }

  // Share only chain observations. Each dossier re-reads and verifies its own DB evidence.
  return function snapshot() {
    const observed = new Map()
    return function observe(event, address, chain, options) {
      const args = [event, address, chain]
      const key = proofKey(...args)
      if (!observed.has(key)) {
        observed.set(key, inspect(args, key, options))
      }
      return observed.get(key)
    }

    async function inspect(args, key, options) {
      const { signal, deadlineAt, waitUntil, recheck } = options
      const now = performance.now()
      let job = jobs.get(key)
      if (job && expiresAt(job) <= now) {
        jobs.delete(key)
        job = undefined
      }
      if (recheck && (!job || job.expires)) return refresh(args, key, job, options)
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
        job = { args, deadline: now + budgetMs, completed, complete }
        jobs.set(key, job)
        enqueue(job)
      }
      if (waitUntil && !job.error && !job.expires) await Promise.race([job.completed, waitUntil])
      if (recheck && job.expires && (job.error || !isHash(job.hash)) &&
          !deadlineExpired(signal, deadlineAt)) return refresh(args, key, job, options)
      if (job.error) throw job.error
      if (job.expires) return job.hash
      throw failure(performance.now() < job.deadline ? 'VERIFICATION_IN_PROGRESS' : 'DOSSIER_DEADLINE')
    }
  }
}

module.exports = { createProgressiveReader }
