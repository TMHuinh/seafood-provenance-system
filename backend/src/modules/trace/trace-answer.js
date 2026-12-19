const { sections, receiptFields } = require('./trace-question-sections')
const { formatPeriod } = require('./trace-question-query')

const phrases = {
  'Giới hạn xác thực Blockchain': value => value,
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
    const outcome = value.replace(/(?: trong phạm vi đã đối soát)?\.$/, '')
    return `${field.toLowerCase()}${when ? ` lúc ${when}` : ''} cho thấy ${outcome[0].toLocaleLowerCase('vi-VN')}${outcome.slice(1)}`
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
    ['Trạng thái phiên bản', 'Phạm vi lịch sử', 'Phạm vi đối soát'].includes(name) ||
    (compares && name === 'Đối soát thay đổi') ||
    (['Phiên bản', 'Trạng thái phiên bản'].includes(field) && name === 'Đối soát phiên bản' && value.includes('không khớp Blockchain')))]
  if (fieldNotes?.has(field)) facts.push(['Tình trạng dữ liệu', note])
  return facts
}

const harvestChecks = {
  'Kết quả đối soát': 'Hồ sơ thu hoạch',
  'Đối soát dữ liệu thu hoạch hiện tại': 'Dữ liệu hiện tại',
  'Đối soát thực nhận': 'Thông tin thực nhận',
  'Đối soát xác nhận nhận hàng': 'Xác nhận của bên nhận',
}
const locationFields = new Set(['Cơ sở', 'Địa chỉ', 'Ao nuôi'])
const harvestOrder = ['Mã lô', 'Loài', 'Ngày thu hoạch', 'Khối lượng thu hoạch']
const receiptOrder = ['Đơn vị nhận', 'Đơn vị nhận dự kiến', 'Khối lượng gửi', 'Khối lượng nhận',
  'Chênh lệch (thực nhận trừ gửi)', 'Kết quả nhận hàng']
const inline = value => value.replace(/\s*\r?\n\s*/g, ' ')

function answerGroups(sources) {
  const groups = new Map()
  const shownSections = new Set()
  const harvestProof = 'Xác thực Blockchain'
  const receipts = sources.filter(source => source.receiptOnly).length
  const dossierCheck = sources.some(source => source.area === 'verification' &&
    [...source.entries.values()].some(([field]) => field === 'Số phạm vi đối soát trong hồ sơ'))
  const events = sources.filter(source => source.eventAt).sort((a, b) => Date.parse(a.eventAt) - Date.parse(b.eventAt))
  for (const source of sources) {
    const { section, label, entries, area, receiptOnly, summary, eventAt } = source
    if (eventAt) {
      if (!groups.has('timeline')) groups.set('timeline', { heading: 'Sự kiện theo thời gian nghiệp vụ',
        rows: new Set(events.map(event => `• ${inline(event.entries.values().next().value[1])}`)) })
      continue
    }
    const harvest = !summary && (section === 'lot-title' || section === 'verification' || receiptOnly)
    const firstSection = !harvest && sections[area] && !shownSections.has(area)
    if (firstSection) shownSections.add(area)
    const title = receiptOnly ? `Thông tin giao nhận · ${label}`
      : harvest ? 'Thông tin thu hoạch' : firstSection ? sections[area][0]
        : section === 'origin' && !summary ? sections.origin[0] : label
    const displayEntries = [...entries.values()]
    if (harvest) {
      const order = receiptOnly ? receiptOrder : harvestOrder
      const position = field => order.includes(field) ? order.indexOf(field) : order.length
      displayEntries.sort(([a], [b]) => position(a) - position(b))
    }
    for (const [field, value, when] of displayEntries) {
      if (dossierCheck && area && field === 'Tình trạng dữ liệu') continue
      const check = harvest && (Object.hasOwn(harvestChecks, field) || field.startsWith('Đối soát') || field === 'Ghi Blockchain')
      const heading = check ? harvestProof : title
      const key = check ? harvestProof : harvest && !receiptOnly ? title : source
      const fieldLabel = check ? harvestChecks[field] ?? field : field
      const context = check && receipts > 1 && receiptOnly ? label : !area ? when : null
      const row = `• ${inline(fieldLabel)}${context ? ` · ${inline(context)}` : ''}: ${inline(value)}`
      if (!groups.has(key)) {
        const rows = new Set()
        if (firstSection && area !== 'origin' && ![...entries.values()].some(([field]) => field === 'Mã chuyến')) {
          rows.add(`• Bản ghi: ${inline(label)}`)
        }
        groups.set(key, { heading, rows })
      }
      groups.get(key).rows.add(row)
    }
  }
  // Render the same verification once while keeping separate checks and trips readable.
  const proof = groups.get(harvestProof)
  groups.delete(harvestProof)
  return [...groups.values(), ...(proof ? [proof] : [])].map(({ heading, rows }) => [inline(heading), ...rows].join('\n'))
}

