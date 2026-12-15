const { sections, overviewSections } = require('./trace-question-sections')

const DAY = 86_400_000
const vietnamDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
})

function normalize(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
}

const journalTypes = {
  FEEDING: 'Cho ăn', MEDICINE: 'Thuốc và hóa chất', CARE: 'Chăm sóc', WATER_QUALITY: 'Chất lượng nước',
  ENVIRONMENT: 'Môi trường', MORTALITY: 'Hao hụt', OTHER: 'Hoạt động khác',
}
const journalCategories = Object.values(journalTypes).map(label => [
  new RegExp('\\bnhat ky (?:ve |loai )?' + normalize(label).replace(' va hoa chat', '(?: va hoa chat)?') + '\\b'),
  'Số nhật ký ' + label.toLowerCase(),
])

const formatPeriod = value => value.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1')

const operationPhrases = [
  'thuc an', 'nhiet do', 'khoi luong', 'van chuyen', 'thu hoach', 'kiem dinh',
  'dinh chinh', 'phien ban', 'trung binh', 'cao nhat', 'thap nhat', 'phan tram',
].map(phrase => phrase.split(' '))

function normalizeQuestion(value) {
  return normalize(value).replace(/\b[a-z]+\b/g, (word, offset, words) => {
    const before = /\b([a-z]+)\s+$/.exec(words.slice(0, offset))?.[1]
    const after = /^\s+([a-z]+)\b/.exec(words.slice(offset + word.length))?.[1]
    for (const [left, right] of operationPhrases) {
      if (before === left && near(right, word)) return right
      if (after === right && near(left, word)) return left
    }
    return word
  })
}

function day(value) {
  if (value == null || !Number.isFinite(Date.parse(value))) return null
  // Date-only values and timestamps both use the calendar shown on the QR page.
  const parts = Object.fromEntries(vietnamDay.formatToParts(new Date(value)).map(({ type, value }) => [type, value]))
  return calendarDay(Number(parts.year), Number(parts.month), Number(parts.day))
}

const datePattern = /\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{1,2}\.\d{1,2}\.\d{2,4})\b/g
function calendarDay(year, month, date) {
  if (year < 1000 || month < 1 || month > 12 || date < 1 || date > 31) return null
  const time = Date.UTC(year, month - 1, date)
  return new Date(time).getUTCDate() === date ? time / DAY : null
}

function questionQuery(question, trace) {
  const words = normalizeQuestion(question)
  const range = /\b(?:den|toi|qua|between|through)\b|\s[-–]\s/.test(words)
  const defaultYear = trace.harvestDate ? Number(String(trace.harvestDate).slice(0, 4)) : NaN
  // ponytail: filter explicit calendar dates. Add per-clause relative date parsing when needed.
  const dateWords = words.replace(/\bngay\s+(\d{1,2})\s+thang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?/g,
    (_, date, month, year) => year ? `${date}/${month}/${year}` : `${date}/${month}`)
  const dates = [...dateWords.matchAll(datePattern)].map(([value], index, list) => {
    if (value.includes('-')) return calendarDay(...value.split('-').map(Number))
    const explicitYear = list[index === 0 ? 1 : 0]?.[0].match(/(?:[/.](\d{4})$|^(\d{4})-)/)
    const [date, month, year = Number(explicitYear?.[1] ?? explicitYear?.[2] ?? defaultYear)] = value.split(/[/.]/).map(Number)
    return calendarDay(year < 100 ? 2000 + year : year, month, date)
  })
  const month = /\bthang\s+(\d{1,2})(?:\s*(?:\/|nam)\s*(\d{4}))?\b/.exec(words)
  const year = /\bnam\s+(\d{4})\b/.exec(words)
  const periods = dates.length ? dates.map(date => [date, date])
    : month ? [[calendarDay(Number(month[2] ?? defaultYear), Number(month[1]), 1),
      Date.UTC(Number(month[2] ?? defaultYear), Number(month[1]), 1) / DAY - 1]]
      : year ? [[calendarDay(Number(year[1]), 1, 1), calendarDay(Number(year[1]), 12, 31)]] : []
  const before = /\b(?:truoc ngay|truoc do|before)\b/.test(words)
  const after = /\b(?:sau ngay|ke tu|since|after)\b/.test(words)
  const openEnded = periods.length === 1 && (before || after || /\btu ngay\b/.test(words))
  const bounds = range && periods.length === 2 ? [[periods[0][0], periods[1][1]]]
    : openEnded ? [before ? [-Infinity, periods[0][0] - 1]
      : [periods[0][1] + Number(/\b(?:sau ngay|after)\b/.test(words)), Infinity]] : periods
  const invalid = periods.some(([first, last]) => !Number.isFinite(first) || !Number.isFinite(last)) ||
    bounds.some(([first, last]) => first > last)
  const showDate = value => new Date(value * DAY).toISOString().slice(0, 10)
  const period = invalid ? '' : bounds.map(([first, last]) =>
    first === last ? showDate(first) : first === -Infinity ? `đến ${showDate(last)}`
      : last === Infinity ? `từ ${showDate(first)}` : `${showDate(first)} đến ${showDate(last)}`).join(', ')
  const overview = overviewSections(words)
  const whole = overview.length === Object.keys(sections).length
  const integrity = /\b(?:blockchain|doi soat|toan ven|xac thuc|khong khop|chuoi khop|mismatch|pending|unavailable|match|integrity|verification)\b/.test(words) ||
    (/\b(?:sai lech|lech du lieu)\b/.test(words) && !/\b(?:khoi luong|can nang)\b/.test(words))
  const recording = integrity && /\b(?:ghi blockchain|ghi len|da ghi|chua ghi|giao dich ghi|recording|success|failed)\b/.test(words)
  const operations = {
    count: /\b(?:dem|so luong|so (?:chuyen|moc|nhat ky|ban ghi|ho so|lan|pham vi|phien ban)|count|how many)\b/.test(words) ||
      (/\b(?:bao nhieu|may)\b/.test(words) && /\b(?:chuyen|moc|chuoi|nhat ky|ban ghi|ho so|lan|pham vi|phien ban)\b/.test(words)),
    sum: /\b(?:tong|cong lai|tong cong|tong hop|total|sum)\b/.test(words),
    average: /\b(?:trung binh|binh quan|average|mean)\b/.test(words),
    min: /\b(?:thap nhat|nho nhat|it nhat|toi thieu|min|minimum|lowest)\b/.test(words),
    max: /\b(?:cao nhat|lon nhat|nhieu nhat|toi da|max|maximum|highest)\b/.test(words),
    range: /\b(?:dao dong|bien do|range|khoang (?:gia tri|nhiet do|ph|do man))\b/.test(words),
    difference: /\b(?:chenh|difference|lech nhau|so sanh|tang giam)\b/.test(words),
    ratio: /\b(?:ty le|ti le|phan tram|percent|ratio)\b|%/.test(words),
    duration: /\b(?:bao nhieu ngay|may ngay|mat (?:may|bao nhieu) (?:gio|phut)|bao lau|thoi gian (?:nuoi|giao nhan|van chuyen|tu)|how long|duration)\b/.test(words),
  }
  return {
    words, period, invalid, overview, whole, integrity, recording, operations,
    journalCounts: operations.count && !integrity ? journalCategories.filter(([pattern]) => pattern.test(words)).map(([, field]) => field) : [],
    timeline: Boolean(period) && /\b(?:su kien|dien ra|xay ra|timeline|events?)\b/.test(words) &&
      !Object.values(operations).some(Boolean),
    includes(value) {
      if (invalid) return false
      if (!bounds.length) return true
      const date = day(value)
      return date !== null && bounds.some(([first, last]) => first <= date && date <= last)
    },
  }
}

