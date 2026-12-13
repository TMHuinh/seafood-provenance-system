const { normalizeQuestion } = require('./trace-question-query')

const topics = [
  [/\b(?:co so (?:nuoi )?nao|trang trai nao|ten co so nuoi)\b/, 'tên cơ sở nuôi', 'origin', ['Cơ sở']],
  [/\b(?:nuoi o dau|nuoi tai dau)\b/, 'nơi nuôi', 'origin', ['Cơ sở', 'Địa chỉ', 'Ao nuôi']],
  [/\bdia chi\b/, 'địa chỉ cơ sở nuôi', 'origin', ['Địa chỉ']],
  [/\b(?:ao nao|ao nuoi nao|ma ao)\b/, 'ao nuôi', 'origin', ['Ao nuôi', 'Mã ao']],
  [/\b(?:nguon giong|giong (?:lay )?tu dau)\b/, 'nguồn giống', 'origin', ['Nguồn giống']],
  [/\b(?:ngay tha giong|tha giong (?:ngay nao|khi nao))\b/, 'ngày thả giống', 'origin', ['Ngày thả giống']],
  [/\b(?:ngay thu hoach|thu hoach (?:vao )?(?:ngay nao|khi nao))\b/, 'ngày thu hoạch', 'lot-title', ['Ngày thu hoạch']],
  [/\b(?:khoi luong thu hoach|thu hoach (?:duoc )?bao nhieu|thu duoc bao nhieu (?:kg|tan))\b/, 'khối lượng thu hoạch', 'lot-title', ['Khối lượng thu hoạch']],
  [/\b(?:tong luong thuc an|tong.{0,40}thuc an)\b/, 'tổng lượng thức ăn', 'journal', [/^Tổng lượng thức ăn/]],
  [/\b(?:giao(?: hang)?(?: thanh cong)?(?: roi)? (?:chua|khong)|(?:tinh trang|trang thai) (?:giao hang|van chuyen|nhan hang)|nhan hang chua)\b/, 'trạng thái giao hoặc nhận hàng', 'journey', ['Trạng thái', 'Kết quả nhận hàng']],
  [/\b(?:don vi nao (?:da )?(?:xac nhan )?nhan|don vi nhan|giao (?:hang )?cho ai|ai (?:da )?nhan|ben nao nhan)\b/, 'đơn vị nhận hàng', 'journey', ['Đơn vị nhận']],
  [/\b(?:nhan(?: hang)? (?:luc|may gio|khi nao)|gio nhan hang|thoi diem nhan hang)\b/, 'thời điểm nhận hàng', 'journey', ['Thời điểm xác nhận nhận hàng']],
  [/\b(?:khoi luong (?:thuc )?nhan|nhan (?:duoc )?bao nhieu kg)\b/, 'khối lượng thực nhận', 'journey', [/^(?:Tổng )?[Kk]hối lượng nhận/]],
  [/\b(?:khoi luong gui|gui bao nhieu kg)\b/, 'khối lượng gửi', 'journey', [/^(?:Tổng )?[Kk]hối lượng gửi/]],
  [/\b(?:quy cach|dong goi the nao)\b/, 'quy cách đóng gói', 'packaging-title', ['Quy cách']],
  [/\b(?:ket qua kiem dinh|kiem dinh co dat)\b/, 'kết quả kiểm định ghi trong hồ sơ', 'packaging-title', ['Kết quả kiểm định ghi trong hồ sơ']],
  [/\b(?:so lan dinh chinh|dinh chinh bao nhieu lan)\b/, 'số lần đính chính', 'journal', ['Số lần đính chính ghi nhận']],
  [/\b(?:phien ban nao dang cong bo|phien ban (?:\d+ )?con (?:duoc )?cong bo)\b/, 'trạng thái công bố phiên bản', 'journal', ['Trạng thái phiên bản']],
  [/\b(?:ma lo|lot code)\b/, 'mã lô', 'lot-title', ['Mã lô']],
  [/\b(?:loai thuy san|loai san pham|loai tom|loai cua|loai nao|species)\b/, 'loài thủy sản', 'lot-title', ['Loài']],
  [/\b(?:ma vu|vu nuoi nao)\b/, 'mã vụ nuôi', 'origin', ['Mã vụ']],
  [/\b(?:nha phan phoi nao|ai phan phoi|ten nha phan phoi)\b/, 'nhà phân phối', 'packaging-title', ['Nhà phân phối']],
  [/\b(?:ngay dong goi|dong goi (?:khi nao|ngay nao))\b/, 'ngày đóng gói', 'packaging-title', ['Ngày đóng gói']],
  [/\b(?:ngay kiem dinh|kiem dinh (?:khi nao|ngay nao))\b/, 'ngày kiểm định', 'packaging-title', ['Ngày kiểm định']],
  [/\b(?:don vi kiem dinh|ai kiem dinh)\b/, 'đơn vị kiểm định', 'packaging-title', ['Đơn vị kiểm định']],
  [/\b(?:cong ty|chuyen) nao.{0,24}(?:da nhan|van chuyen)\b/, 'đơn vị nhận hàng', 'journey', ['Đơn vị nhận']],
]

function questionTopics(question) {
  const words = normalizeQuestion(question).replace(/[^a-z0-9 ]+/g, ' ')
  return topics.filter(([pattern]) => pattern.test(words))
}

