DO $$
DECLARE
  allowed text[]:=ARRAY['set_traceability_updated_at','guard_blockchain_outbox','guard_transport_event_immutability',
    'protect_batch_harvest_totals','protect_organization_membership','protect_farming_owner_account'];
  actual text[];
  types text[];
BEGIN
  IF to_regprocedure('private.batch_occupancy_days(public.batch_status,timestamptz,timestamptz,date)') IS NOT NULL
    AND to_regclass('public.batches_one_open_per_pond') IS NOT NULL THEN
    allowed := array_remove(allowed,'protect_batch_harvest_totals');
  END IF;
  SELECT array_agg(p.proname::text ORDER BY p.proname) INTO actual
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
    AND NOT EXISTS(SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e');
  IF actual IS NULL OR cardinality(actual)<>cardinality(allowed) OR NOT actual <@ allowed
    OR EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=ANY(allowed)
      AND (p.prorettype<>'trigger'::regtype OR has_function_privilege('service_role',p.oid,'EXECUTE')
      OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE'))) THEN
    RAISE EXCEPTION 'Unexpected exposed or missing public application routines: %',actual;
  END IF;

  SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) INTO types
  FROM pg_enum e WHERE e.enumtypid='public.organization_type'::regtype;
  IF types IS DISTINCT FROM ARRAY['FARMING_UNIT','COMPANY','PROCESSOR','DISTRIBUTOR','RETAILER','EXPORTER']
    OR EXISTS(SELECT FROM information_schema.columns
      WHERE table_schema='public' AND (
        (table_name='organization_memberships' AND column_name='permissions') OR
        (table_name='pond_assignments' AND column_name IN ('user_id','organization_id','member_role'))))
    OR NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='pond_assignments'
      AND column_name='farm_id' AND is_nullable='NO')
    OR EXISTS(SELECT FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (
      'capture_batch_creation','queue_batch_proof','queue_harvest_proof','pond_assignments_protect_organization'))
    OR EXISTS (SELECT FROM public.organization_memberships WHERE role='FACILITY_MANAGER') THEN
    RAISE EXCEPTION 'Legacy organization types, permissions, responsibilities or business triggers remain';
  END IF;

  IF to_regprocedure('private.require_other_farming_owner(uuid,uuid)') IS NULL
    OR NOT has_function_privilege('seafood_api','private.require_other_farming_owner(uuid,uuid)','EXECUTE')
    OR has_function_privilege('service_role','private.require_other_farming_owner(uuid,uuid)','EXECUTE')
    OR has_schema_privilege('seafood_api','farming_history','USAGE')
    OR has_table_privilege('service_role','public.pond_assignments','INSERT')
    OR has_table_privilege('service_role','public.blockchain_outbox','UPDATE')
    OR has_column_privilege('service_role','public.farms','farm_name','UPDATE') THEN
    RAISE EXCEPTION 'The private owner guard or final runtime privileges are incorrect';
  END IF;
END $$;
