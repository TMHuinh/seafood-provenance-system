const { randomUUID } = require('node:crypto')
const { productionScope, lockPondAction, scopeMissing } = require('../ponds/pond-access')
const { assertConfirmedLogPeriod } = require('../batches/batch-period')

const invalid = () => Object.assign(new Error('Dữ liệu thu hoạch không hợp lệ'), { code: '22023' })
const conflict = () => Object.assign(new Error('Dữ liệu thu hoạch đã thay đổi'), { code: 'PT409' })

function validateHarvest(batch, input) {
  if (batch.status === 'PREPARING') throw Object.assign(new Error('Bắt đầu nuôi trước khi ghi thu hoạch'), { status: 409 })
  if (!['GROWING', 'READY_FOR_HARVEST'].includes(batch.status)) throw conflict()
  const quantity = Number(input.quantity)
  if (!input.date || input.date < batch.stocking_day || input.date > batch.current_day ||
    !Number.isFinite(quantity) || quantity <= 0 || quantity > 999999999999.99 ||
    !/^\d+(?:\.\d{1,2}0*)?$/.test(String(input.quantity)) || typeof input.final !== 'boolean' ||
    (input.note?.length ?? 0) > 5000) throw invalid()
}

async function one(tx, sql, values) { return (await tx.query(sql, values)).rows[0] }

async function lockBatch(tx, scope, action) {
  const access = await lockPondAction(tx, scope.actor, scope.pondId, action, scope.farmId)
  const batch = await one(tx, `SELECT batch.id, batch.status,
    (batch.stocking_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS stocking_day,
    (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS current_day
    FROM public.batches batch WHERE batch.id = $1 AND batch.pond_id = $2 FOR UPDATE`, [scope.batchId, scope.pondId])
  if (!batch) throw scopeMissing()
  return { batch, access }
}

async function audit(tx, actor, entity, id, action, before, after) {
  await tx.query(`INSERT INTO public.audit_logs (user_id, entity_type, entity_id, action, old_data, new_data, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())`, [actor, entity, id, action, before, after])
}

async function lockRequest(tx, id) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [id])
}

function matches(row, input) {
  return row.date === input.date && Number(row.quantity) === Number(input.quantity) &&
    row.is_final === input.final && row.note === input.note
}

