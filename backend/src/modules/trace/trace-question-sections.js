const sections = {
  origin: ['Vùng nuôi', 'vung nuoi|nguon goc(?: nuoi)?|origin'],
  journal: ['Chăm sóc & nhật ký', 'cham soc(?: (?:va )?nhat ky(?: nuoi)?)?|nhat ky(?: (?:vu )?nuoi)?|farming logs?'],
  'lot-title': ['Thu hoạch', '(?:lo )?thu hoach|giao nhan|harvest'],
  journey: ['Vận chuyển', 'van chuyen|hanh trinh(?! san pham)(?: van chuyen)?|transport|shipment'],
  'packaging-title': ['Đóng gói & kiểm định', 'dong goi(?: (?:va )?kiem dinh)?|kiem dinh|packaging|inspection'],
}

const overview = /\b(?:tom tat|tong hop|tong quan|toan bo|tat ca|day du|chi tiet|tong the|overview|summari[sz]e|summary|all)\b/
const detail = /\b(?:co (?:nhung |cac )?(?:thong tin )?gi|gom (?:nhung |cac )?gi|what (?:is included|details))$/
const sectionPatterns = Object.entries(sections).map(([id, [, pattern]]) => [id, new RegExp(`^(?:${pattern})(?= |$)`)])
const overviewVerification = /^(?:neu|cho biet|liet ke|kem|va)?\s*(?:(?:cac )?(?:tinh hinh|ket qua|trang thai) )?(?:doi soat|xac thuc)(?: blockchain)?[.!?]?$/
const filler = /^(?:(?:vui long|xin|toi (?:muon|can)|ban co the|cho (?:toi|minh|em|xem|biet)|hay|giup (?:toi|minh)|xem|liet ke|mo ta|trinh bay|thong tin|du lieu|noi dung|cong khai|ve|cua|muc|phan|cac|ho so|tom tat|tong hop|tong quan|toan bo|tat ca|day du|chi tiet|tong the|overview|summari[sz]e|summary|all)\b\s*)+/

function overviewSections(words) {
  const text = words.split(':')[0].replace(/&/g, ' va ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const summary = overview.test(text)
  const broad = summary || detail.test(text) || /\b(?:thong tin|du lieu|noi dung|muc|phan)\b/.test(text)
  let target = text.replace(/\s+(?:duoc )?khong$/, '').replace(detail, '').trim()
  const matched = []
  while (target) {
    target = target.replace(filler, '')
    const match = sectionPatterns.find(([, pattern]) => pattern.test(target))
    if (!match) break
    matched.push(match[0])
    target = target.replace(match[1], '').trim()
    if (!/^va\b|^and\b/.test(target)) break
    target = target.replace(/^(?:va|and)\s+/, '')
  }
  if (matched.length) {
    const qualifier = /^(?:cua|thuoc|cho|trong|tu|den|vao|ngay \d|thang \d|nam \d|theo|chuyen|ma qr|nay)\b/
    const attribute = /\b(?:bao nhieu|may gio|khi nao|ngay nao|khoi luong|ngay thu hoach|ma lo|trang thai|ket qua)\b/
    return !target || (broad && qualifier.test(target) && !attribute.test(target)) ? [...new Set(matched)] : []
  }
  if (!summary) return []
  const dossier = /^(?:(?:tren )?(?:ma )?qr|lo(?: hang)?|san pham|tung muc|hanh trinh san pham|trang (?:truy xuat|qr)|truy xuat(?: nguon goc)?)(?: (?:nay|dang mo|cua.*))?$/
  const subject = target.split(/\s+(?:va|and)\s+/)
  const stageRange = /^tu (.+?) (?:den|toi|qua) (.+)$/.exec(target)
  if (stageRange) {
    const stages = Object.keys(sections)
    const stage = value => /^(?:tha giong|nuoi)$/.test(value) ? 'origin'
      : sectionPatterns.find(([, pattern]) => pattern.test(value) && !value.replace(pattern, '').trim())?.[0]
    const first = stages.indexOf(stage(stageRange[1])), last = stages.indexOf(stage(stageRange[2]))
    if (first >= 0 && last >= first) return stages.slice(first, last + 1)
  }
  const allStages = subject[0] === 'nuoi' &&
    subject.slice(1).every(value => sectionPatterns.some(([, pattern]) => value.replace(pattern, '') === ''))
  return !target || dossier.test(target) || allStages ? Object.keys(sections) : []
}

const receiptFields = new Set(['Khối lượng gửi', 'Khối lượng nhận', 'Đơn vị nhận', 'Đơn vị nhận dự kiến',
  'Kết quả nhận hàng', 'Chênh lệch (thực nhận trừ gửi)', 'Đối soát thực nhận', 'Đối soát xác nhận nhận hàng'])

const overviewSummaries = new Set(['Số lượng nhật ký công khai', 'Tổng hợp cho ăn', 'Tổng hợp hao hụt',
  'Tổng hợp chỉ số nước và môi trường', 'Nhật ký đã đính chính', 'Số lượng chuyến và mốc công khai',
  'Số lượng hồ sơ đóng gói', 'Tổng hợp đóng gói'])
const contextFields = new Set(['Tình trạng dữ liệu', 'Phạm vi đối soát', 'Phạm vi lịch sử'])

function sectionFacts(dataset, query, lotWide) {
  const requested = new Set(query.overview)
  return dataset.records.flatMap(({ id, section, label }) => {
    const { entries, summary, source, trip } = dataset.metadata.get(id)
    if (lotWide && (['journey', 'packaging-title'].includes(section) || (section === 'verification' && summary))) return []
    if (summary && !overviewSummaries.has(label) && !(query.whole && label === 'Tổng hợp đối soát Blockchain')) return []
    return entries.flatMap(([field], fact) => {
      if (contextFields.has(field)) return []
      if (query.whole && query.integrity && !summary &&
          (field.startsWith('Đối soát') || field === 'Kết quả đối soát' || field === 'Ghi Blockchain')) return []
      const group = section === 'verification' && !summary ? 'lot-title'
        : section === 'journey' && trip && source === trip && receiptFields.has(field) && requested.has('lot-title') ? 'lot-title'
        : section
      return requested.has(group) || (query.whole && group === 'verification') ? [{ id, fact, group }] : []
    })
  })
}

module.exports = { sections, overviewSections, overviewVerification, receiptFields, sectionFacts, contextFields }
