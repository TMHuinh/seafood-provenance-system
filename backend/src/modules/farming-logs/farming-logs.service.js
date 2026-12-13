const { withTransaction } = require('../../config/postgres')
const { blockchainPayload, revocationPayload } = require('./farming-log-proof')
const { journalCurrentSource, journalVersionSource, journalRevocationSource } = require('../blockchain/integrity-payloads')
const { verifySources, presentIntegrity } = require('../blockchain/integrity.service')
const repository = require('./farming-logs.repository')
const { normalizeFarmingLogInput, validateFarmingLog, farmingLogIssue, UUID_PATTERN } = require('./farming-logs.validation')
const blockchain = require('../blockchain/blockchain.service')
const outbox = require('../blockchain/blockchain.outbox')

function httpError(message, status) {
  return Object.assign(new Error(message), { status })
}

function validateId(id, label) {
  if (!UUID_PATTERN.test(String(id))) throw httpError(`${label} không hợp lệ`, 400)
}

function logEventId(log) {
  return blockchain.buildEventId('FARMING_LOG_RECORDED', log.id)
}

async function write(work, { lifecycle = false } = {}) {
  try {
    return await withTransaction(work)
  } catch (error) {
    if (['23505', '40001', '55P03', 'PT409'].includes(error.code)) throw repository.changed()
    if (lifecycle && !error.status) {
      const status = error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : 503
      throw httpError('Không thể lưu thay đổi nhật ký', status)
    }
    throw error
  }
}

function create(profile, input) {
  const changes = normalizeFarmingLogInput(input)
  return write(async tx => {
    const { batch } = await repository.lockBatch(tx, profile.id, changes.batch_id, 'LOG_CREATE')
    if (!['GROWING', 'READY_FOR_HARVEST'].includes(batch.status)) {
      throw httpError(batch.status === 'PREPARING' ? 'Bắt đầu nuôi trước khi ghi nhật ký'
        : 'Chỉ ghi nhật ký mới cho vụ đang nuôi hoặc sẵn sàng thu hoạch', 409)
    }
    const log = await repository.create(tx, profile.id, changes)
    return { ...log, validation_issue: farmingLogIssue(log, batch) }
  })
}

async function authorizeImageUpload(profile, batchId) {
  validateId(batchId, 'Mã lô nuôi (batchId)')
  const { batch } = await repository.readBatch(profile.id, batchId, { action: 'LOG_CREATE', includeLogs: false })
  if (batch.status === 'PREPARING') throw httpError('Bắt đầu nuôi trước khi tải ảnh nhật ký', 409)
}

function update(profile, id, input) {
  validateId(id, 'Mã nhật ký')
  return write(async tx => {
    const { log: prior, batch } = await repository.lockLogChange(tx, profile.id, id, 'EDIT')
    if (batch.status === 'PREPARING') throw httpError('Bắt đầu nuôi trước khi chỉnh sửa nhật ký', 409)
    if (prior.lifecycle_status !== 'DRAFT') throw httpError('Nhật ký đã xác nhận; hãy dùng chức năng Đính chính', 409)
    const changes = normalizeFarmingLogInput({ ...input, batchId: prior.batch_id })
    const log = await repository.edit(tx, profile.id, prior, changes, logEventId(prior))
    return { ...log, validation_issue: farmingLogIssue(log, batch) }
  })
}

async function deliverCommitted(log, eventId) {
  try { await outbox.deliver(eventId) }
  catch (error) { console.error('Bằng chứng nhật ký đang chờ worker:', error.message) }
  try { return await repository.findById(log.id) ?? log } catch { return log }
}

function reason(value, action) {
  const normalized = String(value ?? '').trim()
  if (normalized.length < 3 || normalized.length > 1000) {
    throw httpError(`Lý do ${action} phải có từ 3 đến 1000 ký tự`, 400)
  }
  return normalized
}

async function transition(profile, id, operation, prepare) {
  validateId(id, 'Mã nhật ký')
  const { log, eventId } = await write(async tx => {
    const { log: prior, batch } = await repository.lockLogChange(tx, profile.id, id, operation)
    const details = prepare(prior, batch)
    const log = await repository.commitLifecycle(tx, profile.id, prior, {
      ...details, action: operation, hash: blockchain.hashData(details.payload),
    })
    return { log, eventId: details.eventId }
  }, { lifecycle: true })
  return deliverCommitted(log, eventId)
}

function confirm(profile, id) {
  return transition(profile, id, 'CONFIRM', (prior, batch) => {
    if (prior.lifecycle_status !== 'DRAFT') throw httpError('Chỉ bản nháp mới có thể xác nhận', 409)
    validateFarmingLog(prior, batch)
    return { candidate: prior, eventId: logEventId(prior), payload: blockchainPayload(prior), reason: null }
  })
}

function correct(profile, id, input) {
  return transition(profile, id, 'CORRECT', (prior, batch) => {
    if (prior.lifecycle_status !== 'CONFIRMED' || !prior.current_version_id) {
      throw httpError('Chỉ nhật ký đã xác nhận mới có thể đính chính', 409)
    }
    if (Number(input?.expectedVersion) !== prior.current_version) throw httpError('Nhật ký đã có phiên bản mới hơn', 409)
    const changes = normalizeFarmingLogInput({ ...input, batchId: prior.batch_id })
    const candidate = { ...prior, ...changes, current_version: prior.current_version + 1 }
    validateFarmingLog(candidate, batch)
    const base = logEventId(prior)
    return {
      candidate,
      reason: reason(input?.correctionReason, 'đính chính'),
      eventId: `${base}:v${candidate.current_version}`,
      competingEventId: `${base}:revoke:v${prior.current_version}`,
      payload: blockchainPayload(candidate),
      evidence: input?.evidenceUrl ?? null,
    }
  })
}

