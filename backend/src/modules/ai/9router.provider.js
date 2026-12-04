const { readProviderResponse, providerError } = require('./provider-response')

const ROUTER_MODEL = 'gemini/gemini-3.5-flash-lite'
const LOCAL_HOSTS = new Set(['host.docker.internal', 'localhost', '127.0.0.1', '[::1]'])

function create9RouterProvider({ baseUrl, apiKey, fetchResponse = fetch }) {
  let endpoint
  try {
    endpoint = new URL(baseUrl)
  } catch {
    return undefined
  }
  const secureTransport = endpoint.protocol === 'https:' ||
    (endpoint.protocol === 'http:' && LOCAL_HOSTS.has(endpoint.hostname))
  if (!secureTransport || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    !/\/v1\/?$/.test(endpoint.pathname)) return undefined
  endpoint.pathname = endpoint.pathname.replace(/\/$/, '') + '/chat/completions'

  return async ({ name, instructions, content, schema, signal, received }) => {
    // Some gateway translations drop response_format when forwarding to Gemini.
    const system = `${instructions}\nReturn exactly one JSON object matching this schema, without Markdown or extra text.\n${JSON.stringify(schema)}`
    const response = await fetchResponse(endpoint.href, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ROUTER_MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
        stream: false,
        max_tokens: 256,
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
      }),
      signal,
    })
    received?.(response.status)
    const result = await readProviderResponse(response)
    const choice = result?.choices?.[0]
    if (result?.choices?.length !== 1 || choice?.finish_reason !== 'stop' || choice.message?.refusal ||
      choice.message?.tool_calls?.length || typeof choice.message?.content !== 'string') {
      throw providerError(choice?.finish_reason === 'length' ? 'PROVIDER_FINISH_LENGTH' : 'PROVIDER_FINISH_INVALID', response.status)
    }
    return choice.message.content
  }
}

module.exports = { create9RouterProvider, ROUTER_MODEL }
