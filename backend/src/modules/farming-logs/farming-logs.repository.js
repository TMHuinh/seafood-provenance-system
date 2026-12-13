const postgres = require('../../config/postgres')
const { productionScope, lockPondAction } = require('../ponds/pond-access')
const { one, audit } = require('../organizations/organizations.repository')

const logProjection = `to_jsonb(l) || jsonb_build_object(
  'author_name',a.full_name,'confirmed_at',v.confirmed_at,'confirmed_by',v.confirmed_by,
  'confirmer_name',c.full_name)`

const people = `LEFT JOIN public.user_profiles a ON a.id=l.created_by
  LEFT JOIN public.farming_log_versions v ON v.id=l.current_version_id
  LEFT JOIN public.user_profiles c ON c.id=v.confirmed_by`

function missing(kind = 'nhật ký nuôi') {
  return Object.assign(new Error(`Không tìm thấy ${kind}`), { status: 404 })
}

function changed() {
  return Object.assign(new Error('Nhật ký đã thay đổi hoặc đang chờ chứng thực. Vui lòng tải lại trước khi thao tác'), { status: 409 })
}

async function lockBatch(tx, actor, batchId, action, target, kind = 'lô nuôi') {
  const candidate = target ?? await one(tx, `
    SELECT b.pond_id,p.farm_id FROM public.batches b JOIN public.ponds p ON p.id=b.pond_id WHERE b.id=$1
  `, [batchId])
  if (!candidate) throw missing(kind)
  let scope
  try {
    scope = await lockPondAction(tx, actor, candidate.pond_id, action, candidate.farm_id)
  } catch (error) {
    if (error.code === 'P0002') throw missing(kind)
    throw error
  }
  const row = await one(tx, `
    SELECT to_jsonb(b) AS batch FROM public.batches b WHERE b.id=$1 AND b.pond_id=$2 FOR UPDATE
  `, [batchId, candidate.pond_id])
  if (!row) throw missing(kind)
  return { batch: row.batch, scope }
}

async function lockLogChange(tx, actor, id, operation) {
  const target = await one(tx, `
    SELECT l.batch_id,b.pond_id,p.farm_id,l.updated_at::text AS updated_at,l.current_version
    FROM public.farming_logs l JOIN public.batches b ON b.id=l.batch_id
    JOIN public.ponds p ON p.id=b.pond_id WHERE l.id=$1
  `, [id])
  if (!target) throw missing()
  const edits = operation === 'EDIT' || operation === 'CORRECT'
  const { batch, scope } = await lockBatch(tx, actor, target.batch_id, edits ? 'LOG_EDIT' : 'LOG_CONFIRM', target, 'nhật ký nuôi')
  if (operation === 'CORRECT' && !scope.permissions.includes('LOG_CONFIRM')) throw missing()
  const row = await one(tx, `
    SELECT to_jsonb(l) AS log FROM public.farming_logs l WHERE l.id=$1 AND l.batch_id=$2
      AND l.updated_at=$3::timestamptz AND l.current_version=$4 FOR UPDATE
  `, [id, target.batch_id, target.updated_at, target.current_version])
  if (!row) throw changed()
  const { log } = row
  const managementAction = operation === 'CORRECT' || operation === 'REVOKE' ||
    (operation === 'EDIT' && log.created_by !== actor)
  if (managementAction && !scope.permissions.includes('MANAGE')) {
    const account = await one(tx, 'SELECT role FROM public.user_profiles WHERE id=$1', [actor])
    if (account?.role !== 'ADMIN') throw missing()
  }
  return { log, batch }
}

async function findById(id, db = postgres) {
  const row = await one(db, `
    SELECT ${logProjection} AS log FROM public.farming_logs l ${people} WHERE l.id=$1
  `, [id])
  return row?.log ?? null
}

async function create(tx, actor, log) {
  const result = await one(tx, `
    WITH inserted AS (
      INSERT INTO public.farming_logs(batch_id,created_by,log_date,log_type,details,image_url)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING *
    ) SELECT to_jsonb(inserted) AS log FROM inserted
  `, [log.batch_id, actor, log.log_date, log.log_type, log.details, log.image_url])
  await audit(tx, actor, 'FARMING_LOG', result.log.id, 'CREATE', null, result.log)
  return findById(result.log.id, tx)
}

async function edit(tx, actor, previous, changes, event) {
  if (await one(tx, 'SELECT id FROM public.blockchain_records WHERE event_id=$1 LIMIT 1', [event])) throw changed()
  const result = await one(tx, `
    WITH updated AS (
      UPDATE public.farming_logs SET log_date=$2,log_type=$3,details=$4,image_url=$5,updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *
    ) SELECT to_jsonb(updated) AS log FROM updated
  `, [previous.id, changes.log_date, changes.log_type, changes.details, changes.image_url])
  await audit(tx, actor, 'FARMING_LOG', previous.id, 'UPDATE', previous, result.log)
  return findById(previous.id, tx)
}

