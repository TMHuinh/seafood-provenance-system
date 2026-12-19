const { normalizeQuestion, questionQuery, rankEvidence } = require('./trace-question-query')
const { questionTopics, queryTopics, matchesTopic } = require('./trace-question-coverage')
const { asksRevisionHistory, requestedVersions } = require('./trace-question-evidence')
const { OUT_OF_SCOPE, LOT_TRANSPORT_SCOPE, hasScopeQualifier, transportSlot } = require('./trace-question-scope')
const { contextFields } = require('./trace-question-sections')

const sectionNames = {
  origin: 'Vùng nuôi', 'lot-title': 'Thu hoạch', journal: 'Nhật ký',
  journey: 'Giao nhận', 'packaging-title': 'Đóng gói', verification: 'Blockchain',
}
const lot = 'lot-title'
const pack = 'packaging-title'
// Field definitions also represent questions the public projection cannot answer yet.
const definitions = [
  [lot, 'Khối lượng thu hoạch', 'khối lượng lô|cân nặng lô|trọng lượng lô', 'weight'],
  ['journey', 'Khối lượng gửi', 'khối lượng gửi|khối lượng xuất hàng|gửi đi bao nhiêu|gửi bao nhiêu', 'weight'],
  ['journey', 'Khối lượng nhận', 'khối lượng thực nhận|khối lượng nhận|lượng nhận|nhận bao nhiêu|thực nhận', 'weight'],
  [pack, 'Khối lượng đóng gói', 'khối lượng đóng gói|lượng đóng gói', 'weight'],
  [lot, 'Loài', 'sản phẩm gì|loài gì|loại thủy sản|mặt hàng gì'],
  ['origin', 'Nơi nuôi', 'nuôi ở đâu|nuôi tại đâu|nơi nuôi|vùng nuôi', null, ['Cơ sở', 'Địa chỉ', 'Ao nuôi']],
  ['origin', 'Cơ sở', 'tên cơ sở nuôi|tên trang trại'],
  ['origin', 'Địa chỉ', 'địa chỉ'],
  ['origin', 'Ao nuôi', 'ao nuôi|tên ao'],
  ['origin', 'Mã ao', 'mã ao'],
  ['origin', 'Mã vụ', 'mã vụ'],
  ['origin', 'Nguồn giống', 'nguồn giống|giống từ đâu|giống lấy từ đâu|nơi cung cấp giống'],
  ['origin', 'Loại môi trường nước', 'môi trường nước gì|loại nước nuôi|loại môi trường nước|nước ngọt hay nước lợ', 'water'],
  ['journal', 'pH', 'pH', 'water'],
  ['journal', 'Độ mặn (‰)', 'độ mặn', 'water'],
  ['journal', 'Oxy hòa tan (mg/L)', 'oxy hòa tan', 'water'],
  ['journal', 'Nhiệt độ (°C)', 'nhiệt độ ao|nhiệt độ nước'],
  ['journal', 'Thức ăn', 'loại thức ăn|tên thức ăn|cho ăn gì|cho ăn những gì|cho ăn'],
  ['journal', 'Lượng thức ăn (kg)', 'lượng thức ăn|khối lượng thức ăn|bao nhiêu kg thức ăn', 'feedAmount'],
  ['journal', 'Thuốc hoặc hóa chất', 'tên thuốc|tên hóa chất|thuốc gì|hóa chất gì'],
  ['journal', 'Liều ghi nhận'],
  ['journal', 'Mô tả chăm sóc', 'chăm sóc thế nào|chăm sóc như nào|cách chăm sóc'],
  ['journal', 'Số con chết'],
  ['origin', 'Ngày thả giống', 'ngày thả giống'],
  [lot, 'Ngày thu hoạch', 'ngày thu hoạch'],
  [lot, 'Mã lô', 'mã lô'],
  ['journey', 'Đơn vị nhận', 'đơn vị nhận|bên nhận hàng'],
  ['journey', 'Trạng thái', 'trạng thái giao nhận|trạng thái vận chuyển'],
  ['journey', 'Đơn vị vận chuyển', 'ai vận chuyển|đơn vị vận chuyển|người vận chuyển|bên nào chở'],
  ['journey', 'Số chuyến công khai', 'số chuyến|bao nhiêu chuyến|mấy chuyến', 'movementCount'],
  ['journey', 'Số mốc vận chuyển công khai', 'số mốc|bao nhiêu mốc|mấy mốc|bao nhiêu tiến trình|mấy tiến trình|bao nhiêu chặng', 'movementCount'],
  ['journey', 'Số trạng thái hành trình khác nhau', 'trạng thái khác nhau|trạng thái riêng biệt', 'movementCount'],
  ['journal', 'Số nhật ký công khai', 'bao nhiêu nhật ký|số nhật ký công khai|mấy nhật ký', 'journalCount'],
  ['journal', 'Số phiên bản công khai', 'số phiên bản|bao nhiêu phiên bản', 'journalCount'],
  ['verification', 'Sự kiện theo thời gian nghiệp vụ', 'diễn biến theo ngày|timeline'],
  ['verification', 'Giới hạn xác thực Blockchain', 'an toàn tuyệt đối|dữ liệu đầu vào đều đúng|dữ liệu nhập ban đầu'],
  ['journey', 'Kết quả nhận hàng', 'kết quả nhận hàng|nhận đủ|nhận một phần|từ chối nhận'],
  ['journey', 'Thời điểm xác nhận nhận hàng', 'lúc nhận hàng|thời điểm xác nhận nhận hàng'],
  ['journey', 'Ngày vận chuyển', 'ngày vận chuyển'],
  ['journey', 'Thời điểm xuất hàng', 'thời điểm xuất hàng|giờ xuất hàng|khởi hành khi nào'],
  ['journey', 'Nhiệt độ ghi nhận khi vận chuyển (°C)', 'nhiệt độ vận chuyển|nhiệt độ trong xe'],
  [pack, 'Nhà phân phối', 'tên nhà phân phối|nhà phân phối nào|nhà phân phối là ai'],
  [pack, 'Quy cách', 'quy cách'],
  [pack, 'Ngày đóng gói', 'ngày đóng gói'],
  [pack, 'Ngày kiểm định', 'ngày kiểm định'],
  [pack, 'Đơn vị kiểm định', 'đơn vị kiểm định'],
  [pack, 'Kết quả kiểm định ghi trong hồ sơ', 'kết quả kiểm định'],
]
function questionParts(question) {
  const interrogative = /\b(?:gi|nao|bao nhieu|may|o dau|ra sao|khi nao|what|where|how many)\b/
  function describe(text) {
    const query = questionQuery(text, {})
    const words = query.words.replace(/[^a-z0-9]+/g, ' ').trim()
    const fields = definitions.flatMap(([section, field, aliases]) => {
      const terms = normalizeQuestion([field.replace(/\([^)]+\)/g, ''), aliases].filter(Boolean).join('|')).split('|')
      return terms.some(term => ` ${words} `.includes(` ${term.trim()} `)) ? [`${section}:${field}`] : []
    })
    return { question: interrogative.test(words), scoped: hasScopeQualifier(text), dated: Boolean(query.period || query.invalid),
      requested: fields.length || questionTopics(text).length || /\b(?:cho biet|liet ke|so sanh|tom tat|kiem tra|tell|list|compare)\b/.test(words) ||
        query.operations.sum || query.operations.count }
  }
  // Keep compound metrics and shared modifiers together. Split coordinated requests that each have their own target.
  const parts = question.split(/(?<!\d)[,.!?;]+|[,.!?;]+(?!\d)/u).flatMap(part => {
    const chunks = part.split(/\s+(?:và|va|còn|and|whereas|đồng thời|cũng như)\s+/iu)
    if (chunks.length === 1) return chunks
    const intents = chunks.map(describe)
    if (!intents.every(intent => intent.question || intent.requested)) return [part]
    const independent = intents.every(intent => intent.question) || intents.some(intent => intent.scoped) ||
      intents.every(intent => intent.dated)
    return independent ? chunks : [part]
  }).map(part => part.trim()).filter(Boolean)
  return parts.reduceRight((result, part) => {
    const { period, invalid, words } = questionQuery(part, {})
    if (result.length && (period || invalid) && /^(?:tu|trong|vao|ngay|thang|nam)\b/.test(words) && !describe(part).requested &&
      !interrogative.test(words)) {
      result[0] = `${part}, ${result[0]}`
    } else result.unshift(part)
    return result
  }, [])
}

