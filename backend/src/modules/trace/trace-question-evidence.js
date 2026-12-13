const { addQuestionTotals, addQueryTotals, integrityKey, state, logState, packageState, numeric } = require('./trace-question-totals')
const { normalize, normalizeQuestion, questionQuery, rankEvidence } = require('./trace-question-query')
const { resolveScope } = require('./trace-question-scope')

const localDate = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
})
const quantityFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const unverified = 'Dữ liệu ghi nhận chưa được xác thực.'
const logLabels = {
  FEEDING: 'Cho ăn', MEDICINE: 'Thuốc và hóa chất', WATER_QUALITY: 'Chất lượng nước',
  CARE: 'Chăm sóc', ENVIRONMENT: 'Môi trường', MORTALITY: 'Hao hụt', OTHER: 'Hoạt động khác',
}
const logFields = {
  feedType: 'Thức ăn', feedAmount: 'Lượng thức ăn (kg)', medicineName: 'Thuốc hoặc hóa chất',
  dose: 'Liều ghi nhận', temperature: 'Nhiệt độ (°C)', salinity: 'Độ mặn (‰)', ph: 'pH',
  dissolvedOxygen: 'Oxy hòa tan (mg/L)', mortalityCount: 'Số con chết',
}
const proofLabels = {
  MATCH: 'Khớp bằng chứng Blockchain trong phạm vi đã đối soát.',
  MISMATCH: 'Dữ liệu trong phạm vi đã đối soát không khớp Blockchain.',
  PENDING: 'Đang chờ đối soát', UNAVAILABLE: 'Tạm thời chưa thể đối soát',
  MISSING: 'Chưa có bằng chứng Blockchain cho phiên bản này.',
}
const transportLabels = {
  PLANNING: 'Đang chờ vận chuyển', IN_TRANSIT: 'Đang vận chuyển', DELIVERED: 'Đã xác nhận nhận hàng',
  CANCELLED: 'Đã hủy', REJECTED: 'Đã từ chối nhận',
  REQUESTED: 'Tạo yêu cầu vận chuyển', CLAIMED: 'Tiếp nhận chuyến', CHECKPOINT: 'Điểm kiểm tra',
  DELIVERY_REPORTED: 'Báo giao hàng · chờ xác nhận nhận hàng', RECIPIENT_ASSIGNED: 'Gán đơn vị nhận',
  TRACKING_UPDATE: 'Cập nhật hành trình', PICKED_UP: 'Đã lấy hàng', AT_SORTING_FACILITY: 'Tại điểm trung chuyển',
  DEPARTED_FACILITY: 'Rời điểm trung chuyển', OUT_FOR_DELIVERY: 'Đang giao tới người nhận',
  DELIVERY_ATTEMPT_FAILED: 'Giao hàng chưa thành công', DELIVERED_REPORTED: 'Báo giao thành công · chờ xác nhận',
}
const recordingLabels = { SUCCESS: 'Đã ghi nhận', PENDING: 'Đang chờ ghi nhận', FAILED: 'Giao dịch ghi thất bại', UNKNOWN: 'Chưa xác định' }
const receiptLabels = { FULL: 'Nhận đủ', PARTIAL: 'Nhận một phần', REJECTED: 'Từ chối nhận' }
const localTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
})
const publicationFacts = new Set(['Phiên bản', 'Trạng thái phiên bản',
  'Phạm vi lịch sử', 'Số lần đính chính ghi nhận', 'Thời điểm xác nhận', 'Thời điểm xác nhận đính chính',
  'Ghi Blockchain', 'Ngày ghi trong hồ sơ', 'Thời điểm mốc ghi trong hồ sơ'])

function date(value) {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? localDate.format(parsed) : null
}

function kg(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return null
  return `${quantityFormat.format(Number(value))} kg`
}

function time(value) {
  return value && Number.isFinite(Date.parse(value)) ? localTime.format(new Date(value)) : null
}

