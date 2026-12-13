const { one } = require('../organizations/organizations.repository')

const administratorReadScope = `WITH farm_scope AS (
  SELECT f.*, false AS can_manage FROM public.farms f
  WHERE EXISTS (SELECT 1 FROM public.user_profiles WHERE id=$1 AND status AND role='ADMIN')
), pond_scope AS (
  SELECT p.*, f.organization_id, ARRAY['READ']::text[] AS permissions
  FROM public.ponds p JOIN farm_scope f ON f.id=p.farm_id
)`
const membership = `m.active IS TRUE AND m.starts_at<=statement_timestamp()
  AND (m.ends_at IS NULL OR m.ends_at>statement_timestamp())`
const accountUnits = `SELECT o.id, o.name, m.role::text AS role
  FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id
  WHERE m.user_id=u.id AND ${membership}
  UNION
  SELECT o.id, o.name, NULL FROM public.organizations o WHERE o.id=u.organization_id
    AND NOT EXISTS (SELECT 1 FROM public.organization_memberships m
      WHERE m.user_id=u.id AND m.organization_id=o.id AND ${membership})`
const logisticsRoles = `ARRAY(SELECT DISTINCT u.role::text FROM public.user_profiles u
  WHERE u.organization_id=o.id AND u.role IN ('TRANSPORTER','DISTRIBUTOR') ORDER BY u.role::text)`

// SQL fragments are defined at the call sites. Filters and paging are bound parameters.
function page(db, source, order, values, { page, pageSize }) {
  return one(db, `WITH matches AS (${source}), selected AS (
    SELECT * FROM matches ORDER BY ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}
  ) SELECT COALESCE((SELECT jsonb_agg(selected ORDER BY ${order}) FROM selected),'[]') AS items,
    (SELECT count(*)::int FROM matches) AS count`, [...values, pageSize, (page - 1) * pageSize])
}

