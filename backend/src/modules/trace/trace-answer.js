const phrases = {
  'Mã lô': value => `mang mã ${value}`,
  'Loài': value => `là lô ${value.toLowerCase()}`,
  'Khối lượng thu hoạch': value => `thu hoạch được ${value}`,
  'Ngày thu hoạch': value => `thu hoạch ngày ${value}`,
  'Ao nuôi': value => `nuôi ở ao ${value}`,
  'Nguồn giống': value => `giống lấy từ ${value}`,
  'Ngày thả giống': value => `thả giống ngày ${value}`,
  'Ngày vận chuyển': value => `có ngày vận chuyển ghi trong hồ sơ là ${value}`,
  'Trạng thái': value => value.toLowerCase(),
  'Đơn vị nhận': value => `đơn vị nhận là ${value}`,
  'Khối lượng gửi': value => `gửi ${value}`,
  'Kết quả nhận hàng': value => value.toLowerCase(),
  'Khối lượng nhận': value => `ghi nhận đã nhận ${value}`,
  'Nhà phân phối': value => `do ${value} phụ trách`,
  'Ngày đóng gói': value => `đóng gói ngày ${value}`,
  'Khối lượng đóng gói': value => `đóng gói ${value}`,
  'Kết quả kiểm định ghi trong hồ sơ': value => `hồ sơ kiểm định ghi “${value}”`,
  'Lượng thức ăn (kg)': value => `ghi nhận ${value} kg thức ăn`,
  'Số con chết': value => `ghi nhận ${value} con chết`,
  'pH': value => `ghi nhận pH ${value}`,
  'Nhiệt độ (°C)': value => `ghi nhận nhiệt độ ${value} °C`,
  'Độ mặn (‰)': value => `ghi nhận độ mặn ${value} ‰`,
  'Oxy hòa tan (mg/L)': value => `ghi nhận oxy hòa tan ${value} mg/L`,
  'Số lần đính chính ghi nhận': value => `có ${value} lần đính chính được ghi nhận`,
  'Thời điểm xác nhận đính chính': value => `xác nhận đính chính lúc ${value}`,
  'Thời điểm xác nhận': value => `xác nhận lúc ${value}`,
  'Thời điểm xác nhận nhận hàng': value => `xác nhận nhận hàng lúc ${value}`,
  'Tóm tắt thay đổi': value => value.replace(/\.$/, ''),
  'Phạm vi lịch sử': value => value,
  'Phạm vi đối soát': value => value,
  'Tình trạng dữ liệu': value => value,
}

function sentence(text) {
  return text[0].toLocaleUpperCase('vi-VN') + text.slice(1).replace(/[.!?]+$/, '') + '.'
}

function phrase([field, value, when]) {
  if (field.startsWith('Trước và sau · ')) {
    const [before, after] = value.split(' → ')
    return `${field.slice('Trước và sau · '.length).toLowerCase()} thay đổi từ ${before} thành ${after}`
  }
  if (field === 'Nhiệt độ ghi nhận khi vận chuyển (°C)') {
    return `ghi nhận ${value} °C${when ? ` lúc ${when}` : ''}`
  }
  if (field.startsWith('Đối soát') || field === 'Kết quả đối soát') {
    return `${field.toLowerCase()}${when ? ` lúc ${when}` : ''} cho thấy ${value[0].toLocaleLowerCase('vi-VN')}${value.slice(1).replace(/\.$/, '')}`
  }
  if (when && ['Mốc vận chuyển', 'Trạng thái hành trình', 'Ghi Blockchain'].includes(field)) {
    return `${field.toLowerCase()} lúc ${when} ghi nhận ${value}`
  }
  if (Object.hasOwn(phrases, field)) return phrases[field](value)
  if (field.startsWith('Tổng ') || field.startsWith('Khoảng ') || field.startsWith('Số ')) {
    return `${field.toLowerCase()} là ${value}`
  }
  return `${field.toLowerCase()} ${value}`
}

function details(entries) {
  const predicates = [...new Set(entries.map(phrase))]
  return predicates.join(', ')
}

function origin(entries) {
  const fields = new Map(entries)
  const farm = fields.get('Cơ sở')
  const address = fields.get('Địa chỉ')
  const rest = entries.filter(([field]) => !['Cơ sở', 'Địa chỉ'].includes(field))
  const place = farm ? `Lô này được nuôi tại ${farm}${address ? ` (${address})` : ''}`
    : address ? `Địa chỉ cơ sở nuôi được ghi là ${address}` : ''
  return [place, details(rest)].filter(Boolean).map(sentence).join(' ')
}

function journalTitle(label) {
  const [type, day, ordinal] = label.split(' · ')
  return `Nhật ký ${type.toLowerCase()}${day ? ` ngày ${day}` : ''}${ordinal ? ` (${ordinal.toLowerCase()})` : ''}`
}

