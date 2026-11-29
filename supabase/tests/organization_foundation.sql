BEGIN;

DO $$
DECLARE
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  employee uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  household uuid;
  enterprise uuid;
  farm_a uuid := gen_random_uuid();
  farm_b uuid := gen_random_uuid();
  admin_farm uuid := gen_random_uuid();
  pond_a uuid := gen_random_uuid();
  pond_b uuid := gen_random_uuid();
  admin_pond uuid := gen_random_uuid();
  batch_a uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id) VALUES (owner_a),(owner_b),(employee),(admin_id);
  INSERT INTO public.user_profiles(id,full_name,role) VALUES
    (owner_a,'Owner A','FARMER'),(owner_b,'Owner B','FARMER'),
    (employee,'Employee','FARMER'),(admin_id,'Admin','ADMIN');
  household := (public.org_create(owner_a,'Family farm','HOUSEHOLD','Cà Mau','Owner A',NULL,NULL,NULL)->>'id')::uuid;
  enterprise := (public.org_create(owner_b,'Farm enterprise','ENTERPRISE',NULL,NULL,NULL,NULL,'1234567890')->>'id')::uuid;

  IF household IS NULL OR enterprise IS NULL OR household = enterprise
    OR NOT public.farm_org_can_create(owner_a,household)
    OR NOT public.farm_org_can_create(owner_b,enterprise)
    OR public.farm_org_can_create(owner_a,enterprise)
    OR public.farm_org_can_create(employee,household)
    OR NOT EXISTS(SELECT FROM public.organizations WHERE id=enterprise AND tax_code='1234567890') THEN
    RAISE EXCEPTION 'Both organization types must provision an isolated owner';
  END IF;
  INSERT INTO public.organization_memberships(organization_id,user_id,role)
    VALUES (household,employee,'EMPLOYEE');
  INSERT INTO public.farms(id,organization_id,owner_id,farm_name) VALUES
    (farm_a,household,owner_a,'Farm A'),(farm_b,enterprise,owner_b,'Farm B'),
    (admin_farm,NULL,admin_id,'Legacy administrator farm');
  INSERT INTO public.ponds(id,farm_id,pond_code,pond_name) VALUES
    (pond_a,farm_a,'NEW-ORG-A','Pond A'),(pond_b,farm_b,'NEW-ORG-B','Pond B'),
    (admin_pond,admin_farm,'LEGACY-ADMIN','Legacy administrator pond');
  INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status)
    VALUES (batch_a,pond_a,'NEW-ORG-A','SHRIMP',100,current_date,'GROWING');

  -- A migrated owner may have no legacy confirmation grants.
  UPDATE public.organization_memberships SET permissions='{}'
    WHERE organization_id=household AND user_id=owner_a;
  IF NOT public.pond_can(owner_a,pond_a,'LOG_CONFIRM') OR NOT public.pond_can(owner_a,pond_a,'HARVEST_CONFIRM')
    OR public.pond_can(owner_a,pond_b,'LOG_CONFIRM') OR public.pond_can(employee,pond_a,'HARVEST_CONFIRM') THEN
    RAISE EXCEPTION 'Owner confirmation must follow the OWNER role in its own organization';
  END IF;
  IF to_regprocedure('public.org_member_permissions(uuid,uuid,uuid,text[])') IS NOT NULL THEN
    RAISE EXCEPTION 'Owner confirmation rights must not have a separate grant operation';
  END IF;

  IF NOT public.farm_can_manage(owner_a,farm_a) OR NOT public.pond_can(owner_a,pond_a,'MANAGE')
    OR public.pond_can(owner_a,pond_b,'READ') OR public.pond_can(employee,pond_a,'READ')
    OR (SELECT count(*) FROM public.production_batches(owner_a)) <> 1
    OR EXISTS(SELECT FROM public.production_batches(owner_b)) THEN
    RAISE EXCEPTION 'Owner access and production listings must follow the facility organization';
  END IF;
  IF NOT public.farm_can_manage(admin_id,admin_farm) OR NOT public.pond_can(admin_id,admin_pond,'MANAGE')
    OR public.farm_can_manage(admin_id,farm_a) OR public.pond_can(admin_id,pond_b,'READ') THEN
    RAISE EXCEPTION 'Administrator legacy access must not spill into new farming organizations';
  END IF;
  BEGIN
    UPDATE public.organization_memberships SET ends_at=clock_timestamp()
      WHERE organization_id=household AND user_id=owner_a;
    RAISE EXCEPTION 'Last active owner was removed';
  EXCEPTION WHEN check_violation OR insufficient_privilege OR SQLSTATE 'PT409' THEN NULL;
  END;
  BEGIN
    UPDATE public.farms SET organization_id=enterprise WHERE id=farm_a;
    RAISE EXCEPTION 'Existing facility was moved to a different organization';
  EXCEPTION WHEN check_violation OR insufficient_privilege OR SQLSTATE 'PT409' THEN NULL;
  END;
  IF has_table_privilege('authenticated','public.ponds','SELECT')
    OR has_table_privilege('anon','public.organization_memberships','SELECT')
    OR has_table_privilege('authenticated','public.facility_assignments','UPDATE')
    OR has_function_privilege('authenticated','public.org_workspace(uuid)','EXECUTE')
    OR has_function_privilege('anon','public.pond_can(uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('anon','public.farm_org_can_create(uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.production_batches(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.production_batches(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Direct browser roles must not access privileged tables or actor-parameterized procedures';
  END IF;
END $$;

ROLLBACK;