function createAdminRepository(db) {
  return {
    users({ search, role, active, unitId, ...paging }) {
      return page(db, `SELECT u.id,u.full_name,u.email,u.role,u.status,u.created_at,
        COALESCE((SELECT jsonb_agg(link ORDER BY name,id) FROM (${accountUnits}) link),'[]') AS units
        FROM public.user_profiles u
        WHERE ($1='' OR position(lower($1) in lower(concat_ws(' ',u.full_name,u.email)))>0)
          AND ($2='' OR u.role::text=$2) AND ($3::boolean IS NULL OR u.status=$3)
          AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM (${accountUnits}) link WHERE link.id=$4))`,
      'created_at DESC,id', [search, role, active, unitId], paging)
    },
    accountHistory(id, paging) {
      return page(db, `SELECT a.id,a.created_at,u.full_name AS actor,(a.new_data->>'status')::boolean AS status,
        a.new_data->>'reason' AS reason FROM public.audit_logs a LEFT JOIN public.user_profiles u ON u.id=a.user_id
        WHERE a.entity_type='ADMIN_ACCOUNT_STATUS' AND a.entity_id=$1`, 'created_at DESC,id', [id], paging)
    },
    units({ search, type, ...paging }) {
      return page(db, `SELECT o.id,o.name,o.type,o.status,o.address,${logisticsRoles} AS activities,
        (SELECT count(*)::int FROM public.farms f WHERE f.organization_id=o.id) AS farm_count
        FROM public.organizations o WHERE ($2='' OR o.type::text=$2 OR EXISTS (
          SELECT 1 FROM public.user_profiles u WHERE u.organization_id=o.id AND u.role::text=$2))
          AND ($1='' OR position(lower($1) in lower(concat_ws(' ',o.name,o.tax_code,o.address)))>0)`,
      'name,id', [search, type], paging)
    },
    unit(id) {
      return one(db, `SELECT o.id,o.name,o.type,o.status,o.address,o.phone,o.email,o.tax_code,o.representative,
        o.certification,${logisticsRoles} AS activities FROM public.organizations o WHERE o.id=$1`, [id])
    },
    farms({ search, unitId, ...paging }) {
      return page(db, `SELECT f.id,f.farm_name AS name,f.address,f.status,o.name AS unit,
        (SELECT count(*)::int FROM public.ponds p WHERE p.farm_id=f.id) AS pond_count
        FROM public.farms f LEFT JOIN public.organizations o ON o.id=f.organization_id
        WHERE ($2::uuid IS NULL OR f.organization_id=$2)
          AND ($1='' OR position(lower($1) in lower(concat_ws(' ',f.farm_name,o.name)))>0)`,
      'name,id', [search, unitId], paging)
    },
    farm(id) {
      return one(db, `SELECT f.id,f.farm_name AS name,f.address,f.status,f.organization_id,o.name AS unit
        FROM public.farms f LEFT JOIN public.organizations o ON o.id=f.organization_id WHERE f.id=$1`, [id])
    },
    ponds({ farmId, search, ...paging }) {
      return page(db, `SELECT p.id,p.pond_code AS code,p.pond_name AS name,p.status,p.area,p.water_type,
        (SELECT count(*)::int FROM public.batches b WHERE b.pond_id=p.id) AS batch_count
        FROM public.ponds p WHERE p.farm_id=$1
          AND ($2='' OR position(lower($2) in lower(concat_ws(' ',p.pond_code,p.pond_name)))>0)`,
      'name,id', [farmId, search], paging)
    },
    pond(id) {
      return one(db, `SELECT p.id,p.farm_id,p.pond_code AS code,p.pond_name AS name,p.status,p.area,
        p.water_type,f.farm_name AS farm FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id WHERE p.id=$1`, [id])
    },
    batches({ pondId, search, status, ...paging }) {
      return page(db, `SELECT id,batch_code AS code,species,stocking_date,status,created_at
        FROM public.batches WHERE pond_id=$1 AND ($3='' OR status::text=$3)
          AND ($2='' OR position(lower($2) in lower(batch_code))>0)`,
      'created_at DESC,id', [pondId, search, status], paging)
    },
    batch(id) {
      return one(db, `SELECT b.id,b.batch_code AS code,b.status,b.species,b.stocking_date,b.expected_harvest_date,
        b.seed_source,b.seed_quantity,b.pond_id,p.pond_name AS pond,f.id AS farm_id,f.farm_name AS farm
        FROM public.batches b JOIN public.ponds p ON p.id=b.pond_id JOIN public.farms f ON f.id=p.farm_id
        WHERE b.id=$1`, [id])
    },
    batchJournal(id, paging) {
      return page(db, `SELECT v.id,v.log_date,v.log_type,v.details,v.evidence_url,v.version_number
        FROM public.farming_logs l JOIN public.farming_log_versions v ON v.id=l.current_version_id AND v.farming_log_id=l.id
        WHERE l.batch_id=$1 AND l.lifecycle_status='CONFIRMED' AND v.status='ACTIVE'`,
      'log_date DESC,id', [id], paging)
    },
    batchHarvests(id, paging) {
      return page(db, `SELECT h.id,h.harvest_date,h.quantity,h.is_final,l.id AS lot_id,l.lot_code
        FROM public.harvests h LEFT JOIN public.harvest_lots l ON l.harvest_id=h.id WHERE h.batch_id=$1`,
      'harvest_date DESC,id', [id], paging)
    },
    batchHistory(id, paging) {
      return page(db, `SELECT v.id,v.version_number,v.correction_reason,v.created_at
        FROM public.batch_versions v WHERE v.batch_id=$1`, 'version_number DESC,id', [id], paging)
    },
    overview(bounds) {
      return one(db, `SELECT
        (SELECT count(*)::int FROM public.user_profiles) AS users,
        (SELECT count(*)::int FROM public.user_profiles WHERE status) AS active_users,
        (SELECT count(*)::int FROM public.farms WHERE status) AS farms,
        (SELECT count(*)::int FROM public.batches WHERE status IN ('PREPARING','GROWING','READY_FOR_HARVEST')) AS active_batches,
        (SELECT count(*)::int FROM public.harvest_lots) AS lots,
        (SELECT COALESCE(sum(quantity),0) FROM public.harvests WHERE harvest_date >= $1 AND harvest_date < $2) AS quantity,
        (SELECT count(*)::int FROM public.transport_logs WHERE status='IN_TRANSIT' AND delivery_reported_at IS NOT NULL) AS waiting_receipts,
        (SELECT COALESCE(jsonb_agg(waiting ORDER BY delivery_reported_at DESC,id),'[]') FROM (
          SELECT id,transport_code,harvest_lot_id,delivery_reported_at FROM public.transport_logs
          WHERE status='IN_TRANSIT' AND delivery_reported_at IS NOT NULL
          ORDER BY delivery_reported_at DESC,id LIMIT 6
        ) waiting) AS waiting_trips,
        (SELECT count(*)::int FROM public.lot_trace_codes WHERE status='ACTIVE' AND public_closed_at IS NULL
          AND (public_expires_at IS NULL OR public_expires_at>statement_timestamp())) AS active_qr,
        (SELECT COALESCE(jsonb_object_agg(status,n),'{}') FROM (
          SELECT status,count(*)::int AS n FROM (${evidence}) e GROUP BY status
        ) chain_counts) AS blockchain`, [bounds.from, bounds.until])
    },
    async unitActivity(options, bounds) {
      const { rows } = await db.query(`WITH harvested AS (
        SELECT h.id,h.quantity,f.organization_id,l.id AS lot_id
        FROM public.harvests h JOIN public.batches b ON b.id=h.batch_id
        JOIN public.ponds p ON p.id=b.pond_id JOIN public.farms f ON f.id=p.farm_id
        LEFT JOIN public.harvest_lots l ON l.harvest_id=h.id
        WHERE ($1::timestamptz IS NULL OR h.harvest_date >= $1)
          AND ($2::timestamptz IS NULL OR h.harvest_date < $2)
          AND ($3::uuid IS NULL OR f.organization_id=$3)
          AND ($4::uuid IS NULL OR f.id=$4) AND ($5::uuid IS NULL OR p.id=$5)
          AND ($6::text IS NULL OR COALESCE(l.provenance #>> '{batch,species}',b.species::text)=$6)
      ), activity AS (
        SELECT organization_id,sum(quantity) AS quantity,count(*)::int AS harvests,0 AS trips,0 AS receipts
        FROM harvested GROUP BY organization_id
        UNION ALL
        SELECT u.organization_id,0,0,count(*)::int,0 FROM harvested h
        JOIN public.transport_logs t ON t.harvest_lot_id=h.lot_id
        JOIN public.user_profiles u ON u.id=t.handler_id
        WHERE t.status<>'CANCELLED' GROUP BY u.organization_id
        UNION ALL
        SELECT t.recipient_organization_id,0,0,0,count(*)::int FROM harvested h
        JOIN public.transport_logs t ON t.harvest_lot_id=h.lot_id
        WHERE t.status='DELIVERED' AND t.recipient_organization_id IS NOT NULL GROUP BY t.recipient_organization_id
      ) SELECT a.organization_id,o.name,sum(a.quantity) AS quantity,sum(a.harvests)::int AS harvests,
        sum(a.trips)::int AS trips,sum(a.receipts)::int AS receipts
        FROM activity a LEFT JOIN public.organizations o ON o.id=a.organization_id
        GROUP BY a.organization_id,o.name ORDER BY o.name NULLS LAST,a.organization_id`,
      [bounds.from, bounds.until, options.organizationId, options.farmId, options.pondId, options.species])
      return rows
    },
    qr(code) {
      return one(db, `SELECT q.lot_id,q.trace_code,q.status,q.public_closed_at,q.public_expires_at
        FROM public.lot_trace_codes q WHERE q.trace_code=$1::uuid`, [code])
    },
    lotByCode(code) {
      return one(db, 'SELECT id FROM public.harvest_lots WHERE upper(lot_code)=upper($1)', [code])
    },
    async lotStates(ids) {
      const { rows } = await db.query(`SELECT l.id,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('code',t.transport_code,'status',t.status,
          'receipt',t.receipt_outcome,'recipient',o.name,'inspection',p.snapshot->>'inspectionResult')
          ORDER BY t.created_at,t.id) FROM public.transport_logs t
          LEFT JOIN public.organizations o ON o.id=t.recipient_organization_id
          LEFT JOIN public.lot_packaging p ON p.transport_id=t.id WHERE t.harvest_lot_id=l.id),'[]') AS trips,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('trace_code',q.trace_code,'status',q.status,
          'public_closed_at',q.public_closed_at,'public_expires_at',q.public_expires_at)
          ORDER BY q.created_at DESC,q.trace_code) FROM public.lot_trace_codes q WHERE q.lot_id=l.id),'[]') AS codes
        FROM public.harvest_lots l WHERE l.id=ANY($1::uuid[])`, [ids])
      return rows
    },
    evidence({ search, status, ...paging }) {
      return page(db, `SELECT e.*,b.batch_code FROM (${evidence}) e JOIN public.batches b ON b.id=e.batch_id
        WHERE ($2='' OR e.status=$2)
          AND ($1='' OR position(lower($1) in lower(concat_ws(' ',e.event_id,e.transaction_hash,b.batch_code)))>0)`,
      'created_at DESC,event_id', [search, status], paging)
    },
    evidenceEvent(id) {
      return one(db, `SELECT * FROM (${evidence}) e WHERE e.event_id=$1`, [id])
    },
  }
}