function revoke(profile, id, input) {
  return transition(profile, id, 'REVOKE', prior => {
    if (prior.lifecycle_status !== 'CONFIRMED' || !prior.current_version_id) {
      throw httpError('Nhật ký không ở trạng thái có thể thu hồi', 409)
    }
    const explanation = reason(input?.reason, 'thu hồi')
    const base = logEventId(prior)
    return {
      reason: explanation,
      eventId: `${base}:revoke:v${prior.current_version}`,
      competingEventId: `${base}:v${prior.current_version + 1}`,
      payload: revocationPayload(prior.current_version_id, explanation),
    }
  })
}

async function history(profile, id, { verify = false } = {}) {
  validateId(id, 'Mã nhật ký')
  if (!verify) return repository.history(profile.id, id)
  const { log, ...history } = await repository.history(profile.id, id, { verify })
  const versions = new Map(history.items.map(version => [version.version_number, version]))
  const currentVersion = history.items.find(version => version.id === log.current_version_id)
  const sources = history.items.map(version => journalVersionSource(log, version, versions.get(version.version_number - 1)?.id))
  const revocation = currentVersion && log.lifecycle_status === 'REVOKED' && journalRevocationSource(log, currentVersion)
  const checks = await verifySources([...sources, journalCurrentSource(log, currentVersion), ...(revocation ? [revocation] : [])])
  return {
    ...history,
    items: history.items.map((version, index) => ({ ...version, integrity: presentIntegrity(checks[index].result) })),
    currentIntegrity: presentIntegrity(checks[sources.length].result),
    revocationIntegrity: revocation ? presentIntegrity(checks.at(-1).result) : null,
  }
}

async function listByBatch(profile, batchId) {
  validateId(batchId, 'Mã lô nuôi (batchId)')
  const { batch, logs } = await repository.readBatch(profile.id, batchId)
  return { count: logs.length, items: logs.map(({ current_event_id, ...log }) => ({
    ...log, validation_issue: log.lifecycle_status === 'REVOKED' ? null : farmingLogIssue(log, batch),
  })) }
}

function integrityIssue(reason) {
  const messages = {
    PAYLOAD_HASH_MISMATCH: 'Nội dung nhật ký không khớp hash đã ghi',
    SOURCE_HASH_MISMATCH: 'Hash lưu trên nhật ký không khớp',
    VERSION_LINK_MISMATCH: 'Liên kết phiên bản nhật ký không khớp',
    RECORD_METADATA_MISMATCH: 'Thông tin bản ghi Blockchain không khớp',
    RECORD_CHAIN_MISMATCH: 'Hash bản ghi không khớp Smart Contract',
    AWAITING_RECORDING: 'Giao dịch chưa được xác nhận trên Blockchain',
    AWAITING_RETRY: 'Lần ghi gần nhất thất bại và đang chờ thử lại',
    RECORDING_FAILED: 'Giao dịch ghi Blockchain đã thất bại',
  }
  return messages[reason] ?? 'Không thể đối soát Blockchain tại thời điểm kiểm tra'
}

async function verify(profile, batchId) {
  validateId(batchId, 'Mã lô nuôi (batchId)')
  const { logs } = await repository.readBatch(profile.id, batchId, { verify: true })
  const sources = []
  const byLog = logs.map(log => {
    const current = journalCurrentSource(log, log.proof_version)
    const version = log.proof_version && journalVersionSource(log, log.proof_version, log.predecessor_id)
    const revoke = log.proof_version && log.lifecycle_status === 'REVOKED' && journalRevocationSource(log, log.proof_version)
    const indices = { current: sources.push(current) - 1 }
    if (version) indices.version = sources.push(version) - 1
    if (revoke) indices.revoke = sources.push(revoke) - 1
    return { log, indices, eventId: current.expected?.event_id ?? logEventId(log) }
  })
  const checks = await verifySources(sources)
  const details = byLog.map(({ log, indices, eventId }) => {
    const { result, record } = checks[indices.current]
    const version = checks[indices.version]?.result
    const revoke = checks[indices.revoke]?.result
    const legacy = { MATCH: 'SYNCED', MISMATCH: 'DESYNCED', PENDING: 'PENDING', UNAVAILABLE: 'UNAVAILABLE' }
    const status = ['DRAFT', 'REVOKED'].includes(log.lifecycle_status) ? log.lifecycle_status : legacy[result.verificationStatus]
    return {
      id: log.id, eventId, logType: log.log_type, logDate: log.log_date, status,
      dataHash: log.data_hash, onChainDataHash: result.hashes.onChain,
      issues: result.reason && log.lifecycle_status !== 'DRAFT' ? [integrityIssue(result.reason)] : [],
      record: record ? { eventType: record.event_type, status: record.status,
        txHash: record.transaction_hash, dataHash: record.data_hash } : null,
      currentIntegrity: presentIntegrity(result),
      versionIntegrity: version ? presentIntegrity(version) : null,
      revocationIntegrity: revoke ? presentIntegrity(revoke) : null,
    }
  })

  const summary = {
    total: details.length,
    verified: details.filter((item) => item.status === 'SYNCED').length,
    desynced: details.filter((item) => item.status === 'DESYNCED').length,
    drafts: details.filter((item) => item.status === 'DRAFT').length,
    pending: details.filter((item) => item.status === 'PENDING').length,
    unavailable: details.filter((item) => item.status === 'UNAVAILABLE').length,
    revoked: details.filter((item) => item.status === 'REVOKED').length,
  }

  return { batchId, checkedAt: new Date().toISOString(), summary, details }
}

module.exports = { create, authorizeImageUpload, history, listByBatch, verify, update, confirm, correct, revoke }
