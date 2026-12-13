const db = require('../../config/postgres')
const { UUID_PATTERN } = require('../farming-logs/farming-logs.validation')
const { publicTraceUrl } = require('../trace/public-trace-url')

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }) }

function identifier(value) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) fail('Không tìm thấy hồ sơ', 404)
  return value
}

async function scope(profile, tx = db, lock = false) {
  if (profile.role !== 'DISTRIBUTOR' || !profile.status || !profile.organization_id) fail('Chỉ dành cho Nhà phân phối đang hoạt động', 403)
  const { rows } = await tx.query(`
    SELECT o.id FROM public.user_profiles actor JOIN public.organizations o ON o.id = actor.organization_id
    WHERE actor.id = $1 AND actor.organization_id = $2 AND actor.role = 'DISTRIBUTOR' AND actor.status AND o.status
    ${lock ? 'FOR SHARE OF actor, o' : ''}
  `, [profile.id, profile.organization_id])
  if (!rows[0]) fail('Tổ chức nhận hàng hiện chưa hoạt động', 403)
  return rows[0].id
}

const tripStatus = `CASE WHEN t.status = 'IN_TRANSIT' AND t.delivery_reported_at IS NOT NULL THEN 'PENDING' ELSE t.status::text END`
const qrState = `CASE
  WHEN q.status = 'REVOKED' THEN 'REVOKED'
  WHEN q.public_closed_at IS NOT NULL THEN 'CLOSED'
  WHEN q.public_expires_at <= statement_timestamp() THEN 'EXPIRED'
  WHEN q.public_expires_at <= statement_timestamp() + interval '72 hours' THEN 'EXPIRING'
  ELSE 'ACTIVE'
END`
const lotFields = `CASE WHEN l.id IS NOT NULL THEN jsonb_build_object(
  'id', l.id, 'lot_code', l.lot_code, 'quantity', l.quantity, 'provenance', l.provenance) END AS lot`
const tripBase = `
  SELECT t.id,t.transport_code,t.transport_date,t.status,t.receipt_outcome,t.quantity,t.received_quantity,
    t.delivery_reported_at,t.from_location,t.to_location,${tripStatus} AS display_status,${lotFields}
  FROM public.transport_logs t LEFT JOIN public.harvest_lots l ON l.id = t.harvest_lot_id
  WHERE t.recipient_organization_id = $1`
const receiptCheck = `EXISTS (
  SELECT 1 FROM public.transport_events e WHERE e.transport_id = t.id AND e.event_type = 'DELIVERED'
    AND e.payload #>> '{receiverConfirmation,organizationId}' = t.recipient_organization_id::text)`
const qrBase = `
  SELECT q.trace_code,q.status,q.created_at,q.revoked_at,q.revocation_reason,q.public_expires_at,q.public_closed_at,
    q.publication_version,q.issuance_transport_id AS transport_id,t.transport_code,l.lot_code,
    l.provenance #>> '{batch,species}' AS species,l.provenance #>> '{farm,name}' AS origin,
    p.snapshot AS packaging,${qrState} AS display_status
  FROM public.lot_trace_codes q JOIN public.transport_logs t ON t.id = q.issuance_transport_id
  JOIN public.harvest_lots l ON l.id = q.lot_id
  LEFT JOIN public.lot_packaging p ON p.transport_id = t.id
  WHERE q.issuer_organization_id = $1 AND t.recipient_organization_id = $1`

function dateFilter(value) {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('Khoảng ngày không hợp lệ')
  const date = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value || value.startsWith('0000')) fail('Khoảng ngày không hợp lệ')
  return value
}

function lengthFilter(value, max = 160) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > max) fail('Bộ lọc không hợp lệ')
  return value.trim()
}

