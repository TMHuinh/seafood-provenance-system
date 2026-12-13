const postgres = require('../../config/postgres')

async function readProofs(eventIds, db = postgres) {
  if (!eventIds.length) return new Map()
  const { rows } = await db.query(`
    SELECT ids.event_id AS lookup_id, q.status AS queued_status, r.event_id, r.batch_id, r.entity_type,
      r.entity_id, r.event_type, r.status, r.data_hash, r.contract_address, r.chain_id, r.transaction_hash
    FROM unnest($1::text[]) AS ids(event_id)
    LEFT JOIN public.blockchain_records r ON r.event_id = ids.event_id
    LEFT JOIN public.blockchain_outbox q ON q.event_id = ids.event_id
  `, [[...new Set(eventIds)]])
  return new Map(rows.map(({ lookup_id, queued_status, ...record }) =>
    [lookup_id, { record: record.event_id ? record : null, queuedStatus: queued_status }]))
}

async function batchVersion(batchId, number, db = postgres) {
  const { rows } = await db.query(`
    SELECT to_jsonb(v) AS version, b.pond_id AS "pondId", p.farm_id AS "farmId"
    FROM public.batch_versions v JOIN public.batches b ON b.id=v.batch_id
    JOIN public.ponds p ON p.id=b.pond_id
    WHERE v.batch_id=$1 AND v.version_number=$2
  `, [batchId, number])
  return rows[0]
}

async function journalVersion(logId, number, db = postgres) {
  const { rows } = await db.query(`
    SELECT to_jsonb(l) AS log, to_jsonb(v) AS version, prior.id AS "predecessorId"
    FROM public.farming_logs l
    LEFT JOIN public.farming_log_versions v ON v.farming_log_id=l.id AND v.version_number=$2
    LEFT JOIN public.farming_log_versions prior ON prior.farming_log_id=l.id AND prior.version_number=v.version_number-1
    WHERE l.id=$1
  `, [logId, number])
  return rows[0]
}

module.exports = { readProofs, batchVersion, journalVersion }
