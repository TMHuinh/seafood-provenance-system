const db = require('../../config/postgres')
const { productionScope, lockFarmManagement, lockPondAction } = require('./pond-access')

const FIELDS = 'id, farm_id, pond_code, pond_name, area, depth, water_type, status, created_at, updated_at'

async function visible(profile, farmId, id) {
  const { rows } = await db.query(`${productionScope}
    SELECT id, farm_id, pond_code, pond_name, water_type, status, created_at, updated_at,
      permissions, area::float8 AS area, depth::float8 AS depth FROM pond_scope
    WHERE farm_id = $2 AND ($3::uuid IS NULL OR id = $3) AND 'READ' = ANY(permissions)
    ORDER BY created_at DESC, id`, [profile.id, farmId, id ?? null])
  return id ? rows[0] ?? null : rows
}

async function findByIdAndFarm(id, farmId) {
  const { rows } = await db.query(`SELECT ${FIELDS} FROM public.ponds WHERE id = $1 AND farm_id = $2`, [id, farmId])
  return rows[0] ?? null
}

async function mutate(actorId, farmId, pondId, operation, changes = null) {
  return db.withTransaction(async tx => {
    if (operation === 'CREATE') {
      await lockFarmManagement(tx, actorId, farmId)
      const { rows } = await tx.query(`INSERT INTO public.ponds AS pond
        (farm_id, pond_code, pond_name, area, depth, water_type, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING to_jsonb(pond) - 'latitude' - 'longitude' AS pond`,
      [farmId, changes.pond_code, changes.pond_name, changes.area, changes.depth, changes.water_type, changes.status ?? 'ACTIVE'])
      return rows[0].pond
    }
    await lockPondAction(tx, actorId, pondId, 'MANAGE', farmId)
    if (operation === 'DELETE') {
      await tx.query('DELETE FROM public.ponds WHERE id = $1', [pondId])
      return { id: pondId }
    }
    const { rows } = await tx.query(`UPDATE public.ponds AS pond SET pond_name = revised.pond_name,
      area = revised.area, depth = revised.depth, water_type = revised.water_type,
      status = revised.status, updated_at = statement_timestamp()
      FROM jsonb_populate_record(NULL::public.ponds, (
        SELECT to_jsonb(existing) FROM public.ponds existing WHERE id = $1
      ) || $2::jsonb) revised WHERE pond.id = $1 RETURNING to_jsonb(pond) - 'latitude' - 'longitude' AS pond`, [pondId, changes])
    return rows[0].pond
  })
}

module.exports = { findByIdAndFarm, mutate, visible }
