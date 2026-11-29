BEGIN;

CREATE FUNCTION public.register_production_profile(p_user uuid,p_name text,p_email text,p_phone text,p_role public.user_role,
 p_wallet text,p_org_name text,p_org_type public.organization_type,p_org_address text)
RETURNS public.user_profiles LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org uuid; v_user public.user_profiles;
BEGIN
  IF p_role IS NULL OR p_role='ADMIN' THEN
    RAISE EXCEPTION 'Vai trò đăng ký không hợp lệ' USING ERRCODE='22023';
  END IF;
  IF (p_role='FARMER' AND nullif(btrim(p_org_name),'') IS NOT NULL)
    OR p_org_type IN ('HOUSEHOLD','ENTERPRISE') THEN
    RAISE EXCEPTION 'Tạo đơn vị nuôi trồng sau khi đăng nhập' USING ERRCODE='22023';
  END IF;
  IF nullif(btrim(p_org_name),'') IS NOT NULL THEN
    INSERT INTO public.organizations(name,type,address)
    VALUES (btrim(p_org_name),coalesce(p_org_type,'COMPANY'),p_org_address) RETURNING id INTO v_org;
  END IF;
  INSERT INTO public.user_profiles(id,full_name,email,phone,role,wallet_address,organization_id)
  VALUES(p_user,btrim(p_name),lower(btrim(p_email)),p_phone,p_role,p_wallet,v_org) RETURNING * INTO v_user;
  RETURN v_user;
END $$;

