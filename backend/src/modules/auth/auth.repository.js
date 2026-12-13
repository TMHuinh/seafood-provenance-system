const supabase = require('../../config/supabase')
const db = require('../../config/postgres')
const { withTransaction } = db
const { one, lockProfiles, audit } = require('../organizations/organizations.repository')

async function findProfileById(userId) {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('*, organization:organizations(*)')
    .eq('id', userId)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return null
    }
    throw error
  }

  return data
}

async function findProfileByEmail(email) {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('id')
    .eq('email', String(email).trim().toLowerCase())
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return data
}

async function listProfiles() {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('*, organization:organizations(*)')
    .order('created_at', { ascending: false })

  if (error) throw error
  return data
}

function updateOwnProfile(userId, { fullName, phone }) {
  return one(db, `
    WITH updated AS (
      UPDATE public.user_profiles
      SET full_name=COALESCE($2,full_name), phone=CASE WHEN $3 THEN $4 ELSE phone END,
        updated_at=clock_timestamp()
      WHERE id=$1 AND status RETURNING *
    )
    SELECT u.*,to_jsonb(o) AS organization FROM updated u
    LEFT JOIN public.organizations o ON o.id=u.organization_id
  `, [userId, fullName ?? null, phone !== undefined, phone ?? null])
}

function updateProfile(userId, changes, actorId, auditReason) {
  return withTransaction(async tx => {
    await lockProfiles(tx, [actorId, userId])
    const actor = await one(tx, "SELECT id FROM public.user_profiles WHERE id=$1 AND role='ADMIN' AND status", [actorId])
    if (!actor) throw Object.assign(new Error('Tài khoản quản trị không hoạt động'), { status: 403 })
    const current = await one(tx, 'SELECT * FROM public.user_profiles WHERE id=$1', [userId])
    if (!current) throw Object.assign(new Error('Không tìm thấy người dùng'), { status: 404 })
    const losingRole = changes.role !== undefined && changes.role !== current.role
    const deactivation = current.status && changes.status === false
    if (current.role === 'FARMER' && (losingRole || deactivation)) {
      const { rows: units } = await tx.query(`
        SELECT o.id FROM public.organizations o
        JOIN public.organization_memberships m ON m.organization_id=o.id
        WHERE o.type='FARMING_UNIT' AND o.status AND m.user_id=$1 AND m.role='OWNER' AND m.active IS TRUE
          AND m.starts_at<=clock_timestamp() AND (m.ends_at IS NULL OR m.ends_at>clock_timestamp())
        ORDER BY o.id FOR UPDATE OF o
      `, [userId])
      for (const unit of units) {
        const otherOwner = await one(tx, `
          SELECT u.id FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id
          WHERE m.organization_id=$1 AND m.user_id<>$2 AND m.role='OWNER' AND m.active IS TRUE
            AND m.starts_at<=clock_timestamp() AND (m.ends_at IS NULL OR m.ends_at>clock_timestamp())
            AND u.status AND u.role='FARMER' LIMIT 1
        `, [unit.id, userId])
        if (!otherOwner) throw Object.assign(new Error('Đơn vị phải có chủ sở hữu đang hoạt động'), { status: 409 })
      }
    }
    const updated = await one(tx, `
      WITH updated AS (
        UPDATE public.user_profiles SET
          full_name=COALESCE($2,full_name),
          phone=CASE WHEN $3 THEN $4 ELSE phone END,
          wallet_address=CASE WHEN $5 THEN $6 ELSE wallet_address END,
          role=COALESCE($7,role),status=COALESCE($8,status),updated_at=clock_timestamp()
        WHERE id=$1 RETURNING *
      )
      SELECT u.*,to_jsonb(o) AS organization FROM updated u LEFT JOIN public.organizations o ON o.id=u.organization_id
    `, [userId, changes.full_name ?? null, Object.hasOwn(changes, 'phone'), changes.phone ?? null,
      Object.hasOwn(changes, 'wallet_address'), changes.wallet_address ?? null, changes.role ?? null, changes.status ?? null])
    if (auditReason && current.status !== updated.status) {
      await audit(tx, actorId, 'ADMIN_ACCOUNT_STATUS', userId, 'UPDATE', { status: current.status },
        { status: updated.status, reason: auditReason })
    }
    return updated
  })
}

function createProfile(authUser, profile, { retry = false } = {}) {
  return withTransaction(async tx => {
    const id = authUser.id
    const role = profile.role ?? 'FARMER'
    const created = await one(tx, `
      INSERT INTO public.user_profiles(id,full_name,email,phone,role,wallet_address)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING RETURNING *
    `, [id, profile.fullName.trim(), authUser.email.trim().toLowerCase(),
      profile.phone?.trim() || null, role, profile.walletAddress?.trim() || null])
    const member = await one(tx, 'SELECT * FROM public.user_profiles WHERE id=$1 FOR UPDATE', [id])
    if (!created) {
      const owner = role === 'FARMER' && member.status && member.role === role && await one(tx, `
        SELECT m.id FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id
        WHERE m.user_id=$1 AND m.role='OWNER' AND m.active IS TRUE AND o.type='FARMING_UNIT' AND o.status
          AND m.starts_at<=clock_timestamp() AND (m.ends_at IS NULL OR m.ends_at>clock_timestamp()) LIMIT 1
      `, [id])
      if (retry && owner) return { ...member, organization_id: null, organization: null }
      throw Object.assign(new Error('Email này đã được đăng ký'), { status: 409 })
    }
    if (!profile.organizationName?.trim()) return { ...member, organization: null }
    const organization = await one(tx, `
      INSERT INTO public.organizations(name,type,address) VALUES($1,$2,$3) RETURNING *
    `, [profile.organizationName.trim(), role === 'FARMER' ? 'FARMING_UNIT' : profile.organizationType || 'COMPANY',
      profile.organizationAddress?.trim() || null])
    if (role !== 'FARMER') {
      await tx.query('UPDATE public.user_profiles SET organization_id=$2 WHERE id=$1', [id, organization.id])
      return { ...member, organization_id: organization.id, organization }
    }
    const owner = await one(tx, `
      INSERT INTO public.organization_memberships(organization_id,user_id,role,active,granted_by)
      VALUES($1,$2,'OWNER',true,$2) RETURNING *
    `, [organization.id, id])
    await audit(tx, id, 'organizations', organization.id, 'CREATE', null, organization)
    await audit(tx, id, 'organization_memberships', owner.id, 'CREATE', null, owner)
    return { ...member, organization: null }
  })
}

module.exports = {
  updateOwnProfile,
  createProfile,
  findProfileByEmail,
  findProfileById,
  listProfiles,
  updateProfile,
}
