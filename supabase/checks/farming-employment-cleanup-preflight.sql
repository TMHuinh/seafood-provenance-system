-- Run on the isolated cutover snapshot after 010, with the old API and workers
-- drained for the eventual 011 deployment. Compare reported dependencies to 011.
BEGIN TRANSACTION READ ONLY;

SELECT current_database() AS database_name,current_user AS checking_role,version() AS postgres_version,
  to_regclass('supabase_migrations.schema_migrations') AS supabase_migration_ledger;

WITH retire AS (
  SELECT p.oid,p.oid::regprocedure::text AS signature
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prorettype<>'trigger'::regtype
    AND NOT EXISTS(SELECT FROM pg_depend e WHERE e.classid='pg_proc'::regclass AND e.objid=p.oid AND e.deptype='e')
)
SELECT r.signature,coalesce(pg_describe_object(d.classid,d.objid,d.objsubid),'') AS dependent_object,
  has_function_privilege('service_role',r.oid,'EXECUTE') AS service_execute,
  has_function_privilege('authenticated',r.oid,'EXECUTE') AS browser_execute
FROM retire r LEFT JOIN pg_depend d ON d.refclassid='pg_proc'::regclass AND d.refobjid=r.oid
ORDER BY r.signature,dependent_object;

SELECT t.tgrelid::regclass AS relation,t.tgname,t.tgfoid::regprocedure AS function_name
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace
ORDER BY t.tgrelid::regclass::text,t.tgname;

SELECT c.relname AS relation,a.attname AS column_name,con.conname AS constraint_name,
  pg_get_constraintdef(con.oid) AS definition
FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
LEFT JOIN pg_constraint con ON con.conrelid=c.oid AND a.attnum=ANY(con.conkey)
WHERE c.relnamespace='public'::regnamespace AND a.attnum>0 AND NOT a.attisdropped
  AND ((c.relname='organization_memberships' AND a.attname IN ('permissions','role','farm_id'))
    OR (c.relname='pond_assignments' AND a.attname IN ('organization_id','user_id','member_role','farm_id'))
    OR (c.relname='organizations' AND a.attname='type'))
ORDER BY c.relname,a.attname,con.conname;

SELECT o.type,count(*) FROM public.organizations o GROUP BY o.type ORDER BY o.type;
SELECT m.id AS membership_id,m.active,
  EXISTS(SELECT FROM public.staff_activations a WHERE a.membership_id=m.id) AS referenced_by_activation
FROM public.organization_memberships m WHERE m.role='FACILITY_MANAGER' ORDER BY m.id;
SELECT a.id AS assignment_id,a.membership_id,a.pond_id,a.starts_at,a.ends_at
FROM public.pond_assignments a WHERE a.farm_id IS NULL ORDER BY a.id;

ROLLBACK;