function composeTraceAnswer(selection, byId, metadata, missing, grouped = new Map(), dossierKey) {
  const sources = new Map()
  const groups = new Map()
  for (const { id, fact } of selection.references) {
    const { section, label } = byId.get(id)
    const record = metadata.get(id)
    const { source, journal, journalLabel, version, summary, summaryKeys, trip, tripLabel, when, prefix, eventAt } = record
    const area = grouped.get(`${id}:${fact}`)
    const key = eventAt ? record : summary ? `${prefix}:${label}` : area ? source : trip ?? source
    // Several business sections share the dossier object but cite different sources.
    const sectionKey = `${area ?? ''}:${section}`
    if (!sources.has(sectionKey)) sources.set(sectionKey, new Map())
    const sectionSources = sources.get(sectionKey)
    if (!sectionSources.has(key)) {
      const reference = { section, area, label: area ? label : tripLabel ?? label, entries: new Map(), version, summary, eventAt, receiptOnly: Boolean(trip),
        sectionSummary: summary && !eventAt && (Boolean(summaryKeys) || !source.sourceKey || Boolean(dossierKey)),
        dossierKey: summary && !eventAt && !summaryKeys ? dossierKey : undefined, sourceKeys: new Set() }
      sectionSources.set(key, reference)
      const group = area ?? journal ?? reference
      if (!groups.has(group)) groups.set(group, { label: journalLabel ?? label, sources: [] })
      const entry = groups.get(group)
      if (version) entry.label = journalLabel
      entry.sources.push(reference)
    }
    const reference = sectionSources.get(key)
    reference.receiptOnly &&= source === trip && receiptFields.has(record.entries[fact][0])
    if (source.sourceKey) reference.sourceKeys.add(source.sourceKey)
    for (const [field, value] of factEntries(record, fact)) {
      if (summaryKeys?.[field]) reference.sourceKeys.add(summaryKeys[field])
      const label = formatPeriod(field)
      const displayed = ['Phạm vi đối soát', 'Phạm vi lịch sử'].includes(field) && summary
        ? formatPeriod(value) : value
      reference.entries.set(JSON.stringify([label, displayed, when]), [label, displayed, when])
    }
  }

  const ordered = [...Object.keys(sections), 'verification'].flatMap(area => groups.has(area) ? [groups.get(area)] : [])
  ordered.push(...[...groups.values()].filter(group => !group.sources[0].area))
  const toReference = ({ section, area, label, entries, sourceKeys, sectionSummary, receiptOnly, dossierKey }) => ({
    section, label,
    ...(receiptOnly && { target: 'harvest-receipt' }),
    text: [...entries.values()].map(([field, value, when]) => `${field}${when && !area ? ` (${when})` : ''}: ${value}`).join(' · '),
    ...(sectionSummary ? { sectionSummary: true } : {}),
    ...(dossierKey && { dossierKey }),
    ...(sourceKeys.size || sectionSummary ? { sourceKeys: [...sourceKeys] } : {}),
  })
  const displaySources = ordered.flatMap(({ sources }) => sources)
  const references = displaySources.map(toReference)
  const fields = new Set(selection.references.map(({ id, fact }) => metadata.get(id).entries[fact][0]))
  if (grouped.size || displaySources.some(source => source.eventAt) || displaySources.length > 1 ||
    (fields.size > 1 && [...fields].some(field => !locationFields.has(field)))) {
    return { answer: [...answerGroups(displaySources), ...new Set(missing)].join('\n\n'), references }
  }
  const paragraphs = ordered.flatMap(({ label, sources }) => {
    const versions = sources.filter(source => source.version)
    const current = sources.filter(source => !source.version).map(formatSource)
    if (versions.length) {
      const [first, ...rest] = versions.map(formatSource)
      current.push(sentence(`${journalTitle(label)} có ${first.replace(/^Phiên bản/, 'phiên bản')}`), ...rest.map(sentence))
    }
    return current
  })
  return { answer: [...new Set(paragraphs), ...new Set(missing)].join(' '), references }
}

module.exports = { composeTraceAnswer, factEntries }
