const sections = { origin: 'Nguồn gốc nuôi', 'lot-title': 'Lô thu hoạch', journal: 'Nhật ký nuôi',
  journey: 'Vận chuyển và thực nhận', 'packaging-title': 'Đóng gói và kiểm định', verification: 'Blockchain' }

function planFromReferences(input, selection) {
  if (!selection || !['ANSWERED', 'PARTIAL_EVIDENCE', 'INSUFFICIENT_EVIDENCE'].includes(selection.outcome) ||
      Object.keys(selection).length !== 2 || !Array.isArray(selection.references) ||
      (selection.outcome === 'INSUFFICIENT_EVIDENCE') !== (selection.references.length === 0)) return selection
  const fields = new Set()
  for (const { id, fact } of selection.references) {
    const row = input.evidence.find(record => record.id === id)
    const field = row?.facts[fact]?.split(': ')[0].replace(/ trong khoảng \d{4}-\d{2}-\d{2}.*$/, '')
    const key = `${sections[row?.section]} · ${field}`
    const entry = input.catalog.find(([, label]) => label === key || label.startsWith(`${key} (`))
    if (entry) fields.add(entry[0])
  }
  if (!fields.size || selection.outcome === 'PARTIAL_EVIDENCE') fields.add(0)
  return {
    parts: [{ i: 0, fields: [...fields] }],
    references: selection.references,
  }
}

function planFields(input, fields, i = 0) {
  return { parts: [{ i, fields: fields.map(field => {
    const entry = input.catalog.find(([, label]) => label.endsWith(` · ${field}`) || label.includes(` · ${field} (`))
    if (!entry) throw new Error(`Missing catalog field ${field}`)
    return entry[0]
  }) }], references: [] }
}

module.exports = { planFromReferences, planFields }
