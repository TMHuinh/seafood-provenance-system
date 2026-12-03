const { lockPondAction } = require('../ponds/pond-access')
const { publicationExpiry, nextPublication } = require('../trace/qr-publication')

const vietnamDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
const fail = (message, status) => { throw Object.assign(new Error(message), { status }) }

async function one(db, sql, values) {
  return (await db.query(sql, values)).rows[0] ?? null
}

async function receivedTrip(db, actor, transport, lock) {
  const profile = await one(db, `
    SELECT role,status,organization_id FROM public.user_profiles WHERE id = $1 ${lock ? 'FOR SHARE' : ''}
  `, [actor])
  if (profile?.role !== 'DISTRIBUTOR' || !profile.status || !profile.organization_id) {
    fail('Chỉ nhà phân phối đang hoạt động được quản lý chuyến nhận hàng', 403)
  }
  const org = await one(db, `
    SELECT name,status FROM public.organizations WHERE id = $1 ${lock ? 'FOR SHARE' : ''}
  `, [profile.organization_id])
  if (!org?.status) fail('Tổ chức nhận hàng hiện chưa hoạt động', 403)
  const trip = await one(db, `
    SELECT id,status,recipient_organization_id,harvest_lot_id,batch_id,transport_code,received_quantity,quantity
    FROM public.transport_logs WHERE id = $1 AND recipient_organization_id = $2 ${lock ? 'FOR NO KEY UPDATE' : ''}
  `, [transport, profile.organization_id])
  if (!trip) fail('Không tìm thấy chuyến nhận hàng', 404)
  if (trip.status !== 'DELIVERED') fail('Chuyến chưa được xác nhận nhận hàng', 409)
  const receipt = await one(db, `
    SELECT occurred_at FROM public.transport_events
    WHERE transport_id = $1 AND event_type = 'DELIVERED'
      AND payload #>> '{receiverConfirmation,organizationId}' = $2::text
    ORDER BY sequence DESC LIMIT 1
  `, [trip.id, profile.organization_id])
  if (!receipt) fail('Chuyến chưa được xác nhận nhận hàng', 409)
  return { trip, org, receipt }
}

function packagingInput(input, trip, receipt, now) {
  const start = vietnamDate.format(new Date(receipt.occurred_at))
  const today = vietnamDate.format(now)
  const validDate = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < start || value > today) return false
    const date = new Date(`${value}T00:00:00Z`)
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  }
  const { packagedDate, inspectionDate, quantity } = input
  if (!validDate(packagedDate) || !validDate(inspectionDate) || !Number.isFinite(quantity) || quantity <= 0 ||
    Math.round(quantity * 100) / 100 !== quantity || quantity > Number(trip.received_quantity ?? trip.quantity ?? 0)) {
    fail('Kiểm tra ngày đóng gói, ngày kiểm định và khối lượng thực nhận', 400)
  }
  const snapshot = { packagedDate, inspectionDate, quantity }
  for (const [key, max] of [['specification', 200], ['inspectionUnit', 200], ['inspectionResult', 1000]]) {
    const value = typeof input[key] === 'string' ? input[key].trim() : ''
    if (!value || value.length > max) fail('Vui lòng nhập quy cách, đơn vị và kết quả kiểm định hợp lệ', 400)
    snapshot[key] = value
  }
  return snapshot
}

async function currentQr(db, id, { legacy = false, lock = false } = {}) {
  const row = await one(db, `
    SELECT to_jsonb(qr) AS qr FROM public.lot_trace_codes qr
    WHERE ${legacy ? 'lot_id = $1 AND issuance_transport_id IS NULL' : 'issuance_transport_id = $1'}
    ORDER BY status,created_at DESC,trace_code DESC LIMIT 1 ${lock ? 'FOR UPDATE' : ''}
  `, [id])
  return row?.qr ?? null
}

function projectQr(qr, issuer) {
  if (!qr) return null
  const { issued_by, issuance_transport_id, ...data } = qr
  return { ...data, issuer }
}

