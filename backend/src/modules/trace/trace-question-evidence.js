const { addQuestionTotals } = require('./trace-question-totals')

const localDate = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
})
const quantityFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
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
  MATCH: 'Khớp bằng chứng Blockchain của phiên bản được đối soát.',
  MISMATCH: 'Dữ liệu của phiên bản được kiểm tra không khớp Blockchain.',
  PENDING: 'Đang chờ đối soát', UNAVAILABLE: 'Tạm thời chưa thể đối soát',
  MISSING: 'Chưa có bằng chứng Blockchain cho phiên bản này.',
}
const transportLabels = {
  PLANNING: 'Đang chờ vận chuyển', IN_TRANSIT: 'Đang vận chuyển', DELIVERED: 'Đã xác nhận nhận hàng',
  CANCELLED: 'Đã hủy', REJECTED: 'Đã từ chối nhận',
}
const receiptLabels = { FULL: 'Nhận đủ', PARTIAL: 'Nhận một phần', REJECTED: 'Từ chối nhận' }
const localTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
})

function date(value) {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? localDate.format(parsed) : null
}

function kg(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return null
  return `${quantityFormat.format(Number(value))} kg`
}

function normalize(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
}

function asksRevisionHistory(question) {
  const words = normalize(question.normalize('NFKC')).replace(/[^a-z0-9]+/g, ' ')
  return /\b(?:dinh chinh|hieu chinh|chinh ly|chinh sua|sua (?:nhat ky|ho so)|(?:bi|da tung) sua|thay the|ghi de|lich su (?:phien ban|cap nhat)|bao nhieu phien ban|phien ban nao dang cong bo|phien ban (?:goc|cu|truoc|dau tien|\d+)|ban (?:goc|cu|truoc|dau tien)|nguyen ven tu dau|cap nhat (?:lan nao|bao gio|chua|khi nao))\b/.test(words) ||
    /\b(?:edit(?:ed|s|ing)?|correct(?:ed|ions?|ing)|amend(?:ed|ments?)?|revis(?:ed|ions?)|version (?:history|\d+)|which version is (?:current|published)|previous version|original (?:record|version)|rewrit(?:ten|e)|modif(?:ied|ications?)|alter(?:ed|ation)|tamper(?:ed|ing)?|update history)\b/.test(words)
}

function asksPrivateCorrectionReason(question) {
  const words = normalize(question)
  return /\b(?:ly do|vi sao|tai sao|reason|why)\b/.test(words) && !/\b(?:cong khai|tom tat|public|summary)\b/.test(words)
}

