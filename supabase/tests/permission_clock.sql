BEGIN;

DO $$
DECLARE
  org uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  manager uuid := gen_random_uuid();
  farm uuid := gen_random_uuid();
  pond uuid := gen_random_uuid();
  expires timestamptz;
BEGIN
  INSERT INTO organizations(id,name,type) VALUES (org,'Permission clock','HOUSEHOLD');
  INSERT INTO auth.users(id) VALUES (owner_id),(worker),(manager);
  INSERT INTO user_profiles(id,full_name,role) VALUES
    (owner_id,'Owner','FARMER'),(worker,'Employee','FARMER'),(manager,'Manager','FARMER');
  INSERT INTO organization_memberships(organization_id,user_id,role) VALUES
    (org,owner_id,'OWNER'),(org,worker,'EMPLOYEE'),(org,manager,'FACILITY_MANAGER');
  INSERT INTO farms(id,owner_id,organization_id,farm_name) VALUES (farm,owner_id,org,'Clock farm');
  INSERT INTO ponds(id,farm_id,pond_code,pond_name) VALUES (pond,farm,'CLOCK-A','Assigned pond');
  PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond],worker,ARRAY[]::text[],NULL,NULL,NULL,NULL);
  PERFORM org_set_assignment(owner_id,org,'FACILITY',ARRAY[farm],manager,ARRAY[]::text[],NULL,NULL,NULL,NULL);

  PERFORM id FROM ponds WHERE id=pond FOR UPDATE;
  IF NOT pond_can(worker,pond,'LOG_CREATE') OR NOT pond_can(manager,pond,'MANAGE') THEN
    RAISE EXCEPTION 'Fixture rights must be active before expiry';
  END IF;
  PERFORM pg_sleep(0.02);
  expires := clock_timestamp();
  UPDATE pond_assignments SET ends_at=expires WHERE pond_id=pond;
  UPDATE facility_assignments SET ends_at=expires WHERE farm_id=farm;
  IF pond_can(worker,pond,'LOG_CREATE') OR pond_can(manager,pond,'MANAGE')
    OR NOT pond_can(owner_id,pond,'MANAGE') THEN
    RAISE EXCEPTION 'Access must reflect expiry inside an already-open transaction and preserve owner rights';
  END IF;
END $$;

ROLLBACK;