async function commitLifecycle(tx, actor, prior, { action, reason, candidate, eventId, competingEventId, payload, hash, evidence }) {
  const existing = await one(tx, `
    SELECT id FROM public.blockchain_records
    WHERE event_id=$2 OR (event_id=$1 AND data_hash IS DISTINCT FROM $3) LIMIT 1
  `, [eventId, competingEventId ?? null, hash])
  if (existing) throw changed()
  let result
  if (action === 'REVOKE') {
    const revoked = await tx.query(`
      UPDATE public.farming_log_versions SET status='REVOKED',revoked_by=$2,
        revoked_at=clock_timestamp(),revocation_reason=$3 WHERE id=$1 AND status='ACTIVE'
    `, [prior.current_version_id, actor, reason])
    if (revoked.rowCount !== 1) throw changed()
    result = await one(tx, `
      WITH updated AS (
        UPDATE public.farming_logs SET lifecycle_status='REVOKED',updated_at=clock_timestamp()
        WHERE id=$1 RETURNING *
      ) SELECT to_jsonb(updated) AS log FROM updated
    `, [prior.id])
  } else {
    const version = await one(tx, `
      INSERT INTO public.farming_log_versions(farming_log_id,version_number,log_date,log_type,details,image_url,
        data_hash,blockchain_event_id,correction_reason,corrected_by,status,confirmed_at,confirmed_by,
        supersedes_version_id,evidence_url)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVE',clock_timestamp(),$10,$11,$12) RETURNING id
    `, [prior.id, candidate.current_version, candidate.log_date, candidate.log_type, candidate.details, candidate.image_url,
      hash, eventId, reason, actor, prior.current_version_id, evidence])
    if (prior.current_version_id) {
      await tx.query("UPDATE public.farming_log_versions SET status='SUPERSEDED' WHERE id=$1", [prior.current_version_id])
    }
    result = await one(tx, `
      WITH updated AS (
        UPDATE public.farming_logs SET log_date=$2,log_type=$3,details=$4,image_url=$5,data_hash=$6,tx_hash=NULL,
          current_version=$7,current_version_id=$8,lifecycle_status='CONFIRMED',updated_at=clock_timestamp()
        WHERE id=$1 RETURNING *
      ) SELECT to_jsonb(updated) AS log FROM updated
    `, [prior.id, candidate.log_date, candidate.log_type, candidate.details, candidate.image_url, hash,
      candidate.current_version, version.id])
  }
  await tx.query(`
    INSERT INTO public.blockchain_outbox(event_id,batch_id,entity_type,entity_id,event_type,payload)
    VALUES($1,$2,'FARMING_LOG',$3,'FARMING_LOG_RECORDED',$4)
  `, [eventId, prior.batch_id, prior.id, payload])
  await audit(tx, actor, 'FARMING_LOG', prior.id, action === 'CORRECT' ? 'UPDATE' : action, prior, result.log)
  return findById(prior.id, tx)
}

async function readBatch(actor, batchId, { action = 'READ', includeLogs = true, verify = false } = {}) {
  const row = await one(postgres, `${productionScope}
    SELECT to_jsonb(b) AS batch${includeLogs ? `,
      COALESCE((SELECT jsonb_agg(${logProjection} || jsonb_build_object('current_event_id',v.blockchain_event_id)
        ${verify ? "|| jsonb_build_object('proof_version',to_jsonb(v),'predecessor_id',prior.id)" : ''}
        ORDER BY l.log_date DESC,l.id) FROM public.farming_logs l ${people}
        ${verify ? 'LEFT JOIN public.farming_log_versions prior ON prior.farming_log_id=l.id AND prior.version_number=v.version_number-1' : ''}
        WHERE l.batch_id=b.id),'[]') AS logs
      ` : ''}
    FROM public.batches b JOIN pond_scope p ON p.id=b.pond_id WHERE b.id=$2 AND $3=ANY(p.permissions)
  `, [actor, batchId, action])
  if (!row) throw missing('lô nuôi')
  return row
}

async function history(actor, id, { verify = false } = {}) {
  const row = await one(postgres, `${productionScope}
    SELECT l.current_version AS "currentVersion", ${verify ? 'to_jsonb(l) AS log,' : ''}
      CASE WHEN l.lifecycle_status='DRAFT' THEN '[]'::jsonb ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version_number DESC)
        FROM public.farming_log_versions v WHERE v.farming_log_id=l.id AND v.version_number<=l.current_version
      ),'[]') END AS items
    FROM public.farming_logs l JOIN public.batches b ON b.id=l.batch_id
    JOIN pond_scope p ON p.id=b.pond_id WHERE l.id=$2 AND 'READ'=ANY(p.permissions)
  `, [actor, id])
  if (!row) throw missing()
  return row
}

module.exports = { create, edit, lockBatch, lockLogChange, commitLifecycle, findById, readBatch, history, changed }
