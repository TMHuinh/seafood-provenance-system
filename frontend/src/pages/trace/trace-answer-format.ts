import type { VerificationStatus } from '../../types/trace'

const traceCode = /\b(?:LO|LOT|VC)-[a-z0-9_][a-z0-9_-]{19,}\b/gi
const answerLabels = new Map([
  ['Loài', 'Loài thủy sản'],
  ['Khối lượng nhận', 'Khối lượng thực nhận'],
  ['Kết quả nhận hàng', 'Kết quả tiếp nhận'],
])

export function answerTextParts(text: string, codeField = false) {
  if (codeField && /^[\w-]+$/.test(text)) return [{ text, code: true }]
  return text.split(new RegExp(`(${traceCode.source})`, traceCode.flags))
    .map((text, index) => ({ text, code: index % 2 === 1 }))
    .filter(part => part.text)
}

export function answerBlocks(text: string) {
  return text.split(/\n[ \t]*\n/).filter(Boolean).map(block => {
    const [title = '', ...lines] = block.split('\n')
    const rows = lines.flatMap(line => {
      const delimiter = line.indexOf(': ', 2)
      if (!line.startsWith('• ') || delimiter <= 2) return []
      const label = line.slice(2, delimiter)
      const value = line.slice(delimiter + 2)
      const status = title === 'Xác thực Blockchain' || label.startsWith('Đối soát ') ? answerStatuses.get(value) : undefined
      return [{ label: answerLabels.get(label) ?? label, value, status }]
    })
    return rows.length && rows.length === lines.length ? { kind: 'fields' as const, title, rows } : { kind: 'paragraph' as const, text: block }
  })
}

const answerStatuses = new Map<string, VerificationStatus>([
  ['Khớp bằng chứng Blockchain trong phạm vi đã đối soát.', 'MATCH'],
  ['Dữ liệu trong phạm vi đã đối soát không khớp Blockchain.', 'MISMATCH'],
  ['Chưa ghi Blockchain', 'PENDING'],
  ['Đang đối soát Blockchain', 'VERIFYING'],
  ['Tạm thời chưa thể đối soát', 'UNAVAILABLE'],
  ['Chưa có bằng chứng Blockchain cho phiên bản này.', 'UNAVAILABLE'],
])
