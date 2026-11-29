BEGIN;

LOCK TABLE public.organizations,public.user_profiles,public.farms,public.ponds,
  public.organization_memberships,public.pond_assignments,public.organization_invitations,
  public.facility_assignments IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  cutover_at timestamptz:=clock_timestamp();
  farm_map jsonb:=coalesce(nullif(current_setting('seafood.employment_farm_map',true),''),'{}')::jsonb;
  ends jsonb:=coalesce(nullif(current_setting('seafood.employment_end_ids',true),''),'[]')::jsonb;
  incident jsonb:=nullif(current_setting('seafood.verified_employment_53fb3260',true),'')::jsonb;
  incident_assignment constant uuid:='53fb3260-2681-4f13-876c-fbfe54ec3da8';
  incident_membership uuid;
  actual_incident jsonb;
  ending_ids uuid[];
  blocked uuid[];
BEGIN
  IF jsonb_typeof(farm_map)<>'object' OR jsonb_typeof(ends)<>'array' THEN
    RAISE EXCEPTION 'Employment cutover decisions must be a JSON farm map and an array of ending membership IDs';
  END IF;
  SELECT coalesce(array_agg(value::uuid),'{}'::uuid[]) INTO ending_ids FROM jsonb_array_elements_text(ends);
  IF array_position(ending_ids,NULL) IS NOT NULL OR EXISTS(
    SELECT FROM unnest(ending_ids) id WHERE NOT EXISTS(
      SELECT FROM public.organization_memberships m WHERE m.id=id AND m.role='EMPLOYEE'
    )
  ) THEN RAISE EXCEPTION 'Employment cutover end list includes an unknown or non-employee membership'; END IF;
  IF EXISTS (
    SELECT FROM jsonb_each_text(farm_map) map
    WHERE NOT EXISTS (
      SELECT FROM public.organization_memberships m
      JOIN public.farms f ON f.id=map.value::uuid AND f.organization_id=m.organization_id
      WHERE m.id=map.key::uuid AND m.role='EMPLOYEE'
    )
  ) THEN RAISE EXCEPTION 'Employment cutover farm map includes an invalid membership or organization scope'; END IF;

  IF EXISTS (SELECT FROM public.pond_assignments WHERE id=incident_assignment) THEN
    SELECT m.id,jsonb_build_object('assignmentId',a.id,'membershipId',m.id,'employeeUserId',worker.id,
      'pondId',p.id,'farmId',f.id,'organizationId',f.organization_id,'ownerUserId',owner.id)
      INTO incident_membership,actual_incident
    FROM public.pond_assignments a
    JOIN public.organization_memberships m ON m.id=a.membership_id AND m.role='EMPLOYEE'
      AND m.user_id=a.user_id AND m.organization_id=a.organization_id
    JOIN public.user_profiles worker ON worker.id=m.user_id AND worker.role='FARMER' AND worker.status
    JOIN public.ponds p ON p.id=a.pond_id
    JOIN public.farms f ON f.id=p.farm_id AND f.organization_id=m.organization_id
    JOIN public.user_profiles owner ON owner.id=f.owner_id AND owner.role='FARMER' AND owner.status AND owner.id<>worker.id
    WHERE a.id=incident_assignment
      AND EXISTS (SELECT FROM public.organization_memberships own WHERE own.user_id=owner.id
        AND own.organization_id=f.organization_id AND own.role='OWNER' AND own.ends_at IS NULL AND own.starts_at<=cutover_at)
      AND EXISTS (SELECT FROM public.organization_memberships own JOIN public.organizations o ON o.id=own.organization_id
        WHERE own.user_id=worker.id AND own.organization_id<>f.organization_id AND own.role='OWNER'
        AND own.ends_at IS NULL AND own.starts_at<=cutover_at AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE','FARMING_UNIT'));
    IF actual_incident IS NULL OR incident IS DISTINCT FROM actual_incident THEN
      RAISE EXCEPTION 'Verify employment incident 53fb3260-2681-4f13-876c-fbfe54ec3da8 in preflight before cutover'
        USING ERRCODE='23514';
    END IF;
    ending_ids:=array_append(ending_ids,incident_membership);
  ELSIF incident IS NOT NULL THEN
    RAISE EXCEPTION 'Verified employment incident assignment is absent from this database' USING ERRCODE='23514';
  END IF;

  -- Preserve original relation rows, including any prior times and granted actions.
  INSERT INTO farming_history.retired_records(source_table,source_id,snapshot)
  SELECT CASE WHEN EXISTS(
      SELECT FROM farming_history.retired_records h WHERE h.source_table=s.source_table AND h.source_id=s.source_id
    ) THEN '202611290009:'||s.source_table ELSE s.source_table END,
    s.source_id,s.snapshot
  FROM (
    SELECT 'organization_memberships'::text AS source_table,m.id AS source_id,to_jsonb(m) AS snapshot
      FROM public.organization_memberships m
    UNION ALL SELECT 'pond_assignments',a.id,to_jsonb(a) FROM public.pond_assignments a
    UNION ALL SELECT 'facility_assignments',a.id,to_jsonb(a) FROM public.facility_assignments a
    UNION ALL SELECT 'organization_invitations',i.id,to_jsonb(i) FROM public.organization_invitations i
  ) s;

  UPDATE public.organization_memberships m SET ends_at=greatest(m.starts_at,cutover_at)
  WHERE (m.role='FACILITY_MANAGER' OR m.id=ANY(ending_ids))
    AND (m.ends_at IS NULL OR m.ends_at>cutover_at);

  SELECT ARRAY(
    SELECT m.id FROM public.organization_memberships m
    WHERE m.starts_at>cutover_at AND m.ends_at IS DISTINCT FROM m.starts_at
      OR (m.ends_at>cutover_at AND m.ends_at<>m.starts_at)
    ORDER BY m.id LIMIT 25
  ) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Resolve scheduled membership periods before cutover: %',blocked USING ERRCODE='23514';
  END IF;

  SELECT ARRAY(
    SELECT o.id FROM public.organizations o
    WHERE o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE','FARMING_UNIT')
    AND NOT EXISTS(
      SELECT FROM public.organization_memberships m
      JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
      WHERE m.organization_id=o.id AND m.role='OWNER' AND m.ends_at IS NULL AND m.starts_at<=cutover_at
    )
    ORDER BY o.id LIMIT 25
  ) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Verify an active owner for farming unit IDs before cutover: %',blocked USING ERRCODE='23514';
  END IF;

  SELECT ARRAY(
    SELECT m.id FROM public.organization_memberships m
    JOIN public.organizations o ON o.id=m.organization_id
    JOIN public.user_profiles u ON u.id=m.user_id
    WHERE m.role='EMPLOYEE' AND m.ends_at IS NULL AND (
      NOT (o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE','FARMING_UNIT') AND u.status AND u.role='FARMER')
      OR EXISTS(SELECT FROM public.organization_memberships other
        WHERE other.user_id=m.user_id AND other.id<>m.id AND other.ends_at IS NULL AND other.role IN ('OWNER','EMPLOYEE'))
    )
    ORDER BY m.id LIMIT 25
  ) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Resolve inactive, overlapping, or owner-held employment IDs before cutover: %',blocked USING ERRCODE='23514';
  END IF;

  -- Existing explicit grants can migrate intact when they all belong to one facility.
  -- An approved map supplies the facility for staff who have not yet been assigned a pond.
  WITH open_pond_farms AS (
    SELECT a.membership_id,p.farm_id FROM public.pond_assignments a
    JOIN public.ponds p ON p.id=a.pond_id
    WHERE a.ends_at IS NULL OR a.ends_at>cutover_at
    GROUP BY a.membership_id,p.farm_id
  ), inferred AS (
    SELECT membership_id,(array_agg(farm_id))[1] AS farm_id
    FROM open_pond_farms GROUP BY membership_id HAVING count(*)=1
  ), chosen AS (
    SELECT m.id,coalesce((farm_map->>m.id::text)::uuid,m.farm_id,i.farm_id) AS farm_id
    FROM public.organization_memberships m LEFT JOIN inferred i ON i.membership_id=m.id
    WHERE m.role='EMPLOYEE' AND m.ends_at IS NULL
  )
  UPDATE public.organization_memberships m SET farm_id=c.farm_id FROM chosen c WHERE m.id=c.id;

  SELECT ARRAY(
    SELECT m.id FROM public.organization_memberships m WHERE m.ends_at IS NULL AND m.role='EMPLOYEE'
    AND (m.farm_id IS NULL OR EXISTS (
      SELECT FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id
      WHERE a.membership_id=m.id AND (a.ends_at IS NULL OR a.ends_at>cutover_at)
        AND (p.farm_id<>m.farm_id OR a.starts_at>cutover_at OR a.ends_at IS NOT NULL)
    ))
    ORDER BY m.id LIMIT 25
  ) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Resolve missing or conflicting facilities and scheduled pond assignments for membership IDs: %',blocked
      USING ERRCODE='23514';
  END IF;

  UPDATE public.pond_assignments a SET ends_at=greatest(a.starts_at,m.ends_at)
  FROM public.organization_memberships m WHERE a.membership_id=m.id AND m.ends_at IS NOT NULL
    AND (a.ends_at IS NULL OR a.ends_at>m.ends_at);
  UPDATE public.pond_assignments a SET farm_id=p.farm_id
  FROM public.ponds p,public.organization_memberships m
  WHERE a.pond_id=p.id AND a.membership_id=m.id AND p.farm_id=m.farm_id;
  UPDATE public.facility_assignments SET ends_at=greatest(starts_at,cutover_at)
    WHERE ends_at IS NULL OR ends_at>cutover_at;
  UPDATE public.organization_invitations SET
    status=CASE WHEN expires_at<=cutover_at THEN 'EXPIRED' ELSE 'REVOKED' END,
    responded_at=coalesce(responded_at,cutover_at)
  WHERE status='PENDING';
  UPDATE public.organization_memberships SET active=(ends_at IS NULL);
END $$;

UPDATE public.organizations SET type='FARMING_UNIT' WHERE type IN ('HOUSEHOLD','ENTERPRISE');

ALTER TABLE public.organization_memberships
  ALTER COLUMN active SET DEFAULT true,
  ALTER COLUMN active SET NOT NULL,
  ADD CONSTRAINT organization_memberships_active_end_check CHECK (active=(ends_at IS NULL)),
  ADD CONSTRAINT organization_memberships_active_role_check CHECK (NOT active OR role IN ('OWNER','EMPLOYEE')),
  ADD CONSTRAINT organization_memberships_farm_scope_check CHECK (
    (role<>'OWNER' OR farm_id IS NULL) AND (NOT active OR role<>'EMPLOYEE' OR farm_id IS NOT NULL));
ALTER TABLE public.pond_assignments ADD CONSTRAINT pond_assignments_open_farm_check
  CHECK (ends_at IS NOT NULL OR farm_id IS NOT NULL);

-- The direct writer validates creation inside the Node transaction. Ownership
-- and ancestry columns remain outside its UPDATE grants.
DROP TRIGGER farms_protect_ownership ON public.farms;
DROP TRIGGER ponds_protect_facility ON public.ponds;
REVOKE UPDATE ON public.farms,public.ponds FROM service_role;
GRANT UPDATE (farm_name,address,area,certification,status,updated_at) ON public.farms TO service_role;
GRANT UPDATE (pond_name,area,depth,water_type,status,updated_at) ON public.ponds TO service_role;

-- Keep the compatible read/production helpers until the corresponding Node
-- workflows are live. All of them resolve rights from the new employment scope.
CREATE OR REPLACE FUNCTION public.org_is_manager_at(p_actor uuid,p_org uuid,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (
  SELECT FROM public.organization_memberships m
  JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
  JOIN public.organizations o ON o.id=m.organization_id AND o.status AND o.type='FARMING_UNIT'
  WHERE m.user_id=p_actor AND m.organization_id=p_org AND m.role='OWNER' AND m.active AND m.starts_at<=p_at);
$$;

CREATE OR REPLACE FUNCTION public.facility_permissions_at(p_actor uuid,p_farm uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN EXISTS (
  SELECT FROM public.farms f WHERE f.id=p_farm AND public.org_is_manager_at(p_actor,f.organization_id,p_at)
 ) THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
   'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE'] ELSE '{}'::text[] END;
$$;

CREATE OR REPLACE FUNCTION public.farm_manageable(p_actor uuid) RETURNS TABLE(farm_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS checked_at)
 SELECT f.id FROM public.farms f CROSS JOIN instant
 JOIN public.user_profiles u ON u.id=p_actor AND u.status
 LEFT JOIN public.organizations o ON o.id=f.organization_id
 WHERE public.org_is_manager_at(p_actor,o.id,checked_at)
   OR (u.role='ADMIN' AND u.id=f.owner_id AND (o.id IS NULL OR o.type<>'FARMING_UNIT'));
$$;

CREATE OR REPLACE FUNCTION public.farm_org_can_create(p_actor uuid,p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT public.org_is_manager(p_actor,p_org) OR EXISTS(
  SELECT FROM public.user_profiles u JOIN public.organizations o ON o.id=u.organization_id
  WHERE u.id=p_actor AND u.status AND u.role='ADMIN' AND o.id=p_org AND o.status AND o.type<>'FARMING_UNIT');
$$;

CREATE OR REPLACE FUNCTION public.pond_permissions_at(p_actor uuid,p_pond uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce((
   SELECT CASE WHEN u.role='ADMIN' AND (o.id IS NULL OR o.type<>'FARMING_UNIT') THEN
     CASE WHEN u.id=f.owner_id THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
       'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE']
     ELSE ARRAY['READ','LOG_CREATE','LOG_EDIT','LOG_CONFIRM'] END
   WHEN u.role='FARMER' AND o.status AND o.type='FARMING_UNIT' THEN
     public.facility_permissions_at(p_actor,f.id,p_at) || coalesce(a.permissions,'{}'::text[])
   ELSE '{}'::text[] END
   FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id
   JOIN public.user_profiles u ON u.id=p_actor AND u.status AND u.role IN ('ADMIN','FARMER')
   LEFT JOIN public.organizations o ON o.id=f.organization_id
   LEFT JOIN public.organization_memberships m ON m.organization_id=o.id AND m.user_id=u.id AND m.role='EMPLOYEE'
     AND m.active AND m.starts_at<=p_at AND m.farm_id=f.id
   LEFT JOIN public.pond_assignments a ON a.pond_id=p.id AND a.membership_id=m.id AND a.farm_id=f.id
     AND tstzrange(a.starts_at,a.ends_at,'[)') @> p_at
   WHERE p.id=p_pond
 ),'{}'::text[]);
$$;

CREATE OR REPLACE FUNCTION public.org_require_other_owner(p_org uuid,p_user uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM 1 FROM public.organizations WHERE id=p_org AND status AND type='FARMING_UNIT' FOR UPDATE;
  IF FOUND AND NOT EXISTS(
    SELECT FROM public.organization_memberships m JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
    WHERE m.organization_id=p_org AND m.user_id<>p_user AND m.role='OWNER' AND m.active
      AND m.starts_at<=clock_timestamp()
  ) THEN RAISE EXCEPTION 'Đơn vị phải có chủ sở hữu đang hoạt động' USING ERRCODE='42501'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.org_require_other_owner(uuid,uuid) TO seafood_api;

NOTIFY pgrst,'reload schema';
COMMIT;
