import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../src/pages/lots/lot-utils.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace('../../utils/vietnam-date', new URL('../src/utils/vietnam-date.ts', import.meta.url).href)
const utils = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
test('dates follow Vietnam even across a UTC month boundary', () => {
  assert.equal(utils.date('2026-10-31T17:00:00Z'), '01/11/2026')
  assert.equal(utils.date('2026-10-31T17:05:00Z', true), '01/11/2026 00:05')
  assert.equal(utils.date('invalid'), '—')
})
test('production chart windows preserve month order, zeroes and a shared scale', () => {
  const zero = { month: '2026-01', quantity: 0, harvestCount: 1 }
  assert.deepEqual(utils.productionMonthWindow([], 0).months, [])
  const single = utils.productionMonthWindow([zero], 0)
  assert.deepEqual(single.months, [zero])
  assert.ok(single.step > 0)
  assert.equal(single.hasOlder || single.hasNewer, false)

  const rows = Array.from({ length: 8 }, (_, index) => ({
    month: `2026-0${index + 1}`, quantity: index === 0 ? 2500 : .01, harvestCount: 1,
  }))
  const latest = utils.productionMonthWindow(rows, 0)
  const older = utils.productionMonthWindow(rows, 1)
  assert.deepEqual([...older.months, ...latest.months], rows)
  assert.equal(latest.hasOlder, true)
  assert.equal(older.hasOlder, false)
  assert.equal(older.hasNewer, true)
  assert.equal(older.step, latest.step)
  assert.ok(older.step * 4 >= rows[0].quantity)
})
test('CSV preserves Vietnamese, quotes and newlines while neutralizing spreadsheet formulas', async () => {
  const previous = globalThis.document
  let href, filename, clicked = false
  globalThis.document = { createElement: () => ({ set href(value) { href = value }, set download(value) { filename = value }, click() { clicked = true } }) }
  try {
    utils.downloadCsv('san-luong.csv', [['Ao "Tôm", A\nB', ' =HYPERLINK("bad")', 12.25]])
    const response = await fetch(href)
    const bytes = new Uint8Array(await response.arrayBuffer())
    assert.deepEqual(bytes.slice(0, 3), new Uint8Array([239, 187, 191]))
    const text = new TextDecoder().decode(bytes)
    assert.ok(text.includes('"Ao ""Tôm"", A\nB"'))
    assert.ok(text.includes('"\' =HYPERLINK(""bad"")"'))
    assert.equal(filename, 'san-luong.csv'); assert.equal(clicked, true)
  } finally { globalThis.document = previous; if (href) URL.revokeObjectURL(href) }
})