function queryTopics({ words, period, whole, integrity, recording, operations }) {
  const needed = []
  const requireFact = (label, section, ...fields) => needed.push([null, label, section, fields, !whole])
  if (period && operations.sum && /thuc an|cho an|feed/.test(words)) {
    requireFact('tổng lượng thức ăn trong phạm vi ngày', 'journal', /^Tổng lượng thức ăn trong khoảng/)
  }
  if (operations.duration && /\bnuoi\b|tha giong|stocking/.test(words)) {
    requireFact('thời gian từ thả giống đến thu hoạch', 'origin', /^Thời gian nuôi/)
  }
  if (operations.duration && /lay hang|nhan hang|giao hang|transport/.test(words) && !/\bnuoi\b/.test(words)) {
    requireFact('thời gian giao nhận', 'journey', /^Thời gian từ lấy hàng/)
  }
  if (operations.duration && /thu hoach/.test(words) && /dong goi/.test(words)) {
    requireFact('thời gian từ thu hoạch đến đóng gói', 'packaging-title', 'Thời gian từ thu hoạch đến đóng gói')
  }
  if (operations.duration && /dong goi/.test(words) && /kiem dinh|kiem nghiem/.test(words)) {
    requireFact('thời gian từ đóng gói đến kiểm định', 'packaging-title', 'Thời gian từ đóng gói đến kiểm định')
  }
  if ((operations.difference || operations.ratio) && /khoi luong|\bgui\b|\bkg\b|thuc nhan|weight/.test(words)) {
    if (operations.difference) requireFact('chênh lệch khối lượng', 'journey', /^Chênh lệch khối lượng/)
    if (operations.ratio) requireFact('tỷ lệ chênh lệch khối lượng', 'journey', /^Tỷ lệ chênh lệch/)
  }
  const indicators = [
    [/nhiet do|temperature|nong nhat|lanh nhat/, 'nhiệt độ'],
    [/thuc an|cho an|feed/, 'lượng thức ăn'], [/\bph\b/, 'pH'],
    [/do man|salinity/, 'độ mặn'], [/oxy|oxygen/, 'oxy hòa tan'],
    [/so con chet|mortality/, 'số con chết'],
  ]
  for (const [pattern, field] of indicators) {
    if (!pattern.test(words)) continue
    for (const [operation, label] of Object.entries({ average: 'Trung bình', min: 'Thấp nhất', max: 'Cao nhất', range: 'Khoảng' })) {
      if (operations[operation]) requireFact(`${label.toLowerCase()} ${field}`, null, new RegExp(`^${label} (?:· )?${field}`))
    }
  }
  if (recording && operations.count) {
    if (/\bmoc\b/.test(words)) requireFact('trạng thái ghi Blockchain của các mốc', 'journey', 'Số mốc theo trạng thái ghi Blockchain')
    if (/\bnhat ky\b/.test(words)) requireFact('trạng thái ghi Blockchain của nhật ký', 'journal', 'Số nhật ký theo trạng thái ghi Blockchain')
  }
  if (integrity && operations.count && (!recording || /doi soat|xac thuc|mismatch|\bmatch\b/.test(words))) {
    if (/\bmoc\b/.test(words)) requireFact('kết quả đối soát từng mốc vận chuyển', 'journey', 'Số mốc vận chuyển theo kết quả đối soát')
    if (/\bchuoi\b/.test(words)) requireFact('kết quả đối soát toàn chuỗi vận chuyển', 'journey', 'Số chuỗi vận chuyển theo kết quả đối soát')
    if (/\bnhat ky\b/.test(words)) requireFact('kết quả đối soát nhật ký', 'journal',
      /phien ban cu|lich su|snapshot/.test(words) ? 'Số snapshot nhật ký lịch sử theo kết quả đối soát' : 'Số nhật ký hiện hành theo kết quả đối soát')
    if (!/\b(?:moc|chuoi|nhat ky)\b/.test(words) && /xac thuc|doi soat|pending|unavailable|mismatch|match/.test(words)) {
      requireFact('số phạm vi theo kết quả đối soát', null, /^Số phạm vi đối soát/)
    }
  }
  if (integrity && /sai lech|khong khop|mismatch/.test(words) && /o dau|tai dau|vi tri|muc nao|moc nao|where/.test(words)) {
    if (/moc nao|moc van chuyen/.test(words)) {
      requireFact('vị trí sai lệch từng mốc vận chuyển', 'journey', 'Vị trí sai lệch từng mốc vận chuyển')
    } else {
      requireFact('vị trí sai lệch trong hồ sơ', 'verification', 'Vị trí sai lệch trong hồ sơ')
    }
  }
  if (whole) {
    requireFact('nguồn gốc nuôi', 'origin', 'Cơ sở', 'Ao nuôi', 'Ngày thả giống', 'Thời gian nuôi (từ thả giống đến thu hoạch)')
    requireFact('thu hoạch', 'lot-title', 'Ngày thu hoạch', 'Khối lượng thu hoạch')
    requireFact('nhật ký nuôi', 'journal', /^Số nhật ký công khai/)
    requireFact('vận chuyển', 'journey', /^Số chuyến công khai/, 'Trạng thái', 'Các mốc theo trình tự trong hồ sơ')
    requireFact('thực nhận', 'journey', /^Số chuyến xác nhận nhận hàng/, 'Kết quả nhận hàng', 'Khối lượng nhận')
    requireFact('đóng gói hoặc kiểm định', 'packaging-title', /^Số hồ sơ đóng gói/, 'Ngày đóng gói', 'Kết quả kiểm định ghi trong hồ sơ')
    requireFact('đối soát Blockchain', 'verification', 'Số phạm vi đối soát trong hồ sơ')
  }
  return needed
}

function matchesTopic([, , section, fields], fact) {
  return (!section || fact.section === section) &&
    fields.some(field => typeof field === 'string' ? field === fact.field : field.test(fact.field))
}

module.exports = { questionTopics, queryTopics, matchesTopic }