const concepts = [
  'thuc an|cho an|cho tom an|feed|feeding',
  'thuoc|hoa chat|lieu|medicine|chemicals',
  'nhiet do|nong|lanh|temperature',
  'van chuyen|giao hang|nhan hang|hanh trinh|chuyen|tracking|shipment|transport',
  'co so|trang trai|dia chi|nguon goc|farm|origin',
  'ao nuoi|pond',
  'tha giong|con giong|stocking|seed',
  'dong goi|quy cach|package|packaging',
  'kiem dinh|kiem nghiem|inspection',
  'hao hut|con chet|ty le chet|mortality',
  'dinh chinh|chinh sua|phien ban|chinh ly|version|revision',
  'blockchain|doi soat|xac thuc|toan ven|khong khop|sai lech|integrity',
  'tong|trung binh|khoang|thap nhat|cao nhat|count|average|minimum|maximum',
].map(words => new RegExp(`\\b(?:${words})\\b`))
const stop = new Set('anh bao ban biet cho cua cac chung dai dang day duoc giay hoi hay khong khi lam lieu lo lot mot minh nao nhieu nay qua trong tren the thi toi tung vui voi xem nhung ve that gi bao nhieu'.split(' '))
const tokens = words => [...new Set(words.match(/[a-z0-9]{2,}/g) ?? [])].filter(word => !stop.has(word))

function near(a, b) {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false
  if (a.length === b.length) {
    const changed = Array.from(a).flatMap((letter, i) => letter === b[i] ? [] : [i])
    const [i, j] = changed
    return changed.length === 1 || (changed.length === 2 && j === i + 1 && a[i] === b[j] && a[j] === b[i])
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  let i = 0
  while (short[i] === long[i] && i < short.length) i++
  return short.slice(i) === long.slice(i + 1)
}

function rankEvidence(records, query, bytes, preferred = new Set()) {
  const terms = tokens(query.words)
  const requested = concepts.filter(pattern => pattern.test(query.words))
  const needsCalculations = query.whole || Object.values(query.operations).some(Boolean)
  const ranked = records.map(record => {
    const label = normalize(record.label)
    const searchable = normalize(record.facts.join(' '))
    const allWords = tokens(`${label} ${searchable}`)
    const words = new Set(allWords)
    const labelWords = new Set(tokens(label))
    const score = requested.filter(pattern => pattern.test(`${label} ${searchable}`)).length * 5 +
      terms.reduce((sum, word) => sum + (labelWords.has(word) ? 5 : words.has(word) ? 3
        : allWords.some(value => near(word, value)) ? 1 : 0), 0) +
      (record.calculated && needsCalculations ? 6 : 0)
    return { record, score: score + (preferred.has(record.id) ? 100 : 0) }
  }).sort((a, b) => b.score - a.score)
  // Keep both source details and calculated evidence accessible under a shared budget.
  const sections = new Set()
  const lead = ranked.filter(({ record }) => {
    const group = `${record.section}:${Boolean(record.calculated)}`
    if (sections.has(group)) return false
    sections.add(group)
    return true
  })
  const selected = new Set()
  for (const { record } of [...ranked.filter(({ record }) => preferred.has(record.id)), ...lead, ...ranked]) {
    if (selected.has(record)) continue
    const size = Buffer.byteLength(JSON.stringify(record)) + 1
    if (size > bytes) continue
    selected.add(record)
    bytes -= size
  }
  return [...selected]
}

module.exports = { day, formatPeriod, journalTypes, normalize, normalizeQuestion, questionQuery, rankEvidence }
