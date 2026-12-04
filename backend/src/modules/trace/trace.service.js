// Dependency injection keeps public projection/authorization testable without live services.
const { payloadHashes } = require('../farming-logs/farming-log-proof')
const { timeline, publicHistory } = require('./trace-log-history')
const { addQuestionTotals } = require('./trace-question-totals')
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

function createTraceService(repo, chain, { timeoutMs = 2500, now = Date.now } = {}) {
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
  async function proof(eventId, snapshot, record, { matches = hash => hash === chain.hash(snapshot), waitMs = timeoutMs } = {}) {
    const base = { recordedStatus: record?.status ?? null, transactionHash: record?.transaction_hash ?? null, checkedAt: null }
    if (!record || record.status !== 'SUCCESS') return { ...base, status: 'PENDING' }
    if (!record.contract_address) return { ...base, status: 'UNAVAILABLE' }
    let timer
    try {
      const hash = await Promise.race([
        chain.read(eventId, record.contract_address, record.chain_id),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Chain timeout')), waitMs) }),
      ])
      return { ...base, checkedAt: new Date().toISOString(),
        status: !hash ? 'UNAVAILABLE' : matches(hash) && hash === record.data_hash ? 'MATCH' : 'MISMATCH' }
    } catch { return { ...base, status: 'UNAVAILABLE' } }
    finally { clearTimeout(timer) }
  }
  async function verifyLogs(logs) {
    const pending = []
    const statuses = logs.map(({ batch_id, version, record }, index) => {
      if (record?.status !== 'SUCCESS') return 'PENDING'
      const matches = payloadHashes({ ...version, batch_id }, chain.hash, chain.hashLegacy, { strictDetails: true })
      if (record.data_hash && !matches.has(record.data_hash)) return 'MISMATCH'
      if (record.contract_address) pending.push({ index, version, record, matches })
      return 'UNAVAILABLE'
    })
    const deadline = Date.now() + timeoutMs
    let next = 0
    await Promise.all(Array.from({ length: Math.min(6, pending.length) }, async () => {
      while (next < pending.length) {
        const waitMs = deadline - Date.now()
        if (waitMs <= 0) break
        const { index, version, record, matches } = pending[next++]
        statuses[index] = (await proof(version.blockchain_event_id, null, record, {
          matches: hash => matches.has(hash), waitMs,
        })).status
      }
    }))
    return statuses
  }
  function validateTraceCode(code) {
    if (!UUID.test(String(code))) fail('Không tìm thấy mã truy xuất', 404)
  }
  async function publicTraceStatus(code) {
    validateTraceCode(code)
    const qr = await repo.findQr(code)
    if (!qr) fail('Không tìm thấy mã truy xuất', 404)
    return publicStatus(qr, now())
  }
  async function publicTrace(code, evidenceVersions, { measure = direct, history = true } = {}) {
    validateTraceCode(code)
    const qr = await measure('qr_db', () => repo.findQr(code))
    if (!qr) fail('Không tìm thấy mã truy xuất', 404)
    const initial = publicStatus(qr, now())
    if (initial !== 'ACTIVE') return { status: initial }
    const lot = await measure('lot_db', () => repo.findLot(qr.lot_id))
    if (!lot) fail('Không tìm thấy lô hàng', 404)
    const publication = [code.toLowerCase(), qr.publication_version]
    const trace = await dossier(lot, qr.issuance_transport_id ?? false, evidenceVersions, { measure, history, publication })
    const last = await measure('publication_db', () => repo.findQr(code))
    const status = last ? publicStatus(last, now()) : 'REVOKED'
    if (status !== 'ACTIVE') return { status }
    if (qr.publication_version !== last.publication_version) {
      fail('Trạng thái công khai đã thay đổi trong lúc tải hồ sơ', 503)
    }
    const result = { status, trace, ...(last.public_expires_at ? { expiresAt: last.public_expires_at } : {}) }
    evidenceVersions?.set(result, last.publication_version)
    return result
  }
  async function dossier(lot, packagingTransportId, evidenceVersions, {
    measure = direct, history = packagingTransportId !== undefined, publication,
  } = {}) {
    const versions = evidenceVersions ?? (publication ? new WeakMap() : undefined)
    // Keep source IDs and version IDs server-side, outside the public projection and the prompt.
    function identify(projection, version, kind) {
      versions?.set(projection, version)
      if (publication && version && kind) {
        const { history: _history, events: _events, ...data } = projection
        projection.sourceKey = createHash('sha256')
          .update(JSON.stringify([publication, kind, version, data])).digest('hex')
      }
      return projection
    }
    const isPublic = packagingTransportId !== undefined
    const origin = lot.provenance
    const harvestDate = origin.harvest.harvest_date
    // Harvest input is a calendar day in Vietnam, not the actual time of harvest.
    const harvestDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(harvestDate))
    const logsBefore = new Date(new Date(`${harvestDay}T00:00:00+07:00`).getTime() + 86400000).toISOString()
    const [logs, transports, packaging] = await Promise.all([
      measure('journal_db', () => repo.logs(lot.batch_id, logsBefore, { history })),
      measure('transport_db', () => repo.transports(lot.id, packagingTransportId)),
      packagingTransportId === false ? [] : measure('packaging_db', () => repo.packaging(lot.id, packagingTransportId)),
    ])
    const confirmedLogs = logs.filter(log => log.batch_id === lot.batch_id && log.lifecycle_status === 'CONFIRMED' &&
      log.version?.id === log.current_version_id && log.version.status === 'ACTIVE' &&
      (!log.id || log.version.farming_log_id === log.id) &&
      new Date(log.version.log_date) < new Date(logsBefore))
    const histories = history ? confirmedLogs.map(log => timeline(log, Date.parse(logsBefore))) : []
    const proofs = [...confirmedLogs, ...histories.flatMap(rows => rows.slice(1))]
    const verification = isPublic ? measure('journal_blockchain', () => verifyLogs(proofs)) : []
    const publicLogs = Promise.resolve(verification).then(statuses => {
      const statusesByVersion = new Map(statuses.map((status, index) => [proofs[index].version.id, status]))
      return confirmedLogs.map((log, index) => {
        const version = log.version
        const verificationStatus = statuses[index]
        const details = {}
        for (const key of DETAIL_KEYS[version.log_type] ?? []) {
          const value = scalar(version.details?.[key])
          if (value !== null) details[key] = value
        }
        const history = histories[index]?.length
          ? publicHistory(histories[index], statusesByVersion, identify) : undefined
        return identify({ type: text(version.log_type), date: text(version.log_date),
          imageUrl: imageUrl(version.image_url), details,
          blockchainStatus: log.record?.status ?? null, ...(isPublic ? { verificationStatus } : {}),
          ...(history ? { history } : {}) }, version.id, 'log')
      })
    })
    function receiverConfirmation(trip, event) {
      const confirmation = event.payload?.receiverConfirmation
      return trip.recipient_organization_id && event.event_type === 'DELIVERED' &&
        confirmation?.organizationId === trip.recipient_organization_id ? confirmation : null
    }
    const publicTransports = transports.filter(trip => trip.harvest_lot_id === lot.id &&
      (!packagingTransportId || trip.id === packagingTransportId)).map(trip => identify({
      code: text(trip.transport_code), date: text(trip.transport_date), status: text(trip.status), quantity: scalar(trip.quantity),
      receivedQuantity: scalar(trip.received_quantity),
      receiptOutcome: ['FULL', 'PARTIAL', 'REJECTED'].includes(trip.receipt_outcome) ? trip.receipt_outcome : null,
      recipientName: text(trip.recipient?.name),
      ...(isPublic && { receiptConfirmed: trip.status === 'DELIVERED' &&
        (['FULL', 'PARTIAL'].includes(trip.receipt_outcome) ||
          (trip.receipt_outcome == null && (trip.events ?? []).some(event => receiverConfirmation(trip, event)))) }),
      events: (trip.events ?? []).map(event => {
        const confirmedAt = isPublic && trip.status === 'DELIVERED' && receiverConfirmation(trip, event)?.confirmedAt
        const hasTimestamp = typeof confirmedAt === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(confirmedAt) &&
          Number.isFinite(Date.parse(confirmedAt))
        return identify({ type: text(event.event_type), date: text(event.occurred_at),
          imageUrl: imageUrl(event.payload?.deliveryReport?.proofImageUrl),
          temperature: scalar(event.payload?.temperature), trackingStatus: text(event.payload?.trackingStatus),
          blockchainStatus: text(event.blockchain_status),
          ...(hasTimestamp && { receiptConfirmedAt: confirmedAt }),
        }, event.event_id, 'event')
      }),
    }, trip.id, 'trip'))
    const [harvestProof, packagingDetails, projectedLogs] = await Promise.all([
      measure('harvest_proof_db', () => repo.proof(lot.blockchain_event_id))
        .then(record => measure('harvest_blockchain', () => proof(lot.blockchain_event_id, origin, record))),
      Promise.all(packaging.map(async ({ snapshot: item, eventId, record }) => identify({
        transportCode: text(item.transportCode), distributorName: text(item.distributorName),
        packagedDate: text(item.packagedDate), quantity: scalar(item.quantity), specification: text(item.specification),
        inspectionDate: text(item.inspectionDate), inspectionUnit: text(item.inspectionUnit),
        inspectionResult: typeof item.inspectionResult === 'string' ? item.inspectionResult.slice(0, 1000) : null,
        blockchainStatus: record?.status ?? 'PENDING',
        ...(isPublic
          ? { verificationStatus: (await proof(eventId, item, record)).status }
          : { transactionHash: record?.transaction_hash ?? null }),
      }, eventId, 'packaging'))),
      publicLogs,
    ])
    if (isPublic) delete harvestProof.transactionHash
    identify(harvestProof, lot.blockchain_event_id)
    const trace = identify({
      lotCode: text(lot.lot_code), species: text(origin.batch.species), quantity: scalar(lot.quantity), harvestDate: text(harvestDate),
      farm: { name: text(origin.farm.name), address: text(origin.farm.address) }, pond: { code: text(origin.pond.code), name: text(origin.pond.name) },
      batch: { code: text(origin.batch.batch_code), seedSource: text(origin.batch.seed_source), stockingDate: text(origin.batch.stocking_date) },
      logs: projectedLogs, transports: publicTransports, packaging: packagingDetails, proof: harvestProof,
    }, lot.id)
    if (publication) {
      trace.summaryKeys = {}
      addQuestionTotals(trace, (section, label, fields, mismatches) => {
        const excluded = mismatches.map(row => versions.get(row)).sort()
        trace.summaryKeys[label] = Object.fromEntries(Object.entries(fields).flatMap(([field, [value, rows, read]]) => {
          if (value == null || [...rows, ...mismatches].some(row => !versions.get(row))) return []
          const contributors = rows.map(row => JSON.stringify([versions.get(row), read?.(row)])).sort()
          const key = createHash('sha256')
            .update(JSON.stringify([publication[0], section, label, field, value, contributors, excluded])).digest('hex')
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
