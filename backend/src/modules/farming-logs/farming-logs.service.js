const { withTransaction } = require('../../config/postgres')
const { blockchainPayload, payloadHashes } = require('./farming-log-proof')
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
      payload: { targetEventId: prior.current_version_id, reason: explanation },
    }
  })
}

function history(profile, id) {
  validateId(id, 'Mã nhật ký')
  return repository.history(profile.id, id)
}

async function listByBatch(profile, batchId) {
  validateId(batchId, 'Mã lô nuôi (batchId)')
  const { batch, logs } = await repository.readBatch(profile.id, batchId)
  return { count: logs.length, items: logs.map(({ current_event_id, ...log }) => ({
    ...log, validation_issue: log.lifecycle_status === 'REVOKED' ? null : farmingLogIssue(log, batch),
  })) }
}

async function verify(profile, batchId) {
  validateId(batchId, 'Mã lô nuôi (batchId)')
  const { logs } = await repository.readBatch(profile.id, batchId)
  const records = await blockchain.getRecordsByBatch(batchId)
  const recordByEventId = new Map(records.map(record => [record.event_id, record]))

  const details = await Promise.all(logs.map(async (log) => {
    const validPayloadHashes = payloadHashes(log, blockchain.hashData, blockchain.hashLegacyData)
    const storedMatches = Boolean(log.data_hash) && validPayloadHashes.has(log.data_hash)
    const baseEventId = logEventId(log)
    const eventId = log.current_event_id ?? (log.current_version > 1 ? `${baseEventId}:v${log.current_version}` : baseEventId)
    const record = recordByEventId.get(eventId) ?? null
    let onChainDataHash = '', unavailable = false
    if (log.lifecycle_status === 'CONFIRMED' && record?.status === 'SUCCESS') {
      try { onChainDataHash = await blockchain.getDataHashFromContract(eventId, record.contract_address, record.chain_id) }
      catch { unavailable = true }
    }

    const issues = []
    if (log.lifecycle_status === 'CONFIRMED') {
      if (!log.data_hash) issues.push('Chưa có data_hash trên nhật ký')
      else if (!storedMatches) issues.push('Văn bản dữ liệu hiện tại không khớp data_hash đã lưu')
      if (!record) issues.push('Không có bản ghi trên blockchain_records')
      else if (record.status === 'FAILED') issues.push('Giao dịch trên blockchain đã thất bại')
      else if (record.status === 'PENDING') issues.push('Giao dịch chưa được xác nhận trên blockchain')
      else if (!validPayloadHashes.has(record.data_hash)) issues.push('data_hash của blockchain_records không khớp')
      if (unavailable) issues.push('Không thể đối soát Blockchain tại thời điểm kiểm tra')
      else if (record?.status === 'SUCCESS' && !onChainDataHash) issues.push('Không có bằng chứng trên Smart Contract')
      else if (onChainDataHash && !validPayloadHashes.has(onChainDataHash)) issues.push('data_hash trên Smart Contract không khớp dữ liệu hiện tại')
      if (onChainDataHash && log.data_hash && onChainDataHash !== log.data_hash) issues.push('data_hash trong nhật ký không khớp Smart Contract')
      if (onChainDataHash && record && onChainDataHash !== record.data_hash) issues.push('blockchain_records không khớp Smart Contract')
    }

    const mismatch = !storedMatches || (record && !validPayloadHashes.has(record.data_hash))
    const verificationStatus = log.lifecycle_status === 'DRAFT' ? 'DRAFT'
      : log.lifecycle_status === 'REVOKED' ? 'REVOKED'
      : mismatch ? 'DESYNCED'
      : !record || record.status !== 'SUCCESS' ? 'PENDING'
      : unavailable ? 'UNAVAILABLE' : issues.length ? 'DESYNCED' : 'SYNCED'
    return {
      id: log.id,
      eventId,
      logType: log.log_type,
      logDate: log.log_date,
      dataHash: log.data_hash,
      onChainDataHash: onChainDataHash || null,
      status: verificationStatus,
      issues,
      record: record
        ? {
            eventType: record.event_type,
            status: record.status,
            txHash: record.transaction_hash,
            dataHash: record.data_hash,
          }
        : null,
    }
  }))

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
