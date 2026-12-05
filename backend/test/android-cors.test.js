const assert = require('node:assert/strict')
const { once } = require('node:events')
const { test } = require('node:test')

process.env.NODE_ENV = 'production'
process.env.FRONTEND_URL = 'https://web.example.test/'
process.env.ENABLE_CAPACITOR_ANDROID = 'true'
process.env.SUPABASE_URL = 'https://supabase.example.test'
process.env.SUPABASE_SECRET_KEY = 'test-secret'
process.env.SUPABASE_ANON_KEY = 'test-anon'

const app = require('../src/app')

test('web and Android can preflight authenticated API calls, other origins cannot', async (t) => {
  const server = app.listen(0, '127.0.0.1')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')

  const url = `http://127.0.0.1:${server.address().port}/api/auth/me`
  for (const origin of ['https://web.example.test', 'https://localhost', 'https://other.example.test']) {
    const response = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    })
    if (origin === 'https://other.example.test') {
      assert.equal(response.headers.get('access-control-allow-origin'), null)
    } else {
      assert.equal(response.status, 204)
      assert.equal(response.headers.get('access-control-allow-origin'), origin)
      assert.equal(response.headers.get('access-control-allow-headers'), 'authorization,content-type')
    }
  }
})
