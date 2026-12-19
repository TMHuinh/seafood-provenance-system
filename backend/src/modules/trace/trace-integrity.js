const { verifyProofs, presentIntegrity } = require('../blockchain/integrity.service')
const { readIntegrityHash, deadlineExpired } = require('../blockchain/integrity-reader')
const { harvestSource, batchVersionSource, journalVersionSource, journalCurrentSource } = require('../blockchain/integrity-payloads')
const { harvestProjection, transportSources, transportResults } = require('../blockchain/supply-integrity.service')
const { projectedFields } = require('../transports/transport-projection')
const { createProgressiveReader } = require('./trace-progressive')

async function boundedVerification(tasks, loadProofs, read, timeoutMs, progressive) {
  const controller = new AbortController()
  const { signal } = controller
  const deadlineAt = performance.now() + timeoutMs
  const expired = Symbol('expired')
  let expire
  const timer = setTimeout(() => { expire(expired); controller.abort() }, timeoutMs)
  const deadline = new Promise(resolve => { expire = resolve })
  const unavailable = Object.assign(new Error('Dossier verification deadline'), { integrityReason: 'DOSSIER_DEADLINE' })
  async function readBeforeDeadline(...args) {
    if (progressive) return read(...args, { signal, deadlineAt,
      waitUntil: ['wait', 'recheck'].includes(progressive) ? deadline : undefined,
      recheck: progressive === 'recheck', poll: progressive === 'poll', restart: progressive === true })
    if (deadlineExpired(signal, deadlineAt)) throw unavailable
    const value = await Promise.race([read(...args, { signal, deadlineAt }), deadline])
    if (value === expired || deadlineExpired(signal, deadlineAt)) throw unavailable
    return value
  }
  try {
    let proofs = new Map()
    let failure
    try {
      const loaded = await Promise.race([loadProofs(), deadline])
      if (loaded === expired) failure = 'DOSSIER_DEADLINE'
      else proofs = loaded
    } catch { failure = 'PROOF_RECORDS_UNAVAILABLE' }
    const checks = await verifyProofs(tasks, proofs, readBeforeDeadline, progressive)
    const fallback = progressive && failure === 'DOSSIER_DEADLINE'
      ? { verificationStatus: 'VERIFYING', reason: 'VERIFICATION_IN_PROGRESS', checkedAt: null }
      : { verificationStatus: 'UNAVAILABLE', reason: failure }
    for (const [index, { result }] of checks.entries()) {
      tasks[index].result = failure && result.verificationStatus !== 'MISMATCH'
        ? { ...result, ...fallback } : result
    }
    return proofs
  } finally { clearTimeout(timer) }
}

function projected(check) {
  if (!check) return null
  const { differences: _fields, ...result } = presentIntegrity(check)
  const privateFields = /(?:^|\.)(?:actorId|created_by|correctedBy|correctionReason|confirmedAt|harvest\.note|handler_id|claimed_at|delivery_reported_by|schema|event_id|eventId|transportId|recipient_organization_id|blockchain_records|batch_lot_transport|lot\.batch_id|lotId)$/
  const publicNames = { previous_hash: 'linkage', previousHash: 'linkage', payload: 'eventData' }
  return { ...result, scope: { ...result.scope,
    fields: result.scope.fields.filter(field => !privateFields.test(field)).map(field => publicNames[field] ?? field) } }
}

function missing(kind, fields, reason = 'PAYLOAD_UNAVAILABLE') {
  return { scope: { kind, fields }, verificationStatus: 'UNAVAILABLE', reason, checkedAt: null, recordingStatus: null }
}

