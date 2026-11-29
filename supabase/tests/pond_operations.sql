BEGIN;

DO $$
DECLARE
  org uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid(); other_owner uuid := gen_random_uuid();
  manager uuid := gen_random_uuid(); employee_a uuid := gen_random_uuid();
  employee_b uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  farm_a uuid := gen_random_uuid(); farm_b uuid := gen_random_uuid(); farm_c uuid := gen_random_uuid();
  pond_a uuid := gen_random_uuid(); pond_b uuid := gen_random_uuid(); pond_c uuid := gen_random_uuid();
  pond_new uuid := gen_random_uuid();
  membership_id uuid; assignment_id uuid;
BEGIN
  INSERT INTO auth.users(id) VALUES (owner_id),(manager),(employee_a),(employee_b),(outsider),(other_owner);
  INSERT INTO organizations(id,name,type) VALUES(org,'Scoped farms','ENTERPRISE'),(other_org,'Foreign farm','HOUSEHOLD');
  INSERT INTO user_profiles(id,full_name,role) VALUES (owner_id,'Owner','FARMER'),(manager,'Manager','FARMER'),
    (employee_a,'Worker A','FARMER'),(employee_b,'Worker B','FARMER'),(outsider,'Outsider','FARMER'),
    (other_owner,'Other owner','FARMER');
  INSERT INTO organization_memberships(organization_id,user_id,role) VALUES
    (org,owner_id,'OWNER'),(org,manager,'FACILITY_MANAGER'),(org,employee_a,'EMPLOYEE'),
    (org,employee_b,'EMPLOYEE'),(other_org,outsider,'EMPLOYEE'),(other_org,other_owner,'OWNER');
  SELECT id INTO membership_id FROM organization_memberships
    WHERE organization_id=org AND user_id=employee_b;
  INSERT INTO farms(id,organization_id,owner_id,farm_name) VALUES
    (farm_a,org,owner_id,'Facility A'),(farm_b,org,owner_id,'Facility B'),(farm_c,other_org,other_owner,'Facility C');
  INSERT INTO ponds(id,farm_id,pond_code,pond_name) VALUES
    (pond_a,farm_a,'ASSIGN-A','Pond A'),(pond_b,farm_b,'ASSIGN-B','Pond B'),(pond_c,farm_c,'ASSIGN-C','Pond C');

  PERFORM org_set_assignment(owner_id,org,'FACILITY',ARRAY[farm_a,farm_b],manager,
    ARRAY['LOG_CONFIRM'],NULL,NULL,NULL,NULL);
  INSERT INTO ponds(id,farm_id,pond_code,pond_name) VALUES (pond_new,farm_a,'ASSIGN-D','New pond');
  IF NOT pond_can(manager,pond_a,'MANAGE') OR NOT pond_can(manager,pond_b,'MANAGE')
    OR NOT pond_can(manager,pond_new,'LOG_CONFIRM') OR pond_can(manager,pond_a,'HARVEST_CONFIRM')
    OR pond_can(manager,pond_c,'READ') OR farm_org_can_create(manager,org) THEN
    RAISE EXCEPTION 'Facility assignment must cover current and future ponds in scope with separate confirmation grants';
  END IF;

  PERFORM org_set_assignment(manager,org,'POND',ARRAY[pond_a,pond_b],employee_a,
    ARRAY['LOG_CONFIRM'],NULL,NULL,NULL,NULL);
  PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond_a],employee_b,
    ARRAY[]::text[],NULL,NULL,NULL,NULL);
  IF NOT pond_can(owner_id,pond_a,'MANAGE') OR NOT pond_can(manager,pond_a,'MANAGE')
    OR NOT pond_can(employee_a,pond_b,'LOG_CONFIRM') OR NOT pond_can(employee_b,pond_a,'LOG_CREATE')
    OR pond_can(employee_b,pond_b,'READ') OR pond_can(employee_b,pond_a,'LOG_CONFIRM') THEN
    RAISE EXCEPTION 'Multiple simultaneous assignments must preserve access and keep grants scoped';
  END IF;
  BEGIN
    PERFORM org_set_assignment(manager,org,'POND',ARRAY[pond_new],employee_a,
      ARRAY['HARVEST_CONFIRM'],NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Manager issued a permission they do not have';
  EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PT404' THEN NULL;
  END;
  BEGIN
    PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond_a],outsider,
      ARRAY[]::text[],NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'Owner assigned a user outside their organization';
  EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PT404' THEN NULL;
  END;
  BEGIN
    PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond_new,pond_c],employee_a,
      ARRAY[]::text[],NULL,NULL,NULL,NULL);
    RAISE EXCEPTION 'One foreign resource must reject the entire assignment';
  EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PT404' THEN NULL;
  END;
  IF pond_can(employee_a,pond_new,'READ') THEN
    RAISE EXCEPTION 'Failed bulk assignment changed an in-scope resource';
  END IF;

  SELECT id INTO assignment_id FROM pond_assignments
    WHERE pond_id=pond_a AND user_id=employee_a AND ends_at IS NULL;
  PERFORM org_set_assignment(owner_id,org,'POND',ARRAY[pond_a],employee_a,
    ARRAY[]::text[],NULL,NULL,NULL,assignment_id);
  IF NOT pond_can(employee_a,pond_a,'LOG_CREATE') OR pond_can(employee_a,pond_a,'LOG_CONFIRM')
    OR NOT pond_can(employee_a,pond_b,'LOG_CONFIRM') OR NOT pond_can(employee_b,pond_a,'READ')
    OR NOT EXISTS(SELECT FROM pond_assignments WHERE id=assignment_id AND ends_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Permission replacement must retain history and leave other assignments intact';
  END IF;
  PERFORM org_remove_staff(owner_id,org,membership_id);
  IF pond_can(employee_b,pond_a,'READ')
    OR EXISTS(SELECT FROM pond_assignments WHERE user_id=employee_b AND ends_at IS NULL)
    OR NOT EXISTS(SELECT FROM organization_memberships WHERE id=membership_id AND ends_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Termination must revoke access while retaining membership history';
  END IF;
END $$;

ROLLBACK;