async function commitHarvest(tx, scope, batch, creator, requestId, input) {
  const replay = await one(tx, `SELECT lot.batch_id, harvest.created_by, harvest.quantity, harvest.is_final, harvest.note,
      (harvest.harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS date,
      to_jsonb(harvest) AS harvest, to_jsonb(lot) AS lot
    FROM public.harvest_lots lot JOIN public.harvests harvest ON harvest.id = lot.harvest_id
    WHERE lot.request_id = $1`, [requestId])
  if (replay) {
    if (replay.batch_id !== batch.id || replay.created_by !== creator || !matches(replay, input)) throw conflict()
    const state = await one(tx, 'SELECT to_jsonb(batch) AS state FROM public.batches batch WHERE id=$1', [batch.id])
    return { batch: state.state, harvest: replay.harvest, lot: replay.lot, replayed: true }
  }
  validateHarvest(batch, input)
  if (await one(tx, `SELECT 1 FROM public.harvests WHERE batch_id=$1
    AND (is_final OR ($3 AND (harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date > $2::date))
    LIMIT 1`, [batch.id, input.date, input.final])) throw invalid()
  if (input.final) {
    await assertConfirmedLogPeriod(tx, batch.id, { start: batch.stocking_day, end: input.date },
      'Ngày thu cuối phải từ ngày nhật ký đã xác nhận gần nhất trở đi')
  }

  const { harvest } = await one(tx, `INSERT INTO public.harvests AS harvest (batch_id,harvest_date,quantity,created_by,note,is_final)
    SELECT id, GREATEST(stocking_date, $2::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'), $3, $4, $5, $6
    FROM public.batches WHERE id=$1 RETURNING to_jsonb(harvest) AS harvest`, [batch.id, input.date, input.quantity, creator, input.note, input.final])
  const lotId = randomUUID(), lotCode = 'LO-' + lotId.toUpperCase(), eventId = 'HARVEST_RECORDED:' + harvest.id
  const { lot } = await one(tx, `INSERT INTO public.harvest_lots AS lot
    (id,lot_code,batch_id,harvest_id,request_id,quantity,provenance,blockchain_event_id)
    SELECT $1,$2,batch.id,harvest.id,$3,harvest.quantity, jsonb_build_object(
      'lotId',$1::uuid,'lotCode',$2::text,'batch',to_jsonb(batch) - ARRAY['cancelled_end_date','cancelled_before_stocking'],'harvest',to_jsonb(harvest),
      'farm',jsonb_build_object('id',farm.id,'name',farm.farm_name,'address',farm.address,
        'organizationId',farm.organization_id,'ownerId',farm.owner_id),
      'pond',jsonb_build_object('id',pond.id,'code',pond.pond_code,'name',pond.pond_name)), $4
    FROM public.harvests harvest JOIN public.batches batch ON batch.id=harvest.batch_id
    JOIN public.ponds pond ON pond.id=batch.pond_id JOIN public.farms farm ON farm.id=pond.farm_id
    WHERE harvest.id=$5 RETURNING to_jsonb(lot) AS lot`, [lotId, lotCode, requestId, eventId, harvest.id])
  await tx.query(`INSERT INTO public.blockchain_outbox (event_id,batch_id,entity_type,entity_id,event_type,payload)
    SELECT blockchain_event_id,batch_id,'HARVEST',harvest_id,'HARVEST_RECORDED',provenance
    FROM public.harvest_lots WHERE id=$1 ON CONFLICT (event_id) DO NOTHING`, [lot.id])
  const { result } = await one(tx, `UPDATE public.batches AS batch SET
    yield_quantity=(SELECT sum(quantity) FROM public.harvests WHERE batch_id=batch.id),
    actual_harvest_date=CASE WHEN $2 THEN (SELECT harvest_date FROM public.harvests WHERE id=$3) ELSE NULL END,
    status=CASE WHEN $2 THEN 'HARVESTED'::public.batch_status ELSE batch.status END,
    current_version=batch.current_version+1, updated_at=statement_timestamp()
    WHERE batch.id=$1 RETURNING to_jsonb(batch) AS result`, [batch.id, input.final, harvest.id])
  await tx.query(`INSERT INTO public.batch_versions (batch_id,version_number,snapshot,correction_reason,corrected_by,blockchain_event_id)
    SELECT id,current_version,to_jsonb(batch) - ARRAY['cancelled_end_date','cancelled_before_stocking'],$2,$3,$4
    FROM public.batches batch WHERE id=$1`,
  [batch.id, 'Ghi nhận thu hoạch ' + lotCode, scope.actor, eventId])
  await audit(tx, scope.actor, 'HARVEST', harvest.id, 'CONFIRM', null, harvest)
  return { batch: result, harvest, lot, replayed: false }
}

