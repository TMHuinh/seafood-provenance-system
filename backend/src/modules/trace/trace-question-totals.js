const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 })

function integrityKey(row) {
  return ['integrity', 'currentIntegrity', 'receiptIntegrity', 'receiptConfirmationIntegrity', 'chainIntegrity']
    .flatMap(key => row[key] ? [[key, row[key].verificationStatus, row[key].scope, row[key].reason]] : [])
    .concat([row.verificationStatus ?? null, row.changeVerificationStatus ?? null])
}

const state = (...checks) => ['MISMATCH', 'UNAVAILABLE', 'PENDING'].find(status => checks.includes(status))
  ?? (checks.includes('MATCH') ? 'MATCH' : 'UNAVAILABLE')
const logState = row => state(row.verificationStatus, row.currentIntegrity?.verificationStatus)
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
  const minimum = format.format(Math.min(...values))
  const maximum = format.format(Math.max(...values))
  return `${minimum === maximum ? minimum : `${minimum}–${maximum}`}${unit} (${values.length} lần đo)`
}

function addQuestionTotals(trace, add) {
  function summary(section, label, records, fields, classification, { omitted = 0 } = {}) {
    if (!records.length) return
    const excluded = records.filter(row => classification(row) === 'MISMATCH').length
    const unchecked = records.filter(row => !['MATCH', 'MISMATCH'].includes(classification(row))).length
    const notes = [
      excluded && `Đã loại ${excluded} mục có dữ liệu không khớp Blockchain khỏi số liệu tổng hợp`,
      unchecked && `${unchecked} mục mới là dữ liệu ghi nhận, chưa xác thực`,
      omitted && `Có ${omitted} chuyến thiếu bằng chứng thực nhận đủ điều kiện`,
    ].filter(Boolean)
    if (excluded || omitted) notes.push('Tổng chỉ dựa trên các nguồn đủ điều kiện và có thể chưa đầy đủ')
    if (notes.length) fields['Phạm vi đối soát'] = [notes.join('. '), records]
    const statuses = [...new Set(records.map(classification))]
    add(section, label, fields, { scope: 'SUMMARY_INPUTS', statuses, excluded, unchecked, omitted })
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

module.exports = { addQuestionTotals, integrityKey, state, logState, packageState }
