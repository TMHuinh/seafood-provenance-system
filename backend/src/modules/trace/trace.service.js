// Dependency injection keeps public projection/authorization testable without live services.
const { createTraceIntegrity, projected } = require('./trace-integrity')
const { timeline, publicHistory } = require('./trace-log-history')
const { addQuestionTotals, integrityKey } = require('./trace-question-totals')
const { createHash } = require('node:crypto')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function fail(message, status) { throw Object.assign(new Error(message), { status }) }
function direct(_, work) { return work() }
function text(value) { return typeof value === 'string' ? value.slice(0, 500) : null }
function scalar(value) { return typeof value === 'number' && Number.isFinite(value) ? value : text(value) }
function imageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com' &&
      !url.username && !url.password && !url.port && /^\/[^/]+\/image\/upload\/.+/.test(url.pathname)
      ? url.href : null
  } catch { return null }
}
const DETAIL_KEYS = {
  FEEDING: ['feedType', 'feedAmount'], MEDICINE: ['medicineName', 'dose'],
  WATER_QUALITY: ['temperature', 'salinity', 'ph', 'dissolvedOxygen'],
  ENVIRONMENT: ['temperature', 'salinity', 'ph', 'dissolvedOxygen'], MORTALITY: ['mortalityCount'],
}
const { publicStatus } = require('./qr-publication')
const publicMetadata = (qr, status) => ({
  status,
  ...(qr?.publication_version != null && { publicationVersion: qr.publication_version }),
  ...(qr?.public_expires_at && { expiresAt: qr.public_expires_at }),
})
const evidenceJson = (key, value) => ['checkedAt', 'verificationCheckedAt', 'verificationFinishedAt'].includes(key) ? undefined : value
const evidenceKey = data => createHash('sha256').update(JSON.stringify(data, evidenceJson)).digest('hex')