function createHarvestRepository(db) {
  return {
    async list(scope) {
      return one(db, `${productionScope}, visible AS (
        SELECT batch.id, 'TRANSPORT_CREATE'=ANY(pond.permissions) AS can_create_transport
        FROM public.batches batch JOIN pond_scope pond ON pond.id=batch.pond_id
        WHERE batch.id=$4 AND pond.id=$3 AND pond.farm_id=$2 AND 'READ'=ANY(pond.permissions)
      ) SELECT visible.can_create_transport,
        coalesce((SELECT jsonb_agg(to_jsonb(lot)||jsonb_build_object('harvest',to_jsonb(harvest)||jsonb_build_object(
            'author_name',author.full_name,'confirmer_name',confirmer.full_name)) ORDER BY lot.created_at DESC,lot.id)
          FROM public.harvest_lots lot JOIN public.harvests harvest ON harvest.id=lot.harvest_id
          LEFT JOIN public.user_profiles author ON author.id=harvest.created_by
          LEFT JOIN LATERAL (SELECT user_id FROM public.audit_logs WHERE entity_id=harvest.id
            AND entity_type='HARVEST' AND action='CONFIRM' ORDER BY created_at DESC LIMIT 1) verification ON true
          LEFT JOIN public.user_profiles confirmer ON confirmer.id=verification.user_id
          WHERE lot.batch_id=visible.id),'[]') AS items,
        coalesce((SELECT jsonb_agg(to_jsonb(draft)-'confirmed_harvest_id'||jsonb_build_object('author_name',author.full_name)
            ORDER BY draft.created_at DESC,draft.id)
          FROM public.harvest_drafts draft LEFT JOIN public.user_profiles author ON author.id=draft.created_by
          WHERE draft.batch_id=visible.id AND draft.confirmed_harvest_id IS NULL),'[]') AS drafts
      FROM visible`, [scope.actor, scope.farmId, scope.pondId, scope.batchId])
    },
    create(scope, requestId, input) {
      return db.withTransaction(async tx => {
        const { batch, access } = await lockBatch(tx, scope, 'HARVEST_CREATE')
        if (!access.permissions.includes('HARVEST_CONFIRM')) throw scopeMissing()
        await lockRequest(tx, requestId)
        if (await one(tx, 'SELECT 1 FROM public.harvest_drafts WHERE id = $1', [requestId])) throw conflict()
        return commitHarvest(tx, scope, batch, scope.actor, requestId, input)
      })
    },
    createDraft(scope, requestId, input) {
      return db.withTransaction(async tx => {
        const { batch } = await lockBatch(tx, scope, 'HARVEST_CREATE')
        await lockRequest(tx, requestId)
        const existing = await one(tx, `SELECT to_jsonb(draft) AS draft, harvest_date::text AS date
          FROM public.harvest_drafts draft WHERE id=$1 FOR UPDATE`, [requestId])
        if (existing) {
          const { draft, date } = existing
          if (draft.batch_id === batch.id && draft.created_by === scope.actor && draft.version === 1 &&
            !draft.confirmed_harvest_id && matches({ ...draft, date }, input)) return draft
          throw conflict()
        }
        if (await one(tx, 'SELECT 1 FROM public.harvest_lots WHERE request_id=$1', [requestId])) throw conflict()
        validateHarvest(batch, input)
        const { draft } = await one(tx, `INSERT INTO public.harvest_drafts AS draft
          (id,batch_id,harvest_date,quantity,is_final,note,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
          RETURNING to_jsonb(draft) AS draft`, [requestId, batch.id, input.date, input.quantity, input.final, input.note, scope.actor])
        await audit(tx, scope.actor, 'HARVEST_DRAFT', requestId, 'CREATE', null, draft)
        return draft
      })
    },
    editDraft(scope, id, version, input) {
      return db.withTransaction(async tx => {
        const { batch } = await lockBatch(tx, scope, 'HARVEST_EDIT')
        const existing = await one(tx, 'SELECT to_jsonb(draft) AS draft FROM public.harvest_drafts draft WHERE id=$1 AND batch_id=$2 FOR UPDATE', [id, batch.id])
        if (!existing) throw scopeMissing()
        if (existing.draft.version !== version || existing.draft.confirmed_harvest_id) throw conflict()
        validateHarvest(batch, input)
        const { draft } = await one(tx, `UPDATE public.harvest_drafts AS draft SET harvest_date=$2,
          quantity=$3,is_final=$4,note=$5,version=version+1,updated_at=statement_timestamp() WHERE id=$1
          RETURNING to_jsonb(draft) AS draft`, [id, input.date, input.quantity, input.final, input.note])
        await audit(tx, scope.actor, 'HARVEST_DRAFT', id, 'UPDATE', existing.draft, draft)
        return draft
      })
    },
    confirmDraft(scope, id, version) {
      return db.withTransaction(async tx => {
        const { batch } = await lockBatch(tx, scope, 'HARVEST_CONFIRM')
        await lockRequest(tx, id)
        const draft = await one(tx, `SELECT created_by,version,quantity,is_final,note,confirmed_harvest_id,harvest_date::text AS date
          FROM public.harvest_drafts WHERE id=$1 AND batch_id=$2 FOR UPDATE`, [id, batch.id])
        if (!draft) throw scopeMissing()
        if (draft.version !== version) throw conflict()
        const result = await commitHarvest(tx, scope, batch, draft.created_by, id,
          { date: draft.date, quantity: draft.quantity, final: draft.is_final, note: draft.note })
        if (!draft.confirmed_harvest_id) {
          await tx.query('UPDATE public.harvest_drafts SET confirmed_harvest_id=$2,updated_at=statement_timestamp() WHERE id=$1', [id, result.harvest.id])
        }
        return result
      })
    },
  }
}

module.exports = { createHarvestRepository, validateHarvest }