function catalogFor(snapshot) {
  const slots = new Map()
  for (const [section, field, aliases, family, fields = [field]] of definitions) {
    slots.set(`${section}: ${field}`, { section, field, aliases, family, fields })
  }
  for (const key of snapshot.attributes.keys()) {
    const index = key.indexOf(': ')
    const section = key.slice(0, index)
    const field = key.slice(index + 2)
    if (!contextFields.has(field) && !slots.has(key)) slots.set(key, { section, field, fields: [field] })
  }
  return [...slots.values()]
}

function publicCatalog(slots) {
  return slots.map(({ section, field, aliases }, id) =>
    [id + 1, `${sectionNames[section]} · ${field}${aliases ? ` (${aliases.split('|')[0]})` : ''}`])
}

function fieldFacts(snapshot, { section, fields }) {
  if (!snapshot.factIndex) {
    snapshot.factIndex = new Map()
    for (const record of snapshot.records) {
      const meta = snapshot.metadata.get(record.id)
      for (const [fact, [field]] of meta.entries.entries()) {
        const key = meta.attribute(field)
        if (!snapshot.factIndex.has(key)) snapshot.factIndex.set(key, [])
        snapshot.factIndex.get(key).push({ record, field, id: record.id, fact })
      }
    }
  }
  return fields.flatMap(field => snapshot.factIndex.get(`${section}: ${field}`) ?? [])
}

