const vietnamDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
})
const toVietnamDay = value => vietnamDay.format(new Date(value))
const conflict = message => Object.assign(new Error(message), { status: 409 })

function batchPeriod(batch) {
  if (batch.status === 'PREPARING' || (batch.status === 'CANCELLED' && batch.cancelled_before_stocking)) return null
  const start = toVietnamDay(batch.stocking_date)
  if (['GROWING', 'READY_FOR_HARVEST'].includes(batch.status)) return { start, end: null }
  const end = batch.status === 'CANCELLED' ? batch.cancelled_end_date
    : batch.actual_harvest_date && toVietnamDay(batch.actual_harvest_date)
  return end && end >= start ? { start, end } : null
}

// Call after taking the pond lock and, for existing batches, the batch row lock.
function overlaps(a, b) {
  return !!a && !!b && (!a.end || b.start <= a.end) && (!b.end || a.start <= b.end)
}

async function assertPondPeriod(tx, pondId, batchId, period, plan) {
  if (!period && !plan) return
  const { rows } = await tx.query(`SELECT status, stocking_date, actual_harvest_date,
    cancelled_end_date::text, cancelled_before_stocking FROM public.batches
    WHERE pond_id = $1 AND id IS DISTINCT FROM $2::uuid AND status <> 'PREPARING'
      AND cancelled_before_stocking IS DISTINCT FROM TRUE`, [pondId, batchId])
  const periods = rows.map(batchPeriod)
  if (periods.some(occupied => overlaps(plan, occupied))) {
    throw conflict('Kỳ nuôi dự kiến chồng lấn với vụ khác trong ao')
  }
  if (periods.some(occupied => overlaps(period, occupied))) {
    throw conflict('Thời gian nuôi thực tế chồng lấn với vụ khác trong ao')
  }
}

async function assertConfirmedLogPeriod(tx, batchId, period, message) {
  const { rows } = await tx.query(`SELECT 1 FROM public.farming_logs
    WHERE batch_id = $1 AND lifecycle_status = 'CONFIRMED' AND (
      $2::date IS NULL OR NOT daterange($2::date, $3::date, '[]')
        @> (log_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    ) LIMIT 1`, [batchId, period?.start ?? null, period?.end ?? null])
  if (rows.length) throw conflict(message)
}

module.exports = { toVietnamDay, batchPeriod, assertPondPeriod, assertConfirmedLogPeriod }