function asksRevisionHistory(question) {
  const words = normalizeQuestion(question).replace(/[^a-z0-9]+/g, ' ')
  return /\b(?:dinh chinh|hieu chinh|chinh ly|chinh sua|sua (?:nhat ky|ho so)|(?:bi|da tung) sua|thay the|ghi de|lich su (?:phien ban|cap nhat)|bao nhieu phien ban|phien ban nao dang cong bo|phien ban (?:goc|cu|truoc|dau tien|\d+)|ban (?:goc|cu|truoc|dau tien)|nguyen ven tu dau|cap nhat (?:lan nao|bao gio|chua|khi nao))\b/.test(words) ||
    /\b(?:edit(?:ed|s|ing)?|correct(?:ed|ions?|ing)|amend(?:ed|ments?)?|revis(?:ed|ions?)|version (?:history|\d+)|which version is (?:current|published)|previous version|original (?:record|version)|rewrit(?:ten|e)|modif(?:ied|ications?)|alter(?:ed|ation)|tamper(?:ed|ing)?|update history)\b/.test(words)
}

function asksPrivateCorrectionReason(question) {
  const words = normalize(question)
  return /\b(?:ly do|vi sao|tai sao|reason|why)\b/.test(words) && !/\b(?:cong khai|tom tat|public|summary)\b/.test(words)
}

function requestedVersions(question) {
  const matches = normalize(question).matchAll(/\b(?:phien ban|version)\s+(\d+)\b/g)
  return [...new Set(Array.from(matches, match => Number(match[1])))]
}

