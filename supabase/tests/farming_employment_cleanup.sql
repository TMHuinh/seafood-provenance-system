DO $$
BEGIN
  IF to_regclass('public.organization_invitations') IS NOT NULL
    OR to_regclass('public.facility_assignments') IS NOT NULL
    OR to_regclass('public.organization_work_assignments') IS NOT NULL
    OR EXISTS (SELECT FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public'
      AND f.proname IN ('org_workspace','org_invite_staff','org_respond_invite','org_staff','org_set_assignment',
        'org_member_role','org_end_assignment','org_create','org_update_profile','register_production_profile'))
    OR EXISTS (SELECT FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public'
      AND f.prosrc ~ '\m(organization_invitations|facility_assignments|organization_work_assignments)\M') THEN
    RAISE EXCEPTION 'A retired invitation, facility-manager workflow, or runtime dependency is still present';
  END IF;
  IF to_regclass('public.staff_activations') IS NULL
    OR to_regclass('farming_history.retired_records') IS NULL
    OR to_regprocedure('public.pond_can(uuid,uuid,text)') IS NULL
    OR NOT has_function_privilege('service_role','public.correct_batch(uuid,uuid,integer,jsonb,text,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.correct_batch(uuid,uuid,integer,jsonb,text,uuid)','EXECUTE')
    OR has_schema_privilege('seafood_api','farming_history','USAGE') THEN
    RAISE EXCEPTION 'Employment protection, archive privacy, or compatibility writer access is missing';
  END IF;
END $$;
