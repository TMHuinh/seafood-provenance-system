import { shiftDay } from '../../utils/vietnam-date.ts'

export function summarizeYield(rows: { month: string; quantity: number }[]) {
  const total = rows.reduce((sum, row) => sum + row.quantity, 0)
  const latest = rows.at(-1)
  const previous = rows.at(-2)
  const change = latest && previous && previous.quantity > 0
    && shiftDay(latest.month + '-01', -1).slice(0, 7) === previous.month
    ? (latest.quantity - previous.quantity) / previous.quantity
    : null
  return { total, average: rows.length ? total / rows.length : 0, change }
}
