const weightFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

function weight(value: number | string | null | undefined) {
  return value == null || value === '' ? NaN : Number(value)
}

export function traceWeight(value: number | string | null | undefined, fallback = 'Chưa ghi nhận') {
  const kg = weight(value)
  return Number.isFinite(kg) ? `${weightFormat.format(kg)} kg` : fallback
}

export function receiptDifference(sent: number | string | null | undefined, received: number | string | null | undefined) {
  return traceWeight(weight(received) - weight(sent), 'Chưa đủ số liệu')
}
