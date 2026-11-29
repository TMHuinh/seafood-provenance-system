const db = require('../../config/postgres')
const { productionScope, lockActor, lockFarmManagement } = require('../ponds/pond-access')

async function canCreateIn({ id }, organizationId, client = db) {
  const { rows } = await client.query(`SELECT EXISTS (
    SELECT 1 FROM public.user_profiles actor
    LEFT JOIN public.organizations organization ON organization.id = $2
    WHERE actor.id = $1 AND actor.status AND (
      (actor.role = 'ADMIN' AND ($2::uuid IS NULL OR (
        actor.organization_id = organization.id AND organization.status AND organization.type::text <> 'FARMING_UNIT'
      ))) OR (actor.role = 'FARMER' AND organization.status AND organization.type::text = 'FARMING_UNIT'
        AND EXISTS (SELECT 1 FROM public.organization_memberships membership
          WHERE membership.organization_id = organization.id AND membership.user_id = actor.id
            AND membership.role = 'OWNER' AND membership.active IS TRUE
            AND membership.starts_at <= statement_timestamp()))
    )
  ) AS allowed`, [id, organizationId])
  return rows[0].allowed
}

async function create(ownerId, organizationId, farm) {
  return db.withTransaction(async tx => {
    await lockActor(tx, ownerId)
    if (organizationId) await tx.query('SELECT id FROM public.organizations WHERE id = $1 FOR SHARE', [organizationId])
    if (!await canCreateIn({ id: ownerId }, organizationId, tx)) {
      throw Object.assign(new Error('Bạn không có quyền tạo cơ sở cho đơn vị này'), { code: '42501' })
    }
    const { rows } = await tx.query(`INSERT INTO public.farms AS farm
      (owner_id, organization_id, farm_name, address, area, certification, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING to_jsonb(farm) AS farm`, [ownerId, organizationId,
      farm.farm_name, farm.address, farm.area, farm.certification, farm.status ?? true])
    return rows[0].farm
  })
}

async function visible(profile, id, organizationId) {
  const { rows } = await db.query(`${productionScope}
    SELECT farm.id, farm.organization_id, farm.farm_name, farm.status, farm.created_at, farm.updated_at, farm.can_manage,
      CASE WHEN farm.can_manage THEN farm.owner_id END AS owner_id,
      CASE WHEN farm.can_manage THEN farm.address END AS address,
      CASE WHEN farm.can_manage THEN farm.area::float8 END AS area,
      CASE WHEN farm.can_manage THEN farm.certification END AS certification
    FROM farm_scope farm WHERE ($2::uuid IS NULL OR farm.id = $2)
      AND ($3::uuid IS NULL OR farm.organization_id = $3)
      AND (farm.can_manage OR EXISTS (
        SELECT 1 FROM pond_scope pond WHERE pond.farm_id = farm.id AND 'READ' = ANY(pond.permissions)
      ) OR (farm.actor_role = 'FARMER' AND farm.is_farming_unit AND farm.organization_active AND EXISTS (
        SELECT 1 FROM public.organization_memberships membership
        WHERE membership.user_id = farm.actor_id AND membership.role = 'EMPLOYEE' AND membership.active IS TRUE
          AND membership.organization_id = farm.organization_id AND membership.farm_id = farm.id
          AND membership.starts_at <= statement_timestamp()
      )))
    ORDER BY farm.created_at DESC, farm.id`, [profile.id, id ?? null, organizationId ?? null])
  return id ? rows[0] ?? null : rows
}

async function mutate(actorId, farmId, operation, changes = null) {
  return db.withTransaction(async tx => {
    await lockFarmManagement(tx, actorId, farmId)
    if (operation === 'DELETE') {
      await tx.query('DELETE FROM public.farms WHERE id = $1', [farmId])
      return { id: farmId }
    }
    const { rows } = await tx.query(`UPDATE public.farms AS farm SET farm_name = revised.farm_name,
      address = revised.address, area = revised.area, certification = revised.certification,
      status = revised.status, updated_at = statement_timestamp()
      FROM jsonb_populate_record(NULL::public.farms, (
        SELECT to_jsonb(existing) FROM public.farms existing WHERE id = $1
      ) || $2::jsonb) revised WHERE farm.id = $1 RETURNING to_jsonb(farm) AS farm`, [farmId, changes])
    return rows[0].farm
  })
}

module.exports = { canCreateIn, create, mutate, visible }
