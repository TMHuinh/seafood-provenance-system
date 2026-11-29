const ownerPermissions = [
  'READ', 'MANAGE', 'BATCH_CREATE', 'BATCH_EDIT', 'LOG_CREATE', 'LOG_EDIT',
  'LOG_CONFIRM', 'HARVEST_CREATE', 'HARVEST_EDIT', 'HARVEST_CONFIRM', 'TRANSPORT_CREATE',
]

// $1 is always the verified actor. This CTE is shared by detail, lists and locked writes.
const productionScope = `WITH actor AS (
  SELECT id, role FROM public.user_profiles WHERE id = $1 AND status
), farm_scope AS (
  SELECT farm.*, actor.id AS actor_id, actor.role AS actor_role,
    COALESCE(organization.type::text = 'FARMING_UNIT', false) AS is_farming_unit,
    COALESCE(organization.status, false) AS organization_active,
    CASE WHEN actor.role = 'FARMER' AND organization.status AND organization.type::text = 'FARMING_UNIT'
      THEN EXISTS (
        SELECT 1 FROM public.organization_memberships membership
        WHERE membership.user_id = actor.id AND membership.organization_id = farm.organization_id
          AND membership.role = 'OWNER' AND membership.active IS TRUE
          AND membership.starts_at <= statement_timestamp()
      )
      WHEN actor.role = 'ADMIN' AND organization.type::text IS DISTINCT FROM 'FARMING_UNIT'
        THEN farm.owner_id = actor.id
      ELSE false END AS can_manage
  FROM public.farms farm CROSS JOIN actor
  LEFT JOIN public.organizations organization ON organization.id = farm.organization_id
), pond_scope AS (
  SELECT pond.*, farm.organization_id, farm.can_manage,
    CASE WHEN farm.can_manage THEN ARRAY[${ownerPermissions.map(action => `'${action}'`).join(', ')}]::text[]
      WHEN farm.actor_role = 'ADMIN' AND NOT farm.is_farming_unit
        THEN ARRAY['READ', 'LOG_CREATE', 'LOG_EDIT', 'LOG_CONFIRM']::text[]
      ELSE COALESCE(grant_row.permissions, '{}'::text[]) END AS permissions
  FROM public.ponds pond JOIN farm_scope farm ON farm.id = pond.farm_id
  LEFT JOIN LATERAL (
    SELECT assignment.permissions
    FROM public.organization_memberships membership
    JOIN public.pond_assignments assignment ON assignment.membership_id = membership.id
    WHERE farm.actor_role = 'FARMER' AND farm.is_farming_unit AND farm.organization_active
      AND membership.user_id = farm.actor_id AND membership.organization_id = farm.organization_id
      AND membership.role = 'EMPLOYEE' AND membership.active IS TRUE
      AND membership.farm_id = farm.id AND assignment.farm_id = farm.id AND assignment.pond_id = pond.id
      AND membership.starts_at <= statement_timestamp() AND assignment.starts_at <= statement_timestamp()
      AND (assignment.ends_at IS NULL OR assignment.ends_at > statement_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM public.organization_memberships ownership
        WHERE ownership.user_id = farm.actor_id AND ownership.role = 'OWNER' AND ownership.active IS TRUE
      )
    ORDER BY assignment.starts_at DESC LIMIT 1
  ) grant_row ON true
)`

async function pondPermissions(profile, pondId, db, farmId = null) {
  const { rows } = await db.query(`${productionScope}
    SELECT id, farm_id, organization_id, permissions FROM pond_scope
    WHERE id = $2 AND ($3::uuid IS NULL OR farm_id = $3)`, [profile.id, pondId, farmId])
  return rows[0]
}

async function hasPondAction(profile, pondId, action, db = require('../../config/postgres')) {
  return (await pondPermissions(profile, pondId, db))?.permissions.includes(action) ?? false
}

async function requirePondAction(profile, pondId, action, {
  db = require('../../config/postgres'), notFound = 'Không tìm thấy ao nuôi', farmId = null,
} = {}) {
  const scope = await pondPermissions(profile, pondId, db, farmId)
  if (!scope?.permissions.includes(action)) throw Object.assign(new Error(notFound), { status: 404 })
  return scope
}

function scopeMissing() {
  return Object.assign(new Error('Không tìm thấy tài nguyên trong phạm vi phân quyền'), { code: 'P0002' })
}

async function lockActor(db, actorId) {
  const { rows } = await db.query('SELECT id FROM public.user_profiles WHERE id = $1 AND status FOR SHARE', [actorId])
  if (!rows.length) throw scopeMissing()
}

async function lockFarmScope(db, actorId, farmId) {
  await lockActor(db, actorId)
  const { rows: candidates } = await db.query('SELECT organization_id FROM public.farms WHERE id = $1', [farmId])
  if (!candidates.length) throw scopeMissing()
  const { organization_id: organizationId } = candidates[0]
  if (organizationId) {
    await db.query('SELECT id FROM public.organizations WHERE id = $1 FOR SHARE', [organizationId])
  }
  const { rows } = await db.query('SELECT id, organization_id FROM public.farms WHERE id = $1 FOR UPDATE', [farmId])
  if (!rows.length || rows[0].organization_id !== organizationId) throw scopeMissing()
  return rows[0]
}

async function lockFarmManagement(db, actorId, farmId) {
  await lockFarmScope(db, actorId, farmId)
  const { rows } = await db.query(`${productionScope}
    SELECT can_manage FROM farm_scope WHERE id = $2`, [actorId, farmId])
  if (rows[0]?.can_manage !== true) throw scopeMissing()
}

async function lockPondAction(db, actorId, pondId, action, farmId) {
  if (!farmId) {
    const { rows } = await db.query('SELECT farm_id FROM public.ponds WHERE id = $1', [pondId])
    if (!rows.length) throw scopeMissing()
    farmId = rows[0].farm_id
  }
  await lockFarmScope(db, actorId, farmId)
  const { rows } = await db.query('SELECT id FROM public.ponds WHERE id = $1 AND farm_id = $2 FOR UPDATE', [pondId, farmId])
  if (!rows.length) throw scopeMissing()
  const scope = await pondPermissions({ id: actorId }, pondId, db, farmId)
  if (!scope?.permissions.includes(action)) throw scopeMissing()
  return scope
}

module.exports = {
  hasPondAction, requirePondAction, productionScope, lockActor, lockFarmManagement, lockPondAction, scopeMissing,
}
