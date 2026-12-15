const { addQuestionTotals, addQueryTotals, integrityKey, state, logState, packageState, numeric } = require('./trace-question-totals')
const { journalTypes, normalize, normalizeQuestion, questionQuery, rankEvidence } = require('./trace-question-query')
const { resolveScope } = require('./trace-question-scope')

const localDate = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh',
})
const quantityFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const unverified = 'Dữ liệu ghi nhận chưa được xác thực.'
const logFields = {
  feedType: 'Thức ăn', feedAmount: 'Lượng thức ăn (kg)', medicineName: 'Thuốc hoặc hóa chất',
  dose: 'Liều ghi nhận', temperature: 'Nhiệt độ (°C)', salinity: 'Độ mặn (‰)', ph: 'pH',
  dissolvedOxygen: 'Oxy hòa tan (mg/L)', mortalityCount: 'Số con chết',
}
const proofLabels = {
  MATCH: 'Khớp bằng chứng Blockchain trong phạm vi đã đối soát.',
  MISMATCH: 'Dữ liệu trong phạm vi đã đối soát không khớp Blockchain.',
  PENDING: 'Chưa ghi Blockchain', VERIFYING: 'Đang đối soát Blockchain', UNAVAILABLE: 'Tạm thời chưa thể đối soát',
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
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Ho_Chi_Minh',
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
  return date(value) ? `${date(value)} ${localTime.format(new Date(value))}` : null
}

function movementDates(trip) {
  const departure = trip.events.find(event => event.type === 'IN_TRANSIT') ??
    trip.events.find(event => event.trackingStatus === 'PICKED_UP')
  const terminal = trip.events.findLast(event => ['DELIVERED', 'REJECTED'].includes(event.type))
  const receipt = terminal?.type === trip.status && terminal?.integrity?.verificationStatus !== 'MISMATCH' ? terminal : null
  const statusEvent = trip.events.findLast(event => event.type === (trip.status === 'PLANNING' ? 'REQUESTED' : trip.status))
  return { sentAt: departure?.integrity?.verificationStatus === 'MISMATCH' ? null : departure?.date,
    receivedAt: receipt?.receiptConfirmedAt ?? receipt?.date,
    statusAt: statusEvent?.integrity?.verificationStatus === 'MISMATCH' ? null : statusEvent?.date, receipt }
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
  const matches = normalizeQuestion(question).matchAll(/\b(?:phien ban|versions?)\s+(\d+(?:\s*(?:,|va|and|hoac|or)\s*\d+)*)\b/g)
  return [...new Set(Array.from(matches).flatMap(([, numbers]) => numbers.match(/\d+/g).map(Number)))]
}