const lists = {
  receipts: {
    sql: tripBase, key: 'id', date: 'transport_date',
    origin: "lot #>> '{provenance,farm,name}'",
    species: "lot #>> '{provenance,batch,species}'",
    search: "concat_ws(' ', transport_code, lot->>'lot_code', lot #>> '{provenance,farm,name}', from_location)",
    states: ['PLANNING', 'IN_TRANSIT', 'PENDING', 'DELIVERED', 'CANCELLED', 'REJECTED', 'PARTIAL', 'FULL'],
  },
  packaging: {
    sql: `
      SELECT t.id,t.transport_code,t.transport_date,t.received_quantity,t.quantity,${lotFields},
        p.snapshot AS packaging, b.status AS proof_status, q.trace_code,
        CASE WHEN p.transport_id IS NULL THEN 'WAITING' WHEN q.trace_code IS NULL THEN 'READY' ELSE 'ISSUED' END AS display_status
      FROM public.transport_logs t JOIN public.harvest_lots l ON l.id = t.harvest_lot_id
      LEFT JOIN public.lot_packaging p ON p.transport_id = t.id
      LEFT JOIN public.blockchain_records b ON b.event_id = p.event_id
      LEFT JOIN LATERAL (SELECT trace_code FROM public.lot_trace_codes WHERE issuance_transport_id = t.id
        ORDER BY status, created_at DESC, trace_code DESC LIMIT 1) q ON true
      WHERE t.recipient_organization_id = $1 AND t.status = 'DELIVERED' AND ${receiptCheck}`,
    key: 'id', date: 'transport_date',
    origin: "lot #>> '{provenance,farm,name}'", species: "lot #>> '{provenance,batch,species}'",
    search: "concat_ws(' ', transport_code, lot->>'lot_code', lot #>> '{provenance,farm,name}')",
    states: ['WAITING', 'READY', 'ISSUED'],
  },
  qr: {
    sql: qrBase, key: 'trace_code', date: 'created_at', origin: 'origin', species: 'species',
    search: "concat_ws(' ', trace_code, transport_code, lot_code, origin, species)",
    states: ['ACTIVE', 'EXPIRING', 'EXPIRED', 'CLOSED', 'REVOKED'],
  },
}

async function collection(org, kind, query) {
  const config = lists[kind]
  const status = lengthFilter(query.status)
  const search = lengthFilter(query.search)
  const origin = lengthFilter(query.origin)
  const species = lengthFilter(query.species)
  const from = dateFilter(query.from)
  const to = dateFilter(query.to)
  const page = query.page === undefined ? 1 : Number(lengthFilter(query.page, 5))
  if (!Number.isInteger(page) || page < 1 || page > 10000 || (from && to && from > to)
    || (status && !config.states.includes(status)) || (species && !['SHRIMP', 'CRAB'].includes(species))) fail('Bộ lọc không hợp lệ')
  const statusMatch = kind === 'qr'
    ? `(display_status = $2 OR ($2 = 'ACTIVE' AND display_status = 'EXPIRING'))`
    : kind === 'receipts' ? `(display_status = $2 OR receipt_outcome = $2)` : 'display_status = $2'
  const { rows: [result] } = await db.query(`
    WITH scoped AS MATERIALIZED (${config.sql}), filtered AS (
      SELECT * FROM scoped WHERE ($2 = '' OR ${statusMatch})
      AND ($3 = '' OR strpos(lower(${config.search}), lower($3)) > 0)
      AND ($4 = '' OR ${config.origin} = $4) AND ($5 = '' OR ${config.species} = $5)
      AND ($6::date IS NULL OR ${config.date} >= ($6::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
      AND ($7::date IS NULL OR ${config.date} < (($7::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
    ), page AS (
      SELECT * FROM filtered ORDER BY ${config.date} DESC, ${config.key} DESC LIMIT 15 OFFSET $8
    )
    SELECT (SELECT count(*)::int FROM filtered) AS total,
      COALESCE((SELECT jsonb_agg(page ORDER BY ${config.date} DESC, ${config.key} DESC) FROM page), '[]') AS items,
      (SELECT COALESCE(jsonb_object_agg(display_status, count), '{}') FROM (
        SELECT display_status,count(*)::int AS count FROM scoped GROUP BY display_status
      ) s) AS counts,
      (SELECT COALESCE(jsonb_agg(origin ORDER BY origin), '[]') FROM (
        SELECT DISTINCT ${config.origin} AS origin FROM scoped
      ) sources WHERE origin IS NOT NULL AND origin <> '') AS origins
  `, [org, status, search, origin, species, from, to, (page - 1) * 15])
  return { ...result, page, pageSize: 15 }
}

async function receipt(org, id) {
  const { rows: [trip] } = await db.query(`
    SELECT t.*,${tripStatus} AS display_status,${lotFields},p.snapshot AS packaging,
      ${receiptCheck} AS has_receipt,
      o.name AS carrier_name, handler.full_name AS handler_name,
      (SELECT trace_code FROM public.lot_trace_codes WHERE issuance_transport_id = t.id AND issuer_organization_id = $1
        ORDER BY status, created_at DESC, trace_code DESC LIMIT 1) AS trace_code,
      COALESCE((SELECT jsonb_agg(e ORDER BY sequence) FROM (
        SELECT id,event_id,event_type,occurred_at,payload,blockchain_status,sequence
        FROM public.transport_events WHERE transport_id = t.id
      ) e), '[]') AS events
    FROM public.transport_logs t LEFT JOIN public.harvest_lots l ON l.id = t.harvest_lot_id
    LEFT JOIN public.lot_packaging p ON p.transport_id = t.id
    LEFT JOIN public.user_profiles handler ON handler.id = t.handler_id
    LEFT JOIN public.organizations o ON o.id = handler.organization_id
    WHERE t.recipient_organization_id = $1 AND t.id = $2
  `, [org, identifier(id)])
  if (!trip) fail('Không tìm thấy chuyến nhận hàng', 404)
  return trip
}