async function revokeQr(db, qr, reason) {
  if (qr.status === 'REVOKED') return qr
  const updated = await one(db, `
    UPDATE public.lot_trace_codes AS qr SET status = 'REVOKED',revoked_at = clock_timestamp(),revocation_reason = $2
    WHERE trace_code = $1 AND status = 'ACTIVE' RETURNING to_jsonb(qr) AS qr
  `, [qr.trace_code, reason])
  if (!updated) fail('Mã QR đã thay đổi. Vui lòng tải lại trước khi tiếp tục', 409)
  return updated.qr
}

async function auditPublication(tx, actor, code, operation, before, after, policy) {
  await tx.query(`
    INSERT INTO public.audit_logs(user_id, entity_type, entity_id, action, old_data, new_data)
    VALUES ($1, 'QR_PUBLICATION', $2, 'UPDATE', $3, $4)
  `, [actor, code, before, { ...after, operation, policy: policy ?? null }])
}

function createReceivingService({
  db = require('../../config/postgres'), now = () => new Date(), lockAction = lockPondAction,
} = {}) {
  async function packaging(actor, transport, input = null) {
    const write = input !== null
    const work = async tx => {
      const { trip, org, receipt } = await receivedTrip(tx, actor, transport, write)
      const current = await one(tx, 'SELECT snapshot FROM public.lot_packaging WHERE transport_id = $1', [trip.id])
      if (!write) return current?.snapshot ?? null
      const time = now()
      const values = packagingInput(input, trip, receipt, time)
      if (current) {
        if (!Object.entries(values).every(([key, value]) => current.snapshot[key] === value)) {
          fail('Chuyến hoặc hồ sơ đóng gói đã thay đổi. Vui lòng tải lại', 409)
        }
        return current.snapshot
      }
      const snapshot = { ...values, lotId: trip.harvest_lot_id, transportId: trip.id,
        transportCode: trip.transport_code, distributorName: org.name, confirmedAt: time.toISOString() }
      const eventId = 'QUALITY_INSPECTION_RECORDED:' + trip.id
      await tx.query(`
        INSERT INTO public.lot_packaging(transport_id,lot_id,event_id,snapshot) VALUES($1,$2,$3,$4)
      `, [trip.id, trip.harvest_lot_id, eventId, snapshot])
      await tx.query(`
        INSERT INTO public.blockchain_outbox(event_id,batch_id,entity_type,entity_id,event_type,payload)
        VALUES($1,$2,'LOT_PACKAGING',$3,'QUALITY_INSPECTION_RECORDED',$4)
      `, [eventId, trip.batch_id, trip.id, snapshot])
      return snapshot
    }
    return write ? db.withTransaction(work) : work(db)
  }

  async function receivingQr(actor, transport, action, reason, traceCode, policy) {
    const write = action !== 'GET'
    const work = async tx => {
      const { trip, org } = await receivedTrip(tx, actor, transport, write)
      const packaged = await one(tx, 'SELECT transport_id FROM public.lot_packaging WHERE transport_id = $1', [trip.id])
      let qr = await currentQr(tx, trip.id, { lock: write })
      if ((action === 'ISSUE' || action === 'REISSUE') && !packaged) {
        fail('Hãy xác nhận đóng gói và kiểm định trước khi phát hành QR', 412)
      }
      if (action === 'REVOKE' || action === 'REISSUE') {
        if (!qr) fail('Không tìm thấy mã QR', 404)
        if (qr.issuer_organization_id !== trip.recipient_organization_id) fail('Bạn không có quyền quản lý mã QR này', 403)
        if (traceCode !== qr.trace_code && (traceCode !== undefined || action === 'REISSUE' ||
          await one(tx, `
            SELECT 1 FROM public.lot_trace_codes WHERE issuance_transport_id = $1 AND trace_code <> $2 LIMIT 1
          `, [trip.id, qr.trace_code]))) {
          fail('Mã QR đã thay đổi. Vui lòng tải lại trước khi tiếp tục', 409)
        }
      }
      if (action === 'REISSUE' && qr.status !== 'REVOKED') fail('Mã QR hiện vẫn đang hoạt động', 409)
      if (action === 'REISSUE' || (action === 'ISSUE' && !qr)) {
        const issuedAt = now()
        const expiresAt = policy === undefined ? null : publicationExpiry(policy, issuedAt)
        const inserted = await one(tx, `
          INSERT INTO public.lot_trace_codes AS qr(lot_id,issued_by,issuer_organization_id,issuance_transport_id,created_at,public_expires_at)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING to_jsonb(qr) AS qr
        `, [trip.harvest_lot_id, actor, trip.recipient_organization_id, trip.id, issuedAt, expiresAt])
        qr = inserted.qr
        if (policy !== undefined) await auditPublication(tx, actor, qr.trace_code, 'ISSUE', null, { expiresAt }, policy)
      } else if (action === 'REVOKE') {
        qr = await revokeQr(tx, qr, reason)
      }
      const publisher = qr?.issuer_organization_id === trip.recipient_organization_id
      const issuer = qr && (publisher ? { name: org.name } :
        await one(tx, 'SELECT name FROM public.organizations WHERE id = $1', [qr.issuer_organization_id]))
      return { qr: projectQr(qr, issuer), canIssue: Boolean(packaged) && !qr,
        canRevoke: publisher && qr.status === 'ACTIVE', canReissue: Boolean(packaged) && publisher && qr.status === 'REVOKED' }
    }
    return write ? db.withTransaction(work) : work(db)
  }

  async function updatePublication(actor, transport, code, action, input) {
    return db.withTransaction(async tx => {
      const { trip } = await receivedTrip(tx, actor, transport, true)
      const qr = await currentQr(tx, trip.id, { lock: true })
      if (qr?.trace_code !== code || qr.issuer_organization_id !== trip.recipient_organization_id) {
        fail('Không tìm thấy mã QR trong phạm vi quản lý', 404)
      }
      const next = nextPublication(action, qr, input, now())
      const updated = await one(tx, `
        UPDATE public.lot_trace_codes AS qr
        SET public_expires_at = $2, public_closed_at = $3, publication_version = publication_version + 1
        WHERE trace_code = $1 RETURNING to_jsonb(qr) AS qr
      `, [code, next.expiresAt, next.closedAt])
      await auditPublication(tx, actor, code, action, {
        expiresAt: qr.public_expires_at, closedAt: qr.public_closed_at,
      }, next, input.policy)
      return projectQr(updated.qr, null)
    })
  }

  async function revokeLegacy(actor, lot, reason) {
    return db.withTransaction(async tx => {
      const scope = await one(tx, `
        SELECT b.pond_id,p.farm_id FROM public.harvest_lots l
        JOIN public.batches b ON b.id = l.batch_id JOIN public.ponds p ON p.id = b.pond_id
        WHERE l.id = $1
      `, [lot])
      if (!scope) fail('Bạn không có quyền thu hồi mã QR này', 403)
      try {
        await lockAction(tx, actor, scope.pond_id, 'MANAGE', scope.farm_id)
      } catch (error) {
        if (error.code === 'P0002') fail('Bạn không có quyền thu hồi mã QR này', 403)
        throw error
      }
      const qr = await currentQr(tx, lot, { legacy: true, lock: true })
      if (!qr) fail('Không tìm thấy mã QR', 404)
      if (qr.issuer_organization_id !== null) fail('Bạn không có quyền thu hồi mã QR này', 403)
      const value = typeof reason === 'string' ? reason.trim() : ''
      if (value.length < 3 || value.length > 500) fail('Lý do thu hồi phải có 3–500 ký tự', 400)
      return projectQr(await revokeQr(tx, qr, value), null)
    })
  }

  return { packaging, receivingQr, revokeLegacy, updatePublication }
}

module.exports = { ...createReceivingService(), createReceivingService }
