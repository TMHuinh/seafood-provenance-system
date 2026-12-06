const supabase = require('../../config/supabase')
const db = require('../../config/postgres')
const { productionScope, lockPondAction, scopeMissing } = require('../ponds/pond-access')
const { batchPeriod, assertPondPeriod, assertConfirmedLogPeriod, toVietnamDay } = require('./batch-period')
const { validateBatchDates } = require('./batches.validation')
const BATCH_FIELDS = 'id, pond_id, batch_code, species, seed_source, seed_quantity, stocking_date, expected_harvest_date, actual_harvest_date, cancelled_end_date, yield_quantity, status, note, created_at, updated_at, current_version'

async function create(pondId, batch, actorId) {
  return db.withTransaction(async tx => {
    const scope = await lockPondAction(tx, actorId, pondId, 'BATCH_CREATE')
    if (batch.actual_harvest_date != null || batch.yield_quantity != null ||
      !['PREPARING', 'GROWING'].includes(batch.status ?? 'PREPARING')) throw invalidCorrection()
    const occupied = await tx.query(`SELECT 1 FROM public.batches WHERE pond_id = $1
      AND status IN ('PREPARING','GROWING','READY_FOR_HARVEST') LIMIT 1`, [pondId])
    if (occupied.rows.length) throw occupancyConflict('Ao đang có vụ nuôi hoạt động. Vui lòng tải lại danh sách vụ nuôi')
    const candidate = { ...batch, status: batch.status ?? 'PREPARING' }
    const plan = validateBatchDates(candidate)
    await assertPondPeriod(tx, pondId, null, batchPeriod(candidate), plan)
    const { rows } = await tx.query(`INSERT INTO public.batches AS batch
      (pond_id, batch_code, species, seed_source, seed_quantity, stocking_date, expected_harvest_date, status, note)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING to_jsonb(batch) AS batch`, [pondId,
      batch.batch_code, batch.species, batch.seed_source, batch.seed_quantity, batch.stocking_date,
      batch.expected_harvest_date, batch.status ?? 'PREPARING', batch.note])
    const result = rows[0].batch
    await storeVersion(tx, result, `BATCH_CREATED:${result.id}`, 'BATCH_CREATED', scope.farm_id)
    return result
  })
}

async function findAllByPond(pondId) {
  const { data, error } = await supabase.from('batches').select(BATCH_FIELDS).eq('pond_id', pondId).order('stocking_date', { ascending: false })
  if (error) throw error
  return data ?? []
}

