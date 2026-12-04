const topics = [
  [/\b(?:co so (?:nuoi )?nao|trang trai nao|ten co so nuoi)\b/, 'tên cơ sở nuôi', 'origin', ['Cơ sở']],
  [/\b(?:nuoi o dau|nuoi tai dau)\b/, 'nơi nuôi', 'origin', ['Cơ sở', 'Địa chỉ', 'Ao nuôi']],
  [/\bdia chi\b/, 'địa chỉ cơ sở nuôi', 'origin', ['Địa chỉ']],
  [/\b(?:ao nao|ao nuoi nao|ma ao)\b/, 'ao nuôi', 'origin', ['Ao nuôi', 'Mã ao']],
  [/\b(?:nguon giong|giong (?:lay )?tu dau)\b/, 'nguồn giống', 'origin', ['Nguồn giống']],
  [/\b(?:ngay tha giong|tha giong (?:ngay nao|khi nao))\b/, 'ngày thả giống', 'origin', ['Ngày thả giống']],
  [/\b(?:ngay thu hoach|thu hoach (?:vao )?(?:ngay nao|khi nao))\b/, 'ngày thu hoạch', 'lot-title', ['Ngày thu hoạch']],
  [/\b(?:khoi luong thu hoach|thu hoach (?:duoc )?bao nhieu|thu duoc bao nhieu (?:kg|tan))\b/, 'khối lượng thu hoạch', 'lot-title', ['Khối lượng thu hoạch']],
  [/\b(?:tong luong thuc an|tong.{0,40}thuc an)\b/, 'tổng lượng thức ăn', 'journal', ['Tổng lượng thức ăn ghi nhận']],
  [/\b(?:giao(?: hang)?(?: thanh cong)?(?: roi)? (?:chua|khong)|(?:tinh trang|trang thai) (?:giao hang|van chuyen|nhan hang)|nhan hang chua)\b/, 'trạng thái giao hoặc nhận hàng', 'journey', ['Trạng thái', 'Kết quả nhận hàng']],
  [/\b(?:don vi nao (?:da )?(?:xac nhan )?nhan|don vi nhan|giao (?:hang )?cho ai|ai (?:da )?nhan|ben nao nhan)\b/, 'đơn vị nhận hàng', 'journey', ['Đơn vị nhận']],
  [/\b(?:nhan(?: hang)? (?:luc|may gio|khi nao)|gio nhan hang|thoi diem nhan hang)\b/, 'thời điểm nhận hàng', 'journey', ['Thời điểm xác nhận nhận hàng']],
  [/\b(?:khoi luong (?:thuc )?nhan|nhan (?:duoc )?bao nhieu kg)\b/, 'khối lượng thực nhận', 'journey', ['Khối lượng nhận', 'Tổng khối lượng nhận ghi nhận']],
  [/\b(?:khoi luong gui|gui bao nhieu kg)\b/, 'khối lượng gửi', 'journey', ['Khối lượng gửi', 'Tổng khối lượng gửi ghi nhận']],
  [/\b(?:quy cach|dong goi the nao)\b/, 'quy cách đóng gói', 'packaging-title', ['Quy cách']],
  [/\b(?:ket qua kiem dinh|kiem dinh co dat)\b/, 'kết quả kiểm định ghi trong hồ sơ', 'packaging-title', ['Kết quả kiểm định ghi trong hồ sơ']],
  [/\b(?:so lan dinh chinh|dinh chinh bao nhieu lan)\b/, 'số lần đính chính', 'journal', ['Số lần đính chính ghi nhận']],
  [/\b(?:phien ban nao dang cong bo|phien ban (?:\d+ )?con (?:duoc )?cong bo)\b/, 'trạng thái công bố phiên bản', 'journal', ['Trạng thái phiên bản']],
]

function questionTopics(question) {
  const normalized = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
    .replace(/[^a-z0-9 ]+/g, ' ')
  return topics.filter(([pattern]) => pattern.test(normalized))
}

function missingTopics(required, selected) {
  return required.filter(([, , section, fields]) =>
    !selected.some(fact => fact.section === section && fields.includes(fact.field)))
    .map(([, label]) => label)
}

module.exports = { questionTopics, missingTopics }