function createTraceIntegrity(repo, read = readIntegrityHash, timeoutMs = 2500, progressiveOptions) {
  const progressiveReader = createProgressiveReader(read, progressiveOptions)
  return async function verify({ lot, harvest, logs, histories, trips, packaging, versions, historicalLots, registry }, progressive) {
    const origin = lot.provenance ?? {}
    const tasks = []
    function add(source, priority) {
      const task = { source, priority, id: source.lookupId ?? source.expected?.event_id }
      tasks.push(task)
      return task
    }
    const source = harvestSource(lot)
    if (lot.harvest_id && origin.harvest?.id && lot.harvest_id !== origin.harvest.id) {
      source.invalid = 'HARVEST_LINK_MISMATCH'
    }
    if (source.invalid) source.lookupId = lot.harvest_id ? `HARVEST_RECORDED:${lot.harvest_id}` : ''
    const harvestTask = add(source, 0)
    const byTrip = new Map(packaging.map(row => [row.transport_id, row]))
    const transportTasks = trips.map(trip => {
      const bundle = { trip, events: trip.events ?? [], lotBatchId: lot.batch_id,
        registry: registry.get(trip.id) ?? [], packaging: byTrip.get(trip.id) }
      return { bundle, tasks: transportSources(bundle).map((source, index) => add(source,
        !bundle.events[index] || ['DELIVERED', 'REJECTED'].includes(bundle.events[index].event_type) ? 1 : 3)) }
    })
    const logVersions = new Map()
    const currentLogs = new Map()
    const journal = (log, version, predecessorId) => {
      const linked = version.predecessor
      const complete = typeof linked?.id === 'string' && typeof linked.farming_log_id === 'string' &&
        Number.isInteger(linked.version_number)
      const prior = !complete ? predecessorId
        : linked.farming_log_id === log.id && linked.version_number === version.version_number - 1 ? linked.id : null
      logVersions.set(version.id, add(journalVersionSource(log, version, prior), 4))
    }
    for (const [i, log] of logs.entries()) {
      const rows = histories[i] ?? []
      journal(log, log.version, rows[1]?.version.id)
      for (let j = 1; j < rows.length; j++) journal(log, rows[j].version, rows[j + 1]?.version.id)
      currentLogs.set(log.id, add(journalCurrentSource(log, log.version), 4))
    }
    const byEvent = new Map(historicalLots.map(row => [row.lot.blockchain_event_id, row.lot]))
    byEvent.set(lot.blockchain_event_id, lot)
    const batchTasks = versions.map(version => {
      const eventId = version.blockchain_event_id
      const referencedHarvest = eventId?.startsWith('HARVEST_RECORDED:') && byEvent.get(eventId)
      return { version, task: referencedHarvest
        ? add(harvestSource(referencedHarvest, 'HARVEST_EVIDENCE'), 2)
        : add(batchVersionSource(version, { batchId: lot.batch_id,
          farmId: origin.farm?.id, pondId: origin.pond?.id }), 2) }
    })
    const proofs = await boundedVerification(tasks.sort((a, b) => a.priority - b.priority),
      () => repo.readProofs?.([...new Set(tasks.map(task => task.id).filter(Boolean))]) ?? new Map(),
      progressive ? progressiveReader : read, timeoutMs, progressive)
    const checkedAt = tasks.reduce((latest, { result }) =>
      ['MATCH', 'MISMATCH'].includes(result.verificationStatus) && result.checkedAt > (latest ?? '')
        ? result.checkedAt : latest, null)
    const snapshot = projected(harvestTask.result)
    const current = lot.harvest_id === undefined && harvest === undefined
      ? missing('HARVEST_CURRENT', ['lot_code', 'quantity'])
      : projected(harvestProjection({ lot, harvest }, harvestTask.result))
    const historicalVersion = batchTasks.find(({ version }) => version.version_number === origin.batch?.current_version)
    const batchFields = ['batch_code', 'species', 'seed_source', 'stocking_date']
    const batchProof = historicalVersion?.task.result
    let historicalBatch = batchProof && batchProof.scope.kind !== 'HARVEST_EVIDENCE'
      ? projected(batchProof) : missing('TRACE_BATCH', batchFields, 'HISTORICAL_BATCH_UNAVAILABLE')
    if (historicalVersion && batchProof.scope.kind !== 'HARVEST_EVIDENCE' && historicalVersion.version.snapshot) {
      const expected = Object.fromEntries(batchFields.map(key => [key, historicalVersion.version.snapshot[key]]))
      if (projectedFields(origin.batch, expected).length) {
        historicalBatch = { ...historicalBatch, scope: { kind: 'TRACE_BATCH', fields: batchFields },
          verificationStatus: 'MISMATCH', reason: 'HISTORICAL_BATCH_MISMATCH' }
      }
    }
    return {
      snapshot, current, historicalBatch, checkedAt, pending: tasks.some(task => task.result.verificationStatus === 'VERIFYING'),
      origin: { ...snapshot, scope: { kind: 'HARVEST_ORIGIN', fields: ['farm', 'pond', 'batch'] } },
      transactionHash: proofs.get(harvestTask.id)?.record?.transaction_hash ?? null,
      logVersions: new Map([...logVersions].map(([id, task]) => [id, projected(task.result)])),
      currentLogs: new Map([...currentLogs].map(([id, task]) => [id, projected(task.result)])),
      trips: new Map(transportTasks.map(({ bundle, tasks: checks }) =>
        [bundle.trip.id, transportResults(bundle, checks.map(check => check.result))])),
      batchVersions: batchTasks.map(({ version, task }) => ({
        version_number: version.version_number, correction_reason: version.correction_reason,
        created_at: version.created_at, integrity: projected(task.result),
      })),
      proofs,
    }
  }
}

module.exports = { createTraceIntegrity, projected, boundedVerification }
