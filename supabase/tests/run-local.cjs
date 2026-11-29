const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const { createTestDatabase } = require('./test-database.cjs')

async function run() {
  const available = readdirSync(__dirname).filter(name => name.endsWith('.sql')).sort()
  const requested = process.argv.slice(2)
  if (requested.some(name => !available.includes(name))) throw new Error('Unknown SQL fixture')
  const files = requested.length ? requested : available
  const employment = file => file.startsWith('farming_employment_')
  const priorCleanup = 'farming_employment_cleanup.sql'
  for (const { through, selected } of [
    { through: '202611290006', selected: files.filter(file => !employment(file)) },
    { through: '202611290010', selected: files.filter(file => file === priorCleanup) },
    { selected: files.filter(file => employment(file) && file !== priorCleanup) },
  ]) {
    if (!selected.length) continue
    const { db, migrations } = await createTestDatabase({ through })
    try {
      console.log(`Applied ${migrations.length} migrations`)
      for (const file of selected) {
        try {
          await db.exec(readFileSync(join(__dirname, file), 'utf8'))
          console.log(`PASS ${file}`)
        } catch (error) {
          throw new Error(file + ': ' + error.message, { cause: error })
        }
      }
    } finally {
      await db.close()
    }
  }
}

run().catch(error => {
  console.error(error.message, error.cause?.where ?? '')
  process.exitCode = 1
})
