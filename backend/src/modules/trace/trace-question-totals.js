const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 })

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
  function summary(section, label, records, fields, eligible = records) {
    if (!records.length) return
    const excluded = records.length - eligible.length
    const mismatches = excluded ? records.filter(row => row.verificationStatus === 'MISMATCH') : []
    if (excluded) fields['Phạm vi đối soát'] = [
      `Đã loại ${excluded} mục có dữ liệu không khớp Blockchain khỏi số liệu tổng hợp`,
      mismatches,
    ]
    add(section, label, fields, mismatches)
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
    const eligible = records.filter(row => row.verificationStatus !== 'MISMATCH')
    summary('journal', label, records, fields(eligible), eligible)
  }

  const sent = trace.transports.filter(row => ['IN_TRANSIT', 'DELIVERED', 'REJECTED'].includes(row.status))
  const received = sent.filter(row => row.receiptConfirmed)
  summary('journey', 'Tổng hợp vận chuyển', trace.transports, {
    'Số chuyến đã xuất hàng': [sent.length, sent],
    'Tổng khối lượng gửi ghi nhận': [sum(sent, row => row.quantity, 'kg'), sent, row => numeric(row.quantity)],
    'Số chuyến xác nhận nhận hàng': [received.length, received],
    'Tổng khối lượng nhận ghi nhận': [sum(received, row => row.receivedQuantity, 'kg'), received, row => numeric(row.receivedQuantity)],
  })
  const packaging = trace.packaging.filter(row => row.verificationStatus !== 'MISMATCH')
  summary('packaging-title', 'Tổng hợp đóng gói', trace.packaging, {
    'Số hồ sơ đóng gói': [packaging.length, packaging],
    'Tổng khối lượng đóng gói ghi nhận': [sum(packaging, row => row.quantity, 'kg'), packaging, row => numeric(row.quantity)],
  }, packaging)
}

module.exports = { addQuestionTotals }
