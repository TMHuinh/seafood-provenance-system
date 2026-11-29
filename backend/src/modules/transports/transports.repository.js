const { lockPondAction, scopeMissing } = require('../ponds/pond-access')

const denied = () => Object.assign(new Error('Không có quyền thao tác trên chuyến vận chuyển'), { code: '42501' })
const conflict = () => Object.assign(new Error('Chuyến vận chuyển đã thay đổi'), { code: 'PT409' })
const invalid = () => Object.assign(new Error('Không đủ khối lượng trong lô'), { code: '22023' })

async function one(db, sql, values) { return (await db.query(sql, values)).rows[0] }

function matchesRequest(existing, requested) {
  const fields = ['batch_id', 'harvest_lot_id', 'created_by', 'recipient_organization_id', 'transport_code',
    'vehicle', 'driver', 'from_location', 'to_location', 'note', 'temperature']
  return fields.every(key => existing[key] === requested[key]) && Number(existing.quantity) === requested.quantity &&
    new Date(existing.transport_date).getTime() === new Date(requested.transport_date).getTime()
}

async function lockTransportActor(tx, actor, role) {
  const profile = await one(tx, `SELECT role, organization_id FROM public.user_profiles
    WHERE id=$1 AND status FOR SHARE`, [actor])
  if (!profile || (role && profile.role !== role)) throw denied()
  return profile
}

async function lockTrip(tx, id) {
  const row = await one(tx, 'SELECT to_jsonb(trip) AS trip FROM public.transport_logs trip WHERE id=$1 FOR UPDATE', [id])
  if (!row) throw scopeMissing()
  return row.trip
}

async function activeRecipient(tx, id) {
  const recipient = await one(tx, `SELECT organization.id FROM public.organizations organization
    WHERE organization.id=$1 AND organization.status AND EXISTS (SELECT 1 FROM public.user_profiles distributor
      WHERE distributor.organization_id=organization.id AND distributor.role='DISTRIBUTOR' AND distributor.status)`, [id])
  if (!recipient) throw Object.assign(new Error('Nhà phân phối đã ngừng hoạt động'), { code: '23514' })
}

function inTransit(trip, actor) {
  if (trip.handler_id !== actor) throw denied()
  if (trip.status !== 'IN_TRANSIT' || trip.delivery_reported_at) throw conflict()
}

function identity(trip) {
  return { transportId: trip.id, batchId: trip.batch_id, harvestLotId: trip.harvest_lot_id, transportCode: trip.transport_code }
}

async function append(tx, trip, actor, type, payload) {
  // The trip was inserted or locked in this transaction before assigning a sequence.
  const { id } = await one(tx, `WITH next AS (
    SELECT COALESCE(max(sequence),0)+1 AS value FROM public.transport_events WHERE transport_id=$1
  ) INSERT INTO public.transport_events (transport_id,batch_id,sequence,event_id,event_type,actor_id,payload)
    SELECT $1,$2,value,'TRANSPORT:'||$1::uuid::text||':'||value,$3,$4,$5 FROM next RETURNING id`,
  [trip.id, trip.batch_id, type, actor, payload])
  return { transport: trip, event_id: id }
}