function questionEvidence(trace, question, evidenceVersions, { history = false, prefix = '', catalog = false,
  scope = resolveScope(question, trace, 'LOT') } = {}) {
  const query = { ...questionQuery(question, trace),
    period: scope.query.period, invalid: scope.query.invalid, includes: scope.query.includes }
  const records = []
  const attributes = new Map()
  const checksBySection = new Map()
  const metadata = new Map()
  const requested = history ? requestedVersions(question) : []
  const found = new Set()
  let nextId = 1
  function check(section, label, source, when, items) {
    if (!query.integrity && !query.whole) return
    if (!checksBySection.has(section)) checksBySection.set(section, [])
    for (const [scope, result, fallback] of items) {
      if (result || fallback) checksBySection.get(section).push({
        source, label, when, scope, status: result?.verificationStatus ?? fallback,
      })
    }
  }
  function add(section, label, fields, source = trace, meta = {}) {
    const attribute = field => `${section}: ${field.replace(/ trong khoảng \d{4}-\d{2}-\d{2}.*$/, '')}`
    for (const field of Object.keys(fields)) {
      const key = attribute(field)
      if (!attributes.has(key)) attributes.set(key, { present: false, withheld: false })
      if (fields[field] != null && fields[field] !== '') attributes.get(key).present = true
    }
    const checks = meta.summary ? [] : [source.integrity, ...(meta.checks ?? [])].filter(Boolean)
    const verification = meta.verification ?? state(...checks.map(item => item.verificationStatus))
    const mismatch = verification === 'MISMATCH' && !meta.summary
    if (mismatch) fields = Object.fromEntries(Object.entries(fields).filter(([key]) =>
      publicationFacts.has(key) || key.startsWith('Đối soát') || key === 'Kết quả đối soát'))
    if ((checks.length || meta.verification) && verification !== 'MATCH' && !mismatch && !meta.summary && section !== 'verification') {
      fields = { ...fields, 'Tình trạng dữ liệu': unverified }
    }
    const entries = Object.entries(fields)
      .filter(([, value]) => Number.isFinite(value) || (typeof value === 'string' && value.trim()))
      .map(([key, value]) => [key, String(value).trim().slice(0, 1000)])
    const facts = entries.map(([key, value]) => `${key}: ${value.length > 250 ? value.slice(0, 250) + '…' : value}`)
    if (!facts.length) return
    const id = `${prefix}E${nextId++}`
    const scopes = checks.map(item => ({ scope: item.scope.kind, fields: item.scope.fields, status: item.verificationStatus }))
    metadata.set(id, { ...meta, entries, source, attribute, identity: evidenceVersions.get(source), prefix })
    records.push({ id, section, label, facts, ...(meta.summary && { calculated: true }), ...(scopes.length && { integrity: scopes }),
      ...(meta.summaryIntegrity && { integrity: meta.summaryIntegrity }) })
  }

  function withhold(section, field) {
    const key = `${section}: ${field}`
    const status = attributes.get(key) ?? { present: false, withheld: false }
    attributes.set(key, { ...status, withheld: true })
  }
  function aggregate(section, label, fields, contributors) {
    const anchor = contributors.find(row => row.sourceKey) ?? trace
    add(section, label, fields, anchor, { summary: true, contributors: contributors.map(row =>
      row.sourceKey ?? JSON.stringify([evidenceVersions.get(row), integrityKey(row)])).sort() })
  }

  const batchStatus = trace.batchIntegrity?.verificationStatus
  if (batchStatus === 'MISMATCH') {
    for (const field of ['Mã vụ', 'Nguồn giống', 'Ngày thả giống']) withhold('origin', field)
  }
  add('origin', 'Nguồn gốc nuôi', {
    'Cơ sở': trace.farm.name, 'Địa chỉ': trace.farm.address, 'Ao nuôi': trace.pond.name,
    'Mã ao': trace.pond.code,
    ...(trace.batchIntegrity?.verificationStatus !== 'MISMATCH' && {
      'Mã vụ': trace.batch.code, 'Nguồn giống': trace.batch.seedSource, 'Ngày thả giống': date(trace.batch.stockingDate),
    }),
    'Đối soát nguồn gốc': proofLabels[trace.originIntegrity?.verificationStatus],
    'Đối soát vụ nuôi': proofLabels[trace.batchIntegrity?.verificationStatus],
  }, trace, { checks: [trace.originIntegrity, trace.batchIntegrity],
    verification: trace.originIntegrity?.verificationStatus ?? 'UNAVAILABLE',
    ...(batchStatus !== 'MATCH' && { fieldNotes: ['Mã vụ', 'Nguồn giống', 'Ngày thả giống'], note: unverified }) })
  if (query.includes(trace.harvestDate)) add('lot-title', 'Lô thu hoạch', {
    'Mã lô': trace.lotCode, 'Loài': { SHRIMP: 'Tôm', CRAB: 'Cua' }[trace.species] ?? trace.species,
    'Khối lượng thu hoạch': kg(trace.quantity), 'Ngày thu hoạch': date(trace.harvestDate),
    'Đối soát dữ liệu thu hoạch hiện tại': proofLabels[trace.harvestCurrentIntegrity?.verificationStatus],
  }, trace, { checks: [trace.harvestIntegrity, trace.harvestCurrentIntegrity] })
  if (query.includes(trace.harvestDate)) add('verification', 'Đối soát hồ sơ thu hoạch', {
    'Kết quả đối soát': proofLabels[trace.proof.status],
    'Đối soát dữ liệu thu hoạch hiện tại': proofLabels[trace.harvestCurrentIntegrity?.verificationStatus],
    'Ghi Blockchain': recordingLabels[trace.proof.recordedStatus],
  }, trace.proof, { checks: [trace.harvestIntegrity, trace.harvestCurrentIntegrity], verification: trace.proof.status })
  if (query.includes(trace.harvestDate)) check('verification', 'Thu hoạch', trace, date(trace.harvestDate), [
    ['snapshot thu hoạch', trace.harvestIntegrity, trace.proof.status],
    ['dữ liệu thu hoạch hiện tại', trace.harvestCurrentIntegrity, 'UNAVAILABLE'],
    ['nguồn gốc lúc thu hoạch', trace.originIntegrity, 'UNAVAILABLE'],
    ['phiên bản vụ nuôi lúc thu hoạch', trace.batchIntegrity, 'UNAVAILABLE'],
  ])
  const journalLabels = new Map()
  const logs = trace.logs.filter(log => query.includes(log.date))
  const corrections = []
  for (const log of [...trace.logs].reverse()) {
    const label = logLabels[log.type] ?? 'Nhật ký nuôi'
    const day = date(log.date)
    const base = day ? `${label} · ${day}` : label
    const ordinal = (journalLabels.get(base) ?? 0) + 1
    journalLabels.set(base, ordinal)
    const journal = ordinal === 1 ? base : `${base} · Nhật ký ${ordinal}`
    if (query.includes(log.date)) add('journal', journal, {
      ...Object.fromEntries(Object.entries(logFields).map(([key, field]) => [field, log.details[key]])),
      'Loại nhật ký': label, 'Ngày ghi trong hồ sơ': time(log.date),
      'Ảnh nhật ký': log.imageUrl ? 'Có ảnh trong hồ sơ QR' : null,
      'Ghi Blockchain': recordingLabels[log.blockchainStatus],
      'Đối soát nhật ký hiện hành': proofLabels[log.verificationStatus],
      'Đối soát dòng nhật ký hiện tại': log.currentIntegrity?.verificationStatus !== log.verificationStatus
        ? proofLabels[log.currentIntegrity?.verificationStatus] : null,
    }, log, { journal: log, checks: [log.currentIntegrity], verification: logState(log) })
    if (query.includes(log.date)) check('journal', journal, log, time(log.date), [
      ['phiên bản nhật ký đang công bố', log.integrity, log.verificationStatus ?? 'UNAVAILABLE'],
      ['dòng nhật ký hiện tại', log.currentIntegrity, 'UNAVAILABLE'],
    ])
    for (const version of history ? log.history?.versions ?? [] : []) {
      if (!query.includes(version.logDate) && !query.includes(version.confirmedAt)) continue
      if (version.status === 'ACTIVE' && version.number > 1) corrections.push({ log, journal, version })
      if (version.status !== 'ACTIVE') check('journal', `${journal} · Phiên bản ${version.number}`, version, time(version.logDate), [
        ['snapshot nhật ký lịch sử', version.integrity, version.verificationStatus ?? 'UNAVAILABLE'],
      ])
      if (requested.length && !requested.includes(version.number)) continue
      found.add(version.number)
      const numeric = value => value === null ? 'Chưa ghi nhận' : String(value)
      add('journal', `${journal} · Phiên bản ${version.number}`, {
        'Phiên bản': version.number,
        'Trạng thái phiên bản': version.status === 'ACTIVE' ? 'Đang công bố' : 'Đã được thay thế qua đính chính',
        'Ngày nhật ký của phiên bản': date(version.logDate),
        [version.number === 1 ? 'Thời điểm xác nhận' : 'Thời điểm xác nhận đính chính']:
          time(version.confirmedAt),
        'Đối soát phiên bản': proofLabels[version.verificationStatus],
        'Ghi Blockchain': recordingLabels[version.blockchainStatus],
        'Phạm vi lịch sử': log.history.complete ? null : 'Hồ sơ công khai chỉ có một phần lịch sử',
        'Số lần đính chính ghi nhận': version.status === 'ACTIVE' && log.history.complete
          ? version.number - 1 : null,
        'Tóm tắt thay đổi': version.changeVerificationStatus === 'MISMATCH' ? null : version.summary,
        'Đối soát thay đổi': version.changes.length && version.changeVerificationStatus !== 'MATCH'
          ? proofLabels[version.changeVerificationStatus] : null,
        ...Object.fromEntries(Object.entries(version.measurements).map(([key, value]) => [logFields[key], value])),
        ...Object.fromEntries((version.changeVerificationStatus === 'MISMATCH' ? [] : version.changes).map(change => [
          `Trước và sau · ${logFields[change.field]}`, `${numeric(change.before)} → ${numeric(change.after)}`,
        ])),
        ...Object.fromEntries((query.operations.difference && version.changeVerificationStatus !== 'MISMATCH'
          ? version.changes : []).flatMap(({ field, before, after }) => Number.isFinite(before) && Number.isFinite(after)
          ? [[`Chênh lệch sau trừ trước · ${logFields[field]}`, quantityFormat.format(after - before)]] : [])),
      }, version, { journal: log, version: version.number, journalLabel: journal,
        verification: version.integrity?.verificationStatus ?? version.verificationStatus })
    }
  }
  const { named, lotWide, tripRows } = scope
  const trips = tripRows.filter(trip => query.includes(trip.date))
  const receipts = tripRows.filter(trip => trip.status === 'DELIVERED' || trip.status === 'REJECTED').filter(trip => {
    const dated = trip.events.findLast(event => event.receiptConfirmedAt &&
      event.integrity?.verificationStatus === 'MATCH')
    return query.includes(dated?.receiptConfirmedAt ?? trip.date)
  })
  query.tripScope = named ? tripRows.map(row => row.code).join(', ').slice(0, 200) : ''
  const events = []
  for (const [index, trip] of tripRows.entries()) {
    const label = trip.code && trip.currentIntegrity?.verificationStatus !== 'MISMATCH' ? `Chuyến ${trip.code}` : `Chuyến ${index + 1}`
    const terminal = ['DELIVERED', 'REJECTED'].includes(trip.status)
    const confirmationMatches = trip.receiptConfirmationIntegrity?.verificationStatus === 'MATCH'
    const receiptMatches = trip.receiptIntegrity?.verificationStatus === 'MATCH'
    if (terminal && !receiptMatches && numeric(trip.receivedQuantity) !== null) withhold('journey', 'Khối lượng nhận')
    if (terminal && !receiptMatches && trip.receiptOutcome) withhold('journey', 'Kết quả nhận hàng')
    if (query.includes(trip.date) || receipts.includes(trip)) add('journey', label, {
      'Ngày vận chuyển': date(trip.date), 'Trạng thái': terminal && !confirmationMatches ? null : transportLabels[trip.status],
      'Ngày ghi trong hồ sơ': trip.currentIntegrity?.verificationStatus === 'MISMATCH' ? date(trip.date) : null,
      'Khối lượng gửi': kg(trip.quantity), 'Đơn vị nhận': trip.recipientName,
      'Kết quả nhận hàng': receiptMatches ? receiptLabels[trip.receiptOutcome] : null,
      'Khối lượng nhận': receiptMatches ? kg(trip.receivedQuantity) : null,
      'Đối soát chuỗi vận chuyển': proofLabels[trip.chainIntegrity?.verificationStatus],
      'Đối soát dữ liệu chuyến hiện tại': proofLabels[trip.currentIntegrity?.verificationStatus],
      'Đối soát thực nhận': terminal ? proofLabels[trip.receiptIntegrity?.verificationStatus ?? 'UNAVAILABLE'] : null,
      'Đối soát xác nhận nhận hàng': trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'
        ? proofLabels[trip.receiptConfirmationIntegrity.verificationStatus] : null,
    }, trip, { trip, tripLabel: label,
      checks: [trip.currentIntegrity, trip.chainIntegrity, trip.receiptIntegrity, trip.receiptConfirmationIntegrity],
      verification: trip.currentIntegrity?.verificationStatus })
    if (query.includes(trip.date)) check('journey', label, trip, date(trip.date), [
      ['dữ liệu chuyến hiện tại', trip.currentIntegrity, 'UNAVAILABLE'],
      ['toàn chuỗi vận chuyển', trip.chainIntegrity, 'UNAVAILABLE'],
      ['thực nhận', trip.receiptIntegrity, terminal && 'UNAVAILABLE'],
      ['xác nhận nhận hàng', trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'
        ? trip.receiptConfirmationIntegrity : null],
    ])
    const timeline = []
    for (const [eventIndex, event] of [...trip.events.entries()].reverse()) {
      if (!query.includes(event.date) && !query.includes(event.receiptConfirmedAt)) continue
      if (query.includes(event.date)) events.push(event)
      const when = time(event.date)
      const eventLabel = `${label} · Mốc ${eventIndex + 1}${when ? ` · ${when}` : ''}`
      const mismatched = event.integrity?.verificationStatus === 'MISMATCH'
      if (query.includes(event.date)) timeline.push({ event, when, mismatched, eventIndex })
      add('journey', eventLabel, {
        'Mốc vận chuyển': transportLabels[event.type] ?? event.type,
        'Trạng thái hành trình': transportLabels[event.trackingStatus] ?? event.trackingStatus,
        'Thời điểm mốc ghi trong hồ sơ': when,
        'Nhiệt độ ghi nhận khi vận chuyển (°C)': numeric(event.temperature),
        'Ảnh giao hàng': event.imageUrl ? 'Có ảnh trong hồ sơ QR' : null,
        'Ghi Blockchain': recordingLabels[event.blockchainStatus],
        'Đối soát mốc vận chuyển': proofLabels[event.integrity?.verificationStatus ?? 'UNAVAILABLE'],
        'Thời điểm xác nhận nhận hàng': confirmationMatches && !mismatched && event.integrity?.verificationStatus === 'MATCH'
          ? time(event.receiptConfirmedAt) : null,
      }, event, { trip, tripLabel: label, when, verification: event.integrity?.verificationStatus ?? 'UNAVAILABLE' })
      if (query.includes(event.date)) check('journey', eventLabel, event, when, [
        ['mốc vận chuyển', event.integrity, 'UNAVAILABLE'],
      ])
    }
    if (timeline.length && (query.whole || /\b(?:hanh trinh|cac moc|toan bo moc|timeline)\b/.test(query.words))) {
      const ordered = timeline.reverse()
      const displayed = ordered.length > 8 ? [...ordered.slice(0, 4), ...ordered.slice(-4)] : ordered
      aggregate('journey', `Trình tự vận chuyển · ${label}`, {
        'Các mốc theo trình tự trong hồ sơ': displayed.map(({ event, when, mismatched, eventIndex }) => {
          const status = event.integrity?.verificationStatus ?? 'UNAVAILABLE'
          const tracking = event.trackingStatus ?? event.type
          return `Mốc ${eventIndex + 1}${when ? ` lúc ${when}` : ''} · ${mismatched ? 'Có sai lệch Blockchain'
            : `${transportLabels[tracking] ?? tracking?.slice(0, 50) ?? 'Chưa rõ loại'} (${status})`}`
        }).join('; '),
        'Số mốc trong phạm vi': ordered.length,
        ...(ordered.length > displayed.length && { 'Phạm vi đối soát': `Hiển thị 4 mốc đầu và 4 mốc cuối trong ${ordered.length} mốc` }),
      }, ordered.map(({ event }) => event))
    }
  }

  if (!query.period) addQuestionTotals(trace, (section, label, fields, summaryIntegrity) => {
    if ((named || lotWide) && ['journey', 'packaging-title'].includes(section)) return
    const summaryKeys = trace.summaryKeys?.[label]
    add(section, label, Object.fromEntries(Object.entries(fields)
      .filter(([field]) => summaryKeys?.[field]).map(([field, [value]]) => [field, value])),
    {}, { summary: true, summaryKeys, summaryIntegrity })
  })
  const tripCodes = new Set(tripRows.map(trip => trip.code))
  const packaging = trace.packaging.filter(item => !lotWide && (!named || tripCodes.has(item.transportCode)) &&
    (query.includes(item.packagedDate) || query.includes(item.inspectionDate)))
  for (const [index, item] of packaging.entries()) {
    const label = item.transportCode && packageState(item) !== 'MISMATCH'
      ? `Đóng gói · ${item.transportCode}` : `Đóng gói ${index + 1}`
    add('packaging-title', label, {
      'Nhà phân phối': item.distributorName, 'Ngày đóng gói': date(item.packagedDate),
      'Khối lượng đóng gói': kg(item.quantity), 'Quy cách': item.specification,
      'Ngày kiểm định': date(item.inspectionDate), 'Đơn vị kiểm định': item.inspectionUnit,
      'Kết quả kiểm định ghi trong hồ sơ': item.inspectionResult,
      'Ghi Blockchain': recordingLabels[item.blockchainStatus],
      'Ngày ghi trong hồ sơ': packageState(item) === 'MISMATCH' ? date(item.packagedDate) : null,
      'Đối soát đóng gói': proofLabels[item.verificationStatus],
      'Đối soát với phiếu thực nhận': proofLabels[item.receiptIntegrity?.verificationStatus],
    }, item, { verification: packageState(item), checks: [item.receiptIntegrity] })
    check('packaging-title', label, item, date(item.packagedDate), [
      ['snapshot đóng gói và kiểm định', item.integrity, item.verificationStatus ?? 'UNAVAILABLE'],
      ['liên kết với thực nhận', item.receiptIntegrity, 'UNAVAILABLE'],
    ])
  }

  addQueryTotals(trace, query, { logs, trips, receipts, events, packaging }, aggregate, catalog)
  if (history && !requested.length && (asksRevisionHistory(question) || query.whole)) {
    const labels = corrections.slice(0, 8).map(({ journal, version }) =>
      `${journal} (đang công bố phiên bản ${version.number})`)
    const incomplete = trace.logs.some(log => !log.history?.complete)
    aggregate('journal', 'Nhật ký đã đính chính', {
      'Số nhật ký có phiên bản đính chính công khai': corrections.length,
      'Nhật ký có đính chính': labels.length
        ? labels.join('; ') + (corrections.length > labels.length ? ` (hiển thị ${labels.length}/${corrections.length} nhật ký)` : '')
        : 'Chưa tìm thấy nhật ký có phiên bản đính chính trong phạm vi đã tra',
      ...(incomplete && { 'Phạm vi lịch sử': 'Một số nhật ký thiếu lịch sử đầy đủ' }),
    }, corrections.map(({ log }) => log))
  }
  const checkLabels = { verification: 'thu hoạch và nguồn gốc', journal: 'nhật ký nuôi',
    journey: 'vận chuyển và thực nhận', 'packaging-title': 'đóng gói và kiểm định' }
  const asCounts = checks => {
    const counts = { MATCH: 0, MISMATCH: 0, PENDING: 0, UNAVAILABLE: 0 }
    for (const { status } of checks) counts[Object.hasOwn(counts, status) ? status : 'UNAVAILABLE']++
    return `${Object.entries(counts).map(([status, total]) => `${status} ${total}`).join(' · ')} · Chưa đối chiếu ${counts.PENDING + counts.UNAVAILABLE} phạm vi`
  }
  const recordingCounts = rows => {
    const counts = { SUCCESS: 0, PENDING: 0, FAILED: 0, UNKNOWN: 0 }
    for (const { blockchainStatus } of rows) counts[Object.hasOwn(counts, blockchainStatus) ? blockchainStatus : 'UNKNOWN']++
    return Object.entries(counts).map(([status, total]) => `${status} ${total}`).join(' · ')
  }
  const locations = checks => {
    const mismatches = checks.filter(({ status }) => status === 'MISMATCH')
    if (!mismatches.length) return checks.some(({ status }) => status === 'MATCH')
      ? 'Chưa thấy sai lệch trong phần đã đối soát' : 'Chưa có kết quả đối soát đủ để xác định sai lệch'
    return mismatches.slice(0, 6).map(({ label, scope, when }) =>
      `${label} · ${scope}${when && !label.includes(when) ? ` (mốc ghi trong hồ sơ ${when})` : ''}`
    ).join('; ') + (mismatches.length > 6 ? ` (hiển thị 6/${mismatches.length} phạm vi)` : '')
  }
  const allChecks = [...checksBySection.values()].flat()
  if (query.integrity && !checksBySection.has('journey')) checksBySection.set('journey', [])
  if (query.integrity && !checksBySection.has('journal')) checksBySection.set('journal', [])
  if (allChecks.length) aggregate('verification', 'Tổng hợp đối soát Blockchain', {
    'Số phạm vi đối soát trong hồ sơ': asCounts(allChecks),
    'Vị trí sai lệch trong hồ sơ': locations(allChecks),
    'Phạm vi đối soát': [query.period && `Chỉ tính trong khoảng ${query.period}`,
      history && logs.some(log => !log.history?.complete) && 'Một số nhật ký chỉ có một phần lịch sử công khai',
      'Một bản ghi có thể có nhiều phạm vi. Ghi Blockchain thành công và MATCH là hai kết quả riêng.'].filter(Boolean).join('. '),
  }, allChecks.map(({ source }) => source))
  for (const [section, checks] of checksBySection) {
    const mismatches = checks.filter(({ status }) => status === 'MISMATCH')
    aggregate(section, `Đối soát ${checkLabels[section]}`, {
      [`Số phạm vi đối soát · ${checkLabels[section]}`]: asCounts(checks),
      ...(section === 'journal' && {
        'Số nhật ký hiện hành theo kết quả đối soát': asCounts(logs.map(log => ({ status: logState(log) }))),
        'Số snapshot nhật ký lịch sử theo kết quả đối soát': asCounts(checks.filter(({ scope }) => scope === 'snapshot nhật ký lịch sử')),
        ...(query.recording && { 'Số nhật ký theo trạng thái ghi Blockchain': recordingCounts(logs) }),
      }),
      ...(section === 'journey' && {
        'Số mốc vận chuyển theo kết quả đối soát': asCounts(checks.filter(({ scope }) => scope === 'mốc vận chuyển')),
        'Số chuỗi vận chuyển theo kết quả đối soát': asCounts(checks.filter(({ scope }) => scope === 'toàn chuỗi vận chuyển')),
        'Số chuyến theo đối soát dữ liệu hiện tại': asCounts(checks.filter(({ scope }) => scope === 'dữ liệu chuyến hiện tại')),
        'Vị trí sai lệch từng mốc vận chuyển': locations(checks.filter(({ scope }) => scope === 'mốc vận chuyển')),
        ...(query.recording && { 'Số mốc theo trạng thái ghi Blockchain': recordingCounts(events) }),
      }),
      'Vị trí sai lệch Blockchain': locations(checks),
    }, [...mismatches, ...checks.filter(({ status }) => status !== 'MISMATCH')].map(({ source }) => source))
  }
  const evidence = rankEvidence(records, query, 12_500)
  return {
    evidence, records, attributes, metadata, query, prefix,
    missingVersions: [...new Set(requested.filter(number => !found.has(number)))],
  }
}

module.exports = { asksPrivateCorrectionReason, asksRevisionHistory, requestedVersions, questionEvidence }
