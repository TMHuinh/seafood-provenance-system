const postgres = require('../../config/postgres')
const { productionScope } = require('../ponds/pond-access')

const harvestRows = `SELECT to_jsonb(lot) AS lot, to_jsonb(harvest) AS harvest
  FROM public.harvest_lots lot LEFT JOIN public.harvests harvest ON harvest.id=lot.harvest_id`

function createSupplyRepository(db = postgres) {
  async function one(sql, values) { return (await db.query(sql, values)).rows[0] ?? null }
  return {
    harvestForPond(actor, farmId, pondId, batchId, lotId) {
      return one(`${productionScope} ${harvestRows}
        JOIN public.batches batch ON batch.id=lot.batch_id
        JOIN pond_scope pond ON pond.id=batch.pond_id
        WHERE pond.farm_id=$2 AND pond.id=$3 AND batch.id=$4 AND lot.id=$5 AND 'READ'=ANY(pond.permissions)`,
      [actor, farmId, pondId, batchId, lotId])
    },
    harvestByEvent(eventId, harvestId) {
      return one(`${harvestRows} WHERE lot.blockchain_event_id=$1 OR lot.harvest_id=$2
        ORDER BY (lot.blockchain_event_id=$1) DESC LIMIT 1`, [eventId, harvestId])
    },
    async harvestsForVersions(batchId, ids) {
      if (!ids.length) return []
      return (await db.query(`${harvestRows} WHERE lot.batch_id=$1 AND lot.blockchain_event_id=ANY($2::text[])`,
        [batchId, ids])).rows
    },
    transport(id, access) {
      let cte = ''
      let joins = ''
      let filter = ''
      let values = [id]
      if (access?.pondId) {
        cte = productionScope
        joins = 'JOIN public.batches batch ON batch.id=lot.batch_id JOIN pond_scope pond ON pond.id=batch.pond_id'
        filter = "AND pond.farm_id=$3 AND pond.id=$4 AND batch.id=$5 AND lot.id=$6 AND 'READ'=ANY(pond.permissions)"
        values = [access.actor, id, access.farmId, access.pondId, access.batchId, access.lotId]
      } else if (access?.handlerId) {
        filter = 'AND trip.handler_id=$2'
        values.push(access.handlerId)
      } else if (access?.recipientId) {
        filter = 'AND trip.recipient_organization_id=$2'
        values.push(access.recipientId)
      }
      return one(`${cte}
        SELECT to_jsonb(trip) AS trip, lot.batch_id AS "lotBatchId",
          COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.sequence,e.event_id)
            FROM public.transport_events e
            WHERE e.transport_id=trip.id OR starts_with(e.event_id,'TRANSPORT:'||trip.id::text||':')), '[]') AS events,
          COALESCE((SELECT jsonb_agg(r.event_id ORDER BY r.event_id)
            FROM public.blockchain_records r
            WHERE (r.entity_type='TRANSPORT' AND r.entity_id=trip.id) OR
              starts_with(r.event_id,'TRANSPORT:'||trip.id::text||':') OR
              r.event_id='TRANSPORT_RECORDED:'||trip.id::text), '[]') AS registry,
          ${access && !access.recipientId ? 'NULL::jsonb' : '(SELECT to_jsonb(p) FROM public.lot_packaging p WHERE p.transport_id=trip.id)'} AS packaging
        FROM public.transport_logs trip LEFT JOIN public.harvest_lots lot ON lot.id=trip.harvest_lot_id
        ${joins} WHERE trip.id=$${access?.pondId ? 2 : 1} ${filter}`, values)
    },
  }
}

module.exports = { createSupplyRepository }
