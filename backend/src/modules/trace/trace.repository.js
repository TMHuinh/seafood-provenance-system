const QR_FIELDS = 'lot_id,trace_code,status,created_at,revoked_at,revocation_reason,issuer_organization_id,issuer:organizations!issuer_organization_id(name)'
const VERSION_FIELDS = 'id,farming_log_id,version_number,status,log_type,log_date,details,data_hash,blockchain_event_id,confirmed_at,supersedes_version_id,predecessor:farming_log_versions!supersedes_version_id(id,farming_log_id,version_number)'
const { productionScope } = require('../ponds/pond-access')
const { readProofs } = require('../blockchain/integrity.repository')
const { createSupplyRepository } = require('../blockchain/supply-integrity.repository')
function createTraceRepository(db) {
  async function result(query) { const {data,error}=await query.abortSignal(AbortSignal.timeout(5000)); if(error) throw error; return data }
  async function bounded(query, limit) {
    const data = await result(query.limit(limit + 1))
    if (data.length > limit) throw Object.assign(new Error('Hồ sơ quá lớn, vui lòng liên hệ cơ sở'), {status:503})
    return data
  }
  async function visibleLot(profile, scope) {
    const { rows } = await require('../../config/postgres').query(`${productionScope}
      SELECT lot.id, pond.can_manage AS "canRevokeLegacy"
      FROM public.harvest_lots lot JOIN public.batches batch ON batch.id = lot.batch_id
      JOIN pond_scope pond ON pond.id = batch.pond_id
      WHERE pond.farm_id = $2 AND pond.id = $3 AND batch.id = $4 AND lot.id = $5 AND 'READ' = ANY(pond.permissions)`,
    [profile.id, scope.farmId, scope.pondId, scope.id, scope.lotId])
    return rows[0] ?? null
  }
  function findQrByLot(lotId, { legacyOnly = false } = {}) {
    let query = db.from('lot_trace_codes').select(QR_FIELDS).eq('lot_id', lotId)
    if (legacyOnly) query = query.is('issuance_transport_id', null)
    return result(query.order('status').order('issuance_transport_id', { nullsFirst: true })
      .order('created_at', { ascending: false }).order('trace_code', { ascending: false }).limit(1).maybeSingle())
  }
  async function logs(batchId, before, { history = false } = {}) {
    const previous = history ? `,previousVersions:farming_log_versions!farming_log_versions_farming_log_id_fkey(${VERSION_FIELDS})` : ''
    let query = db.from('farming_logs')
      .select(`id,batch_id,lifecycle_status,current_version_id,current_version,log_type,log_date,details,data_hash,version:farming_log_versions!farming_logs_current_version_id_fkey!inner(${VERSION_FIELDS},image_url)${previous}`)
      .eq('batch_id',batchId).eq('lifecycle_status','CONFIRMED').lt('version.log_date',before).order('log_date').order('id')
    if (history) {
      // Read parent, current version and predecessors in one snapshot.
      query = query.eq('previousVersions.status', 'SUPERSEDED').lt('previousVersions.log_date', before)
        .not('previousVersions.confirmed_at', 'is', null)
        .order('version_number', { ascending: false, referencedTable: 'previousVersions' })
        .limit(8, { referencedTable: 'previousVersions' })
    }
    const logs = await bounded(query,500)
    let remainingHistory = 150
    for (const log of logs) {
      if (!log.previousVersions) continue
      log.previousVersions = log.previousVersions.slice(0, remainingHistory)
      remainingHistory -= log.previousVersions.length
    }
    return logs.map(log => ({ ...log,
      ...(history ? { previousVersions: (log.previousVersions ?? []).map(version => ({
        version,
      })) } : {}),
    }))
  }
  async function transports(lotId, transportId, issuer) {
    let query = db.from('transport_logs')
      .select('*,recipient:organizations!recipient_organization_id(name)').eq('harvest_lot_id',lotId)
    if (transportId) query = query.eq('id', transportId)
    if (transportId && issuer) query = query.eq('recipient_organization_id', issuer)
    const trips = await bounded(query.order('transport_date'), 100)
    if(!trips.length) return []
    const events=await bounded(db.from('transport_events')
      .select('event_id,transport_id,batch_id,event_type,occurred_at,sequence,actor_id,previous_hash,data_hash,payload,blockchain_status,contract_address')
      .in('transport_id',trips.map(trip=>trip.id)).order('sequence'),500)
    return trips.map(trip=>({...trip,events:events.filter(event=>event.transport_id===trip.id)}))
  }
  async function packaging(lotId, transportId) {
    let query = db.from('lot_packaging').select('lot_id,transport_id,snapshot,event_id').eq('lot_id', lotId)
    if (transportId) query = query.eq('transport_id', transportId)
    return bounded(query.order('transport_id'), 100)
  }
  async function transportRegistry(ids) {
    if (!ids.length) return new Map()
    const { rows } = await require('../../config/postgres').query(`
      SELECT trip.id, array_agg(r.event_id) AS ids FROM unnest($1::uuid[]) AS trip(id)
      JOIN public.blockchain_records r ON (r.entity_type='TRANSPORT' AND r.entity_id=trip.id)
        OR starts_with(r.event_id,'TRANSPORT:'||trip.id::text||':')
        OR r.event_id='TRANSPORT_RECORDED:'||trip.id::text GROUP BY trip.id`, [ids])
    return new Map(rows.map(row => [row.id, row.ids]))
  }
  async function batchVersions(batchId, number) {
    if (number === undefined) {
      const { rows } = await require('../../config/postgres').query(
        'SELECT * FROM public.batch_versions WHERE batch_id=$1 ORDER BY version_number LIMIT 2001', [batchId])
      if (rows.length > 2000) throw Object.assign(new Error('Phạm vi dữ liệu quá lớn. Vui lòng thu hẹp bộ lọc để thống kê'), { status: 422 })
      return rows
    }
    let query = db.from('batch_versions').select('*').eq('batch_id', batchId)
    if (!Number.isInteger(number) || number < 1) return []
    query = query.eq('version_number', number)
    return bounded(query.order('version_number'), 1)
  }
  return { visibleLot,findQrByLot,logs,transports,packaging,transportRegistry,batchVersions,readProofs,
    harvestsForVersions: (batchId, ids) => createSupplyRepository().harvestsForVersions(batchId, ids),
    findQr: code => result(db.from('lot_trace_codes').select('lot_id,status,issuer_organization_id,issuance_transport_id,public_expires_at,public_closed_at,publication_version').eq('trace_code',code).maybeSingle()),
    findLot: id => result(db.from('harvest_lots').select('id,batch_id,harvest_id,lot_code,quantity,provenance,blockchain_event_id').eq('id',id).maybeSingle()),
    harvest: (id, batchId) => id ? result(db.from('harvests').select('*').eq('id',id).eq('batch_id',batchId).maybeSingle()) : null,
  }
}
module.exports = { createTraceRepository }
