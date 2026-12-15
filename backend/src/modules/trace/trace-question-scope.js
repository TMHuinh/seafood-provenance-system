const { normalize, questionQuery } = require('./trace-question-query')

const FOREIGN_QR = '[QR ngoài phạm vi]'
const OUT_OF_SCOPE = -1
const LOT_TRANSPORT_SCOPE = -2
const otherEntity = /\b(?:qr|chuyen(?: hang)?|nha phan phoi|don vi nhan|lo(?: hang)?) khac\b/

function tripCodes(text, prefixes = new Set()) {
  // The verb chuyển and the noun chuyến normalize to the same spelling.
  const words = normalize(text.replace(/\bchuyển\b/giu, 'dispatch'))
  const named = [...words.matchAll(/\b(?:chuyen(?: hang)?|ma (?:chuyen|van (?:chuyen|dispatch))|trip|shipment)\s+(?:(ma|so)\s+)?[#:"']?\s*([a-z0-9_-]+)/g)]
    .flatMap(([, qualifier, code]) =>
      (qualifier || /[a-z]/.test(code)) && (code.length === 1 || /[0-9_-]/.test(code)) ? [code] : [])
  const standalone = (words.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? []).filter(code =>
    prefixes.has(code.split('-')[0]) || /^vc-[a-f0-9]{32}$/.test(code))
  return [...new Set([...named, ...standalone])]
}

function recipients(text) {
  const named = [...text.matchAll(/(?:^|[^\p{L}\p{N}])(?:phân phối|phan phoi|đơn vị nhận|don vi nhan|distributor)\s+(?:["“]([^"”]+)["”]|([\p{Lu}\d][\p{L}\d-]*(?:\s+[\p{Lu}\d][\p{L}\d-]*){0,4}))/gu)]
    .map(([, quoted, name]) => normalize(quoted ?? name))
  const subjects = [...normalize(text).matchAll(/\b(?:nha phan phoi|don vi nhan|distributor)\s+(?!(?:(?:da|dang|se)\s+)?(?:thuc nhan|nhan|gui|dong goi)\b)([a-z0-9 -]+?)\s+(?=(?:(?:da|dang|se)\s+)?(?:thuc nhan|nhan|gui|dong goi)\b)/g)]
    .map(([, name]) => name)
    .filter(name => !/^(?:nay|nao|khac|cua|theo|cho|co|da|dang|se|hien tai|ben nao)\b/.test(name))
  return [...new Set([...named, ...subjects])]
}

function lotTransportScope({ words, operations, overview }) {
  const deliveryOverview = overview.includes('journey') || overview.includes('packaging-title') || /\bgiao nhan\b/.test(words)
  return /\b(?:ca lo|toan(?: bo)? lo|entire lot|whole lot)\b/.test(words) ||
    /\b(?:tat ca|toan bo|moi|all)\s+(?:cac\s+)?(?:chuyen(?: hang)?|shipments?|trips?)\b.{0,35}\b(?:lo|lot)\b/.test(words) ||
    (((operations.sum && (!overview.length || deliveryOverview)) || /\b(?:bao nhieu|may|so) chuyen\b/.test(words)) &&
      /\b(?:cua|thuoc|trong) lo\b/.test(words) && !/\bqr\b/.test(words))
}

function resolveScope(text, trace, qrScope) {
  const query = questionQuery(text, trace)
  const words = normalize(text)
  const tokens = new Set(words.match(/[a-z0-9_-]+/g) ?? [])
  const visible = trace.transports.filter(trip => trip.currentIntegrity?.verificationStatus !== 'MISMATCH')
  const prefixes = new Set(visible.flatMap(trip => trip.code?.includes('-') ? [normalize(trip.code).split('-')[0]] : []))
  const codes = tripCodes(text, prefixes)
  const names = recipients(text)
  const nameOf = trip => normalize(trip.recipientName ?? '')
  const matchesName = (trip, name) => {
    const actual = nameOf(trip)
    return Boolean(actual) && (actual === name || actual.endsWith(` ${name}`))
  }
  const matching = visible.filter(trip => {
    const code = normalize(trip.code ?? '')
    const named = codes.includes(code) || (code.length >= 4 && tokens.has(code))
    const matchedRecipient = names.some(name => matchesName(trip, name))
    return codes.length && names.length ? named && matchedRecipient : named || matchedRecipient
  })
  const outOfScope = text.includes(FOREIGN_QR) ||
    otherEntity.test(words) ||
    codes.some(code => !matching.some(trip => normalize(trip.code) === code)) ||
    names.some(name => !matching.some(trip => matchesName(trip, name)))
  const lotWide = qrScope === 'SHIPMENT' && lotTransportScope(query)
  const delivery = /\b(?:chuyen(?: hang)?|van chuyen|giao(?: hang)?|gui|nhan|dong goi|transport|shipment|receipt)\b/.test(query.words)
  return { query, named: matching.length > 0, tripRows: lotWide ? [] : matching.length ? matching : trace.transports,
    outOfScope, lotWide, delivery, qrScope }
}

function transportSlot(slot) {
  return ['journey', 'packaging-title'].includes(slot.section) ||
    (slot.section === 'verification' && slot.field !== 'Ghi Blockchain' &&
      slot.field !== 'Giới hạn xác thực Blockchain' &&
      slot.field !== 'Kết quả đối soát' && slot.field !== 'Đối soát dữ liệu thu hoạch hiện tại')
}

function hasScopeQualifier(text) {
  return text.includes(FOREIGN_QR) || otherEntity.test(normalize(text)) || tripCodes(text).length > 0 || recipients(text).length > 0 ||
    lotTransportScope(questionQuery(text, {}))
}

module.exports = { FOREIGN_QR, OUT_OF_SCOPE, LOT_TRANSPORT_SCOPE, hasScopeQualifier, resolveScope, transportSlot }
