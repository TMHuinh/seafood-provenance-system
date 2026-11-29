const { query } = require('../../config/postgres')

async function one(db, sql, values) {
  return (await db.query(sql, values)).rows[0] ?? null
}

function lockProfiles(tx, ids) {
  return tx.query('SELECT id FROM public.user_profiles WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])
}

function audit(tx, actor, entity, id, action, before, after) {
  return tx.query(`
    INSERT INTO public.audit_logs(user_id,entity_type,entity_id,action,old_data,new_data)
    VALUES($1,$2,$3,$4,$5,$6)
  `, [actor, entity, id, action, before, after])
}

const workspaceSql = `
  SELECT m.id,o.id AS "organizationId",o.name AS "organizationName",m.role,m.farm_id AS "farmId",
    CASE WHEN m.role='OWNER' THEN jsonb_build_object('address',o.address,'representative',o.representative,
      'phone',o.phone,'email',o.email,'taxCode',o.tax_code) END AS "organizationProfile",
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.farm_name) ORDER BY f.farm_name,f.id)
      FROM public.farms f WHERE f.organization_id=o.id AND (m.role='OWNER' OR f.id=m.farm_id)), '[]') AS farms,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('pondId',p.id,'farmId',p.farm_id,'name',p.pond_name,
        'code',p.pond_code,'actions',CASE WHEN m.role='OWNER' THEN $2::text[] ELSE a.permissions END)
        ORDER BY f.farm_name,p.pond_name,p.id)
      FROM public.farms f JOIN public.ponds p ON p.farm_id=f.id
      LEFT JOIN public.pond_assignments a ON a.pond_id=p.id AND a.farm_id=m.farm_id AND a.membership_id=m.id
        AND a.starts_at<=statement_timestamp() AND (a.ends_at IS NULL OR a.ends_at>statement_timestamp())
        AND 'READ'=ANY(a.permissions)
      WHERE f.organization_id=o.id AND (m.role='OWNER' OR (f.id=m.farm_id AND a.id IS NOT NULL))), '[]') AS ponds
  FROM public.organization_memberships m
  JOIN public.organizations o ON o.id=m.organization_id AND o.status AND o.type='FARMING_UNIT'
  JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
  WHERE m.user_id=$1 AND m.active IS TRUE AND m.role IN ('OWNER','EMPLOYEE')
    AND m.starts_at<=statement_timestamp() AND (m.ends_at IS NULL OR m.ends_at>statement_timestamp())
  ORDER BY o.name,o.id
`

async function workspace(actor, actions) {
  const { rows } = await query(workspaceSql, [actor, actions])
  return rows.map(({ organizationProfile, ...membership }) => organizationProfile
    ? { ...membership, organizationProfile } : membership)
}

const staffProjection = `
  SELECT m.id,m.user_id AS "userId",u.full_name AS "fullName",u.email,m.farm_id AS "farmId",
    COALESCE(m.active,false) AS active,m.starts_at AS "startsAt",m.ends_at AS "endsAt",
    COALESCE((SELECT jsonb_agg(jsonb_build_object('pondId',a.pond_id,'actions',a.permissions) ORDER BY a.pond_id)
      FROM public.pond_assignments a WHERE a.membership_id=m.id AND m.active IS TRUE
        AND a.starts_at<=statement_timestamp() AND (a.ends_at IS NULL OR a.ends_at>statement_timestamp())), '[]') AS grants
  FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id
  WHERE m.organization_id=$1 AND m.role='EMPLOYEE'
`

function staffById(db, organizationId, membershipId) {
  return one(db, `${staffProjection} AND m.id=$2`, [organizationId, membershipId])
}

function projectActivation(row) {
  return {
    id: row.id, fullName: row.full_name, email: row.email_normalized, farmId: row.farm_id,
    status: row.delivery_status === 'SENT' ? 'PENDING_CONFIRMATION' : 'DELIVERY_RETRY',
    expiresAt: row.expires_at,
  }
}

module.exports = { one, lockProfiles, audit, workspace, staffProjection, staffById, projectActivation }