function questionEvidence(trace, question, evidenceVersions, { history = false, prefix = '', catalog = false,
  scope = resolveScope(question, trace, 'LOT') } = {}) {
  const query = questionQuery(question, trace)
  const { overview: sections, whole, period, invalid, includes, timeline, integrity } = scope.query
  Object.assign(query, { overview: sections, whole, period, invalid, includes, timeline, integrity: query.integrity || integrity })
  const overview = query.overview.length > 0
  const asksTripCode = overview || /\bma chuyen\b/.test(query.words)
  const records = []
  const attributes = new Map()
  const checksBySection = new Map()
  const metadata = new Map()
  const requested = history ? requestedVersions(question) : []
  const found = new Set()
  const timelineEntries = []
  const eventAt = (section, label, value, source, verification) => {
    if (query.timeline && value && query.includes(value)) timelineEntries.push({ section, label, value, source, verification })
  }
  let nextId = 1
  function check(section, label, source, when, items) {
    if (!query.integrity && !query.overview.length) return
    if (!checksBySection.has(section)) checksBySection.set(section, [])
    for (const [scope, result, fallback] of items) {
      if (result || fallback) checksBySection.get(section).push({
        source, label, when, scope, status: result?.verificationStatus ?? fallback,
      })
    }
  }
  function add(section, label, fields, source = trace, meta = {}) {
    const attribute = field => field === 'Sự kiện theo thời gian nghiệp vụ' ? `verification: ${field}`
      : `${section}: ${field.replace(/ trong khoảng \d{4}-\d{2}-\d{2}.*$/, '')}`
    for (const field of Object.keys(fields)) {
      const key = attribute(field)
      if (!attributes.has(key)) attributes.set(key, { present: false, withheld: false })
      if (fields[field] != null && fields[field] !== '') attributes.get(key).present = true
    }
    const checks = meta.summary ? [] : [source.integrity, ...(meta.checks ?? [])].filter(Boolean)
    const verification = meta.verification ?? state(...checks.map(item => item.verificationStatus))
    const verificationFor = key => meta.fieldVerification?.[key] ?? verification
    if (!meta.summary) fields = Object.fromEntries(Object.entries(fields).filter(([key, value]) => {
      if (verificationFor(key) !== 'MISMATCH') return true
      const retained = publicationFacts.has(key) || key.startsWith('Đối soát') || key === 'Kết quả đối soát'
      if (!retained && value != null && value !== '') withhold(section, key)
      return retained
    }))
    const fieldNotes = new Set(meta.fieldNotes)
    if ((checks.length || meta.verification) && !meta.summary && section !== 'verification') {
      for (const key of Object.keys(fields)) {
        if (!key.startsWith('Đối soát') && !publicationFacts.has(key) && !['MATCH', 'MISMATCH'].includes(verificationFor(key))) fieldNotes.add(key)
      }
    }
    const entries = Object.entries(fields)
      .filter(([, value]) => Number.isFinite(value) || (typeof value === 'string' && value.trim()))
      .map(([key, value]) => [key, String(value).trim().slice(0, 1000)])
    const facts = entries.map(([key, value]) => `${key}: ${value.length > 250 ? value.slice(0, 250) + '…' : value}`)
    if (!facts.length) return
    const id = `${prefix}E${nextId++}`
    const scopes = checks.map(item => ({ scope: item.scope.kind, status: item.verificationStatus }))
    metadata.set(id, { ...meta, entries, fields, fieldNotes, note: unverified, source, attribute,
      identity: evidenceVersions.get(source), prefix })
    records.push({ id, section, label, facts, ...(meta.summary && { calculated: true }), ...(scopes.length && { integrity: scopes }),
      ...(meta.summaryIntegrity && { integrity: meta.summaryIntegrity }) })
  }

  function withhold(section, field) {
    const key = `${section}: ${field}`
    const status = attributes.get(key) ?? { present: false, withheld: false }
    attributes.set(key, { ...status, withheld: true })
  }
  function inputKeys(inputs) {
    return inputs.map(({ row, value, status }) => [
      JSON.stringify(evidenceVersions.get(row) ?? row.rowKey ?? row.sourceKey ?? [row.type, row.date, row.code]),
      value, status,
    ]).sort((a, b) => a[0].localeCompare(b[0]))
  }
  function aggregate(section, label, fields, contributors, { inputs, inventory } = {}) {
    const anchor = (inputs?.find(({ row, status }) => row.sourceKey && status !== 'MISMATCH' && status === 'MATCH')
      ?? inputs?.find(({ row, status }) => row.sourceKey && status !== 'MISMATCH'))?.row
      ?? contributors.find(row => row.sourceKey) ?? trace
    add(section, label, fields, anchor, { summary: true, contributors: contributors.map(row =>
      row.sourceKey ?? JSON.stringify([evidenceVersions.get(row), integrityKey(row)])).sort(),
    ...(inputs && { inputs: inputKeys(inputs) }),
    ...(inventory && { inputs: inputKeys(contributors.map(row => ({ row, value: null }))) }) })
  }

  const batchStatus = trace.batchIntegrity?.verificationStatus
  eventAt('origin', 'Thả giống', trace.batch.stockingDate, trace, state(trace.originIntegrity?.verificationStatus, batchStatus))
  eventAt('lot-title', 'Thu hoạch', trace.harvestDate, trace, state(trace.harvestIntegrity?.verificationStatus, trace.harvestCurrentIntegrity?.verificationStatus))
  if (batchStatus === 'MISMATCH') {
    for (const field of ['Mã vụ', 'Nguồn giống', 'Ngày thả giống']) withhold('origin', field)
  }
  add('origin', 'Nguồn gốc nuôi', {
    'Cơ sở': trace.farm.name, 'Địa chỉ': trace.farm.address, 'Ao nuôi': trace.pond.name,
    'Mã ao': trace.pond.code,
    ...(trace.batchIntegrity?.verificationStatus !== 'MISMATCH' && {
      'Mã vụ': trace.batch.code, 'Nguồn giống': trace.batch.seedSource,
      'Ngày thả giống': query.includes(trace.batch.stockingDate) ? date(trace.batch.stockingDate) : null,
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
    const label = journalTypes[log.type] ?? 'Nhật ký nuôi'
    const day = date(log.date)
    const base = day ? `${label} · ${day}` : label
    const ordinal = (journalLabels.get(base) ?? 0) + 1
    journalLabels.set(base, ordinal)
    const journal = ordinal === 1 ? base : `${base} · Nhật ký ${ordinal}`
    if (!requested.length) eventAt('journal', journal, log.date, log, logState(log))
    if (!requested.length && query.includes(log.date)) add('journal', journal, {
      ...Object.fromEntries(Object.entries(logFields).map(([key, field]) => [field, log.details[key]])),
      'Loại nhật ký': label, 'Ngày ghi trong hồ sơ': time(log.date),
      'Ảnh nhật ký': log.imageUrl ? 'Có ảnh trong hồ sơ QR' : null,
      'Ghi Blockchain': recordingLabels[log.blockchainStatus],
      'Đối soát nhật ký hiện hành': proofLabels[log.integrity?.verificationStatus ?? log.verificationStatus],
      'Đối soát dòng nhật ký hiện tại': log.currentIntegrity?.verificationStatus !== (log.integrity?.verificationStatus ?? log.verificationStatus)
        ? proofLabels[log.currentIntegrity?.verificationStatus] : null,
    }, log, { journal: log, checks: [log.currentIntegrity], verification: logState(log) })
    if (query.includes(log.date)) check('journal', journal, log, time(log.date), [
      ['phiên bản nhật ký đang công bố', log.integrity, log.verificationStatus ?? 'UNAVAILABLE'],
      ['dòng nhật ký hiện tại', log.currentIntegrity, 'UNAVAILABLE'],
    ])
    for (const version of history ? log.history?.versions ?? [] : []) {
      const inLog = query.includes(version.logDate), inConfirmation = query.includes(version.confirmedAt)
      if (!inLog && !inConfirmation) continue
      if (version.number > 1 && inConfirmation && (query.period || version.status === 'ACTIVE') &&
        !corrections.some(entry => entry.log === log)) corrections.push({ log, journal, version })
      if (inLog && version.status !== 'ACTIVE') check('journal', `${journal} · Phiên bản ${version.number}`, version, time(version.logDate), [
        ['snapshot nhật ký lịch sử', version.integrity, version.verificationStatus ?? 'UNAVAILABLE'],
      ])
      if (requested.length && !requested.includes(version.number)) continue
      found.add(version.number)
      if (version.number > 1 && inConfirmation) eventAt('journal', `${journal} · Xác nhận đính chính phiên bản ${version.number}`,
        version.confirmedAt, version, version.integrity?.verificationStatus ?? version.verificationStatus)
      const numeric = value => value === null ? 'Chưa ghi nhận' : String(value)
      add('journal', `${journal} · Phiên bản ${version.number}`, {
        'Phiên bản': version.number,
        'Trạng thái phiên bản': version.status === 'ACTIVE' ? 'Đang công bố' : 'Đã được thay thế qua đính chính',
        'Ngày nhật ký của phiên bản': inLog ? date(version.logDate) : null,
        [version.number === 1 ? 'Thời điểm xác nhận' : 'Thời điểm xác nhận đính chính']:
          inConfirmation ? time(version.confirmedAt) : null,
        'Đối soát phiên bản': proofLabels[version.verificationStatus],
        'Ghi Blockchain': recordingLabels[version.blockchainStatus],
        'Phạm vi lịch sử': log.history.complete ? null : 'Hồ sơ công khai chỉ có một phần lịch sử',
        'Số lần đính chính ghi nhận': !query.period && version.status === 'ACTIVE' && log.history.complete
          ? version.number - 1 : null,
        'Tóm tắt thay đổi': inConfirmation && version.changeVerificationStatus !== 'MISMATCH' ? version.summary : null,
        'Đối soát thay đổi': inConfirmation && version.changes.length && version.changeVerificationStatus !== 'MATCH'
          ? proofLabels[version.changeVerificationStatus] : null,
        ...(inLog && Object.fromEntries(Object.entries(version.measurements).map(([key, value]) => [logFields[key], value]))),
        ...Object.fromEntries((!inConfirmation || version.changeVerificationStatus === 'MISMATCH' ? [] : version.changes).map(change => [
          `Trước và sau · ${logFields[change.field]}`, `${numeric(change.before)} → ${numeric(change.after)}`,
        ])),
        ...Object.fromEntries((inConfirmation && query.operations.difference && version.changeVerificationStatus !== 'MISMATCH'
          ? version.changes : []).flatMap(({ field, before, after }) => Number.isFinite(before) && Number.isFinite(after)
          ? [[`Chênh lệch sau trừ trước · ${logFields[field]}`, quantityFormat.format(after - before)]] : [])),
      }, version, { journal: log, version: version.number, journalLabel: journal,
        verification: version.integrity?.verificationStatus ?? version.verificationStatus })
    }
  }
  const { named, lotWide, tripRows } = scope
  const dates = new Map(tripRows.map(trip => [trip, movementDates(trip)]))
  const trips = new Set(tripRows.filter(trip => query.includes(trip.date)))
  const dispatches = new Set(tripRows.filter(trip => query.includes(dates.get(trip).sentAt)))
  const receipts = new Set(tripRows.filter(trip => ['DELIVERED', 'REJECTED'].includes(trip.status) &&
    query.includes(dates.get(trip).receivedAt)))
  query.tripScope = named ? tripRows.map(row => row.code).join(', ').slice(0, 200) : ''
  const events = []
  for (const [index, trip] of tripRows.entries()) {
    const label = trip.code && trip.currentIntegrity?.verificationStatus !== 'MISMATCH' ? `Chuyến ${trip.code}` : `Chuyến ${index + 1}`
    const terminal = ['DELIVERED', 'REJECTED'].includes(trip.status)
    const confirmationMatches = trip.receiptConfirmationIntegrity?.verificationStatus === 'MATCH'
    const receiptMatches = trip.receiptIntegrity?.verificationStatus === 'MATCH'
    const { sentAt, receivedAt, statusAt, receipt } = dates.get(trip)
    const inTrip = trips.has(trip), inDispatch = dispatches.has(trip), inReceipt = receipts.has(trip)
    const sentWeight = inDispatch && (!query.period || ['IN_TRANSIT', 'DELIVERED', 'REJECTED'].includes(trip.status))
      ? numeric(trip.quantity) : null
    const receivedWeight = inReceipt && receiptMatches ? numeric(trip.receivedQuantity) : null
    const inStatus = terminal ? inReceipt && confirmationMatches : trip.status === 'IN_TRANSIT' ? inDispatch : query.includes(statusAt)
    if (terminal && (inReceipt || !receivedAt) && (!receiptMatches || !inReceipt)) {
      if (numeric(trip.receivedQuantity) !== null) withhold('journey', 'Khối lượng nhận')
      if (trip.receiptOutcome) withhold('journey', 'Kết quả nhận hàng')
    }
    if (query.period && !sentAt && ['IN_TRANSIT', 'DELIVERED', 'REJECTED'].includes(trip.status) &&
      numeric(trip.quantity) !== null) withhold('journey', 'Khối lượng gửi')
    if (inTrip || inDispatch || inReceipt || inStatus) add('journey', label, {
      ...(asksTripCode && { 'Mã chuyến': trip.code }),
      'Ngày vận chuyển': inTrip ? date(trip.date) : null,
      'Thời điểm xuất hàng': inDispatch ? time(sentAt) : null,
      'Trạng thái': inStatus ? transportLabels[trip.status] : null,
      'Ngày ghi trong hồ sơ': inTrip && trip.currentIntegrity?.verificationStatus === 'MISMATCH' ? date(trip.date) : null,
      'Khối lượng gửi': kg(sentWeight),
      'Đơn vị nhận': !query.period || (inReceipt && confirmationMatches) ? trip.recipientName : null,
      'Đơn vị nhận dự kiến': query.period && (inTrip || inDispatch) && !inReceipt ? trip.recipientName : null,
      'Kết quả nhận hàng': inReceipt && receiptMatches ? receiptLabels[trip.receiptOutcome] : null,
      'Khối lượng nhận': kg(receivedWeight),
      ...(overview && {
        'Chênh lệch (thực nhận trừ gửi)': sentWeight !== null && receivedWeight !== null ? kg(receivedWeight - sentWeight) : null,
      }),
      'Đối soát chuỗi vận chuyển': inTrip ? proofLabels[trip.chainIntegrity?.verificationStatus] : null,
      'Đối soát dữ liệu chuyến hiện tại': inTrip ? proofLabels[trip.currentIntegrity?.verificationStatus] : null,
      'Đối soát thực nhận': inReceipt ? proofLabels[trip.receiptIntegrity?.verificationStatus ?? 'UNAVAILABLE'] : null,
      'Đối soát xác nhận nhận hàng': inReceipt && trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'
        ? proofLabels[trip.receiptConfirmationIntegrity.verificationStatus] : null,
    }, trip, { trip, tripLabel: label,
      checks: [trip.currentIntegrity, trip.chainIntegrity, trip.receiptIntegrity, trip.receiptConfirmationIntegrity],
      verification: trip.currentIntegrity?.verificationStatus,
      fieldVerification: {
        'Khối lượng nhận': trip.receiptIntegrity?.verificationStatus,
        'Kết quả nhận hàng': trip.receiptIntegrity?.verificationStatus,
        ...(terminal && { 'Trạng thái': trip.receiptConfirmationIntegrity?.verificationStatus }),
      } })
    if (inTrip) check('journey', label, trip, date(trip.date), [
      ['dữ liệu chuyến hiện tại', trip.currentIntegrity, 'UNAVAILABLE'],
      ['toàn chuỗi vận chuyển', trip.chainIntegrity, 'UNAVAILABLE'],
    ])
    if (inReceipt) check('journey', label, trip, time(receivedAt), [
      ['thực nhận', trip.receiptIntegrity, 'UNAVAILABLE'],
      ['xác nhận nhận hàng', trip.receiptConfirmationIntegrity?.scope.kind === 'RECEIPT_CONFIRMATION'
        ? trip.receiptConfirmationIntegrity : null],
    ])
    const timeline = []
    const indexedEvents = [...trip.events.entries()]
    if (!query.overview.includes('journey')) indexedEvents.reverse()
    for (const [eventIndex, event] of indexedEvents) {
      const inEvent = query.includes(event.date)
      const inConfirmation = event === receipt && inReceipt &&
        event.receiptConfirmedAt && query.includes(event.receiptConfirmedAt)
      if (!inEvent && !inConfirmation) continue
      if (inEvent) events.push(event)
      const when = time(inEvent ? event.date : event.receiptConfirmedAt)
      const eventLabel = `${label} · Mốc ${eventIndex + 1}${when ? ` · ${when}` : ''}`
      const mismatched = event.integrity?.verificationStatus === 'MISMATCH'
      const confirmed = event === receipt && confirmationMatches && event.receiptConfirmedAt
      eventAt('journey', `${label} · ${transportLabels[event.trackingStatus ?? event.type] ?? 'Mốc vận chuyển'}`,
        confirmed || event.date, event, event.integrity?.verificationStatus ?? 'UNAVAILABLE')
      if (inEvent) timeline.push({ event, when, mismatched, eventIndex })
      add('journey', eventLabel, {
        'Mốc vận chuyển': inEvent ? transportLabels[event.type] ?? event.type : null,
        'Trạng thái hành trình': inEvent ? transportLabels[event.trackingStatus] ?? event.trackingStatus : null,
        'Thời điểm mốc ghi trong hồ sơ': inEvent ? when : null,
        'Nhiệt độ ghi nhận khi vận chuyển (°C)': inEvent ? numeric(event.temperature) : null,
        'Ảnh giao hàng': inEvent && event.imageUrl ? 'Có ảnh trong hồ sơ QR' : null,
        'Ghi Blockchain': inEvent ? recordingLabels[event.blockchainStatus] : null,
        'Đối soát mốc vận chuyển': inEvent ? proofLabels[event.integrity?.verificationStatus ?? 'UNAVAILABLE'] : null,
        'Thời điểm xác nhận nhận hàng': inConfirmation && confirmationMatches && !mismatched && event.integrity?.verificationStatus === 'MATCH'
          ? time(event.receiptConfirmedAt) : null,
      }, event, { trip, tripLabel: label, when, verification: event.integrity?.verificationStatus ?? 'UNAVAILABLE' })
      if (inEvent) check('journey', eventLabel, event, when, [
        ['mốc vận chuyển', event.integrity, 'UNAVAILABLE'],
      ])
    }
    if (timeline.length && (query.whole || /\b(?:hanh trinh|cac moc|toan bo moc|timeline)\b/.test(query.words))) {
      const ordered = timeline.sort((a, b) => a.eventIndex - b.eventIndex)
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

  if (!query.period) addQuestionTotals(trace, (section, label, fields, summaryIntegrity, rows, classify) => {
    if ((named || lotWide) && ['journey', 'packaging-title'].includes(section)) return
    const summaryKeys = trace.summaryKeys?.[label]
    const shown = Object.entries(fields).filter(([field]) => summaryKeys?.[field])
    const inputsByField = Object.fromEntries(shown.flatMap(([field, [, , read]]) => typeof read === 'function' && section === 'journal'
      ? [[field, inputKeys(rows.map(row => ({ row, value: read(row), status: classify(row) })))]] : []))
    add(section, label, Object.fromEntries(shown.map(([field, [value]]) => [field, value])),
      {}, { summary: true, summaryKeys, summaryIntegrity, inputsByField })
  })
  const tripCodes = new Set(tripRows.map(trip => trip.code))
  const packaging = trace.packaging.filter(item => !lotWide && (!named || tripCodes.has(item.transportCode)))
  const packed = packaging.filter(item => query.includes(item.packagedDate))
  const inspected = packaging.filter(item => query.includes(item.inspectionDate))
  for (const [index, item] of packaging.entries()) {
    const inPack = packed.includes(item), inInspection = inspected.includes(item)
    if (!inPack && !inInspection) continue
    const label = item.transportCode && packageState(item) !== 'MISMATCH'
      ? `Đóng gói · ${item.transportCode}` : `Đóng gói ${index + 1}`
    eventAt('packaging-title', label, item.packagedDate, item, packageState(item))
    eventAt('packaging-title', 'Kiểm định', item.inspectionDate, item, packageState(item))
    add('packaging-title', label, {
      ...(asksTripCode && { 'Mã chuyến': item.transportCode }),
      'Nhà phân phối': inPack ? item.distributorName : null, 'Ngày đóng gói': inPack ? date(item.packagedDate) : null,
      'Khối lượng đóng gói': inPack ? kg(item.quantity) : null, 'Quy cách': inPack ? item.specification : null,
      'Ngày kiểm định': inInspection ? date(item.inspectionDate) : null, 'Đơn vị kiểm định': inInspection ? item.inspectionUnit : null,
      'Kết quả kiểm định ghi trong hồ sơ': inInspection ? item.inspectionResult : null,
      'Ghi Blockchain': recordingLabels[item.blockchainStatus],
      'Ngày ghi trong hồ sơ': packageState(item) === 'MISMATCH' ? date(inPack ? item.packagedDate : item.inspectionDate) : null,
      'Đối soát đóng gói': proofLabels[item.verificationStatus],
      'Đối soát với phiếu thực nhận': proofLabels[item.receiptIntegrity?.verificationStatus],
    }, item, { verification: packageState(item), checks: [item.receiptIntegrity] })
    check('packaging-title', label, item, date(inPack ? item.packagedDate : item.inspectionDate), [
      ['snapshot đóng gói và kiểm định', item.integrity, item.verificationStatus ?? 'UNAVAILABLE'],
      ['liên kết với thực nhận', item.receiptIntegrity, 'UNAVAILABLE'],
    ])
  }

  if (!query.timeline) addQueryTotals(trace, query, { logs, trips: [...trips], dispatches: [...dispatches], receipts: [...receipts],
    events, packaging: packed, inspections: inspected }, aggregate, catalog)
  if (history && !requested.length && asksRevisionHistory(question)) {
    const versions = logs.flatMap(log => log.history?.versions ?? [])
    aggregate('journal', 'Phiên bản nhật ký công khai', {
      'Số phiên bản công khai': versions.length,
      ...(logs.some(log => !log.history?.complete) && { 'Phạm vi đối soát': 'Chỉ tính các phiên bản có trong lịch sử công khai.' }),
    }, versions)
  }
  for (const { section, label, value, source, verification } of timelineEntries.sort((a, b) => Date.parse(a.value) - Date.parse(b.value))) {
    const status = verification === 'MISMATCH' ? ' · Có sai lệch Blockchain'
      : verification === 'MATCH' ? '' : ' · Chưa xác thực'
    const when = /^\d{4}-\d{2}-\d{2}$/.test(value) ? date(value) : time(value)
    const eventLabel = verification === 'MISMATCH' ? 'Bản ghi có sai lệch' : label
    add(section, eventLabel, { 'Sự kiện theo thời gian nghiệp vụ': `${when}: ${eventLabel}${status}` },
      source, { summary: true, eventAt: value })
  }
  if (query.integrity) {
    add('verification', 'Giới hạn của Blockchain', {
      'Giới hạn xác thực Blockchain': 'Không. Blockchain giúp kiểm tra tính toàn vẹn trong phạm vi bằng chứng đã ghi. Đối soát khớp không chứng minh dữ liệu nhập ban đầu hoàn toàn chính xác và không thay thế kiểm định chất lượng hoặc an toàn thực phẩm.',
    }, trace, { summary: true })
  }
  if (history && !requested.length && (asksRevisionHistory(question) || query.overview.includes('journal'))) {
    const labels = corrections.slice(0, 8).map(({ journal, version }) => query.period
      ? `${journal} (xác nhận đính chính phiên bản ${version.number} lúc ${time(version.confirmedAt)})`
      : `${journal} (đang công bố phiên bản ${version.number})`)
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
    const counts = { MATCH: 0, MISMATCH: 0, PENDING: 0, UNAVAILABLE: 0, VERIFYING: 0 }
    for (const { status } of checks) counts[Object.hasOwn(counts, status) ? status : 'UNAVAILABLE']++
    return `${Object.entries(counts).filter(([status, total]) => status !== 'VERIFYING' || total)
      .map(([status, total]) => `${status} ${total}`).join(' · ')} · Chưa đối chiếu ${counts.PENDING + counts.VERIFYING + counts.UNAVAILABLE} phạm vi`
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
    evidence, records, attributes, metadata, query, prefix, requested,
    missingVersions: [...new Set(requested.filter(number => !found.has(number)))],
  }
}

module.exports = { asksPrivateCorrectionReason, asksRevisionHistory, requestedVersions, questionEvidence }
