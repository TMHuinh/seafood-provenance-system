const { day, formatPeriod, journalTypes } = require('./trace-question-query')
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 })

function integrityKey(row) {
  return ['integrity', 'currentIntegrity', 'receiptIntegrity', 'receiptConfirmationIntegrity', 'chainIntegrity']
    .flatMap(key => row[key] ? [[key, row[key].verificationStatus, row[key].scope]] : [])
    .concat([row.verificationStatus ?? null, row.changeVerificationStatus ?? null])
}

const state = (...checks) => ['MISMATCH', 'UNAVAILABLE', 'VERIFYING', 'PENDING'].find(status => checks.includes(status))
  ?? (checks.includes('MATCH') ? 'MATCH' : 'UNAVAILABLE')
const logState = row => state(row.integrity?.verificationStatus ?? row.verificationStatus, row.currentIntegrity?.verificationStatus)
const packageState = row => state(row.verificationStatus, row.receiptIntegrity?.verificationStatus)

function numeric(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function sum(records, read, unit) {
  const values = records.map(row => numeric(read(row))).filter(value => value !== null)
  if (!values.length) return null
  const total = format.format(values.reduce((total, value) => total + value, 0))
  const coverage = values.length < records.length ? ` (có số liệu ở ${values.length}/${records.length} mục)` : ''
  return `${total} ${unit}${coverage}`
}

function range(records, field, unit) {
  const values = records.map(row => numeric(row.details[field])).filter(value => value !== null)
  if (!values.length) return null
  const [low, high] = values.reduce(([min, max], value) => [Math.min(min, value), Math.max(max, value)], [Infinity, -Infinity])
  const minimum = format.format(low)
  const maximum = format.format(high)
  return `${minimum === maximum ? minimum : `${minimum}–${maximum}`}${unit} (${values.length} lần đo)`
}

function addQuestionTotals(trace, add) {
  function summary(section, label, records, fields, classification, { omitted = 0 } = {}) {
    if (!records.length) return
    const mismatches = records.filter(row => classification(row) === 'MISMATCH')
    const excluded = mismatches.length
    const unchecked = records.filter(row => !['MATCH', 'MISMATCH'].includes(classification(row))).length
    const notes = [
      excluded && `Đã loại ${excluded} mục có dữ liệu không khớp Blockchain khỏi số liệu tổng hợp`,
      unchecked && `${unchecked} mục mới là dữ liệu ghi nhận, chưa xác thực`,
      omitted && `Có ${omitted} chuyến thiếu bằng chứng thực nhận đủ điều kiện`,
    ].filter(Boolean)
    if (excluded && section === 'journal') {
      const dates = [...new Set(mismatches.map(row => day(row.date)).filter(date => date !== null))]
      if (dates.length) notes.push(`Ngày ghi của nhật ký bị loại: ${dates.slice(0, 6).map(date =>
        formatPeriod(new Date(date * 86_400_000).toISOString().slice(0, 10))).join(', ')}${dates.length > 6 ? '…' : ''}`)
    }
    if (excluded || omitted) notes.push('Tổng chỉ dựa trên các nguồn đủ điều kiện và có thể chưa đầy đủ')
    if (notes.length) fields['Phạm vi đối soát'] = [notes.join('. '), records]
    const statuses = [...new Set(records.map(classification))]
    add(section, label, fields, { scope: 'SUMMARY_INPUTS', statuses, excluded, unchecked, omitted }, records, classification)
  }

  const journalGroups = [
    [log => log.type === 'FEEDING', 'Tổng hợp cho ăn', logs => ({
      'Số nhật ký cho ăn': [logs.length, logs],
      'Tổng lượng thức ăn ghi nhận': [sum(logs, row => row.details.feedAmount, 'kg'), logs, row => numeric(row.details.feedAmount)],
    })],
    [log => log.type === 'MORTALITY', 'Tổng hợp hao hụt', logs => ({
      'Số nhật ký hao hụt': [logs.length, logs],
      'Tổng số con chết ghi nhận': [sum(logs, row => row.details.mortalityCount, 'con'), logs, row => numeric(row.details.mortalityCount)],
    })],
    [log => ['WATER_QUALITY', 'ENVIRONMENT'].includes(log.type), 'Tổng hợp chỉ số nước và môi trường', logs => ({
      'Khoảng pH ghi nhận': [range(logs, 'ph', ''), logs, row => numeric(row.details.ph)],
      'Khoảng nhiệt độ ghi nhận': [range(logs, 'temperature', ' °C'), logs, row => numeric(row.details.temperature)],
      'Khoảng độ mặn ghi nhận': [range(logs, 'salinity', ' ‰'), logs, row => numeric(row.details.salinity)],
      'Khoảng oxy hòa tan ghi nhận': [range(logs, 'dissolvedOxygen', ' mg/L'), logs, row => numeric(row.details.dissolvedOxygen)],
    })],
  ]
  for (const [includes, label, fields] of journalGroups) {
    const records = trace.logs.filter(includes)
    const eligible = records.filter(row => logState(row) !== 'MISMATCH')
    summary('journal', label, records, fields(eligible), logState)
  }

  const tripState = row => state(row.currentIntegrity?.verificationStatus, row.receiptIntegrity?.verificationStatus)
  const sent = trace.transports.filter(row => ['IN_TRANSIT', 'DELIVERED', 'REJECTED'].includes(row.status) &&
    tripState(row) !== 'MISMATCH')
  const received = sent.filter(row => row.receiptConfirmed && row.receiptConfirmationIntegrity?.verificationStatus === 'MATCH')
  const weighed = received.filter(row => row.receiptIntegrity?.verificationStatus === 'MATCH')
  summary('journey', 'Tổng hợp vận chuyển', trace.transports, {
    'Số chuyến đã xuất hàng': [sent.length, sent],
    'Tổng khối lượng gửi ghi nhận': [sum(sent, row => row.quantity, 'kg'), sent, row => numeric(row.quantity)],
    'Số chuyến xác nhận nhận hàng': [received.length, received],
    'Tổng khối lượng nhận ghi nhận': [sum(weighed, row => row.receivedQuantity, 'kg'), weighed, row => numeric(row.receivedQuantity)],
  }, tripState, { omitted: sent.filter(row => row.status === 'DELIVERED' && !weighed.includes(row)).length })
  const packaging = trace.packaging.filter(row => packageState(row) !== 'MISMATCH')
  summary('packaging-title', 'Tổng hợp đóng gói', trace.packaging, {
    'Số hồ sơ đóng gói': [packaging.length, packaging],
    'Tổng khối lượng đóng gói ghi nhận': [sum(packaging, row => row.quantity, 'kg'), packaging, row => numeric(row.quantity)],
  }, packageState)
}

const metrics = {
  feedAmount: ['lượng thức ăn', 'kg', /thuc an|cho an|feed/],
  mortalityCount: ['số con chết', 'con', /chet|hao hut|mortality/],
  temperature: ['nhiệt độ', '°C', /nhiet do|nong|lanh|temperature/],
  salinity: ['độ mặn', '‰', /do man|salinity/],
  ph: ['pH', '', /\bph\b/],
  dissolvedOxygen: ['oxy hòa tan', 'mg/L', /oxy|oxygen/],
}

function addQueryTotals(trace, query, { logs, trips, dispatches, receipts, events, packaging, inspections }, add, catalog = false) {
  const { words, operations, period, whole, tripScope } = query
  const window = period ? ` trong khoảng ${period}` : ''
  function summary(section, label, fields, rows, classification, missing = 0, metadata) {
    if (!Object.keys(fields).length) return
    const statuses = rows.map(classification)
    const excluded = statuses.filter(value => value === 'MISMATCH').length
    const unchecked = statuses.filter(value => !['MATCH', 'MISMATCH'].includes(value)).length
    const scope = [
      period && `Phạm vi ngày: ${period}`,
      section === 'journey' && tripScope && `Chuyến trong phạm vi: ${tripScope}`,
      excluded && (metadata?.inventory ? `${excluded} mục công khai có dữ liệu không khớp Blockchain`
        : `${excluded} mục không khớp Blockchain; đã loại nội dung các mục này khỏi phép tính`),
      unchecked && `${unchecked} mục chưa xác thực; giá trị được trình bày theo hồ sơ`,
      missing && `${missing} mục thiếu số liệu đủ điều kiện; kết quả có thể chưa đầy đủ`,
      metadata?.coverage,
    ].filter(Boolean).join('. ')
    add(section, label, { ...fields, ...(scope && { 'Phạm vi đối soát': scope }) }, rows, metadata)
  }

  function stats(section, label, rows, classification, name, unit, read) {
    const usable = rows.filter(row => classification(row) !== 'MISMATCH')
    const inputs = rows.map(row => ({ row, value: numeric(read(row)), status: classification(row) }))
    const values = inputs.filter(({ status }) => status !== 'MISMATCH').map(({ value }) => value).filter(value => value !== null)
    const verified = inputs.filter(({ status, value }) => status === 'MATCH' && value !== null)
    const fields = {}
    if (values.length) {
      const total = values.reduce((result, value) => result + value, 0)
      const [min, max] = values.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity])
      const displayed = value => `${typeof value === 'number' ? format.format(value) : value}${unit ? ` ${unit}` : ''} (${values.length}/${rows.length} mục có số liệu đủ điều kiện)`
      // Only additive fields can be summed. Average is unweighted across recorded measurements.
      if ((catalog || operations.sum) && ['kg', 'con'].includes(unit)) fields[`Tổng ${name}${window}`] = displayed(total)
      if (catalog || operations.average) fields[`Trung bình ${name}${window}`] = displayed(total / values.length)
      if (catalog || operations.min) fields[`Thấp nhất · ${name}${window}`] = displayed(min)
      if (catalog || operations.max) fields[`Cao nhất · ${name}${window}`] = displayed(max)
      if (catalog || operations.range) fields[`Khoảng ${name}${window}`] = displayed(min === max ? min : `${format.format(min)}–${format.format(max)}`)
      if (operations.difference && !operations.sum) fields[`Chênh lệch cao nhất và thấp nhất · ${name}${window}`] =
        values.length > 1 ? displayed(max - min) : 'Cần ít nhất hai giá trị đủ điều kiện'
    } else {
      fields[`Số liệu ${name}${window}`] = 'Chưa có giá trị đủ điều kiện để tính'
    }
    summary(section, label, fields, rows, classification, usable.length - values.length,
      { inputs, coverage: verified.length < values.length && `${verified.length}/${values.length} giá trị dùng trong phép tính đã đối soát khớp` })
  }

  const tripCheck = row => state(row.currentIntegrity?.verificationStatus)
  const eventCheck = row => state(row.integrity?.verificationStatus)
  const transport = tripScope || /van chuyen|chuyen hang|lanh|transport|shipment|hanh trinh/.test(words)
  const calculate = operations.sum || operations.average || operations.min || operations.max || operations.range || operations.difference
  if (catalog || calculate) {
    for (const [field, [name, unit, pattern]] of Object.entries(metrics)) {
      const requested = pattern.test(words) && (field !== 'temperature' || !transport || /ao|nuoc|moi truong/.test(words))
      const relevant = logs.filter(row => Object.hasOwn(row.details, field) ||
        (field === 'feedAmount' ? row.type === 'FEEDING' : field === 'mortalityCount' ? row.type === 'MORTALITY'
          : ['WATER_QUALITY', 'ENVIRONMENT'].includes(row.type)))
      // Whole-dossier sums already have stable QR summary links.
      if ((catalog && relevant.length) || (requested && (period || !['feedAmount', 'mortalityCount'].includes(field) ||
          !operations.sum || operations.average || operations.max || operations.min || operations.range))) {
        stats('journal', `Thống kê ${name}`, relevant, logState, name, unit, row => row.details[field])
      }
    }
    if ((catalog && events.some(event => numeric(event.temperature) !== null)) ||
        (metrics.temperature[2].test(words) && (transport || !/ao|nuoc|moi truong/.test(words)))) {
      stats('journey', 'Thống kê nhiệt độ vận chuyển', events, eventCheck, 'nhiệt độ vận chuyển', '°C', row => row.temperature)
    }
    if ((catalog && packaging.length) || (/dong goi|package/.test(words) && /khoi luong|kg|weight/.test(words))) {
      stats('packaging-title', 'Thống kê khối lượng đóng gói', packaging, packageState, 'khối lượng đóng gói', 'kg', row => row.quantity)
    }
  }

  const sent = new Set(dispatches.filter(row => ['IN_TRANSIT', 'DELIVERED', 'REJECTED'].includes(row.status)))
  const receiptCheck = row => state(row.receiptIntegrity?.verificationStatus)
  const received = receipts.filter(row => row.receiptConfirmed && receiptCheck(row) !== 'MISMATCH' &&
    row.receiptIntegrity?.verificationStatus === 'MATCH')
  const delivered = receipts.filter(row => row.status === 'DELIVERED')
  function weights(section, label, rows, classification, name, read) {
    if ((catalog && rows.length) || period || tripScope || operations.average || operations.min || operations.max || operations.range) {
      stats(section, label, rows, classification, name, 'kg', read)
    }
  }
  if (catalog || (calculate && /khoi luong|\bkg\b|weight|bao nhieu/.test(words))) {
    if (catalog || /\bgui\b|sent/.test(words)) weights('journey', 'Thống kê khối lượng gửi', [...sent], tripCheck, 'khối lượng gửi', row => row.quantity)
    if (catalog || /\bnhan\b|received/.test(words)) weights('journey', 'Thống kê khối lượng nhận', delivered, receiptCheck, 'khối lượng nhận',
      row => received.includes(row) ? row.receivedQuantity : null)
  }
  if ((catalog && delivered.length) || ((operations.difference || operations.ratio) && /khoi luong|\bkg\b|\bgui\b|thuc nhan|weight/.test(words))) {
    const paired = new Set(received.filter(row => tripCheck(row) !== 'MISMATCH' && (!period || sent.has(row)) &&
      numeric(row.quantity) !== null && numeric(row.receivedQuantity) !== null))
    function compare(label, rows) {
      const pairs = rows.filter(row => paired.has(row))
      const sentKg = pairs.reduce((sum, row) => sum + numeric(row.quantity), 0)
      const receivedKg = pairs.reduce((sum, row) => sum + numeric(row.receivedQuantity), 0)
      const delta = receivedKg - sentKg
      summary('journey', label, pairs.length ? {
        'Khối lượng gửi của các chuyến đủ cặp số liệu': `${format.format(sentKg)} kg`,
        'Khối lượng nhận của các chuyến đủ cặp số liệu': `${format.format(receivedKg)} kg`,
        'Chênh lệch khối lượng (nhận trừ gửi)': `${format.format(delta)} kg (${pairs.length}/${rows.length} chuyến đã ghi nhận giao)`,
        'Tỷ lệ chênh lệch ((nhận trừ gửi) / gửi)': sentKg
          ? `${format.format(delta / sentKg * 100)}%` : 'Không tính được do khối lượng gửi bằng 0',
      } : { 'Chênh lệch khối lượng': 'Chưa có cặp khối lượng gửi và thực nhận đủ điều kiện' },
      rows, receiptCheck, rows.length - pairs.length)
    }
    compare('Đối chiếu khối lượng gửi và nhận', delivered)
    for (const trip of delivered) {
      if (delivered.length > 1 && tripCheck(trip) !== 'MISMATCH' && trip.code && words.includes(trip.code.toLowerCase())) {
        compare(`Đối chiếu khối lượng · ${trip.code}`, [trip])
      }
    }
  }

  if (catalog || operations.count || whole) {
    const fields = Object.fromEntries(Object.entries(journalTypes).map(([key, label]) =>
      [`Số nhật ký ${label.toLowerCase()}${window}`, logs.filter(row => row.type === key).length]))
    summary('journal', 'Số lượng nhật ký công khai', { [`Số nhật ký công khai${window}`]: logs.length, ...fields }, logs, logState, 0, { inventory: true })
    summary('journey', 'Số lượng chuyến và mốc công khai', {
      [`Số chuyến công khai${window}`]: trips.length, [`Số mốc vận chuyển công khai${window}`]: events.length,
      [`Số trạng thái hành trình khác nhau${window}`]: new Set(events.filter(event => eventCheck(event) !== 'MISMATCH')
        .map(event => event.trackingStatus ?? event.type).filter(Boolean)).size,
      [`Số chuyến xác nhận nhận hàng${window}`]: receipts.filter(row => row.receiptConfirmed && tripCheck(row) !== 'MISMATCH' &&
        row.receiptConfirmationIntegrity?.verificationStatus === 'MATCH').length,
    }, [...new Set([...trips, ...receipts, ...events])], row => row.events ? tripCheck(row) : eventCheck(row), 0, { inventory: true })
    summary('packaging-title', 'Số lượng hồ sơ đóng gói', { [`Số hồ sơ đóng gói công khai${window}`]: packaging.length },
      packaging, packageState, 0, { inventory: true })
  }
  if (catalog || whole || /thuoc|hoa chat|medicine|chemicals/.test(words)) {
    const medicine = logs.filter(row => row.type === 'MEDICINE')
    const safe = medicine.filter(row => logState(row) !== 'MISMATCH')
    const names = [...new Set(safe.map(row => row.details.medicineName).filter(name => typeof name === 'string' && name.trim()))]
    const display = names.slice(0, 8).map(name => name.slice(0, 70)).join(', ')
    summary('journal', 'Thuốc và hóa chất ghi trong hồ sơ', {
      'Số nhật ký thuốc và hóa chất': medicine.length,
      'Thuốc hoặc hóa chất được ghi nhận': display
        ? `${display}${names.length > 8 ? ` (hiển thị 8/${names.length} tên)` : ''}`
        : medicine.length ? 'Chưa có tên thuốc hoặc hóa chất đủ điều kiện' : `Hồ sơ không có nhật ký thuốc hoặc hóa chất${window}`,
    }, medicine, logState, safe.filter(row => !row.details.medicineName).length)
  }
  if (catalog || operations.duration || whole) {
    const start = day(trace.batch.stockingDate)
    const end = day(trace.harvestDate)
    const check = state(trace.originIntegrity?.verificationStatus, trace.batchIntegrity?.verificationStatus,
      trace.harvestIntegrity?.verificationStatus)
    if (check !== 'MISMATCH' && query.includes(trace.harvestDate) && start !== null && end !== null && end >= start) {
      summary('origin', 'Thời gian nuôi', { 'Thời gian nuôi (từ thả giống đến thu hoạch)': `${end - start} ngày` }, [trace], () => check)
    }
    const harvestStatus = state(trace.harvestIntegrity?.verificationStatus, trace.harvestCurrentIntegrity?.verificationStatus)
    for (const item of new Set([...packaging, ...inspections])) {
      if (packageState(item) === 'MISMATCH') continue
      const packed = day(item.packagedDate)
      const inspected = day(item.inspectionDate)
      const fields = {}
      if (packaging.includes(item) && (catalog || /thu hoach/.test(words)) &&
        end !== null && packed !== null && packed >= end && harvestStatus !== 'MISMATCH') {
        fields['Thời gian từ thu hoạch đến đóng gói'] = `${packed - end} ngày`
      }
      if (inspections.includes(item) && (catalog || /kiem dinh|kiem nghiem|inspection/.test(words)) &&
        packed !== null && inspected !== null && inspected >= packed) {
        fields['Thời gian từ đóng gói đến kiểm định'] = `${inspected - packed} ngày`
      }
      summary('packaging-title', `Thời gian đóng gói và kiểm định · ${item.transportCode ?? 'hồ sơ'}`,
        fields, [item, ...(fields['Thời gian từ thu hoạch đến đóng gói'] ? [trace] : [])],
        row => row === trace ? harvestStatus : packageState(row))
    }
    for (const trip of receipts) {
      const timeline = trip.events.filter(event => eventCheck(event) === 'MATCH')
      const pickup = timeline.find(event => event.trackingStatus === 'PICKED_UP' || event.type === 'PICKED_UP')
      const receipt = timeline.findLast(event => event.receiptConfirmedAt)
      const first = Date.parse(pickup?.date), last = Date.parse(receipt?.receiptConfirmedAt)
      if (trip.receiptConfirmationIntegrity?.verificationStatus === 'MATCH' && tripCheck(trip) !== 'MISMATCH' && last >= first) {
        summary('journey', `Thời gian giao nhận · ${trip.code ?? 'chuyến vận chuyển'}`, {
          'Thời gian từ lấy hàng đến xác nhận nhận hàng': `${format.format((last - first) / 3_600_000)} giờ${trip.code ? ` (chuyến ${trip.code})` : ''}`,
        }, [trip, pickup, receipt], row => row === trip ? tripCheck(row) : eventCheck(row))
      }
    }
  }
}

module.exports = { addQuestionTotals, addQueryTotals, integrityKey, state, logState, packageState, numeric }