function formatSource({ section, label, entries, version, summary }) {
  const all = [...entries.values()]
  const facts = all.filter(([field]) => field !== 'Tình trạng dữ liệu')
  const note = all.find(([field]) => field === 'Tình trạng dữ liệu')?.[1]
  const annotated = text => [text, note].filter(Boolean).join(' ')
  if (version) {
    const state = facts.find(([field]) => field === 'Trạng thái phiên bản')[1]
    const hasComparison = facts.some(([field]) => field.startsWith('Trước và sau · '))
    const rest = facts.filter(([field]) => !['Phiên bản', 'Trạng thái phiên bản'].includes(field) &&
      !(hasComparison && field === 'Tóm tắt thay đổi'))
    const text = [`Phiên bản ${version} ${state.toLowerCase()}`, details(rest)].filter(Boolean).join(', ')
    return note ? annotated(sentence(text)) : text
  }
  if (!facts.length) return note ?? ''
  if (section === 'origin') return annotated(origin(facts))
  if (summary) {
    const scope = facts.filter(([field]) => field === 'Phạm vi đối soát')
    const totals = facts.filter(([field]) => field !== 'Phạm vi đối soát')
    return [details(totals), details(scope)].filter(Boolean).map(sentence).join(' ')
  }
  const body = details(facts)
  if (section === 'verification') return annotated(sentence(body))
  if (section === 'journal') return annotated(sentence(`${journalTitle(label)} ${body}`))
  if (section === 'lot-title') return annotated(sentence(`Lô này ${body}`))
  return annotated(sentence(`${label} ${body}`))
}

function factEntries({ entries, fieldNotes, note }, fact) {
  const field = entries[fact][0]
  const compares = /^(?:Trước và sau · |Chênh lệch sau trừ trước · |Tóm tắt thay đổi$)/.test(field)
  const facts = [entries[fact], ...entries.filter(([name, value]) =>
    ['Trạng thái phiên bản', 'Phạm vi lịch sử', 'Phạm vi đối soát', 'Tình trạng dữ liệu'].includes(name) ||
    (compares && name === 'Đối soát thay đổi') ||
    (name.startsWith('Đối soát') && value.includes('không khớp Blockchain')))]
  if (fieldNotes?.includes(field)) facts.push(['Tình trạng dữ liệu', note])
  return facts
}

function composeTraceAnswer(selection, byId, metadata, missing) {
  const sources = new Map()
  const groups = new Map()
  for (const { id, fact } of selection.references) {
    const { section, label } = byId.get(id)
    const record = metadata.get(id)
    const { source, journal, journalLabel, version, summary, summaryKeys, trip, tripLabel, when, prefix } = record
    const key = summary ? `${prefix}:${label}` : trip ?? source
    // Several business sections share the dossier object but cite different sources.
    if (!sources.has(section)) sources.set(section, new Map())
    const sectionSources = sources.get(section)
    if (!sectionSources.has(key)) {
      const reference = { section, label: tripLabel ?? label, entries: new Map(), version, summary,
        sectionSummary: summary && (Boolean(summaryKeys) || !source.sourceKey), sourceKeys: new Set() }
      sectionSources.set(key, reference)
      const group = journal ?? reference
      if (!groups.has(group)) groups.set(group, { label: journalLabel ?? label, sources: [] })
      const entry = groups.get(group)
      if (version) entry.label = journalLabel
      entry.sources.push(reference)
    }
    const reference = sectionSources.get(key)
    if (source.sourceKey) reference.sourceKeys.add(source.sourceKey)
    for (const [field, value] of factEntries(record, fact)) {
      if (summaryKeys?.[field]) reference.sourceKeys.add(summaryKeys[field])
      reference.entries.set(JSON.stringify([field, value, when]), [field, value, when])
    }
  }

  const references = [...groups.values()].flatMap(({ sources }) => sources).map(({ section, label, entries, sourceKeys, sectionSummary }) => ({
    section, label,
    text: [...entries.values()].map(([field, value, when]) => `${field}${when ? ` (${when})` : ''}: ${value}`).join(' · '),
    ...(sectionSummary ? { sectionSummary: true } : {}),
    ...(sourceKeys.size || sectionSummary ? { sourceKeys: [...sourceKeys] } : {}),
  }))
  const paragraphs = [...groups.values()].flatMap(({ label, sources }) => {
    const versions = sources.filter(source => source.version)
    const current = sources.filter(source => !source.version).map(formatSource)
    if (versions.length) {
      const [first, ...rest] = versions.map(formatSource)
      current.push(sentence(`${journalTitle(label)} có ${first.replace(/^Phiên bản/, 'phiên bản')}`), ...rest.map(sentence))
    }
    return current
  })
  return { answer: [...new Set(paragraphs), ...missing].join(' '), references }
}

module.exports = { composeTraceAnswer, factEntries }
