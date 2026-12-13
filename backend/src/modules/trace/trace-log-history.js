const numericFields = {
  FEEDING: ['feedAmount'],
  WATER_QUALITY: ['temperature', 'salinity', 'ph', 'dissolvedOxygen'],
  ENVIRONMENT: ['temperature', 'salinity', 'ph', 'dissolvedOxygen'],
  MORTALITY: ['mortalityCount'],
}

function timeline(log, cutoff) {
  const current = log.version
  if (current.farming_log_id !== log.id || !Number.isInteger(current.version_number) || current.version_number < 1 ||
    !Number.isFinite(Date.parse(current.confirmed_at))) return []
  const rows = [{ batch_id: log.batch_id, version: current, record: log.record }]
  const previous = new Map((log.previousVersions ?? []).map(row => [row.version.id, row]))
  let next = current
  while (next.supersedes_version_id && next.version_number > 1) {
    const row = previous.get(next.supersedes_version_id)
    const version = row?.version
    if (!version || version.farming_log_id !== log.id || version.status !== 'SUPERSEDED' ||
      version.version_number !== next.version_number - 1 || !Number.isFinite(Date.parse(version.confirmed_at)) ||
      !version.log_date || !(Date.parse(version.log_date) < cutoff)) break
    rows.push({ ...row, batch_id: log.batch_id })
    next = version
  }
  return rows
}

function measurements(version) {
  return Object.fromEntries((numericFields[version.log_type] ?? [])
    .filter(key => Number.isFinite(version.details?.[key]))
    .map(key => [key, version.details[key]]))
}

function publicHistory(rows, checks, proofs, identify) {
  const complete = rows.length > 0 && rows.at(-1).version.version_number === 1
  return {
    complete,
    versions: rows.map(({ version }, i) => {
      const predecessor = rows[i + 1]?.version
      const integrity = checks.get(version.id)
      const priorIntegrity = predecessor && checks.get(predecessor.id)
      const available = proofs.get(version.blockchain_event_id)
      const values = measurements(version)
      const before = predecessor ? measurements(predecessor) : null
      const changes = before ? [...new Set([...Object.keys(before), ...Object.keys(values)])]
        .filter(key => before[key] !== values[key])
        .map(field => ({ field, before: before[field] ?? null, after: values[field] ?? null })) : []
      const summary = version.version_number === 1 ? null
        : changes.length ? `Đính chính ${changes.length} chỉ số kỹ thuật công khai.`
          : predecessor ? 'Chưa ghi nhận thay đổi chỉ số kỹ thuật công khai.' : 'Thiếu phiên bản trước để đối chiếu thay đổi.'
      return identify({
        number: version.version_number, status: i === 0 ? 'ACTIVE' : 'SUPERSEDED',
        confirmedAt: Number.isFinite(Date.parse(version.confirmed_at)) ? version.confirmed_at : null,
        logDate: version.log_date, verificationStatus: integrity.reason === 'RECORD_MISSING' && !available?.record && !available?.queuedStatus
          ? 'MISSING' : integrity.verificationStatus,
        blockchainStatus: integrity.recordingStatus, integrity,
        changeVerificationStatus: predecessor
          ? ['MISMATCH', 'UNAVAILABLE', 'VERIFYING', 'PENDING'].find(status =>
            [integrity.verificationStatus, priorIntegrity?.verificationStatus].includes(status)) ?? 'MATCH'
          : 'UNAVAILABLE',
        measurements: values, changes, summary,
      }, [rows[0].version.id, version.id, predecessor?.id, complete], 'version')
    }),
  }
}

module.exports = { timeline, publicHistory }