async function correctByPond(id, pondId, changes, expectedVersion, reason, actorId, cancelledEndDate) {
  return db.withTransaction(async tx => {
    await lockPondAction(tx, actorId, pondId, 'BATCH_EDIT')
    const { rows: [locked] } = await tx.query(
      'SELECT to_jsonb(b) AS batch FROM public.batches b WHERE id = $1 AND pond_id = $2 FOR UPDATE', [id, pondId])
    const batch = locked?.batch
    if (!batch) throw scopeMissing()
    if (expectedVersion !== batch.current_version) {
      throw Object.assign(new Error('Vụ nuôi đã có phiên bản mới'), { code: 'PT409' })
    }
    if (Object.hasOwn(changes, 'actual_harvest_date') || Object.hasOwn(changes, 'yield_quantity')) throw invalidCorrection()
    if (batch.status === 'PREPARING' &&
      (changes.status === 'READY_FOR_HARVEST' || (changes.status === 'GROWING' && !changes.stocking_date))) {
      throw occupancyConflict('Chọn Bắt đầu nuôi và xác nhận ngày thả giống thực tế trước')
    }
    if ((batch.status === 'CANCELLED' && changes.status && changes.status !== 'CANCELLED') ||
      (['GROWING', 'READY_FOR_HARVEST'].includes(batch.status) && changes.status === 'PREPARING')) {
      throw occupancyConflict('Không thể mở lại vụ đã hủy hoặc chuyển vụ đã thả giống về chuẩn bị')
    }
    const cancelling = changes.status === 'CANCELLED' && batch.status !== 'CANCELLED'
    if (cancelledEndDate && (!cancelling || batch.status === 'PREPARING')) {
      throw Object.assign(new Error('Chỉ nhập ngày ao trống khi hủy vụ đã thả giống'), { status: 400 })
    }
    if (cancelling && ['PREPARING', 'GROWING', 'READY_FOR_HARVEST'].includes(batch.status)) {
      const beforeStocking = batch.status === 'PREPARING'
      if (!beforeStocking && !cancelledEndDate) {
        throw Object.assign(new Error('Cần xác nhận ao đã trống và nhập ngày kết thúc khi hủy vụ đã thả giống'), { status: 400 })
      }
      const { rows: [state] } = await tx.query(`SELECT
        EXISTS (SELECT 1 FROM public.harvests WHERE batch_id=$1) AS has_harvest,
        $2::date BETWEEN (COALESCE($3::timestamptz, stocking_date) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
          AND (statement_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS valid_end
        FROM public.batches WHERE id=$1`, [id, cancelledEndDate ?? null, changes.stocking_date ?? null])
      if (state.has_harvest) throw occupancyConflict('Vụ đã có thu hoạch. Cần ghi nhận lần thu cuối để giải phóng ao')
      if (!beforeStocking && !state.valid_end) {
        throw Object.assign(new Error('Ngày ao trống phải từ ngày thả giống đến hôm nay'), { status: 400 })
      }
      changes = { ...changes, cancelled_before_stocking: beforeStocking, cancelled_end_date: cancelledEndDate ?? null }
    }
    const terminal = ['HARVESTED', 'COMPLETED']
    if (changes.status && changes.status !== batch.status) {
      if (!terminal.includes(batch.status) || !terminal.includes(changes.status)) {
        if (terminal.includes(batch.status) || terminal.includes(changes.status)) throw invalidCorrection()
      } else {
        const { rows } = await tx.query(`SELECT 1 FROM public.harvests harvest
          JOIN public.harvest_lots lot ON lot.harvest_id = harvest.id AND lot.batch_id = harvest.batch_id
          JOIN public.batches batch ON batch.id = harvest.batch_id
          WHERE harvest.batch_id = $1 AND harvest.is_final AND lot.quantity = harvest.quantity
            AND harvest.harvest_date = batch.actual_harvest_date LIMIT 1`, [id])
        if (!rows.length) throw invalidCorrection()
      }
    }
    const revised = { ...batch, ...changes }
    const plan = validateBatchDates(revised, undefined, batch)
    const { rows: [harvest] } = await tx.query(`SELECT
      MIN((harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::text AS first_day,
      MAX(harvest_date) FILTER (WHERE is_final) IS NOT NULL AS has_final,
      SUM(quantity) IS NOT DISTINCT FROM $2::numeric
        AND MAX(harvest_date) FILTER (WHERE is_final) IS NOT DISTINCT FROM $3::timestamptz AS totals_match
      FROM public.harvests WHERE batch_id = $1
      HAVING EXISTS (SELECT 1 FROM public.harvest_lots WHERE batch_id = $1)`,
    [id, batch.yield_quantity, batch.actual_harvest_date])
    if (harvest && (!harvest.totals_match || (harvest.first_day && toVietnamDay(revised.stocking_date) > harvest.first_day)
      || !(harvest.has_final ? terminal : ['GROWING', 'READY_FOR_HARVEST']).includes(revised.status))) {
      throw invalidCorrection()
    }
    const period = batchPeriod(revised)
    if (!period && revised.status !== 'PREPARING' &&
      !(revised.status === 'CANCELLED' && revised.cancelled_before_stocking)) {
      throw Object.assign(new Error('Mốc thời gian nuôi thực tế không hợp lệ'), { status: 400 })
    }
    await assertPondPeriod(tx, pondId, id, period, plan)
    const prior = batchPeriod(batch)
    if (prior?.start !== period?.start || prior?.end !== period?.end) {
      await assertConfirmedLogPeriod(tx, id, period, 'Mốc nuôi mới làm nhật ký đã xác nhận nằm ngoài kỳ nuôi')
    }
    const { rows } = await tx.query(`UPDATE public.batches AS batch SET species = revised.species,
      seed_source = revised.seed_source, seed_quantity = revised.seed_quantity, stocking_date = revised.stocking_date,
      expected_harvest_date = revised.expected_harvest_date, status = revised.status, note = revised.note,
      cancelled_end_date = revised.cancelled_end_date, cancelled_before_stocking = revised.cancelled_before_stocking,
      current_version = batch.current_version + 1, updated_at = statement_timestamp()
      FROM jsonb_populate_record(NULL::public.batches, (
        SELECT to_jsonb(existing) FROM public.batches existing WHERE id = $1
      ) || $2::jsonb) revised WHERE batch.id = $1 RETURNING to_jsonb(batch) AS batch`, [id, changes])
    const result = rows[0].batch
    await storeVersion(tx, result, `BATCH_CORRECTED:${id}:v${result.current_version}`,
      'BATCH_CORRECTED', null, reason.trim(), actorId)
    return result
  })
}

