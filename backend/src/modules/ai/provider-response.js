const MAX_RESPONSE_BYTES = 32_768
const PROVIDER_QUOTA_EXHAUSTED = 'AI_PROVIDER_QUOTA_EXHAUSTED'

function providerError(code, providerStatus) {
  return Object.assign(new Error('AI provider request failed'), { code, providerStatus })
}

async function readBody(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > MAX_RESPONSE_BYTES) throw providerError('PROVIDER_RESPONSE_LIMIT', response.status)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readProviderResponse(response) {
  const status = response.status
  if (status === 429 || status === 401 || status === 403) {
    await response.body?.cancel()
    throw providerError(status === 429 ? PROVIDER_QUOTA_EXHAUSTED : 'PROVIDER_AUTH', status)
  }
  const body = response.body ? await readBody(response) : ''
  if (!response.ok) {
    // Some gateways send a 5xx envelope even for upstream quota or credential failures.
    if (/quota|resource[_ ]exhausted|rate[_ -]limit|daily limit/i.test(body)) {
      throw providerError(PROVIDER_QUOTA_EXHAUSTED, status)
    }
    if (/unauthenticated|permission[_ ]denied|invalid (?:api.?key|token)|authentication|api.?key (?:invalid|expired)/i.test(body)) {
      throw providerError('PROVIDER_AUTH', status)
    }
    throw providerError(`PROVIDER_HTTP_${status}`, status)
  }
  try {
    return JSON.parse(body)
  } catch {
    throw providerError('PROVIDER_RESPONSE_JSON', status)
  }
}

module.exports = { readProviderResponse, providerError, PROVIDER_QUOTA_EXHAUSTED }
