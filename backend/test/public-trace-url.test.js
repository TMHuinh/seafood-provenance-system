const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { test } = require('node:test')

Object.assign(process.env, {
  NODE_ENV: 'production', FRONTEND_URL: 'https://web.example.test/',
  SUPABASE_URL: 'https://supabase.example.test', SUPABASE_SECRET_KEY: 'test-secret', SUPABASE_ANON_KEY: 'test-anon',
})

const envPath = require.resolve('../src/config/env')
const dotenvPath = require.resolve('dotenv')
const repository = require('../src/modules/distributor/distributor.repository')
const labels = require('../src/modules/distributor/labels.service')

test('FRONTEND_URL normalizes web origins, defaults in development and rejects unsafe production values', () => {
  function load(nodeEnv, frontendUrl) {
    const env = { ...process.env, NODE_ENV: nodeEnv, FRONTEND_URL: frontendUrl }
    if (frontendUrl === undefined) delete env.FRONTEND_URL
    return spawnSync(process.execPath, ['-e', `
      require(${JSON.stringify(dotenvPath)}).config = () => {}
      process.stdout.write(require(${JSON.stringify(envPath)}).frontendUrl)
    `], { env, encoding: 'utf8' })
  }

  assert.equal(load('production', 'https://WEB.example.test:443/').stdout, 'https://web.example.test')
  assert.equal(load('development').stdout, 'http://localhost:5173')
  assert.equal(load('development', 'http://[::1]:5173/').stdout, 'http://[::1]:5173')
  for (const url of [undefined, '', 'web.example.test', 'https://web.example.test/path',
    'https://web.example.test?x=1', 'https://user@web.example.test', 'ftp://web.example.test',
    'http://localhost:5173', 'https://sub.localhost.', 'http://127.1', 'http://[::1]', 'http://[::ffff:127.0.0.1]']) {
    const result = load('production', url)
    assert.equal(result.status, 1, String(url))
    assert.match(result.stderr, /FRONTEND_URL must/)
  }
})

test('QR detail and legacy label reads and save retries return the same canonical URL without rewriting the snapshot', async t => {
  const code = '00000000-0000-4000-8000-000000000abc'
  const publicUrl = `https://web.example.test/trace/${code}`
  const legacyUrl = `http://localhost:5173/trace/${code}`
  const qr = { trace_code: code, status: 'ACTIVE' }
  const row = { trace_code: code, lot_code: 'LOT-1', transport_code: 'TRIP-1', snapshot: { quantity: 1 } }
  const source = { traceCode: code, publicUrl: legacyUrl, lotCode: 'HISTORICAL-LOT' }
  const snapshot = { source, groups: [{ name: 'STANDARD', netKg: 1, suggested: 1 }], templateVersion: 1 }
  const config = labels.configuration({ template: 'classic', netKg: 1, width: 50, height: 70 }, { totalKg: 1 })
  const version = { id: 'version', version: 1, configuration: config, snapshot }
  const values = [[qr], [], [row], [version], [{ id: 'org' }], [row], [], [{ id: 'label' }], [version]]
  const query = t.mock.method(repository.db, 'query', async sql => {
    assert.doesNotMatch(sql, /UPDATE public\.product_label_versions|INSERT INTO public\.product_label_versions/)
    return { rows: values.shift() }
  })
  t.mock.method(repository.db, 'withTransaction', async work => work(repository.db))

  assert.deepEqual((await repository.qrDetail('org', code)).qr, { ...qr, publicUrl })
  const record = await labels.versions('org', code.toUpperCase())
  const retried = await labels.saveVersion({ id: 'actor', organization_id: 'org', role: 'DISTRIBUTOR', status: true }, code, {
    requestId: code, configuration: config,
  })
  const rendered = { ...version, snapshot: { ...snapshot, source: { ...source, publicUrl } } }
  assert.equal(record.source.publicUrl, publicUrl)
  assert.deepEqual(record.versions, [rendered])
  assert.deepEqual(retried, rendered)
  assert.equal(version.snapshot.source.publicUrl, legacyUrl)
  assert.equal(query.mock.callCount(), 9)
})
