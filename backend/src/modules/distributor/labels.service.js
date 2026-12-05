const { isDeepStrictEqual } = require('node:util')
const { createHash } = require('node:crypto')
const { db, identifier, fail, scope } = require('./distributor.repository')
const { publicStatus } = require('../trace/qr-publication')
const { publicTraceUrl } = require('../trace/public-trace-url')

const measurement = (value, min, max, scale) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
    Math.round(value * scale) / scale !== value) fail('Kích thước hoặc khối lượng nhãn không hợp lệ')
  return value
}

function text(value, max) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > max) fail('Nội dung nhãn vượt quá độ dài cho phép')
  return value.trim().normalize('NFC')
}

function quantityGroups(total, each) {
  const grams = Math.round(total * 1000)
  const unit = Math.round(each * 1000)
  const whole = Math.floor(grams / unit)
  const remainder = grams % unit
  return [
    ...(whole ? [{ name: 'STANDARD', netKg: each, suggested: whole }] : []),
    ...(remainder ? [{ name: 'REMAINDER', netKg: remainder / 1000, suggested: 1 }] : []),
  ]
}

function configuration(input, source) {
  if (!input || typeof input !== 'object' || !['classic', 'minimal'].includes(input.template)) fail('Chọn mẫu nhãn hợp lệ')
  if (!Number.isFinite(source.totalKg) || source.totalKg <= 0) fail('Chuyến thiếu khối lượng đóng gói', 409)
  const netKg = measurement(input.netKg, 0.001, source.totalKg, 1000)
  const expiry = text(input.expiry, 10)
  if (expiry) {
    const day = new Date(expiry + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(+day) ||
      expiry !== day.toISOString().slice(0, 10) || (source.packagedDate && expiry < source.packagedDate)) {
      fail('Hạn sử dụng cần là ngày hợp lệ từ ngày đóng gói')
    }
  }
  return {
    commercialName: text(input.commercialName, 100), netKg, expiry, storage: text(input.storage, 180),
    template: input.template, width: measurement(input.width, 50, 210, 10),
    height: measurement(input.height, 70, 297, 10),
    showHarvest: input.showHarvest !== false, showPackaging: input.showPackaging !== false,
  }
}

function readSources(tx, organization, codes, lock = false) {
  return tx.query(`
    SELECT q.trace_code,l.lot_code,l.provenance,t.transport_code,p.snapshot,
      q.status,q.public_closed_at,to_jsonb(q.public_expires_at) AS public_expires_at
    FROM public.lot_trace_codes q JOIN public.transport_logs t ON t.id = q.issuance_transport_id
    JOIN public.harvest_lots l ON l.id = q.lot_id JOIN public.lot_packaging p ON p.transport_id = t.id
    WHERE q.trace_code = ANY($1::uuid[]) AND q.issuer_organization_id = $2 AND t.recipient_organization_id = $2
    ${lock ? 'ORDER BY q.trace_code FOR SHARE OF t, q' : ''}
  `, [codes, organization])
}

function labelSource(row) {
  const { provenance, snapshot } = row
  return {
    traceCode: row.trace_code,
    publicUrl: publicTraceUrl(row.trace_code),
    lotCode: row.lot_code, transportCode: row.transport_code, species: provenance?.batch?.species || '',
    origin: provenance?.farm?.name || '', distributor: snapshot.distributorName || '',
    harvestDate: provenance?.harvest?.harvest_date || null, packagedDate: snapshot.packagedDate || null,
    totalKg: Number(snapshot.quantity), specification: snapshot.specification || '',
  }
}

async function sourceFor(tx, organization, code, lock = false) {
  const { rows: [row] } = await readSources(tx, organization, [identifier(code)], lock)
  if (!row) fail('Không tìm thấy hồ sơ nhãn trong phạm vi quản lý', 404)
  return labelSource(row)
}

function makeSnapshot(source, config) {
  return {
    source, templateVersion: 1, brandName: 'Thủy sản Xanh',
    scanText: 'Quét QR để xem nguồn gốc',
    groups: quantityGroups(source.totalKg, config.netKg),
  }
}

