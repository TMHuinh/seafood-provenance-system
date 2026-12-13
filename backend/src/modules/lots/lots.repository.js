const { dateBounds, fail } = require('./lots.validation')
const { productionScope } = require('../ponds/pond-access')

const MAX_ROWS = 20000
const scopedBatchesFor = scope => `${scope}, scoped_batch AS (
  SELECT batch.id, batch.batch_code, batch.species, batch.pond_id,
    jsonb_build_object('id', batch.id, 'batch_code', batch.batch_code, 'species', batch.species,
      'pond_id', pond.id, 'pond', jsonb_build_object('id', pond.id, 'pond_name', pond.pond_name,
      'pond_code', pond.pond_code, 'farm_id', farm.id, 'farm', jsonb_build_object('id', farm.id,
      'farm_name', farm.farm_name, 'organization_id', farm.organization_id))) AS detail
  FROM public.batches batch JOIN pond_scope pond ON pond.id = batch.pond_id
  JOIN farm_scope farm ON farm.id = pond.farm_id
  WHERE 'READ' = ANY(pond.permissions)
    AND ($2::uuid IS NULL OR farm.organization_id = $2)
    AND ($3::uuid IS NULL OR farm.id = $3) AND ($4::uuid IS NULL OR pond.id = $4)
)`

function createLotsRepository(db, scope = productionScope) {
  const scopedBatches = scopedBatchesFor(scope)
  async function readLots(profile, options = {}, id = null) {
    const bounds = dateBounds(options)
    const size = id ? 1 : options.pageSize
    const offset = id ? 0 : (options.page - 1) * size
    const { rows } = await db.query(`${scopedBatches}, matching AS (
      SELECT lot.*, batch.detail, harvest.harvest_date
      FROM public.harvest_lots lot JOIN scoped_batch batch ON batch.id = lot.batch_id
      JOIN public.harvests harvest ON harvest.id = lot.harvest_id
      WHERE ($5::timestamptz IS NULL OR harvest.harvest_date >= $5)
        AND ($6::timestamptz IS NULL OR harvest.harvest_date < $6)
        AND ($7::text IS NULL OR lot.provenance #>> '{batch,species}' = $7)
        AND ($8::text IS NULL OR lot.status::text = $8) AND ($9::uuid IS NULL OR lot.id = $9)
        AND ($10::text IS NULL OR EXISTS (SELECT 1 FROM unnest(ARRAY[lot.lot_code,
          lot.provenance #>> '{batch,batch_code}', lot.provenance #>> '{farm,name}',
          lot.provenance #>> '{pond,name}', lot.provenance #>> '{pond,code}',
          lot.provenance #>> '{batch,seed_source}']) AS field WHERE position(lower($10) IN lower(field)) > 0))
    ), page AS (
      SELECT * FROM matching ORDER BY created_at DESC, id LIMIT $11 OFFSET $12
    ) SELECT (SELECT count(*)::int FROM matching) AS count,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', lot.id, 'lot_code', lot.lot_code,
        'batch_id', lot.batch_id, 'quantity', lot.quantity, 'status', lot.status, 'created_at', lot.created_at,
        'provenance', lot.provenance, 'blockchain_event_id', lot.blockchain_event_id, 'batch', lot.detail,
        'harvest', jsonb_build_object('harvest_date', lot.harvest_date), 'qr', qr.detail)
        ORDER BY lot.created_at DESC, lot.id)
        FROM page lot LEFT JOIN LATERAL (
          SELECT jsonb_build_object('trace_code', code.trace_code, 'status', code.status) AS detail
          FROM public.lot_trace_codes code WHERE code.lot_id = lot.id
          ORDER BY code.status, code.created_at DESC, code.trace_code DESC LIMIT 1
        ) qr ON true), '[]'::jsonb) AS items`, [profile.id, options.organizationId ?? null, options.farmId ?? null,
      options.pondId ?? null, bounds.from, bounds.until, options.species ?? null, options.status ?? null,
      id, options.search || null, size, offset])
    return rows[0]
  }

  return {
    page: readLots,
    async find(profile, id) { return (await readLots(profile, {}, id)).items[0] ?? null },
    async harvests(profile, options) {
      const bounds = dateBounds(options)
      const { rows } = await db.query(`${scopedBatches}
        SELECT harvest.id, harvest.quantity, harvest.harvest_date, harvest.created_at, batch.detail AS batch,
          COALESCE(lots.items, '[]'::jsonb) AS lots
        FROM public.harvests harvest JOIN scoped_batch batch ON batch.id = harvest.batch_id
        LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id', lot.id, 'provenance', lot.provenance)
          ORDER BY lot.id) AS items FROM public.harvest_lots lot WHERE lot.harvest_id = harvest.id) lots ON true
        WHERE ($5::timestamptz IS NULL OR harvest.harvest_date >= $5)
          AND ($6::timestamptz IS NULL OR harvest.harvest_date < $6)
        ORDER BY harvest.id LIMIT $7`, [profile.id, options.organizationId, options.farmId, options.pondId,
        bounds.from, bounds.until, MAX_ROWS + 1])
      if (rows.length > MAX_ROWS) fail('Phạm vi dữ liệu quá lớn. Vui lòng thu hẹp bộ lọc để thống kê', 422)
      return rows
    },
    async options(profile, organizationId) {
      const { rows } = await db.query(`${scope}, visible AS (
        SELECT pond.id, pond.farm_id, pond.pond_name, pond.pond_code FROM pond_scope pond
        WHERE 'READ' = ANY(pond.permissions) AND ($2::uuid IS NULL OR pond.organization_id = $2)
      ) SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'farm_name', farm_name) ORDER BY id)
          FROM (SELECT farm.id, farm.farm_name FROM farm_scope farm
            WHERE ($2::uuid IS NULL OR farm.organization_id = $2) AND (farm.can_manage OR EXISTS (
              SELECT 1 FROM visible WHERE farm_id = farm.id)) LIMIT $3) farms), '[]'::jsonb) AS farms,
        COALESCE((SELECT jsonb_agg(to_jsonb(ponds) ORDER BY id)
          FROM (SELECT * FROM visible LIMIT $3) ponds), '[]'::jsonb) AS ponds`, [profile.id, organizationId, MAX_ROWS + 1])
      if (rows[0].farms.length > MAX_ROWS || rows[0].ponds.length > MAX_ROWS) {
        fail('Phạm vi dữ liệu quá lớn. Vui lòng thu hẹp bộ lọc để thống kê', 422)
      }
      return rows[0]
    },
    async history(batchId) {
      const { rows } = await db.query(`SELECT version_number, correction_reason, created_at
        FROM public.batch_versions WHERE batch_id = $1 ORDER BY version_number LIMIT 2001`, [batchId])
      if (rows.length > 2000) fail('Phạm vi dữ liệu quá lớn. Vui lòng thu hẹp bộ lọc để thống kê', 422)
      return rows
    },
  }
}

module.exports = { createLotsRepository }