function createTransportRepository(db) {
  return {
    create(request, farmId, pondId) {
      return db.withTransaction(async tx => {
        await lockPondAction(tx, request.created_by, pondId, 'TRANSPORT_CREATE', farmId)
        await activeRecipient(tx, request.recipient_organization_id)
        const lot = await one(tx, `SELECT lot.quantity FROM public.harvest_lots lot JOIN public.batches batch ON batch.id=lot.batch_id
          WHERE lot.id=$1 AND batch.id=$2 AND batch.pond_id=$3 FOR UPDATE OF lot`, [request.harvest_lot_id, request.batch_id, pondId])
        if (!lot) throw scopeMissing()
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [request.request_id])
        const latest = await one(tx, 'SELECT to_jsonb(trip) AS trip FROM public.transport_logs trip WHERE request_id=$1', [request.request_id])
        if (latest) {
          if (!matchesRequest(latest.trip, request)) throw conflict()
          return { transport: latest.trip, replayed: true }
        }
        const { fits } = await one(tx, `SELECT COALESCE(sum(quantity),0) + $2::numeric <= $3::numeric AS fits
          FROM public.transport_logs WHERE harvest_lot_id=$1 AND status<>'CANCELLED'`, [request.harvest_lot_id, request.quantity, lot.quantity])
        if (!fits) throw invalid()
        const { trip } = await one(tx, `INSERT INTO public.transport_logs AS trip
          (batch_id,harvest_lot_id,created_by,recipient_organization_id,request_id,transport_code,transport_date,
           quantity,from_location,to_location,note)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING to_jsonb(trip) AS trip`, [request.batch_id,
          request.harvest_lot_id, request.created_by, request.recipient_organization_id, request.request_id,
          request.transport_code, request.transport_date, request.quantity, request.from_location, request.to_location, request.note])
        return { ...await append(tx, trip, request.created_by, 'REQUESTED', {
          ...identity(trip), quantity: trip.quantity, status: trip.status, transportDate: trip.transport_date,
          fromLocation: trip.from_location, toLocation: trip.to_location, recipientOrganizationId: trip.recipient_organization_id,
          vehicle: trip.vehicle, driver: trip.driver, temperature: trip.temperature, note: trip.note,
        }), replayed: false }
      })
    },
    assignRecipient(actor, id, recipient) {
      return db.withTransaction(async tx => {
        const profile = await lockTransportActor(tx, actor)
        if (!['FARMER', 'ADMIN'].includes(profile.role)) throw denied()
        const scope = await one(tx, `SELECT batch.pond_id FROM public.transport_logs trip JOIN public.batches batch ON batch.id=trip.batch_id
          WHERE trip.id=$1`, [id])
        if (!scope) throw scopeMissing()
        if (profile.role !== 'ADMIN') await lockPondAction(tx, actor, scope.pond_id, 'TRANSPORT_CREATE')
        const before = await lockTrip(tx, id)
        if (before.created_by !== actor && profile.role !== 'ADMIN') throw denied()
        if (before.recipient_organization_id || ['DELIVERED', 'CANCELLED'].includes(before.status)) throw conflict()
        await activeRecipient(tx, recipient)
        const { trip } = await one(tx, `UPDATE public.transport_logs AS trip SET recipient_organization_id=$2,
          updated_at=statement_timestamp() WHERE id=$1 RETURNING to_jsonb(trip) AS trip`, [id, recipient])
        return append(tx, trip, actor, 'RECIPIENT_ASSIGNED', { transportId: trip.id, transportCode: trip.transport_code,
          recipientOrganizationId: recipient, toLocation: trip.to_location })
      })
    },
    claim(actor, id) {
      return db.withTransaction(async tx => {
        await lockTransportActor(tx, actor, 'TRANSPORTER')
        const { trip } = await one(tx, `UPDATE public.transport_logs AS trip SET handler_id=$2,claimed_at=clock_timestamp(),
          updated_at=statement_timestamp() WHERE id=$1 AND handler_id IS NULL AND status='PLANNING'
          RETURNING to_jsonb(trip) AS trip`, [id, actor]) ?? {}
        if (!trip) throw conflict()
        return append(tx, trip, actor, 'CLAIMED', { ...identity(trip), quantity: trip.quantity, claimedAt: trip.claimed_at, status: trip.status })
      })
    },
    setStatus(actor, id, { status, vehicle, driver, temperature, temperatureSupplied, evidence }) {
      return db.withTransaction(async tx => {
        await lockTransportActor(tx, actor, 'TRANSPORTER')
        const before = await lockTrip(tx, id)
        if (before.handler_id !== actor) throw denied()
        if (before.delivery_reported_at || !(before.status === 'PLANNING' ||
          (before.status === 'IN_TRANSIT' && status === 'CANCELLED'))) throw conflict()
        const { trip } = await one(tx, `UPDATE public.transport_logs AS trip SET status=$2,vehicle=COALESCE($3,vehicle),
          driver=COALESCE($4,driver),temperature=CASE WHEN $5 THEN $6::numeric ELSE temperature END,
          updated_at=statement_timestamp() WHERE id=$1 RETURNING to_jsonb(trip) AS trip`,
        [id, status, vehicle, driver, temperatureSupplied, temperature])
        return append(tx, trip, actor, status, { ...identity(trip), quantity: trip.quantity, status: trip.status,
          vehicle: trip.vehicle, driver: trip.driver, temperature: trip.temperature, fromLocation: trip.from_location,
          toLocation: trip.to_location, evidence })
      })
    },
    confirmDelivery(actor, id, receipt) {
      return db.withTransaction(async tx => {
        const profile = await lockTransportActor(tx, actor, 'DISTRIBUTOR')
        const before = await lockTrip(tx, id)
        if (!profile.organization_id || profile.organization_id !== before.recipient_organization_id) throw denied()
        if (before.status !== 'IN_TRANSIT' || !before.delivery_reported_at || !before.delivery_report) throw conflict()
        const { trip, at } = await one(tx, `UPDATE public.transport_logs AS trip SET status=$2,
          receipt_outcome=$3,received_quantity=$4,updated_at=statement_timestamp() WHERE id=$1
          RETURNING to_jsonb(trip) AS trip,to_jsonb(clock_timestamp()) AS at`, [id,
          receipt.receiptOutcome === 'REJECTED' ? 'REJECTED' : 'DELIVERED', receipt.receiptOutcome, receipt.receivedQuantity])
        return append(tx, trip, actor, trip.status, { ...identity(trip), quantity: trip.quantity, status: trip.status,
          deliveryReport: trip.delivery_report, receiverConfirmation: { organizationId: trip.recipient_organization_id,
            confirmedAt: at, outcome: receipt.receiptOutcome, receivedQuantity: receipt.receivedQuantity, note: receipt.note } })
      })
    },
    checkpoint(actor, id, { temperature, location, note }) {
      return db.withTransaction(async tx => {
        await lockTransportActor(tx, actor, 'TRANSPORTER')
        inTransit(await lockTrip(tx, id), actor)
        const { trip, at } = await one(tx, `UPDATE public.transport_logs AS trip SET temperature=$2,
          updated_at=statement_timestamp() WHERE id=$1 RETURNING to_jsonb(trip) AS trip,to_jsonb(clock_timestamp()) AS at`, [id, temperature])
        return append(tx, trip, actor, 'CHECKPOINT', { ...identity(trip), status: trip.status, temperature,
          location, note, measuredAt: at })
      })
    },
    tracking(actor, id, { trackingStatus, location, note, temperature, deliveryProofUrl }) {
      return db.withTransaction(async tx => {
        await lockTransportActor(tx, actor, 'TRANSPORTER')
        let trip = await lockTrip(tx, id)
        inTransit(trip, actor)
        const { at } = await one(tx, 'SELECT to_jsonb(clock_timestamp()) AS at')
        const reported = trackingStatus === 'DELIVERED_REPORTED'
        const deliveryReport = reported ? { reportedBy: actor, reportedAt: at, trackingStatus, location,
          temperature, note, proofImageUrl: deliveryProofUrl } : null
        if (reported) {
          const saved = await one(tx, `UPDATE public.transport_logs AS trip SET delivery_reported_at=$2,delivery_reported_by=$3,
            delivery_report=$4,updated_at=statement_timestamp() WHERE id=$1 RETURNING to_jsonb(trip) AS trip`, [id, at, actor, deliveryReport])
          trip = saved.trip
        }
        return append(tx, trip, actor, 'TRACKING_UPDATE', { ...identity(trip), trackingStatus, location, temperature,
          note, awaitingRecipientConfirmation: reported, deliveryReport, updatedAt: at })
      })
    },
  }
}

module.exports = { createTransportRepository, matchesRequest }