CREATE FUNCTION public.org_validate_profile(p_name text,p_address text,p_representative text,p_phone text,p_email text,p_tax_code text)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF length(btrim(coalesce(p_name,''))) NOT BETWEEN 1 AND 255
    OR length(btrim(p_address))>1000 OR length(btrim(p_representative))>255
    OR length(btrim(p_phone))>20 OR length(btrim(p_email))>255 OR length(btrim(p_tax_code))>50
    OR (nullif(btrim(p_email),'') IS NOT NULL AND btrim(p_email) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN
    RAISE EXCEPTION 'Thông tin đơn vị nuôi trồng không hợp lệ' USING ERRCODE='22023';
  END IF;
END $$;

CREATE FUNCTION public.org_create(p_actor uuid,p_name text,p_type text,p_address text,p_representative text,
  p_phone text,p_email text,p_tax_code text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org public.organizations; v_member public.organization_memberships;
BEGIN
  PERFORM FROM public.user_profiles WHERE id=p_actor AND status AND role='FARMER' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chỉ người nuôi được tạo đơn vị' USING ERRCODE='42501'; END IF;
  IF p_type IS NULL OR p_type NOT IN ('HOUSEHOLD','ENTERPRISE') THEN
    RAISE EXCEPTION 'Loại hình nuôi trồng không hợp lệ' USING ERRCODE='22023';
  END IF;
  PERFORM public.org_validate_profile(p_name,p_address,p_representative,p_phone,p_email,p_tax_code);
  INSERT INTO public.organizations(name,type,address,representative,phone,email,tax_code)
  VALUES(btrim(p_name),p_type::public.organization_type,nullif(btrim(p_address),''),
    nullif(btrim(p_representative),''),nullif(btrim(p_phone),''),nullif(lower(btrim(p_email)),''),
    nullif(btrim(p_tax_code),'')) RETURNING * INTO v_org;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,permissions,granted_by)
  VALUES(v_org.id,p_actor,'OWNER',ARRAY['LOG_CONFIRM','HARVEST_CONFIRM'],p_actor) RETURNING * INTO v_member;
  PERFORM public.org_audit(p_actor,'organizations',v_org.id,'CREATE',NULL,to_jsonb(v_org));
  PERFORM public.org_audit(p_actor,'organization_memberships',v_member.id,'CREATE',NULL,to_jsonb(v_member));
  RETURN to_jsonb(v_org);
END $$;

CREATE FUNCTION public.org_lock_farming_organization(p_org uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM FROM public.organizations WHERE id=p_org AND status AND type IN ('HOUSEHOLD','ENTERPRISE') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy đơn vị' USING ERRCODE='PT404'; END IF;
END $$;

CREATE FUNCTION public.org_update_profile(p_actor uuid,p_org uuid,p_name text,p_address text,p_representative text,
  p_phone text,p_email text,p_tax_code text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_prior public.organizations; v_after public.organizations;
BEGIN
  PERFORM public.org_lock_farming_organization(p_org);
  PERFORM public.org_require_manager(p_actor,p_org);
  PERFORM public.org_validate_profile(p_name,p_address,p_representative,p_phone,p_email,p_tax_code);
  SELECT * INTO STRICT v_prior FROM public.organizations WHERE id=p_org;
  UPDATE public.organizations SET name=btrim(p_name),address=nullif(btrim(p_address),''),
    representative=nullif(btrim(p_representative),''),phone=nullif(btrim(p_phone),''),
    email=nullif(lower(btrim(p_email)),''),tax_code=nullif(btrim(p_tax_code),'')
  WHERE id=p_org RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organizations',p_org,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  RETURN to_jsonb(v_after);
END $$;

-- PostgREST passes a server-verified email, and the database independently
-- confirms it against the active Auth account before allowing an invitation response.
CREATE FUNCTION public.org_verified_email(p_actor uuid,p_email text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT lower(btrim(a.email)) FROM auth.users a
 JOIN public.user_profiles u ON u.id=a.id AND u.role='FARMER' AND u.status
 WHERE a.id=p_actor AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))=lower(btrim(p_email));
$$;

CREATE FUNCTION public.org_has_active_member_email(p_org uuid,p_email text,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (
   SELECT FROM public.organization_memberships m
   JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
   JOIN auth.users a ON a.id=u.id
   WHERE m.organization_id=p_org AND lower(btrim(a.email))=p_email
     AND tstzrange(m.starts_at,m.ends_at,'[)') @> p_at
 );
$$;

CREATE FUNCTION public.org_invite_staff(p_actor uuid,p_org uuid,p_email text,p_role text,p_note text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_email text:=lower(btrim(p_email)); v_prior public.organization_invitations;
  v_after public.organization_invitations; v_now timestamptz;
BEGIN
  PERFORM public.org_lock_farming_organization(p_org);
  PERFORM public.org_require_manager(p_actor,p_org);
  IF v_email IS NULL OR length(v_email)>255 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR p_role IS NULL OR p_role NOT IN ('EMPLOYEE','FACILITY_MANAGER') OR length(btrim(p_note))>2000 THEN
    RAISE EXCEPTION 'Email hoặc vai trò lời mời không hợp lệ' USING ERRCODE='22023';
  END IF;
  v_now:=clock_timestamp();
  IF public.org_has_active_member_email(p_org,v_email,v_now) THEN
    RAISE EXCEPTION 'Tài khoản đã tham gia đơn vị' USING ERRCODE='PT409';
  END IF;
  SELECT * INTO v_prior FROM public.organization_invitations
    WHERE organization_id=p_org AND target_email=v_email AND status='PENDING' FOR UPDATE;
  IF FOUND THEN
    IF v_prior.expires_at>v_now THEN
      RAISE EXCEPTION 'Email đã có lời mời còn hiệu lực' USING ERRCODE='PT409';
    END IF;
    UPDATE public.organization_invitations SET status='EXPIRED' WHERE id=v_prior.id RETURNING * INTO v_after;
    PERFORM public.org_audit(p_actor,'organization_invitations',v_prior.id,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  END IF;
  INSERT INTO public.organization_invitations(organization_id,sender_id,target_email,intended_role,note,created_at,expires_at)
    VALUES(p_org,p_actor,v_email,p_role,nullif(btrim(p_note),''),v_now,v_now + interval '7 days') RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organization_invitations',v_after.id,'CREATE',NULL,to_jsonb(v_after));
  RETURN to_jsonb(v_after);
END $$;

CREATE FUNCTION public.org_invitations(p_actor uuid,p_email text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH viewer AS MATERIALIZED (
   SELECT public.org_verified_email(p_actor,p_email) AS email, clock_timestamp() AS checked_at
 )
 SELECT jsonb_build_object('invitations',coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object(
   'status',CASE WHEN i.status='PENDING' AND i.expires_at<=checked_at THEN 'EXPIRED' ELSE i.status END,
   'organization_name',o.name,'sender_name',u.full_name,
   'direction',CASE WHEN rights.incoming THEN 'INCOMING' ELSE 'OUTGOING' END,
   'canRespond',i.status='PENDING' AND i.expires_at>checked_at AND o.status AND rights.incoming,
   'canCancel',i.status='PENDING' AND i.expires_at>checked_at AND rights.outgoing)
   ORDER BY i.created_at DESC,i.id),'[]'::jsonb))
 FROM viewer CROSS JOIN public.organization_invitations i
 JOIN public.organizations o ON o.id=i.organization_id
 JOIN public.user_profiles u ON u.id=i.sender_id
 CROSS JOIN LATERAL (SELECT public.org_is_manager_at(p_actor,o.id,checked_at) AS outgoing,
   coalesce(viewer.email=i.target_email AND coalesce(i.target_user_id,p_actor)=p_actor,false) AS incoming) rights
 WHERE rights.incoming OR rights.outgoing;
$$;

CREATE FUNCTION public.org_respond_invite(p_actor uuid,p_id uuid,p_accept boolean,p_email text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org uuid; v_prior public.organization_invitations; v_after public.organization_invitations;
  v_member public.organization_memberships; v_now timestamptz; v_email text;
BEGIN
  v_email:=public.org_verified_email(p_actor,p_email);
  SELECT organization_id INTO v_org FROM public.organization_invitations
    WHERE id=p_id AND target_email=v_email AND coalesce(target_user_id,p_actor)=p_actor;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Không tìm thấy lời mời' USING ERRCODE='PT404'; END IF;
  PERFORM public.org_lock_farming_organization(v_org);
  SELECT * INTO v_prior FROM public.organization_invitations
    WHERE id=p_id AND target_email=public.org_verified_email(p_actor,p_email)
    AND coalesce(target_user_id,p_actor)=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lời mời' USING ERRCODE='PT404'; END IF;
  IF p_accept IS NULL THEN RAISE EXCEPTION 'Phản hồi lời mời không hợp lệ' USING ERRCODE='22023'; END IF;
  v_now:=clock_timestamp();
  IF v_prior.status<>'PENDING' OR v_prior.expires_at<=v_now THEN
    RAISE EXCEPTION 'Lời mời đã được xử lý hoặc hết hạn' USING ERRCODE='PT409';
  END IF;
  IF p_accept THEN
    IF EXISTS(SELECT FROM public.organization_memberships m WHERE m.organization_id=v_org AND m.user_id=p_actor
      AND tstzrange(m.starts_at,m.ends_at,'[)') @> v_now) THEN
      RAISE EXCEPTION 'Tài khoản đã tham gia đơn vị' USING ERRCODE='PT409';
    END IF;
    INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at,granted_by)
      VALUES(v_org,p_actor,v_prior.intended_role,v_now,v_prior.sender_id) RETURNING * INTO v_member;
    PERFORM public.org_audit(p_actor,'organization_memberships',v_member.id,'CREATE',NULL,to_jsonb(v_member));
  END IF;
  UPDATE public.organization_invitations SET status=CASE WHEN p_accept THEN 'ACCEPTED' ELSE 'REJECTED' END,
    target_user_id=p_actor,responded_by=p_actor,responded_at=v_now WHERE id=p_id RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organization_invitations',p_id,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  RETURN to_jsonb(v_after);
END $$;

CREATE OR REPLACE FUNCTION public.org_cancel_invite(p_actor uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org uuid; v_prior public.organization_invitations; v_after public.organization_invitations;
BEGIN
  SELECT organization_id INTO v_org FROM public.organization_invitations WHERE id=p_id;
  IF NOT public.org_is_manager(p_actor,v_org) THEN RAISE EXCEPTION 'Không tìm thấy lời mời' USING ERRCODE='PT404'; END IF;
  PERFORM public.org_lock_farming_organization(v_org);
  PERFORM public.org_require_manager(p_actor,v_org);
  SELECT * INTO STRICT v_prior FROM public.organization_invitations WHERE id=p_id FOR UPDATE;
  IF v_prior.status='REVOKED' THEN RETURN to_jsonb(v_prior); END IF;
  IF v_prior.status<>'PENDING' OR v_prior.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'Lời mời đã được xử lý hoặc hết hạn' USING ERRCODE='PT409';
  END IF;
  UPDATE public.organization_invitations SET status='REVOKED',responded_by=p_actor,responded_at=clock_timestamp()
    WHERE id=p_id RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organization_invitations',p_id,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  RETURN to_jsonb(v_after);
END $$;

CREATE VIEW public.organization_work_assignments AS
 SELECT a.id,'FACILITY'::text AS scope,a.farm_id,NULL::uuid AS pond_id,a.organization_id,a.user_id,a.membership_id,
   a.permissions,a.starts_at,a.ends_at,a.granted_by,u.full_name AS granted_by_name,a.note,a.previous_assignment_id
 FROM public.facility_assignments a JOIN public.user_profiles u ON u.id=a.granted_by
 UNION ALL
 SELECT a.id,'POND',p.farm_id,a.pond_id,a.organization_id,a.user_id,a.membership_id,
   a.permissions,a.starts_at,a.ends_at,a.granted_by,u.full_name,a.note,a.previous_assignment_id
 FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id
 JOIN public.user_profiles u ON u.id=a.granted_by;
REVOKE ALL ON public.organization_work_assignments FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.organization_work_assignments TO service_role;

CREATE FUNCTION public.org_assignments(p_actor uuid,p_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE v_now timestamptz:=clock_timestamp(); v_member public.organization_memberships;
BEGIN
  SELECT m.* INTO v_member FROM public.organization_memberships m
  JOIN public.organizations o ON o.id=m.organization_id AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE')
  JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
  WHERE m.user_id=p_actor AND m.organization_id=p_org AND tstzrange(m.starts_at,m.ends_at,'[)') @> v_now;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bạn không có quyền truy cập đơn vị này' USING ERRCODE='42501'; END IF;
  RETURN (WITH managed AS MATERIALIZED (
      SELECT f.id,f.farm_name,public.facility_permissions_at(p_actor,f.id,v_now) AS permissions
      FROM public.farms f WHERE f.organization_id=p_org
    ), facilities AS MATERIALIZED (SELECT * FROM managed WHERE 'MANAGE'=ANY(permissions)),
    visible_ponds AS (
      SELECT p.id,p.farm_id,p.pond_name,p.pond_code,p.permissions
      FROM public.production_ponds(p_actor) p JOIN public.farms f ON f.id=p.farm_id WHERE f.organization_id=p_org
    )
    SELECT jsonb_build_object(
      'facilities',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.farm_name,f.id) FROM facilities f),'[]'::jsonb),
      'ponds',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.pond_name,p.id) FROM visible_ponds p),'[]'::jsonb),
      'assignments',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.starts_at DESC,a.id)
        FROM public.organization_work_assignments a
        WHERE a.organization_id=p_org AND (a.user_id=p_actor OR EXISTS(SELECT FROM facilities f WHERE f.id=a.farm_id))
      ),'[]'::jsonb)
    ));
