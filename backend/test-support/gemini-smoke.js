const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { parse } = require('dotenv')
const { createGeminiProvider } = require('../src/modules/ai/gemini.provider')
const { create9RouterProvider, ROUTER_MODEL } = require('../src/modules/ai/9router.provider')

function geminiSmoke(fetchResponse) {
  const local = parse(readFileSync(join(__dirname, '../.env')))
  const env = { ...local, ...process.env }
  const { AI_API_KEY: apiKey, AI_MODEL: model, AI_PROVIDER: route, AI_BASE_URL: baseUrl } = env
  const provider = route === '9router' && model === ROUTER_MODEL
    ? create9RouterProvider({ baseUrl, apiKey, fetchResponse })
    : createGeminiProvider({ apiKey, model, fetchResponse })
  return { provider: apiKey && provider, route, model }
}

function usageOf(data) {
  return {
    inputTokens: data.usageMetadata?.promptTokenCount ?? data.usage?.prompt_tokens,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? data.usage?.completion_tokens,
    totalTokens: data.usageMetadata?.totalTokenCount ?? data.usage?.total_tokens,
  }
}

module.exports = { geminiSmoke, usageOf }
