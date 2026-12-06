const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function vietnamDateTime(value: string | number | Date | null | undefined = new Date()) {
  if (value == null || value === '') return ''
  const input = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)
    ? value + '+07:00' : value
  const date = input instanceof Date ? input : new Date(input)
  if (!Number.isFinite(date.getTime())) return ''
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${parts.year!.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

export function vietnamDay(value: string | number | Date | null | undefined = new Date()) {
  return vietnamDateTime(value).slice(0, 10)
}

export function formatVietnamDate(value: string | number | Date | null | undefined, time = false) {
  if (value == null || value === '') return '—'
  const local = vietnamDateTime(value)
  if (!local) return '—'
  const [day, clock] = local.split('T')
  return day!.split('-').reverse().join('/') + (time ? ` ${clock}` : '')
}

export function shiftDay(day: string, days: number) {
  if (!day) return ''
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
