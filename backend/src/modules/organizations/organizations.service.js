const { withTransaction } = require('../../config/postgres')
const repo = require('./organizations.repository')
const { pondActions, unavailable } = require('./organizations.validation')

async function requireOwner(tx, actor, organizationId) {
  const unit = await repo.one(tx, `
    SELECT o.* FROM public.organizations o
    WHERE o.id=$2 AND o.status AND o.type='FARMING_UNIT'
      AND EXISTS (SELECT FROM public.organization_memberships m
        JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
        WHERE m.organization_id=o.id AND m.user_id=$1 AND m.active IS TRUE AND m.role='OWNER'
          AND m.starts_at<=clock_timestamp() AND (m.ends_at IS NULL OR m.ends_at>clock_timestamp()))
    FOR UPDATE OF o
  `, [actor, organizationId])
  if (!unit) unavailable('Không tìm thấy đơn vị nuôi trồng')
  return unit
}

async function workspace(actor) {
  return { memberships: await repo.workspace(actor, pondActions) }
}

function updateProfile(actor, organizationId, profile) {
  return withTransaction(async tx => {
    await repo.lockProfiles(tx, [actor])
    const before = await requireOwner(tx, actor, organizationId)
    const after = await repo.one(tx, `
      UPDATE public.organizations SET name=$2,address=$3,representative=$4,phone=$5,email=$6,tax_code=$7,
        updated_at=clock_timestamp()
      WHERE id=$1 RETURNING *
    `, [organizationId, profile.name, profile.address, profile.representative, profile.phone, profile.email, profile.taxCode])
    await repo.audit(tx, actor, 'organizations', organizationId, 'UPDATE', before, after)
    return { id: after.id, name: after.name, address: after.address, representative: after.representative,
      phone: after.phone, email: after.email, taxCode: after.tax_code }
  })
}

function listStaff(actor, organizationId) {
  return withTransaction(async tx => {
    await repo.lockProfiles(tx, [actor])
    await requireOwner(tx, actor, organizationId)
    const { rows: staff } = await tx.query(`${repo.staffProjection} ORDER BY m.starts_at DESC,m.id`, [organizationId])
    const { rows: activations } = await tx.query(`
      SELECT id,full_name,email_normalized,farm_id,delivery_status,expires_at FROM public.staff_activations
      WHERE organization_id=$1 AND consumed_at IS NULL AND cancelled_at IS NULL
      ORDER BY created_at DESC,id
    `, [organizationId])
    return { staff, activations: activations.map(repo.projectActivation) }
  })
}

module.exports = { requireOwner, workspace, updateProfile, listStaff }
