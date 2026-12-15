const { randomUUID } = require('node:crypto')

function errorCode(error) {
  const code = error?.code
  const cause = error?.cause?.code
  if (typeof code === 'string' && /^(?:AI_[A-Z0-9_]+|PROVIDER_[A-Z0-9_]+|PGRST\d{3}|[0-9A-Z]{5})$/.test(code)) {
    return code
  }
  if (cause === 'UND_ERR_CONNECT_TIMEOUT' || /timeout|timed out|abort/i.test(error?.message ?? '')) return 'TIMEOUT'
  if (['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT'].includes(cause)) return cause
  if (error?.status === 404) return 'NOT_FOUND'
  if (error?.status === 400) return 'INVALID_INPUT'
  return 'FAILED'
}

function createQuestionLog(logger = console) {
  const requestId = randomUUID()
  const started = performance.now()
  function log(stage, ms, { code, status, providerStatus, attempt, count } = {}) {
    logger.info('trace.questions', {
      requestId, stage, ms: Math.round(ms),
      ...(code ? { code } : {}),
      ...(Number.isInteger(status) ? { status } : {}),
      ...(Number.isInteger(providerStatus) ? { providerStatus } : {}),
      ...(Number.isInteger(attempt) ? { attempt } : {}),
      ...(Number.isInteger(count) ? { count } : {}),
    })
  }
  async function measure(stage, work) {
    const start = performance.now()
    try {
      const result = await work()
      log(stage, performance.now() - start)
      return result
    } catch (error) {
      log(stage, performance.now() - start, { code: errorCode(error), providerStatus: error?.providerStatus })
      throw error
    }
  }
  return { requestId, log, measure, finish: status => log('http', performance.now() - started, { status }) }
}

module.exports = { createQuestionLog }