function createTraceService(repo, { read } = {}, { timeoutMs = 2500, now = Date.now, progressiveOptions } = {}) {
  const verifyTrace = createTraceIntegrity(repo, read, timeoutMs, progressiveOptions)
  async function visible(profile, scope) {
    if (!['farmId', 'pondId', 'id', 'lotId'].every(key => UUID.test(String(scope[key])))) fail('Không tìm thấy lô hàng', 404)
    const lot = await repo.visibleLot(profile, scope)
    if (!lot) fail('Không tìm thấy lô hàng', 404)
    return lot
  }
  function farmResult(qr, canRevokeLegacy) {
    return { qr, canIssue: false, canRevoke: canRevokeLegacy && qr?.status === 'ACTIVE' && !qr.issuer_organization_id }
  }
  function reason(input) {
    if (typeof input?.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 500) fail('Lý do thu hồi phải có 3–500 ký tự', 400)
    return input.reason.trim()
  }
  async function get(profile, scope) {
    const lot = await visible(profile, scope)
    return farmResult(await repo.findQrByLot(scope.lotId), lot.canRevokeLegacy)
  }
  async function issue() { fail('Chỉ nhà phân phối đã xác nhận nhận hàng mới được phát hành QR', 403) }
  async function revoke(profile, scope, input) {
    const lot = await visible(profile, scope)
    if (!lot.canRevokeLegacy) fail('Bạn không có quyền thu hồi mã QR này', 403)
    const value = reason(input)
    const qr = await repo.findQrByLot(scope.lotId, { legacyOnly: true })
    if (!qr) fail('Lô chưa phát hành QR', 404)
    if (qr.issuer_organization_id) fail('Chỉ tổ chức phát hành mới được thu hồi QR này', 403)
    return farmResult(await repo.revokeLegacy(profile.id, scope.lotId, value), true)
  }
  async function receiving(profile, scope, action, input) {
    if (profile.role !== 'DISTRIBUTOR' || profile.status !== true || !UUID.test(String(profile.organization_id))) {
      fail('Chỉ nhà phân phối nhận hàng đang hoạt động mới được quản lý QR', 403)
    }
    if (!UUID.test(String(scope.transportId))) fail('Không tìm thấy chuyến vận chuyển', 404)
    const args = [profile.id, scope.transportId, action, action === 'REVOKE' ? reason(input) : null]
    if (action === 'ISSUE' && input?.policy !== undefined) return repo.receivingQr(...args, undefined, input.policy)
    if (action === 'REISSUE' || (action === 'REVOKE' && input?.traceCode !== undefined)) {
      if (typeof input?.traceCode !== 'string' || !UUID.test(input.traceCode)) fail('Mã QR không hợp lệ', 400)
      return repo.receivingQr(...args, input.traceCode)
    }
    return repo.receivingQr(...args)
  }
  function validateTraceCode(code) {
    if (!UUID.test(String(code))) fail('Không tìm thấy mã truy xuất', 404)
  }
  async function publicTraceStatus(code, { metadata = false } = {}) {
    validateTraceCode(code)
    const qr = await repo.findQr(code)
    if (!qr) fail('Không tìm thấy mã truy xuất', 404)
    const status = publicStatus(qr, now())
    return metadata ? publicMetadata(qr, status) : status
  }
  async function publicTrace(code, evidenceVersions, {
    measure = direct, history = true, evidenceScopes, progressive, expectedPublication,
  } = {}) {
    validateTraceCode(code)
    const qr = await measure('qr_db', () => repo.findQr(code))
    if (!qr) fail('Không tìm thấy mã truy xuất', 404)
    const initial = publicStatus(qr, now())
    if (initial !== 'ACTIVE') return publicMetadata(qr, initial)
    const { lot_id: lotId, issuance_transport_id: shipment, issuer_organization_id: issuer, publication_version: revision } = qr
    const publicationKey = JSON.stringify([revision, lotId, shipment, issuer])
    if (expectedPublication !== undefined && expectedPublication !== publicationKey) {
      return { ...publicMetadata(qr, initial), publicationChanged: true }
    }
    if (issuer && !shipment) fail('Thiếu chuyến vận chuyển của mã truy xuất', 503)
    const lot = await measure('lot_db', () => repo.findLot(lotId))
    if (!lot || lot.id !== lotId) fail('Không tìm thấy lô hàng', 404)
    const publication = [code.toLowerCase(), revision]
    const trace = await dossier(lot, shipment ?? false, evidenceVersions, { measure, history, publication, issuer, progressive })
    const last = await measure('publication_db', () => repo.findQr(code))
    const status = last ? publicStatus(last, now()) : 'REVOKED'
    if (status !== 'ACTIVE') return publicMetadata(last, status)
    if (revision !== last.publication_version || lotId !== last.lot_id ||
        shipment !== last.issuance_transport_id || issuer !== last.issuer_organization_id) {
      fail('Trạng thái công khai đã thay đổi trong lúc tải hồ sơ', 503)
    }
    if (!trace.verificationPending) trace.verificationFinishedAt = new Date(now()).toISOString()
    const result = { ...publicMetadata(last, status), trace }
    evidenceVersions?.set(result, publicationKey)
    evidenceScopes?.set(result, shipment ? 'SHIPMENT' : 'LOT')
    return result
  }
  async function dossier(lot, shipment, evidenceVersions, {
    measure = direct, history = true, publication, issuer, progressive,
  } = {}) {
    const versions = evidenceVersions ?? (publication ? new WeakMap() : undefined)
    function identify(projection, version, kind, rowId) {
      versions?.set(projection, version)
      if (publication && version && kind) {
        const { history: _history, events: _events, ...data } = projection
        projection.sourceKey = evidenceKey([publication, kind, version, data])
        if (rowId) {
          projection.rowKey = createHash('sha256').update(JSON.stringify([publication[0], kind, rowId])).digest('hex')
        }
      }
      return projection
    }
    const isPublic = shipment !== undefined
    const snapshot = lot.provenance ?? {}
    const origin = isPublic && [[snapshot.lotId, lot.id], [snapshot.batch?.id, lot.batch_id],
      [snapshot.harvest?.batch_id, lot.batch_id], [snapshot.harvest?.id, lot.harvest_id]]
      .some(([actual, expected]) => actual != null && expected != null && actual !== expected) ? {} : snapshot
    const harvestDate = origin.harvest?.harvest_date
    const harvestRead = measure('harvest_db', () => repo.harvest?.(lot.harvest_id, lot.batch_id))
    const [journal, transports, packaging, harvest, batchVersions] = await Promise.all([
      Promise.resolve(harvestRead).then(row => {
        const savedDate = Date.parse(harvestDate)
        if (!Number.isFinite(savedDate)) return { logs: [], before: null }
        const rowDate = Date.parse(row?.harvest_date)
        const latest = isPublic && Number.isFinite(rowDate) ? Math.min(savedDate, rowDate) : savedDate
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
          .format(new Date(latest))
        const before = new Date(Date.parse(day + 'T00:00:00+07:00') + 86400000).toISOString()
        return measure('journal_db', async () => ({ logs: await repo.logs(lot.batch_id, before, { history }), before }))
      }),
      measure('transport_db', () => repo.transports(lot.id, shipment, issuer)),
      shipment === false ? [] : measure('packaging_db', () => repo.packaging(lot.id, shipment)),
      harvestRead,
      measure('batch_versions_db', () => repo.batchVersions?.(lot.batch_id, isPublic ? origin.batch?.current_version ?? null : undefined) ?? []),
    ])
    const { logs, before: logsBefore } = journal
    const confirmedLogs = logs.filter(log => log.batch_id === lot.batch_id && log.lifecycle_status === 'CONFIRMED' &&
      log.version?.id === log.current_version_id && log.version.status === 'ACTIVE' && log.version.farming_log_id === log.id &&
      new Date(log.version.log_date) < new Date(logsBefore))
    const histories = history ? confirmedLogs.map(log => timeline(log, Date.parse(logsBefore))) : []
    const trips = transports.filter(trip => trip.harvest_lot_id === lot.id && trip.batch_id === lot.batch_id &&
      (!shipment || (trip.id === shipment && (!issuer || trip.recipient_organization_id === issuer))))
      .map(trip => ({ ...trip, events: (trip.events ?? []).filter(event =>
        event.transport_id === trip.id && event.batch_id === lot.batch_id) }))
    const tripIds = new Set(trips.map(trip => trip.id))
    const packages = packaging.filter(row => tripIds.has(row.transport_id) && row.lot_id === lot.id)
    const [registry, historicalLots] = await Promise.all([
      measure('transport_registry_db', () => repo.transportRegistry?.([...tripIds]) ?? new Map()),
      isPublic ? [] : measure('harvest_versions_db', () => repo.harvestsForVersions?.(lot.batch_id,
        batchVersions.map(row => row.blockchain_event_id).filter(id => id?.startsWith('HARVEST_RECORDED:') && id !== lot.blockchain_event_id)) ?? []),
    ])
    const checks = await measure('integrity', () => verifyTrace({ lot, harvest, logs: confirmedLogs,
      histories, trips, packaging: packages, versions: batchVersions, historicalLots, registry }, progressive))

    const projectedLogs = confirmedLogs.map((log, index) => {
      const version = log.version
      const integrity = checks.logVersions.get(version.id)
      const details = {}
      for (const key of DETAIL_KEYS[version.log_type] ?? []) {
        const value = scalar(version.details?.[key])
        if (value !== null) details[key] = value
      }
      const versionHistory = histories[index]?.length
        ? publicHistory(histories[index], checks.logVersions, checks.proofs, identify) : undefined
      return identify({ type: text(version.log_type), date: text(version.log_date), imageUrl: imageUrl(version.image_url), details,
        blockchainStatus: integrity.recordingStatus, verificationStatus: integrity.verificationStatus, integrity,
        currentIntegrity: checks.currentLogs.get(log.id), ...(versionHistory ? { history: versionHistory } : {}),
      }, version.id, 'log', log.id)
    })
    function receiverConfirmation(trip, event) {
      const confirmation = scopedPayload(event)?.receiverConfirmation
      return trip.recipient_organization_id && ['DELIVERED', 'REJECTED'].includes(event.event_type) &&
        confirmation?.organizationId === trip.recipient_organization_id ? confirmation : null
    }
    function scopedPayload(event) {
      const payload = event.payload
      return isPublic && [[payload?.harvestLotId, lot.id], [payload?.transportId, event.transport_id], [payload?.batchId, lot.batch_id]]
        .some(([actual, expected]) => actual != null && actual !== expected) ? null : payload
    }
    const publicTransports = trips.map(trip => {
      const check = checks.trips.get(trip.id)
      const events = (trip.events ?? []).map((event, index) => {
        const payload = scopedPayload(event)
        const confirmedAt = receiverConfirmation(trip, event)?.confirmedAt
        const hasTimestamp = typeof confirmedAt === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(confirmedAt) &&
          Number.isFinite(Date.parse(confirmedAt))
        const integrity = projected(check.events[index]?.integrity)
        return identify({ type: text(event.event_type), date: text(event.occurred_at),
          imageUrl: imageUrl(payload?.deliveryReport?.proofImageUrl),
          temperature: scalar(payload?.temperature), trackingStatus: text(payload?.trackingStatus),
          blockchainStatus: integrity?.recordingStatus ?? text(event.blockchain_status), integrity,
          ...(hasTimestamp && { receiptConfirmedAt: confirmedAt }),
        }, event.event_id, 'event')
      })
      const receiptIndex = trip.events.findLastIndex(event => receiverConfirmation(trip, event))
      const confirmationProof = receiptIndex < 0 ? null : check.events[receiptIndex].integrity
      const receiptIntegrity = projected(check.receipt) ?? (['DELIVERED', 'REJECTED'].includes(trip.status) ? {
        scope: { kind: 'TRANSPORT_RECEIPT', fields: [] }, verificationStatus: 'UNAVAILABLE',
        reason: 'RECEIPT_PROOF_MISSING', recordingStatus: null, checkedAt: check.chain.checkedAt,
      } : null)
      const receiptConfirmationIntegrity = confirmationProof && check.receipt?.reason === 'RECEIPT_LEGACY_UNAVAILABLE'
        ? { ...projected(confirmationProof), scope: { kind: 'RECEIPT_CONFIRMATION', fields: ['status', 'receiverConfirmation'] } }
        : receiptIntegrity
      return identify({
        code: text(trip.transport_code), date: text(trip.transport_date), status: text(trip.status), quantity: scalar(trip.quantity),
        receivedQuantity: scalar(trip.received_quantity),
        receiptOutcome: ['FULL', 'PARTIAL', 'REJECTED'].includes(trip.receipt_outcome) ? trip.receipt_outcome : null,
        recipientName: text(trip.recipient?.name),
        ...(isPublic && { receiptConfirmed: trip.status === 'DELIVERED' &&
          (['FULL', 'PARTIAL'].includes(trip.receipt_outcome) ||
            (trip.receipt_outcome == null && (trip.events ?? []).some(event => receiverConfirmation(trip, event)))) }),
        chainIntegrity: projected(check.chain), currentIntegrity: projected(check.current),
        receiptIntegrity, receiptConfirmationIntegrity, events,
      }, trip.id, 'trip', trip.id)
    })
    const packagingDetails = packages.map(row => {
      const snapshot = row.snapshot ?? {}
      const item = isPublic && (snapshot.lotId !== lot.id || snapshot.transportId !== row.transport_id) ? {} : snapshot
      const result = checks.trips.get(row.transport_id)?.packaging
      const integrity = projected(result?.snapshot)
      return identify({
        transportCode: text(item.transportCode), distributorName: text(item.distributorName),
        packagedDate: text(item.packagedDate), quantity: scalar(item.quantity), specification: text(item.specification),
        inspectionDate: text(item.inspectionDate), inspectionUnit: text(item.inspectionUnit),
        inspectionResult: typeof item.inspectionResult === 'string' ? item.inspectionResult.slice(0, 1000) : null,
        blockchainStatus: integrity?.recordingStatus ?? null, verificationStatus: integrity?.verificationStatus,
        integrity, receiptIntegrity: projected(result?.receipt),
        ...(!isPublic && { transactionHash: checks.proofs.get(row.event_id)?.record?.transaction_hash ?? null }),
      }, row.event_id, 'packaging')
    })
    const harvestProof = identify({ status: checks.snapshot.verificationStatus, recordedStatus: checks.snapshot.recordingStatus,
      checkedAt: checks.snapshot.checkedAt, ...(!isPublic && { transactionHash: checks.transactionHash }) }, lot.blockchain_event_id)
    const trace = identify({
      lotCode: text(lot.lot_code), species: text(origin.batch?.species), quantity: scalar(lot.quantity), harvestDate: text(harvestDate),
      farm: { name: text(origin.farm?.name), address: text(origin.farm?.address) }, pond: { code: text(origin.pond?.code), name: text(origin.pond?.name) },
      batch: { code: text(origin.batch?.batch_code), seedSource: text(origin.batch?.seed_source), stockingDate: text(origin.batch?.stocking_date) },
      logs: projectedLogs, transports: publicTransports, packaging: packagingDetails, proof: harvestProof,
      harvestIntegrity: checks.snapshot, harvestCurrentIntegrity: checks.current,
      originIntegrity: checks.origin, batchIntegrity: checks.historicalBatch,
      ...(checks.pending && { verificationPending: true }),
      ...(isPublic && !checks.pending && checks.checkedAt && { verificationCheckedAt: checks.checkedAt }),
      ...(!isPublic && { batchVersions: checks.batchVersions }),
    }, lot.id)
    if (publication) {
      const { logs, transports, packaging, verificationPending, ...header } = trace
      trace.sourceKey = evidenceKey([publication, header])
      trace.proof.sourceKey = trace.sourceKey
      trace.snapshotKey = evidenceKey([trace.sourceKey, logs.map(row => row.sourceKey),
        transports.map(row => [row.sourceKey, row.events.map(event => event.sourceKey)]), packaging.map(row => row.sourceKey)])
      if (history) trace.historySnapshotKey = evidenceKey([trace.snapshotKey,
        logs.map(row => [row.history?.complete, row.history?.versions.map(version => version.sourceKey)])])
      trace.summaryKeys = {}
      addQuestionTotals(trace, (section, label, fields) => {
        trace.summaryKeys[label] = Object.fromEntries(Object.entries(fields).flatMap(([field, [value, rows, read]]) => {
          if (value == null || rows.some(row => !versions.get(row))) return []
          const contributors = rows.map(row => JSON.stringify([versions.get(row), read?.(row), integrityKey(row)])).sort()
          const key = createHash('sha256')
            .update(JSON.stringify([publication, section, label, field, value, contributors])).digest('hex')
          return [[field, key]]
        }))
      })
    }
    return trace
  }
  return { get, issue, revoke, publicTrace, publicTraceStatus, dossier,
    getReceiving: (profile, scope) => receiving(profile, scope, 'GET'),
    issueReceiving: (profile, scope, input) => receiving(profile, scope, 'ISSUE', input),
    reissueReceiving: (profile, scope, input) => receiving(profile, scope, 'REISSUE', input),
    revokeReceiving: (profile, scope, input) => receiving(profile, scope, 'REVOKE', input),
  }
}
module.exports = { createTraceService }