function slotFacts(snapshot, slot, hints) {
  const journalList = slot.section === 'journal' && ['Thức ăn', 'Lượng thức ăn (kg)', 'Thuốc hoặc hóa chất', 'Liều ghi nhận'].includes(slot.field)
  const facts = fieldFacts(snapshot, slot).filter(({ id }) => {
    const { version } = snapshot.metadata.get(id)
    return snapshot.requested?.length ? Boolean(version) : !journalList || !version
  })
  if (slot.field === 'Sự kiện theo thời gian nghiệp vụ') return facts.map(({ id, fact }) => ({ id, fact }))
  const selected = snapshot.requested?.length || journalList ? []
    : hints.filter(hint => facts.some(({ id, fact }) => hint.id === id && hint.fact === fact))
  if (selected.length && slot.fields.length === 1) return selected
  const records = [...new Set(facts.map(item => item.record))]
  if (records.length < 2) return facts.map(({ id, fact }) => ({ id, fact }))
  if (!snapshot.requested?.length && slot.field === 'Lượng thức ăn (kg)' && /\b(?:bao nhieu|may kg|how much)\b/.test(snapshot.query.words) &&
    !/\b(?:tung|cac|tat ca|liet ke|moi nhat ky)\b/.test(snapshot.query.words)) {
    const [{ id, fact }] = facts.sort((a, b) => Date.parse(snapshot.metadata.get(b.id).source.date) - Date.parse(snapshot.metadata.get(a.id).source.date))
    return [{ id, fact }]
  }
  const order = new Map(rankEvidence(records, snapshot.query, Infinity).map((record, i) => [record.id, i]))
  return facts.sort((a, b) => order.get(a.id) - order.get(b.id)).map(({ id, fact }) => ({ id, fact }))
}

function lexicalSlots(slots, part) {
  const words = ` ${normalizeQuestion(part).replace(/[^a-z0-9]+/g, ' ').replace(/\bcua\s+/g, '')} `
  const matches = slots.flatMap((slot, i) => {
    if (!slot.aliases) return []
    const phrases = normalizeQuestion(slot.aliases).split('|').map(alias => ` ${alias} `).filter(alias => words.includes(alias))
    return phrases.length ? [{ index: i + 1, family: slot.family, phrases }] : []
  })
  // A longer match replaces an overlapping term in the same family.
  return matches.filter(slot => !slot.family || slot.phrases.some(phrase => !matches.some(other =>
    other !== slot && other.family === slot.family &&
    other.phrases.some(alternative => alternative.length > phrase.length && alternative.includes(phrase)))))
    .map(({ index }) => index)
}

