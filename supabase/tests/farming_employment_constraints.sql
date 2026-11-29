BEGIN;

DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='seafood_api' AND (rolcanlogin OR rolsuper OR rolbypassrls))
    OR has_table_privilege('anon','public.staff_activations','SELECT')
    OR has_table_privilege('authenticated','public.pond_assignments','SELECT')
    OR has_table_privilege('service_role','public.staff_activations','UPDATE')
    OR has_table_privilege('seafood_api','auth.users','SELECT')
    OR NOT has_table_privilege('seafood_api','private.staff_auth_accounts','SELECT')
    OR has_column_privilege('seafood_api','public.farms','organization_id','UPDATE')
    OR has_column_privilege('seafood_api','public.ponds','farm_id','UPDATE')
    OR has_column_privilege('seafood_api','public.blockchain_outbox','payload','UPDATE')
    OR has_schema_privilege('seafood_api','farming_history','USAGE') THEN
    RAISE EXCEPTION 'The technical role crossed a table, column, or Auth boundary';
  END IF;
END $$;

INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('91dadb00-0000-4000-8000-000000000001','owner@employment.example',now()),
 ('91dadb00-0000-4000-8000-000000000002','worker@employment.example',now());

SET LOCAL ROLE seafood_api;
DO $$
DECLARE
  owner_id uuid:='91dadb00-0000-4000-8000-000000000001';
  worker_id uuid:='91dadb00-0000-4000-8000-000000000002';
  first_org uuid; second_org uuid; first_farm uuid; second_farm uuid;
  first_pond uuid; second_pond uuid; membership uuid; activation uuid;
  old_name text;
BEGIN
  IF NOT EXISTS(SELECT FROM private.staff_auth_accounts a
    WHERE a.id=worker_id AND a.email='worker@employment.example' AND a.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Runtime role cannot read projected Auth identity';
  END IF;
  INSERT INTO public.user_profiles(id,full_name,email,role)
  VALUES(owner_id,'Owner','owner@employment.example','FARMER'),(worker_id,'Worker','worker@employment.example','FARMER');
  INSERT INTO public.organizations(name,type) VALUES('First','FARMING_UNIT') RETURNING id INTO first_org;
  INSERT INTO public.organizations(name,type) VALUES('Second','FARMING_UNIT') RETURNING id INTO second_org;
  PERFORM 1 FROM public.user_profiles WHERE id=owner_id FOR UPDATE;
  PERFORM 1 FROM public.organizations WHERE id=first_org FOR UPDATE;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,active)
  VALUES(first_org,owner_id,'OWNER',true),(second_org,owner_id,'OWNER',true);
  INSERT INTO public.farms(organization_id,owner_id,farm_name)
  VALUES(first_org,owner_id,'First farm') RETURNING id INTO first_farm;
  INSERT INTO public.farms(organization_id,owner_id,farm_name)
  VALUES(second_org,owner_id,'Second farm') RETURNING id INTO second_farm;
  INSERT INTO public.ponds(farm_id,pond_code,pond_name) VALUES(first_farm,'EMP-1','First pond') RETURNING id INTO first_pond;
  INSERT INTO public.ponds(farm_id,pond_code,pond_name) VALUES(second_farm,'EMP-2','Second pond') RETURNING id INTO second_pond;

  BEGIN
    INSERT INTO public.organization_memberships(organization_id,user_id,role,farm_id,active)
    VALUES(first_org,worker_id,'EMPLOYEE',second_farm,true);
    RAISE EXCEPTION 'An employee belongs to a foreign facility';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.organization_memberships(organization_id,user_id,role,active)
    VALUES(first_org,worker_id,'EMPLOYEE',true);
    RAISE EXCEPTION 'An active employee lacks a facility';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.staff_activations(organization_id,farm_id,full_name,email_normalized,created_by,idempotency_key,
    user_id,token_hash,expires_at)
  VALUES(first_org,first_farm,'Worker','worker@employment.example',owner_id,gen_random_uuid(),worker_id,repeat('a',64),
    clock_timestamp()+interval '48 hours') RETURNING id INTO activation;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,farm_id,active)
  VALUES(first_org,worker_id,'EMPLOYEE',first_farm,true) RETURNING id INTO membership;
  UPDATE public.staff_activations SET consumed_at=clock_timestamp(),membership_id=membership WHERE id=activation;
  BEGIN
    INSERT INTO public.organization_memberships(organization_id,user_id,role,farm_id,active)
    VALUES(second_org,worker_id,'EMPLOYEE',second_farm,true);
    RAISE EXCEPTION 'One worker holds two concurrent active employments';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  SELECT farm_name INTO old_name FROM public.farms WHERE id=first_farm;
  BEGIN
    UPDATE public.farms SET farm_name='Rolled back' WHERE id=first_farm;
    INSERT INTO public.pond_assignments(pond_id,permissions,granted_by,membership_id,farm_id)
    VALUES(second_pond,ARRAY['READ'],owner_id,membership,first_farm);
    RAISE EXCEPTION 'A foreign pond took the employee facility ID';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  IF (SELECT f.farm_name FROM public.farms f WHERE id=first_farm) IS DISTINCT FROM old_name THEN
    RAISE EXCEPTION 'A failed scope write did not roll back the preceding change';
  END IF;

  INSERT INTO public.pond_assignments(pond_id,permissions,granted_by,membership_id,farm_id)
  VALUES(first_pond,ARRAY['READ'],owner_id,membership,first_farm);
  BEGIN
    INSERT INTO public.pond_assignments(pond_id,permissions,granted_by,membership_id,farm_id)
    VALUES(first_pond,ARRAY['READ'],owner_id,membership,first_farm);
    RAISE EXCEPTION 'A duplicate assignment interval overlaps the prior interval';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.organization_memberships SET active=false WHERE id=membership;
    RAISE EXCEPTION 'An inactive membership must have an end time';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.pond_assignments SET ends_at=greatest(starts_at,clock_timestamp()) WHERE membership_id=membership;
  UPDATE public.organization_memberships SET active=false,ends_at=clock_timestamp() WHERE id=membership;
  BEGIN
    UPDATE public.organization_memberships SET active=true,ends_at=NULL WHERE id=membership;
    RAISE EXCEPTION 'A historical employment was reopened';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,farm_id,active)
  VALUES(second_org,worker_id,'EMPLOYEE',second_farm,true);
  BEGIN
    UPDATE public.user_profiles SET status=false WHERE id=owner_id;
    RAISE EXCEPTION 'An organization lost its only owner';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
ROLLBACK;
