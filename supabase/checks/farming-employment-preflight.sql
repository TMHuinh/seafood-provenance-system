-- Run against an authorized read-only copy before 009, while the compatibility tables are present.
-- A NULL ledger or absent version means reconcile executions through the deployment journal.
BEGIN TRANSACTION READ ONLY;

SELECT current_database() AS database_name, current_user AS checking_role, version() AS postgres_version,
  to_regclass('supabase_migrations.schema_migrations') AS supabase_migration_ledger;
SELECT CASE WHEN EXISTS (
  SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='supabase_migrations' AND c.relname='schema_migrations'
    AND has_table_privilege(c.oid,'SELECT') AND has_schema_privilege(n.oid,'USAGE')
) THEN query_to_xml(
  'SELECT version, to_jsonb(m)->>''name'' AS name FROM supabase_migrations.schema_migrations m
   WHERE version >= ''202611280001'' ORDER BY version',
  true,false,''
) END AS visible_migration_versions;

SELECT pg_get_functiondef(to_regprocedure('public.correct_batch(uuid,uuid,integer,jsonb,text,uuid)')) AS live_correct_batch;
SELECT table_schema,table_name,column_name,udt_name FROM information_schema.columns
WHERE table_schema='public' AND (udt_name='organization_type'
  OR (table_name IN ('organization_memberships','pond_assignments') AND column_name IN ('active','farm_id')))
ORDER BY table_name,column_name;

WITH legacy_functions AS (
  SELECT to_regprocedure('public.correct_batch(uuid,uuid,integer,jsonb,text,uuid)') AS oid
  UNION ALL SELECT to_regprocedure('public.org_member_permissions(uuid,uuid,uuid,text[])')
  UNION ALL SELECT to_regprocedure('public.pond_can(uuid,uuid,text)')
)
SELECT r.rolname,p.oid::regprocedure AS function_name,has_function_privilege(r.oid,p.oid,'EXECUTE') AS can_execute
FROM pg_roles r CROSS JOIN legacy_functions p
WHERE r.rolname IN ('anon','authenticated','service_role','seafood_api') AND p.oid IS NOT NULL
ORDER BY r.rolname,p.oid::regprocedure::text;

SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls
FROM pg_roles WHERE rolname='seafood_api';
SELECT table_schema,table_name,privilege_type FROM information_schema.role_table_grants
WHERE grantee='seafood_api' ORDER BY table_schema,table_name,privilege_type;
SELECT table_schema,table_name,column_name,privilege_type FROM information_schema.role_column_grants
WHERE grantee='seafood_api' AND privilege_type IN ('UPDATE','INSERT')
ORDER BY table_schema,table_name,column_name,privilege_type;

SELECT 'DUPLICATE_AUTH_EMAIL' AS issue,count(*) AS identity_count,array_agg(id ORDER BY id) AS user_ids
FROM auth.users WHERE nullif(btrim(email),'') IS NOT NULL
GROUP BY lower(btrim(email)) HAVING count(*)>1 ORDER BY user_ids;

WITH owners AS (
  SELECT o.id,o.type,coalesce(array_agg(m.user_id ORDER BY m.user_id)
    FILTER (WHERE m.user_id IS NOT NULL AND u.id IS NOT NULL),'{}'::uuid[]) AS owner_ids
  FROM public.organizations o
  LEFT JOIN public.organization_memberships m ON m.organization_id=o.id AND m.role='OWNER'
     AND m.starts_at<=transaction_timestamp() AND (m.ends_at IS NULL OR m.ends_at>transaction_timestamp())
  LEFT JOIN public.user_profiles u ON u.id=m.user_id AND u.role='FARMER' AND u.status
  WHERE o.status AND o.type::text IN ('HOUSEHOLD','ENTERPRISE','FARMING_UNIT')
  GROUP BY o.id,o.type
)
SELECT CASE WHEN cardinality(owner_ids)=0 THEN 'MISSING_OWNER' ELSE 'MULTIPLE_OWNERS_REVIEW' END AS issue,
  id AS organization_id,type,owner_ids FROM owners WHERE cardinality(owner_ids)<>1 ORDER BY id;

WITH open_employment AS (
  SELECT m.id,m.user_id,m.organization_id,m.starts_at,m.ends_at,
    (to_jsonb(m)->>'farm_id')::uuid AS chosen_farm_id,u.status,u.role AS system_role,o.status AS organization_status,
    coalesce(ARRAY(SELECT DISTINCT p.farm_id
      FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id
      WHERE a.membership_id=m.id AND (a.ends_at IS NULL OR a.ends_at>transaction_timestamp())
      ORDER BY p.farm_id),'{}'::uuid[]) AS pond_farm_ids,
    EXISTS (SELECT FROM public.organization_memberships own WHERE own.user_id=m.user_id AND own.role='OWNER'
      AND own.starts_at<=transaction_timestamp() AND (own.ends_at IS NULL OR own.ends_at>transaction_timestamp()))
      AS owns_unit,
    count(*) OVER (PARTITION BY m.user_id) AS open_memberships
  FROM public.organization_memberships m
  JOIN public.user_profiles u ON u.id=m.user_id JOIN public.organizations o ON o.id=m.organization_id
  WHERE m.role='EMPLOYEE' AND (m.ends_at IS NULL OR m.ends_at>transaction_timestamp())
)
SELECT id AS membership_id,user_id,organization_id,chosen_farm_id,pond_farm_ids,open_memberships,owns_unit,
  starts_at,ends_at,ARRAY_REMOVE(ARRAY[
    CASE WHEN open_memberships>1 THEN 'MULTIPLE_EMPLOYERS' END,
    CASE WHEN owns_unit THEN 'OWNER_IS_EMPLOYEE' END,
    CASE WHEN NOT status OR system_role<>'FARMER' OR NOT organization_status THEN 'INELIGIBLE_PROFILE_OR_UNIT' END,
    CASE WHEN chosen_farm_id IS NULL AND cardinality(pond_farm_ids)=0 THEN 'FARM_REQUIRES_CONFIRMATION' END,
    CASE WHEN cardinality(pond_farm_ids)>1 OR (chosen_farm_id IS NOT NULL
      AND cardinality(pond_farm_ids)=1 AND chosen_farm_id<>pond_farm_ids[1]) THEN 'MULTIPLE_OR_CONFLICTING_FARMS' END,
    CASE WHEN starts_at>transaction_timestamp() OR ends_at>transaction_timestamp() THEN 'SCHEDULED_MEMBERSHIP' END
  ],NULL) AS review_reasons