async function storeVersion(tx, batch, eventId, eventType, farmId, reason = null, actor = null) {
  await tx.query(`INSERT INTO public.batch_versions
    (batch_id, version_number, snapshot, correction_reason, corrected_by, blockchain_event_id)
    SELECT id, current_version, CASE WHEN status = 'CANCELLED' THEN to_jsonb(batch)
      ELSE to_jsonb(batch) - ARRAY['cancelled_end_date','cancelled_before_stocking'] END,
      $2, $3, $4 FROM public.batches batch WHERE id = $1
    ON CONFLICT (blockchain_event_id) DO NOTHING`, [batch.id, reason, actor, eventId])
  await tx.query(`INSERT INTO public.blockchain_outbox (event_id,batch_id,entity_type,entity_id,event_type,payload)
    SELECT blockchain_event_id,batch_id,'BATCH',batch_id,$2,jsonb_build_object(
      'format','batch_version_v1','snapshot',snapshot,'farm_id',$3::uuid,
      'correction_reason',correction_reason,'corrected_by',corrected_by)
    FROM public.batch_versions WHERE blockchain_event_id=$1
    ON CONFLICT (event_id) DO NOTHING`, [eventId, eventType, farmId])
}

function invalidCorrection() {
  return Object.assign(new Error('Thông tin thu hoạch được quản lý theo lần thu'), { code: '22023' })
}

function occupancyConflict(message) {
  return Object.assign(new Error(message), { status: 409 })
}

async function findVersions(batchId) {
  const { data, error } = await supabase.from('batch_versions').select('*')
    .eq('batch_id', batchId).order('version_number', { ascending: false })
  if (error) throw error
  return data ?? []
}

async function removeByPond(id, pondId, actorId) {
  return db.withTransaction(async tx => {
    await lockPondAction(tx, actorId, pondId, 'MANAGE')
    const { rows } = await tx.query('DELETE FROM public.batches WHERE id = $1 AND pond_id = $2 RETURNING id', [id, pondId])
    if (!rows.length) throw scopeMissing()
    return rows[0]
  })
}

