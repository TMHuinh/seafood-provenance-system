const { UUID } = require('../lots/lots.validation')
const { readProofs, batchVersion, journalVersion } = require('../blockchain/integrity.repository')
const { batchVersionSource, journalVersionSource, journalCurrentSource, journalRevocationSource } =
  require('../blockchain/integrity-payloads')
const { verifySources, verifyIntegrity } = require('../blockchain/integrity.service')
const { adminSupplyEvidence } = require('../blockchain/supply-integrity.service')

async function inspectEvidence(eventId, queueStatus, read) {
  const supply = await adminSupplyEvidence(eventId, read)
  if (supply) return supply
  const [eventType, entityId, revision, last, ...extra] = eventId.split(':')
  const revoked = revision === 'revoke'
  const suffix = revoked ? last : revision
  const number = suffix == null ? 1 : /^v[1-9]\d*$/.test(suffix) ? Number(suffix.slice(1)) : 0
  const valid = UUID.test(entityId ?? '') && number > 0 && number <= 2147483647 &&
    !extra.length && (revoked ? last != null : last == null)
  let sources = []
  let labels = []
  let scope = 'RECORD_ONLY'
  if (valid && (eventType === 'BATCH_CREATED' || eventType === 'BATCH_CORRECTED')) {
    scope = 'BATCH_VERSION'
    const row = await batchVersion(entityId, number)
    if (row) {
      const source = batchVersionSource(row.version, { batchId: entityId, ...row })
      sources = source.expected?.event_id === eventId ? [source] :
        [{ scope: { kind: scope, fields: [] }, invalid: 'VERSION_LINK_MISMATCH', lookupId: eventId }]
    }
  } else if (valid && eventType === 'FARMING_LOG_RECORDED') {
    scope = revoked ? 'LOG_REVOCATION' : 'LOG_VERSION'
    const row = await journalVersion(entityId, number)
    if (row?.version) {
      const { log, version, predecessorId } = row
      const original = journalVersionSource(log, version, predecessorId)
      const source = revoked ? journalRevocationSource(log, version) : original
      if (source.expected.event_id === eventId) {
        sources = [source]
        if (revoked) { sources.push(original); labels.push('originalIntegrity') }
        if (log.current_version === number) {
          sources.push(journalCurrentSource(log, version))
          labels.push('currentIntegrity')
        }
      } else sources = [{ scope: { kind: scope, fields: [] }, invalid: 'VERSION_LINK_MISMATCH', lookupId: eventId }]
    }
  }
  if (!sources.length) {
    const evidence = (await readProofs([eventId])).get(eventId)
    const unavailable = scope === 'RECORD_ONLY' ? 'RESOLVER_UNSUPPORTED' : 'PAYLOAD_UNAVAILABLE'
    return verifyIntegrity({ scope: { kind: scope, fields: [] }, unavailable },
      { record: evidence?.record, queuedStatus: evidence?.queuedStatus ?? queueStatus }, read)
  }
  const [primary, ...related] = await verifySources(sources, read)
  return { ...primary.result, ...Object.fromEntries(labels.map((label, index) => [label, related[index].result])) }
}

module.exports = { inspectEvidence }