async function overview(org, period) {
  const days = period === undefined ? 30 : Number(lengthFilter(period, 2))
  if (![7, 30, 90].includes(days)) fail('Khoảng thống kê không hợp lệ')
  const { rows: [result] } = await db.query(`
    WITH trips AS MATERIALIZED (${tripBase}), qr AS MATERIALIZED (${qrBase}),
    jobs AS MATERIALIZED (${lists.packaging.sql}),
    dates AS (
      SELECT day::date AS day FROM generate_series(
        (statement_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - ($2::int - 1),
        (statement_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') day
    ), weights AS (
      SELECT (e.occurred_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
        sum(COALESCE(trips.received_quantity,trips.quantity)) AS quantity
      FROM trips JOIN LATERAL (
        SELECT occurred_at FROM public.transport_events
        WHERE transport_id = trips.id AND event_type = 'DELIVERED'
          AND payload #>> '{receiverConfirmation,organizationId}' = $1::text
        ORDER BY sequence DESC LIMIT 1
      ) e ON true
      WHERE trips.status = 'DELIVERED' AND e.occurred_at >= ((SELECT min(day) FROM dates)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
      GROUP BY 1
    )
    SELECT (SELECT jsonb_build_object('total',count(*),'transit',count(*) FILTER (WHERE display_status = 'IN_TRANSIT'),
        'pending',count(*) FILTER (WHERE display_status = 'PENDING'),'delivered',count(*) FILTER (WHERE display_status = 'DELIVERED')) FROM trips) AS shipments,
      (SELECT count(*)::int FROM jobs WHERE display_status = 'WAITING') AS waiting,
      (SELECT jsonb_build_object('active',count(*) FILTER (WHERE display_status IN ('ACTIVE','EXPIRING')),
        'expiring',count(*) FILTER (WHERE display_status = 'EXPIRING')) FROM qr) AS qr,
      (SELECT jsonb_agg(jsonb_build_object('day',dates.day,'quantity',COALESCE(weights.quantity,0)) ORDER BY dates.day)
        FROM dates LEFT JOIN weights USING(day)) AS series,
      (SELECT COALESCE(jsonb_agg(p ORDER BY delivery_reported_at,id),'[]') FROM (
        SELECT id,transport_code,delivery_reported_at FROM trips WHERE display_status = 'PENDING' ORDER BY delivery_reported_at,id LIMIT 6
      ) p) AS pending,
      (SELECT COALESCE(jsonb_agg(p ORDER BY transport_date,id),'[]') FROM (
        SELECT id,transport_code,transport_date,display_status FROM jobs WHERE display_status IN ('WAITING','READY')
        ORDER BY transport_date,id LIMIT 6
      ) p) AS packaging,
      (SELECT COALESCE(jsonb_agg(p ORDER BY public_expires_at,trace_code),'[]') FROM (
        SELECT trace_code,lot_code,public_expires_at FROM qr WHERE display_status = 'EXPIRING'
        ORDER BY public_expires_at,trace_code LIMIT 6
      ) p) AS expiring
  `, [org, days])
  return result
}

async function qrDetail(org, code) {
  const { rows: [qr] } = await db.query(`SELECT * FROM (${qrBase}) owned WHERE trace_code = $2`, [org, identifier(code)])
  if (!qr) fail('Không tìm thấy mã QR', 404)
  const { rows: history } = await db.query(`
    SELECT a.id,a.created_at,a.old_data,a.new_data,p.full_name AS actor
    FROM public.audit_logs a LEFT JOIN public.user_profiles p ON p.id = a.user_id
    WHERE entity_type = 'QR_PUBLICATION' AND entity_id = $1
    ORDER BY a.created_at DESC,a.id DESC LIMIT 100
  `, [code])
  return { qr: { ...qr, publicUrl: publicTraceUrl(qr.trace_code) }, history }
}

module.exports = { db, scope, identifier, fail, collection, receipt, overview, qrDetail }
