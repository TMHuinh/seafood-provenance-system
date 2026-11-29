BEGIN;

DO $$
DECLARE
  org uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  manager uuid := gen_random_uuid();
  employee uuid := gen_random_uuid();
  farm uuid := gen_random_uuid();
  outside_farm uuid := gen_random_uuid();
  pond uuid;
  assignment uuid;
  season uuid;
BEGIN
  INSERT INTO auth.users(id) VALUES (owner_id),(manager),(employee);
  INSERT INTO user_profiles(id,full_name,role) VALUES
    (owner_id,'Owner','FARMER'),(manager,'Manager','FARMER'),(employee,'Employee','FARMER');
  INSERT INTO organizations(id,name,type) VALUES (org,'Transactional scopes','ENTERPRISE');
  INSERT INTO organization_memberships(organization_id,user_id,role) VALUES
    (org,owner_id,'OWNER'),(org,manager,'FACILITY_MANAGER'),(org,employee,'EMPLOYEE');
  INSERT INTO farms(id,owner_id,organization_id,farm_name) VALUES
    (farm,owner_id,org,'Managed facility'),(outside_farm,owner_id,org,'Other facility');
  assignment := (org_set_assignment(owner_id,org,'FACILITY',ARRAY[farm],manager,'{}',NULL,NULL,NULL,NULL)
    ->'assignments'->0->>'id')::uuid;

  PERFORM mutate_farm(manager,farm,'UPDATE','{"farm_name":"Updated facility"}');
  pond := (mutate_pond(manager,farm,NULL,'CREATE','{"pond_name":"Managed pond","pond_code":"TX-A"}')->>'id')::uuid;
  PERFORM mutate_pond(manager,farm,pond,'UPDATE','{"pond_name":"Updated pond"}');
  PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond],employee,ARRAY['BATCH_CREATE'],NULL,NULL,NULL,NULL);
  season := (mutate_batch(employee,pond,NULL,'CREATE',jsonb_build_object(
    'batch_code','TX-A','species','SHRIMP','seed_quantity',100,'stocking_date',current_date))->>'id')::uuid;
  IF NOT EXISTS(SELECT FROM batch_versions WHERE batch_id=season)
    OR NOT EXISTS(SELECT FROM blockchain_outbox WHERE batch_id=season)
    OR NOT EXISTS(SELECT FROM ponds WHERE id=pond AND pond_name='Updated pond') THEN
    RAISE EXCEPTION 'Authorized writes or creation snapshots were lost';
  END IF;
  BEGIN
    PERFORM mutate_pond(manager,outside_farm,pond,'UPDATE','{"pond_name":"Wrong parent"}');
    RAISE EXCEPTION 'Mismatched farm and pond were accepted';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM mutate_farm(manager,farm,'UPDATE',jsonb_build_object('organization_id',gen_random_uuid()));
    RAISE EXCEPTION 'Facility ownership field was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM org_end_assignment(owner_id,org,assignment);
  BEGIN
    PERFORM mutate_pond(manager,farm,pond,'UPDATE','{"pond_name":"Revoked"}');
    RAISE EXCEPTION 'Revoked manager could modify the pond';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  IF has_function_privilege('authenticated','public.mutate_pond(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.mutate_batch(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.revoke_legacy_lot_qr(uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.revoke_legacy_lot_qr(uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Browser roles could call actor-parameterized mutation RPCs';
  END IF;
END $$;

ROLLBACK;