END $$;

CREATE OR REPLACE FUNCTION public.org_staff(p_actor uuid,p_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE v_now timestamptz:=clock_timestamp(); v_owner boolean:=public.org_is_manager_at(p_actor,p_org,v_now);
  v_facilities uuid[];
BEGIN
  SELECT ARRAY(SELECT f.id FROM public.farms f WHERE f.organization_id=p_org
    AND 'MANAGE'=ANY(public.facility_permissions_at(p_actor,f.id,v_now))) INTO v_facilities;
  IF NOT v_owner AND cardinality(v_facilities)=0 THEN
    RAISE EXCEPTION 'Bạn không có quyền xem nhân viên' USING ERRCODE='42501';
  END IF;
  RETURN (WITH members AS (
    SELECT m.id,m.organization_id,m.user_id,u.full_name,u.email,m.role,m.permissions,m.starts_at,m.ends_at,
      u.role='FARMER' AND u.status AND tstzrange(m.starts_at,m.ends_at,'[)') @> v_now AS active,
      ARRAY(SELECT DISTINCT a.farm_id FROM public.organization_work_assignments a WHERE a.membership_id=m.id
        AND (v_owner OR a.farm_id=ANY(v_facilities))
        AND tstzrange(a.starts_at,a.ends_at,'[)') @> v_now ORDER BY a.farm_id) AS facility_ids,
      ARRAY(SELECT DISTINCT a.pond_id FROM public.organization_work_assignments a WHERE a.membership_id=m.id
        AND a.scope='POND' AND (v_owner OR a.farm_id=ANY(v_facilities))
        AND tstzrange(a.starts_at,a.ends_at,'[)') @> v_now ORDER BY a.pond_id) AS pond_ids,
      EXISTS(SELECT FROM public.organization_work_assignments a WHERE a.membership_id=m.id
        AND a.farm_id=ANY(v_facilities)) AS in_scope
    FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id
    WHERE m.organization_id=p_org
  )
  SELECT jsonb_build_object(
    'staff',coalesce(jsonb_agg(to_jsonb(m)-'in_scope' ORDER BY m.full_name,m.id)
      FILTER (WHERE m.active AND (v_owner OR (m.role<>'OWNER' AND m.in_scope))),'[]'::jsonb),
    'history',coalesce(jsonb_agg(to_jsonb(m)-'in_scope' ORDER BY m.ends_at DESC,m.id)
      FILTER (WHERE NOT m.active AND (v_owner OR (m.role<>'OWNER' AND m.in_scope))),'[]'::jsonb),
    'candidates',coalesce(jsonb_agg(jsonb_build_object('id',m.id,'user_id',m.user_id,'full_name',m.full_name,'role',m.role)
      ORDER BY m.full_name,m.id) FILTER (WHERE m.active AND m.role='EMPLOYEE'),'[]'::jsonb)
  ) FROM members m);
END $$;

CREATE FUNCTION public.org_clip_assignment(
  p_actor uuid,p_before public.organization_work_assignments,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_after jsonb; v_end timestamptz:=greatest(p_at,p_before.starts_at);
BEGIN
  IF p_before.ends_at IS NOT NULL AND p_before.ends_at<=v_end THEN RETURN to_jsonb(p_before); END IF;
  IF p_before.scope='FACILITY' THEN
    UPDATE public.facility_assignments SET ends_at=v_end WHERE id=p_before.id;
  ELSE
    UPDATE public.pond_assignments SET ends_at=v_end WHERE id=p_before.id;
  END IF;
  SELECT to_jsonb(a) INTO STRICT v_after FROM public.organization_work_assignments a
    WHERE a.id=p_before.id AND a.scope=p_before.scope;
  PERFORM public.org_audit(p_actor,CASE p_before.scope WHEN 'FACILITY' THEN 'facility_assignments' ELSE 'pond_assignments' END,
    p_before.id,'UPDATE',to_jsonb(p_before),v_after);
  RETURN v_after;
END $$;

CREATE FUNCTION public.org_set_assignment(p_actor uuid,p_org uuid,p_scope text,p_resource_ids uuid[],p_user uuid,
  p_permissions text[],p_note text,p_starts_at timestamptz,p_ends_at timestamptz,p_replaces uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_owner boolean; v_now timestamptz;
  v_start timestamptz; v_member public.organization_memberships; v_prior public.organization_work_assignments;
  v_resource uuid; v_farm uuid; v_permissions text[]; v_issuer_scope_end timestamptz; v_new uuid;
  v_created jsonb; v_results jsonb:='[]'::jsonb; v_note text:=nullif(btrim(p_note),'');
BEGIN
  IF p_scope IS NULL OR p_scope NOT IN ('FACILITY','POND') OR p_resource_ids IS NULL
    OR cardinality(p_resource_ids) NOT BETWEEN 1 AND 100 OR array_position(p_resource_ids,NULL) IS NOT NULL
    OR (p_replaces IS NOT NULL AND cardinality(p_resource_ids)<>1)
    OR p_permissions IS NULL OR array_position(p_permissions,NULL) IS NOT NULL OR length(v_note)>2000 THEN
    RAISE EXCEPTION 'Phạm vi hoặc quyền phân công không hợp lệ' USING ERRCODE='22023';
  END IF;
  IF NOT (p_permissions <@ CASE p_scope WHEN 'FACILITY' THEN ARRAY['LOG_CONFIRM','HARVEST_CREATE',
      'HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE']
    ELSE ARRAY['READ','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
      'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE'] END) THEN
    RAISE EXCEPTION 'Quyền phân công không hợp lệ' USING ERRCODE='22023';
  END IF;
  SELECT ARRAY(SELECT DISTINCT permission FROM unnest(
    p_permissions || CASE p_scope WHEN 'POND' THEN ARRAY['READ','LOG_CREATE','LOG_EDIT'] ELSE '{}'::text[] END
  ) permission ORDER BY permission) INTO v_permissions;

  PERFORM public.org_lock_farming_organization(p_org);
  -- Lock resources in the same order for edits, revocations and production mutations.
  IF p_scope='FACILITY' THEN
    PERFORM 1 FROM public.farms f WHERE f.id=ANY(p_resource_ids) AND f.organization_id=p_org ORDER BY f.id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id AND f.organization_id=p_org
    WHERE (p_scope='POND' AND p.id=ANY(p_resource_ids)) OR (p_scope='FACILITY' AND p.farm_id=ANY(p_resource_ids))
    ORDER BY p.id FOR UPDATE OF p;
  v_now:=clock_timestamp();
  v_owner:=public.org_is_manager_at(p_actor,p_org,v_now);
  IF p_scope='FACILITY' AND NOT v_owner THEN
    RAISE EXCEPTION 'Chỉ chủ đơn vị được phân công quản lý cơ sở' USING ERRCODE='42501';
  END IF;
  v_start:=coalesce(p_starts_at,v_now);
  IF NOT isfinite(v_start) OR v_start<v_now OR
    (p_ends_at IS NOT NULL AND (NOT isfinite(p_ends_at) OR p_ends_at<=v_start)) THEN
    RAISE EXCEPTION 'Thời gian hiệu lực phân công không hợp lệ' USING ERRCODE='22023';
  END IF;
  SELECT m.* INTO v_member FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id
    AND u.status AND u.role='FARMER'
    WHERE m.organization_id=p_org AND m.user_id=p_user
      AND m.role=CASE p_scope WHEN 'FACILITY' THEN 'FACILITY_MANAGER' ELSE 'EMPLOYEE' END
      AND tstzrange(m.starts_at,m.ends_at,'[)') @> v_now
      AND tstzrange(m.starts_at,m.ends_at,'[)') @> tstzrange(v_start,p_ends_at,'[)');
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy nhân sự đang hoạt động cho phân công' USING ERRCODE='PT404'; END IF;

  FOR v_resource IN SELECT DISTINCT id FROM unnest(p_resource_ids) id ORDER BY id LOOP
    SELECT f.id INTO v_farm FROM public.farms f WHERE f.organization_id=p_org AND (
      (p_scope='FACILITY' AND f.id=v_resource) OR
      (p_scope='POND' AND EXISTS(SELECT FROM public.ponds p WHERE p.farm_id=f.id AND p.id=v_resource))
    );
    IF v_farm IS NULL THEN RAISE EXCEPTION 'Không tìm thấy phạm vi phân công' USING ERRCODE='PT404'; END IF;
    IF NOT v_owner THEN
      SELECT least(a.ends_at,m.ends_at) INTO v_issuer_scope_end
      FROM public.facility_assignments a JOIN public.organization_memberships m ON m.id=a.membership_id
      JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
      WHERE a.farm_id=v_farm AND a.user_id=p_actor AND tstzrange(a.starts_at,a.ends_at,'[)') @> v_now
        AND tstzrange(m.starts_at,m.ends_at,'[)') @> v_now;
      IF NOT FOUND OR NOT v_permissions <@ public.facility_permissions_at(p_actor,v_farm,v_now)
        OR (v_issuer_scope_end IS NOT NULL AND (p_ends_at IS NULL OR p_ends_at>v_issuer_scope_end)) THEN
        RAISE EXCEPTION 'Phạm vi hoặc quyền cấp vượt quá quyền của bạn' USING ERRCODE='42501';
      END IF;
    END IF;

    IF p_replaces IS NOT NULL THEN
      SELECT * INTO v_prior FROM public.organization_work_assignments a
        WHERE a.id=p_replaces AND a.scope=p_scope AND a.organization_id=p_org
        AND v_resource=coalesce(a.pond_id,a.farm_id);
      IF NOT FOUND OR isempty(tstzrange(v_prior.starts_at,v_prior.ends_at,'[)'))
        OR (v_prior.ends_at IS NOT NULL AND v_prior.ends_at<=v_start) THEN
        RAISE EXCEPTION 'Phân công thay thế không còn hiệu lực' USING ERRCODE='PT409';
      END IF;
      PERFORM public.org_clip_assignment(p_actor,v_prior,v_start);
    END IF;

    IF p_scope='FACILITY' THEN
      INSERT INTO public.facility_assignments(farm_id,organization_id,membership_id,user_id,permissions,
        starts_at,ends_at,granted_by,note,previous_assignment_id)
      VALUES(v_resource,p_org,v_member.id,p_user,v_permissions,v_start,p_ends_at,p_actor,v_note,p_replaces)
      RETURNING id INTO v_new;
    ELSE
      INSERT INTO public.pond_assignments(pond_id,organization_id,membership_id,user_id,permissions,
        starts_at,ends_at,granted_by,note,previous_assignment_id)
      VALUES(v_resource,p_org,v_member.id,p_user,v_permissions,v_start,p_ends_at,p_actor,v_note,p_replaces)
      RETURNING id INTO v_new;
    END IF;
    SELECT to_jsonb(a) INTO STRICT v_created FROM public.organization_work_assignments a
      WHERE a.id=v_new AND a.scope=p_scope;
    PERFORM public.org_audit(p_actor,CASE p_scope WHEN 'FACILITY' THEN 'facility_assignments' ELSE 'pond_assignments' END,
      v_new,'CREATE',NULL,v_created);
    v_results:=v_results || jsonb_build_array(v_created);
  END LOOP;
  RETURN jsonb_build_object('assignments',v_results);
END $$;

CREATE FUNCTION public.org_end_assignment(p_actor uuid,p_org uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_before public.organization_work_assignments; v_now timestamptz; v_owner boolean;
BEGIN
  PERFORM public.org_lock_farming_organization(p_org);
  SELECT * INTO v_before FROM public.organization_work_assignments WHERE id=p_id AND organization_id=p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phân công' USING ERRCODE='PT404'; END IF;
  IF v_before.scope='FACILITY' THEN
    PERFORM FROM public.farms WHERE id=v_before.farm_id FOR UPDATE;
  END IF;
  PERFORM FROM public.ponds p
    WHERE p.id=v_before.pond_id OR (v_before.scope='FACILITY' AND p.farm_id=v_before.farm_id)
    ORDER BY p.id FOR UPDATE;
  v_now:=clock_timestamp();
  v_owner:=public.org_is_manager_at(p_actor,p_org,v_now);
  IF NOT v_owner AND (v_before.scope='FACILITY' OR
    NOT 'MANAGE'=ANY(public.facility_permissions_at(p_actor,v_before.farm_id,v_now))) THEN
    RAISE EXCEPTION 'Không có quyền kết thúc phân công' USING ERRCODE='42501';
  END IF;
  RETURN public.org_clip_assignment(p_actor,v_before,v_now);
END $$;

CREATE FUNCTION public.org_finish_staff_membership(p_actor uuid,p_org uuid,p_id uuid,p_role text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_prior public.organization_memberships; v_after public.organization_memberships;
  v_assignment public.organization_work_assignments; v_now timestamptz;
BEGIN
  PERFORM public.org_lock_farming_organization(p_org);
  PERFORM public.org_require_manager(p_actor,p_org);
  SELECT * INTO v_prior FROM public.organization_memberships WHERE id=p_id AND organization_id=p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy nhân sự' USING ERRCODE='PT404'; END IF;
  IF v_prior.role='OWNER' THEN RAISE EXCEPTION 'Không thể kết thúc tư cách chủ đơn vị' USING ERRCODE='42501'; END IF;
  IF p_role IS NOT NULL AND (p_role NOT IN ('EMPLOYEE','FACILITY_MANAGER') OR NOT EXISTS(
    SELECT FROM public.user_profiles WHERE id=v_prior.user_id AND status AND role='FARMER'
  )) THEN RAISE EXCEPTION 'Vai trò hoặc nhân sự không hợp lệ' USING ERRCODE='22023'; END IF;
  IF NOT tstzrange(v_prior.starts_at,v_prior.ends_at,'[)') @> clock_timestamp() THEN
    IF p_role IS NULL THEN RETURN to_jsonb(v_prior); END IF;
    RAISE EXCEPTION 'Nhân sự đã ngừng hoạt động' USING ERRCODE='PT409';
  END IF;
  IF p_role=v_prior.role THEN RETURN to_jsonb(v_prior); END IF;

  PERFORM 1 FROM public.farms f WHERE EXISTS(SELECT FROM public.facility_assignments a
    WHERE a.farm_id=f.id AND a.membership_id=p_id AND (a.ends_at IS NULL OR a.ends_at>clock_timestamp()))
    ORDER BY f.id FOR UPDATE;
  PERFORM 1 FROM public.ponds p WHERE EXISTS(
      SELECT FROM public.organization_work_assignments a WHERE a.membership_id=p_id
      AND (a.ends_at IS NULL OR a.ends_at>clock_timestamp())
      AND (a.pond_id=p.id OR (a.scope='FACILITY' AND a.farm_id=p.farm_id)))
    ORDER BY p.id FOR UPDATE;
  v_now:=clock_timestamp();
  IF NOT public.org_is_manager_at(p_actor,p_org,v_now) THEN
    RAISE EXCEPTION 'Bạn không có quyền quản lý đơn vị này' USING ERRCODE='42501';
  END IF;
  IF NOT tstzrange(v_prior.starts_at,v_prior.ends_at,'[)') @> v_now THEN
    IF p_role IS NULL THEN RETURN to_jsonb(v_prior); END IF;
    RAISE EXCEPTION 'Nhân sự đã ngừng hoạt động' USING ERRCODE='PT409';
  END IF;
  UPDATE public.organization_memberships SET ends_at=v_now WHERE id=p_id RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organization_memberships',p_id,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  FOR v_assignment IN SELECT * FROM public.organization_work_assignments
    WHERE membership_id=p_id AND (ends_at IS NULL OR ends_at>v_now)
  LOOP
    PERFORM public.org_clip_assignment(p_actor,v_assignment,v_now);
  END LOOP;
  IF p_role IS NOT NULL THEN
    INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at,granted_by)
      VALUES(p_org,v_prior.user_id,p_role,v_now,p_actor) RETURNING * INTO v_after;
    PERFORM public.org_audit(p_actor,'organization_memberships',v_after.id,'CREATE',NULL,to_jsonb(v_after));
  END IF;
  RETURN to_jsonb(v_after);
END $$;

CREATE FUNCTION public.org_remove_staff(p_actor uuid,p_org uuid,p_id uuid) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog,public AS $$
  SELECT public.org_finish_staff_membership(p_actor,p_org,p_id,NULL::text);
$$;

CREATE FUNCTION public.org_member_role(p_actor uuid,p_org uuid,p_id uuid,p_role text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_role IS NULL THEN RAISE EXCEPTION 'Chọn vai trò nhân sự' USING ERRCODE='22023'; END IF;
  RETURN public.org_finish_staff_membership(p_actor,p_org,p_id,p_role);
END $$;

CREATE OR REPLACE FUNCTION public.org_member_permissions(p_actor uuid,p_org uuid,p_id uuid,p_permissions text[]) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_prior public.organization_memberships; v_after public.organization_memberships; v_permissions text[];
BEGIN
  PERFORM public.org_lock_farming_organization(p_org);
  PERFORM public.org_require_manager(p_actor,p_org);
  IF p_permissions IS NULL OR NOT p_permissions <@ ARRAY['LOG_CONFIRM','HARVEST_CONFIRM']
    OR array_position(p_permissions,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Quyền xác nhận không hợp lệ' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_prior FROM public.organization_memberships
    WHERE id=p_id AND organization_id=p_org AND role='OWNER'
    AND tstzrange(starts_at,ends_at,'[)') @> clock_timestamp()
    AND public.org_is_manager(user_id,p_org) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy chủ đơn vị đang hoạt động' USING ERRCODE='PT404'; END IF;
  SELECT ARRAY(SELECT DISTINCT permission FROM unnest(p_permissions) permission ORDER BY permission) INTO v_permissions;
  IF v_prior.permissions=v_permissions THEN RETURN to_jsonb(v_prior); END IF;
  PERFORM 1 FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id
    WHERE f.organization_id=p_org ORDER BY p.id FOR UPDATE OF p;
  PERFORM public.org_require_manager(p_actor,p_org);
  IF NOT public.org_is_manager(v_prior.user_id,p_org) THEN
    RAISE EXCEPTION 'Không tìm thấy chủ đơn vị đang hoạt động' USING ERRCODE='PT404';
  END IF;
  UPDATE public.organization_memberships SET permissions=v_permissions WHERE id=p_id RETURNING * INTO v_after;
  PERFORM public.org_audit(p_actor,'organization_memberships',p_id,'UPDATE',to_jsonb(v_prior),to_jsonb(v_after));
  RETURN to_jsonb(v_after);
END $$;

CREATE FUNCTION public.org_require_other_owner(p_org uuid,p_user uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id=p_org AND status AND type IN ('HOUSEHOLD','ENTERPRISE') FOR UPDATE;
  IF FOUND AND NOT EXISTS(
    SELECT FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
    WHERE m.organization_id=p_org AND m.user_id<>p_user AND m.role='OWNER'
    AND m.starts_at<=clock_timestamp() AND m.ends_at IS NULL
  ) THEN RAISE EXCEPTION 'Đơn vị phải có chủ sở hữu đang hoạt động' USING ERRCODE='PT409'; END IF;
END $$;

CREATE FUNCTION public.protect_organization_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Lịch sử thành viên cần được bảo toàn' USING ERRCODE='42501';
  END IF;
  IF NEW.organization_id<>OLD.organization_id OR NEW.user_id<>OLD.user_id OR NEW.role<>OLD.role
    OR NEW.id<>OLD.id OR NEW.starts_at<>OLD.starts_at THEN
    RAISE EXCEPTION 'Thay đổi vai trò cần tạo giai đoạn thành viên mới' USING ERRCODE='42501';
  END IF;
  IF OLD.role='OWNER' AND OLD.ends_at IS NULL AND NEW.ends_at IS NOT NULL THEN
    PERFORM public.org_require_other_owner(OLD.organization_id,OLD.user_id);
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.protect_farming_owner_account() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org uuid;
BEGIN
  IF OLD.status AND OLD.role='FARMER' AND (NOT NEW.status OR NEW.role<>'FARMER') THEN
    FOR v_org IN SELECT organization_id FROM public.organization_memberships WHERE user_id=OLD.id
      AND role='OWNER' AND (ends_at IS NULL OR ends_at>clock_timestamp()) ORDER BY organization_id
    LOOP
      PERFORM public.org_require_other_owner(v_org,OLD.id);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER organization_memberships_protect_history BEFORE UPDATE OR DELETE ON public.organization_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_organization_membership();
CREATE TRIGGER user_profiles_protect_last_farming_owner BEFORE UPDATE OF status,role ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_farming_owner_account();

DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN (
    'register_production_profile','org_validate_profile','org_create','org_lock_farming_organization','org_update_profile',
    'org_verified_email','org_has_active_member_email','org_invite_staff','org_invitations','org_respond_invite','org_assignments','org_clip_assignment',
    'org_set_assignment','org_end_assignment','org_finish_staff_membership','org_remove_staff','org_member_role',
    'org_require_other_owner','protect_organization_membership','protect_farming_owner_account'
  ) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',fn);
  END LOOP;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