function forRendering(version, publicUrl) {
  const { snapshot } = version
  return { ...version, snapshot: { ...snapshot, source: { ...snapshot.source, publicUrl } } }
}

async function versions(organization, code) {
  const source = await sourceFor(db, organization, code)
  const { rows } = await db.query(`
    SELECT v.id,v.version,v.configuration,v.snapshot,v.created_at,p.full_name AS actor
    FROM public.product_labels l JOIN public.product_label_versions v ON v.label_id = l.id
    LEFT JOIN public.user_profiles p ON p.id = v.created_by
    WHERE l.trace_code = $1 ORDER BY v.version DESC
  `, [code])
  return { source, versions: rows.map(version => forRendering(version, source.publicUrl)) }
}

async function saveVersion(profile, code, body) {
  const requestId = identifier(body?.requestId)
  return db.withTransaction(async tx => {
    const org = await scope(profile, tx, true)
    const source = await sourceFor(tx, org, code, true)
    const config = configuration(body.configuration, source)
    await tx.query(`INSERT INTO public.product_labels(trace_code,created_by) VALUES ($1,$2)
      ON CONFLICT (trace_code) DO NOTHING`, [code, profile.id])
    const { rows: [{ id }] } = await tx.query('SELECT id FROM public.product_labels WHERE trace_code = $1 FOR UPDATE', [code])
    const { rows: [existing] } = await tx.query(`SELECT id,version,configuration,snapshot,created_at
      FROM public.product_label_versions WHERE label_id = $1 AND request_id = $2`, [id, requestId])
    if (existing) {
      if (!isDeepStrictEqual(existing.configuration, config)) fail('Yêu cầu lưu đã được sử dụng với nội dung khác', 409)
      return forRendering(existing, source.publicUrl)
    }
    const snapshot = makeSnapshot(source, config)
    const { rows: [saved] } = await tx.query(`
      INSERT INTO public.product_label_versions(label_id,version,request_id,configuration,snapshot,width_mm,height_mm,created_by)
      SELECT $1,COALESCE(max(version),0) + 1,$2,$3,$4,$5,$6,$7 FROM public.product_label_versions WHERE label_id = $1
      RETURNING id,version,configuration,snapshot,created_at
    `, [id, requestId, config, snapshot, config.width, config.height, profile.id])
    return saved
  })
}

async function printHistory(org, pageInput) {
  const page = pageInput === undefined ? 1 : Number(pageInput)
  if (!Number.isInteger(page) || page < 1 || page > 10000) fail('Số trang không hợp lệ')
  const { rows } = await db.query(`
    SELECT r.id,r.operation,r.pdf_mode AS "pdfMode",r.created_at,p.full_name AS actor,COALESCE(jsonb_agg(
      jsonb_build_object('versionId', i.version_id, 'version', v.version, 'group', i.group_name,
        'copies', i.copies, 'position', i.position, 'code', COALESCE(l.trace_code, i.draft_trace_code),
        'lotCode', COALESCE(v.snapshot #>> '{source,lotCode}', i.draft #>> '{snapshot,source,lotCode}'), 'draft', i.draft)
        ORDER BY i.position), '[]') AS items
    FROM (SELECT * FROM public.product_label_print_requests WHERE organization_id = $1
      ORDER BY created_at DESC,id DESC LIMIT 16 OFFSET $2) r
    JOIN public.product_label_print_items i ON i.print_request_id = r.id
    LEFT JOIN public.product_label_versions v ON v.id = i.version_id LEFT JOIN public.product_labels l ON l.id = v.label_id
    LEFT JOIN public.user_profiles p ON p.id = r.created_by
    GROUP BY r.id,r.operation,r.pdf_mode,r.created_at,p.full_name ORDER BY r.created_at DESC,r.id DESC
  `, [org, (page - 1) * 15])
  const items = rows.slice(0, 15).map(row => ({ ...row, items: row.items.map(refreshDraftUrl) }))
  return { items, page, hasMore: rows.length > 15 }
}

