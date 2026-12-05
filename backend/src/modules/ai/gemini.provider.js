const { readProviderResponse, providerError } = require('./provider-response')
const GEMINI_MODELS = new Set(['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'])

function createGeminiProvider({ apiKey, model, fetchResponse = fetch }) {
  if (!GEMINI_MODELS.has(model)) return undefined
  return async ({ instructions, content, schema, signal, received }) => {
    const response = await fetchResponse(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: 'user', parts: [{ text: content }] }],
          generationConfig: {
            candidateCount: 1,
            maxOutputTokens: 256,
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
          },
        }),
        signal,
      },
    )
    received?.(response.status)
    const result = await readProviderResponse(response)
    const candidate = result?.candidates?.[0]
    if (result?.promptFeedback?.blockReason || result?.candidates?.length !== 1 ||
      candidate?.finishReason !== 'STOP' || !Array.isArray(candidate.content?.parts)) {
      throw providerError(candidate?.finishReason === 'MAX_TOKENS' ? 'PROVIDER_FINISH_LENGTH' : 'PROVIDER_FINISH_INVALID', response.status)
    }
    // Gemini can return separate thinking parts. Only the final text goes to the validator.
    const parts = candidate.content.parts.filter(part => !part.thought)
    if (!parts.length || parts.some(part => typeof part.text !== 'string')) {
      throw providerError('PROVIDER_FINISH_INVALID', response.status)
    }
    return parts.map(part => part.text).join('')
  }
}

module.exports = { createGeminiProvider }
