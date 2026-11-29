const supabase = require('../../config/supabase')

const LOG_FIELDS =
  'id, batch_id, created_by, log_date, log_type, details, image_url, data_hash, tx_hash, current_version, current_version_id, lifecycle_status, created_at, updated_at,' +
  'author:user_profiles!farming_logs_created_by_fkey(full_name),' +
  'confirmation:farming_log_versions!farming_logs_current_version_id_fkey(confirmed_at,confirmed_by,confirmer:user_profiles!farming_log_versions_confirmed_by_fkey(full_name))'

function projectLog(row) {
  if (!row) return null
  const { author, confirmation, ...log } = row
  return {
    ...log,
    author_name: author?.full_name ?? null,
    confirmed_at: confirmation?.confirmed_at ?? null,
    confirmed_by: confirmation?.confirmed_by ?? null,
    confirmer_name: confirmation?.confirmer?.full_name ?? null,
  }
}

async function create(userId, logData) {
  return callWriteRpc('create_farming_log_draft', {
    p_actor: userId, p_batch: logData.batch_id, p_date: logData.log_date,
    p_type: logData.log_type, p_details: logData.details, p_image: logData.image_url,
  })
}

async function callWriteRpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error?.code === 'P0002') {
    throw Object.assign(new Error('Không tìm thấy nhật ký nuôi'), { status: 404 })
  }
  if (error?.code === 'PT409') {
    throw Object.assign(new Error('Nhật ký đã thay đổi hoặc đang chờ chứng thực. Vui lòng tải lại trước khi thao tác'), { status: 409 })
  }
  if (error) throw error
  return data
}

async function findById(id) {
  const { data, error } = await supabase
    .from('farming_logs')
    .select(LOG_FIELDS)
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return projectLog(data)
}

async function findCurrentVersions(ids) {
  const rows = []
  const unique = [...new Set(ids.filter(Boolean))]
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabase.from('farming_log_versions').select('id,blockchain_event_id').in('id', unique.slice(i, i + 100))
    if (error) throw error
    rows.push(...data)
  }
  return rows
}

function applyChange(actor, log, operation, { changes = null, version = null, reason = null } = {}) {
  return callWriteRpc('apply_farming_log_change', {
    p_actor: actor, p_log: log.id, p_updated_at: log.updated_at, p_mode: operation,
    p_changes: changes, p_version: version, p_reason: reason,
  })
}

async function commitLifecycle(log, actor, action, changes, reason, payload, hash, evidence = null) {
  const { data, error } = await supabase.rpc('commit_farming_log', {
    p_id: log.id, p_actor: actor, p_action: action,
    p_expected_version: log.current_version, p_expected_updated: log.updated_at,
    p_changes: changes, p_reason: reason, p_payload: payload, p_hash: hash, p_evidence: evidence,
  })
  if (error) {
    const status = ['40001', 'PT409', '23505'].includes(error.code) ? 409 : error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : 503
    throw Object.assign(new Error(status === 409 ? 'Nhật ký đã thay đổi. Vui lòng tải lại trước khi thao tác' : 'Không thể lưu thay đổi nhật ký'), { status })
  }
  return data
}

async function findVersions(logId, maxVersion) {
  const { data, error } = await supabase.from('farming_log_versions').select('*').eq('farming_log_id', logId).order('version_number', { ascending: false })
    .lte('version_number', maxVersion)
  if (error) throw error
  return data ?? []
}

async function findAllByBatch(batchId) {
  const { data, error } = await supabase
    .from('farming_logs')
    .select(LOG_FIELDS)
    .eq('batch_id', batchId)
    .order('log_date', { ascending: false })

  if (error) throw error
  return (data ?? []).map(projectLog)
}

module.exports = { findCurrentVersions, create, findById, applyChange, commitLifecycle, findVersions, findAllByBatch }