function refreshDraftUrl(item) {
  return item.draft ? { ...item, draft: forRendering(item.draft, publicTraceUrl(item.code)) } : item
}

async function resolveDraftReferences(tx, org, requested) {
  const references = requested.flatMap(item => item.draftFrom ? [item.draftFrom] : [])
  if (!references.length) return requested
  const { rows } = await tx.query(`
    SELECT r.id AS "requestId",i.position,i.draft_trace_code AS code,i.draft
    FROM public.product_label_print_requests r JOIN public.product_label_print_items i ON i.print_request_id = r.id
    JOIN jsonb_to_recordset($2::jsonb) AS ref("requestId" uuid, position integer)
      ON ref."requestId" = r.id AND ref.position = i.position
    WHERE r.organization_id = $1 AND i.version_id IS NULL
  `, [org, JSON.stringify(references)])
  const byReference = new Map(rows.map(row => [row.requestId + '/' + row.position, row]))
  return requested.map(item => {
    if (!item.draftFrom) return item
    const { requestId, position } = item.draftFrom
    const row = byReference.get(requestId + '/' + position)
    if (!row) fail('Không tìm thấy bản nháp trong lịch sử in', 404)
    return { ...item, code: row.code, draft: row.draft }
  })
}

function freshDraft(row, item) {
  const source = labelSource(row)
  if (item.sourceHash !== undefined) {
    const hash = createHash('sha256').update(JSON.stringify(source, Object.keys(source).sort())).digest('hex')
    if (item.sourceHash !== hash) fail('Thông tin lô hàng đã thay đổi. Tải lại trang rồi thêm lại bản nháp.', 409)
  }
  const config = configuration(item.configuration, source)
  return { configuration: config, snapshot: makeSnapshot(source, config) }
}

