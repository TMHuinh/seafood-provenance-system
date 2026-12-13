const { createGeminiProvider } = require('./gemini.provider')
const { create9RouterProvider, ROUTER_MODEL } = require('./9router.provider')
const { providerError, PROVIDER_QUOTA_EXHAUSTED } = require('./provider-response')
const { setTimeout: delay } = require('node:timers/promises')

const MAX_INPUT_BYTES = 24_000
const MAX_OUTPUT_BYTES = 2_048
const RETRY_DELAY_MS = 250
const TEMPORARY_STATUS = new Set([502, 503, 504])

function parseOutput(output) {
  if (typeof output !== 'string' || Buffer.byteLength(output) > MAX_OUTPUT_BYTES) {
    throw providerError('PROVIDER_OUTPUT_LIMIT')
  }
  const trimmed = output.trim()
  const fenced = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(trimmed)
  try {
    return JSON.parse(fenced?.[1] ?? trimmed)
  } catch {
    throw providerError('PROVIDER_OUTPUT_JSON')
  }
}

function unavailable() {
  return Object.assign(new Error('Trợ lý truy xuất tạm thời không khả dụng. Vui lòng thử lại sau.'), {
    status: 503, code: 'AI_UNAVAILABLE',
  })
}

function createAiService({ provider, timeoutMs = 12_000 } = {}) {
  async function generate({ name, instructions, input, schema, validate, observe = () => {}, budgetMs = timeoutMs }) {
    if (!provider) throw unavailable()
    const content = JSON.stringify(input)
    if (Buffer.byteLength(content) + Buffer.byteLength(instructions) > MAX_INPUT_BYTES) {
      observe('provider_input', 0, { code: 'PROVIDER_INPUT_LIMIT' })
      throw unavailable()
    }

    const controller = new AbortController()
    const budget = Math.min(timeoutMs, budgetMs)
    const expiresAt = performance.now() + budget
    let timer
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(providerError('AI_TIMEOUT'))
          controller.abort()
        }, budget)
      })
      let retryJson = false
      for (let attempt = 1; attempt <= 2; attempt++) {
        const start = performance.now()
        let providerStatus
        try {
          const output = await Promise.race([
            provider({
              name, content, schema, signal: controller.signal,
              instructions: retryJson
                ? instructions + '\nThe previous completion was invalid JSON. Start with { and return only the complete JSON object.'
                : instructions,
              received: status => { providerStatus = status },
            }),
            deadline,
          ])
          const result = parseOutput(output)
          if (!validate(result)) throw providerError('PROVIDER_OUTPUT_SCHEMA')
          observe('provider_attempt', performance.now() - start, { attempt, providerStatus })
          return result
        } catch (error) {
          const status = error?.providerStatus ?? providerStatus
          const code = typeof error?.code === 'string' && /^(?:AI_|PROVIDER_)[A-Z0-9_]+$/.test(error.code)
            ? error.code : 'PROVIDER_NETWORK'
          observe('provider_attempt', performance.now() - start, { attempt, providerStatus: status, code })
          retryJson = code === 'PROVIDER_OUTPUT_JSON'
          const temporary = TEMPORARY_STATUS.has(status) && code === `PROVIDER_HTTP_${status}`
          if (attempt === 2 || (!retryJson && !temporary) ||
            expiresAt - performance.now() < RETRY_DELAY_MS + 500) throw error
          await Promise.race([delay(RETRY_DELAY_MS), deadline])
        }
      }
    } catch (error) {
      if (error?.code === PROVIDER_QUOTA_EXHAUSTED) {
        throw Object.assign(unavailable(), { code: 'AI_QUOTA_EXHAUSTED' })
      }
      if (error?.code === 'PROVIDER_OUTPUT_SCHEMA') {
        throw Object.assign(unavailable(), { providerCode: error.code })
      }
      throw unavailable()
    } finally {
      clearTimeout(timer)
    }
  }

  return { enabled: Boolean(provider), generate }
}

function configuredAiService(env) {
  let provider
  if (env.aiApiKey && env.aiProvider === 'gemini') {
    provider = createGeminiProvider({ apiKey: env.aiApiKey, model: env.aiModel })
  } else if (env.aiApiKey && env.aiProvider === '9router' && env.aiModel === ROUTER_MODEL) {
    provider = create9RouterProvider({ baseUrl: env.aiBaseUrl, apiKey: env.aiApiKey })
  }
  return createAiService({ provider })
}

module.exports = { configuredAiService, createAiService, unavailable }