function questionEvidence(trace, question, evidenceVersions, { history = false } = {}) {
  const sections = new Map()
  const fingerprints = new Map()
  const metadata = new Map()
  const requested = history
    ? [...normalize(question).matchAll(/\b(?:phien ban|version)\s+(\d+)\b/g)].map(match => Number(match[1])) : []
  const found = new Set()
  let nextId = 1
  function add(section, label, fields, source = trace, meta = {}) {
    const entries = Object.entries(fields)
      .filter(([, value]) => Number.isFinite(value) || (typeof value === 'string' && value.trim()))
      .map(([key, value]) => [key, String(value).trim().slice(0, 250)])
    const facts = entries.map(([key, value]) => `${key}: ${value}`)
    if (!facts.length) return
    const group = meta.version ? 'history' : meta.summary ? `totals.${section}` : section
    if (!sections.has(group)) sections.set(group, [])
    const id = `E${nextId++}`
    fingerprints.set(id, JSON.stringify([evidenceVersions.get(source), section, label, fields]))
    metadata.set(id, { ...meta, entries, source })
    sections.get(group).push({ id, section, label, facts })
  }

  add('origin', 'Nguồn gốc nuôi', {
    'Cơ sở': trace.farm.name, 'Địa chỉ': trace.farm.address, 'Ao nuôi': trace.pond.name,
    'Mã ao': trace.pond.code, 'Mã vụ': trace.batch.code, 'Nguồn giống': trace.batch.seedSource,
    'Ngày thả giống': date(trace.batch.stockingDate),
  })
  add('lot-title', 'Lô thu hoạch', {
    'Mã lô': trace.lotCode, 'Loài': { SHRIMP: 'Tôm', CRAB: 'Cua' }[trace.species] ?? trace.species,
    'Khối lượng thu hoạch': kg(trace.quantity), 'Ngày thu hoạch': date(trace.harvestDate),
  })
  add('verification', 'Đối soát hồ sơ thu hoạch', {
    'Kết quả đối soát': proofLabels[trace.proof.status], 'Ngày kiểm tra': date(trace.proof.checkedAt),
  }, trace.proof)
  const journalLabels = new Map()
  for (const log of [...trace.logs].reverse()) {
    const label = logLabels[log.type] ?? 'Nhật ký nuôi'
    const day = date(log.date)
    const base = day ? `${label} · ${day}` : label
    const ordinal = (journalLabels.get(base) ?? 0) + 1
    journalLabels.set(base, ordinal)
    const journal = ordinal === 1 ? base : `${base} · Nhật ký ${ordinal}`
    add('journal', journal, {
      ...Object.fromEntries(Object.entries(logFields).map(([key, field]) => [field, log.details[key]])),
      'Đối soát nhật ký hiện hành': proofLabels[log.verificationStatus],
    }, log, { journal: log, mismatch: log.verificationStatus === 'MISMATCH' })
    for (const version of history ? log.history?.versions ?? [] : []) {
      if (requested.length && !requested.includes(version.number)) continue
      found.add(version.number)
      const numeric = value => value === null ? 'Chưa ghi nhận' : String(value)
      add('journal', `${journal} · Phiên bản ${version.number}`, {
        'Phiên bản': version.number,
        'Trạng thái phiên bản': version.status === 'ACTIVE' ? 'Đang công bố' : 'Đã được thay thế qua đính chính',
        'Ngày nhật ký của phiên bản': date(version.logDate),
        [version.number === 1 ? 'Thời điểm xác nhận' : 'Thời điểm xác nhận đính chính']:
          version.confirmedAt ? localTime.format(new Date(version.confirmedAt)) : null,
        'Đối soát phiên bản': version.blockchainStatus === 'FAILED' ? null : proofLabels[version.verificationStatus],
        'Ghi Blockchain': version.blockchainStatus === 'FAILED' ? 'Giao dịch ghi thất bại' : null,
        'Phạm vi lịch sử': log.history.complete ? null : 'Hồ sơ công khai chỉ có một phần lịch sử',
        'Số lần đính chính ghi nhận': version.status === 'ACTIVE' && log.history.complete
          ? version.number - 1 : null,
        'Tóm tắt thay đổi': version.summary,
        ...Object.fromEntries(Object.entries(version.measurements).map(([key, value]) => [logFields[key], value])),
        ...Object.fromEntries(version.changes.map(change => [
          `Trước và sau · ${logFields[change.field]}`, `${numeric(change.before)} → ${numeric(change.after)}`,
        ])),
      }, version, { journal: log, version: version.number, journalLabel: journal, mismatch: version.verificationStatus === 'MISMATCH' })
    }
  }
  for (const trip of trace.transports) {
    const label = trip.code ? `Chuyến ${trip.code}` : 'Vận chuyển'
    add('journey', label, {
      'Ngày vận chuyển': date(trip.date), 'Trạng thái': trip.status === 'DELIVERED' && !trip.receiptConfirmed
        ? 'Đã ghi nhận giao hàng, chưa có bằng chứng bên nhận xác nhận' : transportLabels[trip.status],
      'Khối lượng gửi': kg(trip.quantity), 'Đơn vị nhận': trip.recipientName,
      'Kết quả nhận hàng': receiptLabels[trip.receiptOutcome], 'Khối lượng nhận': kg(trip.receivedQuantity),
    }, trip, { trip, tripLabel: label })
    for (const event of [...trip.events].reverse()) {
      if (event.receiptConfirmedAt) {
        const confirmedAt = localTime.format(new Date(event.receiptConfirmedAt))
        add('journey', `${label} · Xác nhận nhận hàng`, {
          'Thời điểm xác nhận nhận hàng': confirmedAt,
        }, event, { trip, tripLabel: label })
      }
      if (Number.isFinite(event.temperature)) {
        const when = event.date && Number.isFinite(Date.parse(event.date)) ? localTime.format(new Date(event.date)) : null
        add('journey', when ? `${label} · ${when}` : label, {
          'Nhiệt độ ghi nhận khi vận chuyển (°C)': event.temperature,
        }, event, { trip, tripLabel: label, when })
      }
    }
  }

  addQuestionTotals(trace, (section, label, fields) => {
    const summaryKeys = trace.summaryKeys?.[label]
    add(section, label, Object.fromEntries(Object.entries(fields)
      .filter(([field]) => summaryKeys?.[field]).map(([field, [value]]) => [field, value])),
    {}, { summary: true, summaryKeys })
  })
  for (const item of trace.packaging) {
    add('packaging-title', item.transportCode ? `Đóng gói · ${item.transportCode}` : 'Đóng gói', {
      'Nhà phân phối': item.distributorName, 'Ngày đóng gói': date(item.packagedDate),
      'Khối lượng đóng gói': kg(item.quantity), 'Quy cách': item.specification,
      'Ngày kiểm định': date(item.inspectionDate), 'Đơn vị kiểm định': item.inspectionUnit,
      'Kết quả kiểm định ghi trong hồ sơ': item.inspectionResult,
      'Đối soát đóng gói': proofLabels[item.verificationStatus],
    }, item, { mismatch: item.verificationStatus === 'MISMATCH' })
  }

  // Reserve space per section so a long journal cannot crowd out other evidence.
  const terms = [...new Set(normalize(question).match(/[a-z0-9]{3,}/g) ?? [])]
  const orderedGroups = [...sections].sort(([a], [b]) => Number(b === 'history') - Number(a === 'history'))
  const evidence = orderedGroups.flatMap(([group, records]) => {
    let remaining = group === 'history' ? 4_800 : 1_600
    return records.map(record => {
      const searchable = normalize([record.label, ...record.facts].join(' '))
      return { record, score: terms.filter(term => searchable.includes(term)).length }
    }).sort((a, b) => b.score - a.score).flatMap(({ record }) => {
      const bytes = Buffer.byteLength(JSON.stringify(record)) + 1
      if (bytes > remaining) return []
      remaining -= bytes
      return [record]
    })
  })
  return {
    evidence, fingerprints, metadata, requestedVersions: [...new Set(requested)],
    missingVersions: [...new Set(requested.filter(number => !found.has(number)))],
  }
}

module.exports = { asksPrivateCorrectionReason, asksRevisionHistory, questionEvidence }