async function printRequest(profile, body) {
  const requestId = identifier(body?.requestId)
  const { operation, items } = body
  if (!['PDF', 'PRINT'].includes(operation) || !Array.isArray(items) || !items.length || items.length > 50) fail('Chọn mẫu và số lượng nhãn cần in')
  const pdfMode = body.pdfMode ?? null
  if (pdfMode !== null && (operation !== 'PDF' || !['templates', 'all-copies'].includes(pdfMode))) fail('Chế độ xuất PDF không hợp lệ')
  const requested = items.map(item => {
    if (!['STANDARD', 'REMAINDER'].includes(item?.group) || !Number.isInteger(item.copies) || item.copies < 1 || item.copies > 5000) fail('Nhóm hoặc số lượng nhãn không hợp lệ')
    const { group, copies } = item
    if (item.versionId != null) {
      if (item.draftFrom !== undefined || item.configuration !== undefined) fail('Chọn một thiết kế cho mỗi dòng in')
      return { versionId: identifier(item.versionId).toLowerCase(), group, copies }
    }
    if (item.draftFrom !== undefined) {
      const { requestId, position } = item.draftFrom ?? {}
      if (item.configuration !== undefined || item.code !== undefined || !Number.isInteger(position) || position < 0 || position >= 50) {
        fail('Tham chiếu bản nháp trong lịch sử in không hợp lệ')
      }
      return { versionId: null, group, copies, draftFrom: { requestId: identifier(requestId).toLowerCase(), position } }
    }
    const { sourceHash } = item
    if (sourceHash !== undefined && (typeof sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(sourceHash))) fail('Thông tin lô hàng không hợp lệ')
    return { versionId: null, group, copies, code: identifier(item.code).toLowerCase(), configuration: item.configuration, sourceHash }
  })
  if (requested.reduce((sum, item) => sum + item.copies, 0) > 5000) fail('Chọn tối đa 5.000 nhãn trong mỗi yêu cầu')
  return db.withTransaction(async tx => {
    const org = await scope(profile, tx, true)
    const prepared = await resolveDraftReferences(tx, org, requested)
    const versionIds = [...new Set(prepared.flatMap(item => item.versionId ? [item.versionId] : []))]
    const draftCodes = [...new Set(prepared.flatMap(item => item.code ? [item.code] : []))]
    const { rows: versions } = versionIds.length ? await tx.query(`
      SELECT v.id,v.configuration,v.snapshot,q.trace_code,q.status,q.public_closed_at,to_jsonb(q.public_expires_at) AS public_expires_at
      FROM public.product_label_versions v JOIN public.product_labels l ON l.id = v.label_id
      JOIN public.lot_trace_codes q ON q.trace_code = l.trace_code JOIN public.transport_logs t ON t.id = q.issuance_transport_id
      WHERE v.id = ANY($1::uuid[]) AND q.issuer_organization_id = $2 AND t.recipient_organization_id = $2
      ORDER BY q.trace_code, v.id FOR SHARE OF t, q
    `, [versionIds, org]) : { rows: [] }
    const { rows: sources } = draftCodes.length ? await readSources(tx, org, draftCodes, true) : { rows: [] }
    const byId = new Map(versions.map(version => [version.id, version]))
    const byCode = new Map(sources.map(row => [row.trace_code, row]))
    const now = Date.now()
    const records = []
    const documents = []
    for (const item of prepared) {
      const row = item.versionId ? byId.get(item.versionId) : byCode.get(item.code)
      if (!row) fail('Không tìm thấy thiết kế nhãn trong phạm vi quản lý', 404)
      if (publicStatus(row, now) !== 'ACTIVE') fail('Chỉ có thể in hoặc xuất PDF khi mã QR đang công khai', 409)
      const { configuration, snapshot } = item.versionId ? row : item.draft ?? freshDraft(row, item)
      const design = forRendering({ configuration, snapshot }, publicTraceUrl(row.trace_code))
      const group = design.snapshot.groups.find(group => group.name === item.group)
      if (!group) fail('Nhóm không có trong thiết kế này')
      const record = { versionId: item.versionId, group: item.group, copies: item.copies,
        code: item.versionId ? null : row.trace_code, draft: item.versionId ? null : design }
      if (records.some(other => other.versionId === record.versionId && other.code === record.code &&
        other.group === record.group && isDeepStrictEqual(other.draft, record.draft))) fail('Chọn một dòng cho mỗi nhóm trong mỗi thiết kế')
      records.push(record)
      documents.push({ template: { ...design, group }, copies: item.copies })
    }
    const { rows: [created] } = await tx.query(`
      INSERT INTO public.product_label_print_requests(organization_id,request_id,operation,created_by,pdf_mode)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (organization_id,request_id) DO NOTHING RETURNING id
    `, [org, requestId, operation, profile.id, pdfMode])
    if (created) {
      await tx.query(`INSERT INTO public.product_label_print_items(print_request_id,position,version_id,group_name,copies,draft_trace_code,draft)
        SELECT $1,(ord - 1)::int,(item->>'versionId')::uuid,item->>'group',(item->>'copies')::int,
          (item->>'code')::uuid,NULLIF(item->'draft','null'::jsonb)
        FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS rows(item,ord)`, [created.id, JSON.stringify(records)])
      return { id: created.id, documents }
    }
    const { rows: [existing] } = await tx.query(`
      SELECT r.id,r.operation,r.pdf_mode,jsonb_agg(jsonb_build_object('versionId', i.version_id, 'group', i.group_name, 'copies', i.copies,
        'code', i.draft_trace_code, 'draft', i.draft)
        ORDER BY i.position) AS items FROM public.product_label_print_requests r
      JOIN public.product_label_print_items i ON i.print_request_id = r.id
      WHERE r.organization_id = $1 AND r.request_id = $2 GROUP BY r.id,r.operation
    `, [org, requestId])
    if (!existing || existing.operation !== operation || existing.pdf_mode !== pdfMode ||
      !isDeepStrictEqual(existing.items.map(refreshDraftUrl), records)) fail('Yêu cầu in đã được sử dụng với nội dung khác', 409)
    return { id: existing.id, documents }
  })
}

module.exports = { versions, saveVersion, printRequest, printHistory, quantityGroups, configuration }