const BATCH_STATUSES = ['PREPARING', 'GROWING', 'READY_FOR_HARVEST', 'HARVESTED', 'COMPLETED', 'CANCELLED']
async function findPage(profile, { search, status, organizationId, farmId, page, pageSize }) {
  const { rows } = await db.query(`${productionScope}, visible AS (
    SELECT batch.*, pond.id AS scope_pond_id, pond.pond_code, pond.pond_name, pond.status AS pond_status,
      pond.farm_id, farm.farm_name
    FROM public.batches batch JOIN pond_scope pond ON pond.id = batch.pond_id
    JOIN farm_scope farm ON farm.id = pond.farm_id
    WHERE 'READ' = ANY(pond.permissions)
      AND ($2::uuid IS NULL OR pond.organization_id = $2) AND ($3::uuid IS NULL OR pond.farm_id = $3)
      AND ($4 = '' OR position(lower($4) IN lower(batch.batch_code)) > 0)
  ), matched AS (
    SELECT * FROM visible WHERE $5 = '' OR status::text = $5
  ), page AS (
    SELECT * FROM matched ORDER BY created_at DESC, id LIMIT $6 OFFSET $7
  ) SELECT
    COALESCE((SELECT jsonb_agg((SELECT to_jsonb(fields) FROM (SELECT ${BATCH_FIELDS}) fields) ||
      jsonb_build_object('pond', jsonb_build_object('id', scope_pond_id, 'pond_code', pond_code, 'pond_name', pond_name,
      'status', pond_status, 'farm_id', farm_id, 'farm', jsonb_build_object('farm_name', farm_name)))
      ORDER BY created_at DESC, id) FROM page), '[]'::jsonb) AS items,
    (SELECT count(*)::int FROM matched) AS count,
    COALESCE((SELECT jsonb_object_agg(status, total) FROM (
      SELECT status, count(*)::int AS total FROM visible GROUP BY status
    ) totals), '{}'::jsonb) AS totals`, [profile.id, organizationId || null, farmId || null, search, status, pageSize, (page - 1) * pageSize])
  const { items, count, totals } = rows[0]
  const byStatus = Object.fromEntries(BATCH_STATUSES.map(key => [key, totals[key] ?? 0]))
  return { items, count, summary: { total: Object.values(byStatus).reduce((sum, total) => sum + total, 0), byStatus } }
}

async function findPondsByIds(pondIds) {
  if (pondIds.length === 0) {
    return []
  }

  const { data, error } = await supabase
    .from('ponds')
    .select('id, pond_code, pond_name, status, farm_id, farm:farms(farm_name, organization_id)')
    .in('id', pondIds)

  if (error) {
    throw error
  }

  return data ?? []
}

async function findById(id) {
  const { data, error } = await supabase
    .from('batches')
    .select('*, pond:ponds(*, farm:farms(*, organization:organizations(*)))')
    .eq('id', id)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    throw error
  }

  return data
}

async function countFarmingLogs(batchId) {
  const { count, error } = await supabase
    .from('farming_logs')
    .select('id', { count: 'exact', head: true })
    .eq('batch_id', batchId)

  if (error) {
    throw error
  }

  return count ?? 0
}

async function findHarvests(batchId) {
  const { data, error } = await supabase
    .from('harvests')
    .select('id, harvest_date, quantity, average_weight, quality_grade, note, created_at')
    .eq('batch_id', batchId)
    .order('harvest_date', { ascending: true })

  return error ? [] : data
}

async function findTransports(batchId) {
  const { data, error } = await supabase
    .from('transport_logs')
    .select('id, transport_code, transport_date, from_location, to_location, temperature, status')
    .eq('batch_id', batchId)
    .order('transport_date', { ascending: true })
    .limit(20)

  return error ? [] : data
}

async function findDistributions(batchId) {
  const { data, error } = await supabase
    .from('distribution_logs')
    .select('id, distribution_date, quantity, location, status')
    .eq('batch_id', batchId)
    .order('distribution_date', { ascending: true })
    .limit(20)

  return error ? [] : data
}

module.exports = {
  create,
  countFarmingLogs,
  findById,
  findDistributions,
  findHarvests,
  findPondsByIds,
  findPage,
  BATCH_STATUSES,
  findAllByPond,
  removeByPond,
  findTransports,
  correctByPond,
  findVersions,
}