// A confirmed record takes precedence over a queue that is still persisting the worker result.
const evidence = `
  SELECT COALESCE(r.event_id,q.event_id) AS event_id,COALESCE(r.batch_id,q.batch_id) AS batch_id,
    COALESCE(q.event_type,r.event_type::text) AS event_type,
    CASE WHEN r.status='SUCCESS' THEN 'SUCCESS' ELSE COALESCE(q.status,r.status::text) END AS status,
    COALESCE(r.created_at,q.created_at) AS created_at,r.chain_id,
    COALESCE(r.data_hash,q.data_hash) AS data_hash,COALESCE(r.transaction_hash,q.transaction_hash) AS transaction_hash,
    COALESCE(r.contract_address,q.contract_address) AS contract_address,r.block_number,r.recorded_at,q.attempt_count
  FROM public.blockchain_records r FULL JOIN (
    SELECT event_id,batch_id,event_type::text,status::text,created_at,NULL::text AS data_hash,
      NULL::text AS transaction_hash,NULL::text AS contract_address,attempt_count FROM public.blockchain_outbox
    UNION ALL
    SELECT event_id,batch_id,event_type,blockchain_status::text,created_at,data_hash,transaction_hash,
      contract_address,attempt_count FROM public.transport_events
  ) q ON q.event_id=r.event_id
`

module.exports = { createAdminRepository, administratorReadScope }
