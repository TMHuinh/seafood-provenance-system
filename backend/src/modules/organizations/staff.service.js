const { withTransaction } = require('../../config/postgres')
const repo = require('./organizations.repository')
const { requireOwner } = require('./organizations.service')
const { unavailable, fail } = require('./organizations.validation')

async function lockMembership(tx, actor, organizationId, membershipId, pondIds = []) {
  const initial = await repo.one(tx, `
    SELECT user_id,farm_id FROM public.organization_memberships
    WHERE id=$1 AND organization_id=$2 AND role='EMPLOYEE'
  `, [membershipId, organizationId])
  if (!initial) unavailable('Không tìm thấy nhân viên')
  await repo.lockProfiles(tx, [actor, initial.user_id])
  await requireOwner(tx, actor, organizationId)
  if (initial.farm_id) await tx.query('SELECT id FROM public.farms WHERE id=$1 FOR UPDATE', [initial.farm_id])
  if (pondIds.length) {
    const { rows } = await tx.query(`
      SELECT id FROM public.ponds WHERE farm_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE
    `, [initial.farm_id, pondIds])
    if (rows.length !== pondIds.length) unavailable('Không tìm thấy ao thuộc cơ sở của nhân viên')
  }
  const membership = await repo.one(tx, `
    SELECT * FROM public.organization_memberships WHERE id=$1 AND organization_id=$2 AND role='EMPLOYEE' FOR UPDATE
  `, [membershipId, organizationId])
  if (!membership) unavailable('Không tìm thấy nhân viên')
  return membership
}

async function clock(tx) {
  return (await repo.one(tx, 'SELECT clock_timestamp()::text AS now')).now
}

function setInactive(actor, organizationId, membershipId) {
  return withTransaction(async tx => {
    const membership = await lockMembership(tx, actor, organizationId, membershipId)
    if (membership.active) {
      const now = await clock(tx)
      const { rows: before } = await tx.query(`
        SELECT * FROM public.pond_assignments
        WHERE membership_id=$1 AND (ends_at IS NULL OR ends_at>$2) ORDER BY id FOR UPDATE
      `, [membershipId, now])
      const { rows: after } = await tx.query(`
        UPDATE public.pond_assignments SET ends_at=greatest(starts_at,$2)
        WHERE membership_id=$1 AND (ends_at IS NULL OR ends_at>$2) RETURNING *
      `, [membershipId, now])
      const original = new Map(before.map(item => [item.id, item]))
      for (const item of after) await repo.audit(tx, actor, 'pond_assignments', item.id, 'UPDATE', original.get(item.id), item)
      const ended = await repo.one(tx, `
        UPDATE public.organization_memberships SET active=false,ends_at=greatest(starts_at,$2),updated_at=$2
        WHERE id=$1 RETURNING *
      `, [membershipId, now])
      await repo.audit(tx, actor, 'organization_memberships', membershipId, 'UPDATE', membership, ended)
    }
    return repo.staffById(tx, organizationId, membershipId)
  })
}

function replacePondGrants(actor, organizationId, membershipId, grants) {
  return withTransaction(async tx => {
    const ponds = grants.map(({ pondId }) => pondId)
    const membership = await lockMembership(tx, actor, organizationId, membershipId, ponds)
    if (!membership.active || !membership.farm_id) fail('Nhân viên không còn làm việc tại cơ sở', 409)

    const now = await clock(tx)
    const { rows: current } = await tx.query(`
      SELECT to_jsonb(a) AS assignment,starts_at<=$2 AS effective FROM public.pond_assignments a
      WHERE membership_id=$1 AND (ends_at IS NULL OR ends_at>$2) ORDER BY id FOR UPDATE
    `, [membershipId, now])
    const requested = new Map(grants.map(grant => [grant.pondId, grant.actions]))
    for (const { assignment, effective } of current) {
      const actions = requested.get(assignment.pond_id)
      if (effective && actions && actions.length === assignment.permissions.length
          && actions.every(action => assignment.permissions.includes(action))) {
        requested.delete(assignment.pond_id)
        continue
      }
      const ended = await repo.one(tx, `
        UPDATE public.pond_assignments SET ends_at=greatest(starts_at,$2) WHERE id=$1 RETURNING *
      `, [assignment.id, now])
      await repo.audit(tx, actor, 'pond_assignments', assignment.id, 'UPDATE', assignment, ended)
    }
    for (const [pondId, actions] of requested) {
      const created = await repo.one(tx, `
        INSERT INTO public.pond_assignments(pond_id,membership_id,farm_id,permissions,starts_at,granted_by)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING *
      `, [pondId, membershipId, membership.farm_id, actions, now, actor])
      await repo.audit(tx, actor, 'pond_assignments', created.id, 'CREATE', null, created)
    }
    return repo.staffById(tx, organizationId, membershipId)
  })
}

module.exports = { setInactive, replacePondGrants }
