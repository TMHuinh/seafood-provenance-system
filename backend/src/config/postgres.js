const { readFileSync } = require('node:fs')
const { Pool } = require('pg')
const env = require('./env')

let pool

function getPool() {
  if (!pool) {
    if (!env.databaseUrl) {
      throw Object.assign(new Error('Chưa cấu hình kết nối PostgreSQL'), { status: 503 })
    }
    const url = new URL(env.databaseUrl)
    const local = ['localhost', '127.0.0.1', '[::1]', 'db'].includes(url.hostname)
    const useTls = !local || url.searchParams.get('sslmode') !== 'disable'
    // Prevent the connection string from overriding explicit certificate verification.
    for (const option of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(option)
    pool = new Pool({
      connectionString: url.toString(),
      ssl: useTls ? { rejectUnauthorized: true, ...(env.databaseCaFile
        ? { ca: readFileSync(env.databaseCaFile, 'utf8') } : {}) } : false,
      max: 5,
      connectionTimeoutMillis: 5000,
      query_timeout: 15000,
    })
    pool.on('error', error => console.error('PostgreSQL idle connection error', { code: error.code }))
  }
  return pool
}

function query(text, values) {
  return getPool().query(text, values)
}

function createTransaction(pool) {
  return async work => {
    const client = await pool.connect()
    let releaseError
    try {
      await client.query('BEGIN')
      const result = await work(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try { await client.query('ROLLBACK') } catch (rollbackError) { releaseError = rollbackError }
      throw error
    } finally {
      client.release(releaseError)
    }
  }
}

function withTransaction(work) {
  return createTransaction(getPool())(async client => {
    await client.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='12s'")
    return work(client)
  })
}

module.exports = { query, withTransaction, createTransaction }