function planParts(parts, slots, selection, snapshot) {
  return parts.map((text, i) => {
    const requested = selection.parts.find(part => part.i === i)?.fields ?? []
    const { scope, dataset, overviewCheck } = snapshot.scopes[i]
    if (overviewCheck) return { text, slots: [], lotWide: false, outsideLotScope: false, unresolved: false }
    if (scope.outOfScope || requested.includes(OUT_OF_SCOPE)) {
      return { text, slots: [], outOfScope: true, outsideLotScope: !scope.outOfScope && scope.lotWide }
    }
    const lotWide = scope.lotWide || (scope.qrScope === 'SHIPMENT' && requested.includes(LOT_TRANSPORT_SCOPE))
    const permits = index => !lotWide || !transportSlot(slots[index - 1])
    const lexical = lexicalSlots(slots, text)
    const topics = questionTopics(text)
    const existing = slots.flatMap((slot, index) =>
      topics.some(topic => slot.fields.some(field => matchesTopic(topic, { section: slot.section, field }))) ? [index + 1] : [])
    const { query } = scope
    const versionNumbers = requestedVersions(text)
    const onlyJournalCounts = query.journalCounts.length && !topics.length &&
      lexical.every(index => slots[index - 1].field.startsWith('Số nhật ký '))
    const explicitWeight = lexical.some(index => slots[index - 1].section === 'journey' &&
      /^Khối lượng (gửi|nhận)$/.test(slots[index - 1].field))
    const allows = index => {
      if (!permits(index)) return false
      const { section, field } = slots[index - 1]
      if (query.timeline) return field === 'Sự kiện theo thời gian nghiệp vụ'
      if (field === 'Sự kiện theo thời gian nghiệp vụ') return Boolean(query.period)
      if (versionNumbers.length && section !== 'journal') return false
      if (versionNumbers.length && ['Đối soát nhật ký hiện hành', 'Đối soát dòng nhật ký hiện tại'].includes(field)) return false
      if (field === 'Số chuyến công khai' && /\b(?:xac nhan|xuat hang|da gui|da giao|da nhan|khong khop)\b/.test(query.words)) return false
      if (field === 'Số mốc vận chuyển công khai' && query.integrity) return false
      if (query.journalCounts.length && (onlyJournalCounts || field.startsWith('Số nhật ký ')) &&
          !query.journalCounts.includes(field)) return false
      if (section === 'journey' && explicitWeight && !query.operations.sum && /^Tổng khối lượng (gửi|nhận)/.test(field)) return false
      if (field === 'Thức ăn' && (query.operations.count || query.operations.sum || query.operations.average) &&
        !/\b(?:loai|ten) thuc an\b/.test(query.words)) return false
      if (field === 'Lượng thức ăn (kg)' && (askedComparison || (!versionNumbers.length && Object.entries(query.operations)
        .some(([operation, needed]) => needed && ['sum', 'average', 'min', 'max', 'range'].includes(operation))))) return false
      return true
    }
    const askedComparison = requested.some(index => index > 0 && /^(?:Trước và sau|Chênh lệch sau trừ trước)/.test(slots[index - 1].field))
    const anchored = new Set([...lexical, ...existing].filter(allows))
    const limitField = slots.findIndex(slot => slot.field === 'Giới hạn xác thực Blockchain') + 1
    if (anchored.has(limitField) && query.integrity) {
      return { text, slots: [limitField], lotWide: false, outsideLotScope: false, unresolved: false }
    }
    if (query.timeline) anchored.add(slots.findIndex(slot => slot.field === 'Sự kiện theo thời gian nghiệp vụ') + 1)
    // When several answers are acceptable, keep the field chosen for that topic or use the first available one.
    for (const topic of topics) {
      const alternatives = [...anchored].filter(index => slots[index - 1].fields.some(field =>
        matchesTopic(topic, { section: slots[index - 1].section, field })))
      if (alternatives.length < 2) continue
      const fields = topic[3]
      const narrow = fields.length === 1 ? alternatives.find(index => slots[index - 1].field === fields[0]) : undefined
      const chosen = alternatives.find(index => lexical.includes(index)) ?? narrow ??
        alternatives.find(index => requested.includes(index)) ??
        alternatives.find(index => slotFacts(dataset, slots[index - 1], []).length) ?? alternatives[0]
      for (const index of alternatives) if (index !== chosen) anchored.delete(index)
    }
    const families = new Set([...anchored].map(index => slots[index - 1].family).filter(Boolean))
    const history = asksRevisionHistory(text)
    const accepted = requested.filter(index => {
      if (index <= 0 || !allows(index)) return false
      const { family, field } = slots[index - 1]
      if (history && ['Đối soát nhật ký hiện hành', 'Đối soát dòng nhật ký hiện tại'].includes(field)) return false
      return !family || !families.has(family) || anchored.has(index)
    })
    if (versionNumbers.length && !accepted.length && !anchored.size && dataset.records.some(row => dataset.metadata.get(row.id).version)) {
      const metaFields = new Set(['Phiên bản', 'Ngày nhật ký của phiên bản', 'Đối soát phiên bản'])
      for (const [i, slot] of slots.entries()) {
        if (metaFields.has(slot.field) && allows(i + 1)) anchored.add(i + 1)
      }
    }
    const outsideLotScope = lotWide && (scope.delivery || requested.includes(LOT_TRANSPORT_SCOPE) ||
      [...requested.filter(index => index > 0), ...lexical, ...existing].some(index => !permits(index)) ||
      (!accepted.length && !anchored.size))
    return { text, slots: [...new Set([...accepted, ...anchored])], lotWide, outsideLotScope,
      unresolved: !outsideLotScope && !scope.query.overview.length &&
        ((requested.includes(0) && requested.length > 1) || (!accepted.length && !anchored.size)) }
  })
}

function calculatedSlots(slots, snapshot, chosen, query) {
  const required = queryTopics(query)
  return required.flatMap(topic => {
    const matches = slots.flatMap((slot, index) => {
      if (topic[2] && slot.section !== topic[2]) return []
      return fieldFacts(snapshot, slot).some(({ field }) => matchesTopic(topic, { section: slot.section, field })) ? [index + 1] : []
    })
    const planned = chosen.find(id => matches.includes(id))
    if (planned) return query.overview.length ? [planned] : []
    return matches.length === 1 ? matches : []
  })
}

module.exports = { calculatedSlots, catalogFor, planParts, publicCatalog, questionParts, slotFacts }