FROM open_employment ORDER BY user_id,id;

SELECT m.id AS membership_id,m.user_id,m.organization_id,m.role,m.starts_at,m.ends_at
FROM public.organization_memberships m
WHERE m.role='FACILITY_MANAGER' OR m.starts_at>transaction_timestamp() OR m.ends_at>transaction_timestamp()
ORDER BY m.id;
SELECT a.id AS assignment_id,a.membership_id,p.farm_id,a.pond_id,a.starts_at,a.ends_at
FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id
WHERE a.starts_at>transaction_timestamp() OR a.ends_at>transaction_timestamp() ORDER BY a.id;

WITH known AS (SELECT '53fb3260-2681-4f13-876c-fbfe54ec3da8'::uuid AS id)
SELECT known.id AS assignment_id,
  CASE WHEN a.id IS NULL THEN 'NOT_PRESENT' WHEN m.id IS NULL OR p.id IS NULL OR f.id IS NULL
    OR m.role<>'EMPLOYEE' OR a.organization_id IS DISTINCT FROM f.organization_id OR m.user_id IS DISTINCT FROM a.user_id
    OR own.id IS NULL OR cardinality(other.owner_organization_ids)=0 THEN 'RELATIONSHIP_MISMATCH'
    ELSE 'VERIFY_IDENTITIES_AGAINST_APPROVED_RECORD' END AS review_status,
  worker.full_name AS employee_name, owner.full_name AS farm_owner_name, p.pond_name,f.farm_name,o.name,
  a.ends_at AS assignment_ends_at,m.ends_at AS employment_ends_at,other.owner_organization_ids,
  CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('assignmentId',a.id,'membershipId',m.id,'employeeUserId',a.user_id,
    'pondId',p.id,'farmId',f.id,'organizationId',f.organization_id,'ownerUserId',f.owner_id) END AS proposed_incident_tuple,
  (SELECT count(*) FROM public.farming_logs l JOIN public.batches b ON b.id=l.batch_id
    WHERE b.pond_id=a.pond_id AND l.created_by=a.user_id) AS authored_log_count
FROM known LEFT JOIN public.pond_assignments a ON a.id=known.id
LEFT JOIN public.organization_memberships m ON m.id=a.membership_id AND m.organization_id=a.organization_id
LEFT JOIN public.ponds p ON p.id=a.pond_id
LEFT JOIN public.farms f ON f.id=p.farm_id
LEFT JOIN public.organizations o ON o.id=f.organization_id
LEFT JOIN public.user_profiles worker ON worker.id=a.user_id
LEFT JOIN public.user_profiles owner ON owner.id=f.owner_id
LEFT JOIN public.organization_memberships own ON own.organization_id=f.organization_id AND own.user_id=f.owner_id
  AND own.role='OWNER' AND own.ends_at IS NULL AND own.starts_at<=transaction_timestamp()
CROSS JOIN LATERAL (SELECT ARRAY(
  SELECT m.organization_id FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id
  WHERE m.user_id=a.user_id AND m.role='OWNER' AND m.organization_id<>f.organization_id
  AND m.starts_at<=transaction_timestamp() AND m.ends_at IS NULL AND o.status
  AND o.type::text IN ('HOUSEHOLD','ENTERPRISE','FARMING_UNIT') ORDER BY m.organization_id
) AS owner_organization_ids) other;

SELECT 'facility_assignments' AS source_table,count(*) AS row_count FROM public.facility_assignments
UNION ALL SELECT 'organization_invitations',count(*) FROM public.organization_invitations
UNION ALL SELECT 'organization_memberships',count(*) FROM public.organization_memberships
UNION ALL SELECT 'pond_assignments',count(*) FROM public.pond_assignments;
SELECT c.oid::regclass AS referenced_relation,d.deptype,
  pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent_object
FROM pg_depend d JOIN pg_class c ON d.refclassid='pg_class'::regclass AND c.oid=d.refobjid
WHERE c.relnamespace='public'::regnamespace AND c.relname IN (
  'organization_invitations','facility_assignments','organization_work_assignments'
)
ORDER BY c.oid::regclass::text,dependent_object;

ROLLBACK;
