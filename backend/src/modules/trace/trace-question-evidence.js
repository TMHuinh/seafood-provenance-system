const { addQuestionTotals, integrityKey, state, logState, packageState } = require('./trace-question-totals')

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
const publicationFacts = new Set(['Phiên bản', 'Trạng thái phiên bản',
  'Phạm vi lịch sử', 'Số lần đính chính ghi nhận', 'Thời điểm xác nhận', 'Thời điểm xác nhận đính chính', 'Ghi Blockchain'])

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
    const checks = [source.integrity, ...(meta.checks ?? [])].filter(Boolean)
    const verification = meta.verification ?? state(...checks.map(item => item.verificationStatus))
    const mismatch = verification === 'MISMATCH' && !meta.summary
    if (mismatch) fields = Object.fromEntries(Object.entries(fields).filter(([key]) =>
      publicationFacts.has(key) || key.startsWith('Đối soát') || key === 'Kết quả đối soát'))
    if (checks.length && verification !== 'MATCH' && !mismatch && !meta.summary && section !== 'verification') {
      fields = { ...fields, 'Tình trạng dữ liệu': 'Dữ liệu ghi nhận chưa được xác thực.' }
    }
    const entries = Object.entries(fields)
      .filter(([, value]) => Number.isFinite(value) || (typeof value === 'string' && value.trim()))
      .map(([key, value]) => [key, String(value).trim().slice(0, 250)])
    const facts = entries.map(([key, value]) => `${key}: ${value}`)
    if (!facts.length) return
    const group = meta.version ? 'history' : meta.summary ? `totals.${section}` : section
    if (!sections.has(group)) sections.set(group, [])
    const id = `E${nextId++}`
    const scopes = checks.map(item => ({ scope: item.scope.kind, fields: item.scope.fields, status: item.verificationStatus }))
    fingerprints.set(id, JSON.stringify([evidenceVersions.get(source), section, label, fields, integrityKey(source), scopes]))
    metadata.set(id, { ...meta, entries, source })
    sections.get(group).push({ id, section, label, facts, ...(scopes.length && { integrity: scopes }),
      ...(meta.summaryIntegrity && { integrity: meta.summaryIntegrity }) })
  }

  add('origin', 'Nguồn gốc nuôi', {
    'Cơ sở': trace.farm.name, 'Địa chỉ': trace.farm.address, 'Ao nuôi': trace.pond.name,
    'Mã ao': trace.pond.code,
    ...(trace.batchIntegrity?.verificationStatus !== 'MISMATCH' && {
      'Mã vụ': trace.batch.code, 'Nguồn giống': trace.batch.seedSource, 'Ngày thả giống': date(trace.batch.stockingDate),
    }),
    'Đối soát nguồn gốc': proofLabels[trace.originIntegrity?.verificationStatus],
    'Đối soát vụ nuôi': proofLabels[trace.batchIntegrity?.verificationStatus],
  }, trace, { checks: [trace.originIntegrity, trace.batchIntegrity], verification: trace.originIntegrity?.verificationStatus })
  add('lot-title', 'Lô thu hoạch', {
    'Mã lô': trace.lotCode, 'Loài': { SHRIMP: 'Tôm', CRAB: 'Cua' }[trace.species] ?? trace.species,
    'Khối lượng thu hoạch': kg(trace.quantity), 'Ngày thu hoạch': date(trace.harvestDate),
    'Đối soát dữ liệu thu hoạch hiện tại': proofLabels[trace.harvestCurrentIntegrity?.verificationStatus],
  }, trace, { checks: [trace.harvestIntegrity, trace.harvestCurrentIntegrity] })
  add('verification', 'Đối soát hồ sơ thu hoạch', {
    'Kết quả đối soát': proofLabels[trace.proof.status],
    'Đối soát dữ liệu thu hoạch hiện tại': proofLabels[trace.harvestCurrentIntegrity?.verificationStatus],
  }, trace.proof, { checks: [trace.harvestIntegrity, trace.harvestCurrentIntegrity], verification: trace.proof.status })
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
      'Đối soát dòng nhật ký hiện tại': log.currentIntegrity?.verificationStatus !== log.verificationStatus
        ? proofLabels[log.currentIntegrity?.verificationStatus] : null,
    }, log, { journal: log, checks: [log.currentIntegrity], verification: logState(log) })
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
        'Tóm tắt thay đổi': version.changeVerificationStatus === 'MISMATCH' ? null : version.summary,
        'Đối soát thay đổi': version.changes.length && version.changeVerificationStatus !== 'MATCH'
          ? proofLabels[version.changeVerificationStatus] : null,
        ...Object.fromEntries(Object.entries(version.measurements).map(([key, value]) => [logFields[key], value])),
        ...Object.fromEntries((version.changeVerificationStatus === 'MISMATCH' ? [] : version.changes).map(change => [
          `Trước và sau · ${logFields[change.field]}`, `${numeric(change.before)} → ${numeric(change.after)}`,
        ])),
      }, version, { journal: log, version: version.number, journalLabel: journal,
        verification: version.integrity?.verificationStatus ?? version.verificationStatus })
    }
  }
  for (const trip of trace.transports) {
    const label = trip.code ? `Chuyến ${trip.code}` : 'Vận chuyển'
    const terminal = ['DELIVERED', 'REJECTED'].includes(trip.status)
    const confirmationMatches = trip.receiptConfirmationIntegrity?.verificationStatus === 'MATCH'
    const receiptMatches = trip.receiptIntegrity?.verificationStatus === 'MATCH'
    add('journey', label, {
      'Ngày vận chuyển': date(trip.date), 'Trạng thái': terminal && !confirmationMatches ? null : transportLabels[trip.status],
      'Khối lượng gửi': kg(trip.quantity), 'Đơn vị nhận': trip.recipientName,
      'Kết quả nhận hàng': receiptMatches ? receiptLabels[trip.receiptOutcome] : null,
      'Khối lượng nhận': receiptMatches ? kg(trip.receivedQuantity) : null,
      'Đối soát chuỗi vận chuyển': proofLabels[trip.chainIntegrity?.verificationStatus],
      'Đối soát dữ liệu chuyến hiện tại': proofLabels[trip.currentIntegrity?.verificationStatus],
      'Đối soát thực nhận': terminal ? proofLabels[trip.receiptConfirmationIntegrity?.verificationStatus ?? 'UNAVAILABLE'] : null,
    }, trip, { trip, tripLabel: label, checks: [trip.currentIntegrity, trip.chainIntegrity, trip.receiptConfirmationIntegrity],
      verification: trip.currentIntegrity?.verificationStatus })
    for (const event of [...trip.events].reverse()) {
      if (event.receiptConfirmedAt && confirmationMatches && event.integrity?.verificationStatus === 'MATCH') {
        const confirmedAt = localTime.format(new Date(event.receiptConfirmedAt))
        add('journey', `${label} · Xác nhận nhận hàng`, {
          'Thời điểm xác nhận nhận hàng': confirmedAt,
        }, event, { trip, tripLabel: label, checks: [trip.receiptConfirmationIntegrity] })
      }
      if (Number.isFinite(event.temperature)) {
        const when = event.date && Number.isFinite(Date.parse(event.date)) ? localTime.format(new Date(event.date)) : null
        add('journey', when ? `${label} · ${when}` : label, {
          'Nhiệt độ ghi nhận khi vận chuyển (°C)': event.temperature,
          'Đối soát mốc vận chuyển': proofLabels[event.integrity?.verificationStatus],
        }, event, { trip, tripLabel: label, when })
      }
    }
  }

  addQuestionTotals(trace, (section, label, fields, summaryIntegrity) => {
    const summaryKeys = trace.summaryKeys?.[label]
    add(section, label, Object.fromEntries(Object.entries(fields)
      .filter(([field]) => summaryKeys?.[field]).map(([field, [value]]) => [field, value])),
    {}, { summary: true, summaryKeys, summaryIntegrity })
  })
  for (const item of trace.packaging) {
    add('packaging-title', item.transportCode ? `Đóng gói · ${item.transportCode}` : 'Đóng gói', {
      'Nhà phân phối': item.distributorName, 'Ngày đóng gói': date(item.packagedDate),
      'Khối lượng đóng gói': kg(item.quantity), 'Quy cách': item.specification,
      'Ngày kiểm định': date(item.inspectionDate), 'Đơn vị kiểm định': item.inspectionUnit,
      'Kết quả kiểm định ghi trong hồ sơ': item.inspectionResult,
      'Đối soát đóng gói': proofLabels[item.verificationStatus],
      'Đối soát với phiếu thực nhận': proofLabels[item.receiptIntegrity?.verificationStatus],
    }, item, { verification: packageState(item), checks: [item.receiptIntegrity] })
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
