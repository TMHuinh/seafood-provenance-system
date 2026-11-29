BEGIN;

DO $$
DECLARE
  enterprise uuid := gen_random_uuid(); household uuid := gen_random_uuid();
  owner_a uuid := gen_random_uuid(); owner_b uuid := gen_random_uuid();
  worker uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  invite_a uuid; invite_b uuid; revoked uuid; expired uuid; rejected uuid;
  result jsonb;
BEGIN
  INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
    (owner_a,'owner-a@staff.example',now()),(owner_b,'owner-b@staff.example',now()),
    (outsider,'outsider@staff.example',now());
  INSERT INTO user_profiles(id,full_name,email,role) VALUES
    (owner_a,'Owner A','owner-a@staff.example','FARMER'),(owner_b,'Owner B','owner-b@staff.example','FARMER'),
    (outsider,'Outsider','outsider@staff.example','FARMER');
  INSERT INTO organizations(id,name,type) VALUES
    (enterprise,'Enterprise','ENTERPRISE'),(household,'Household','HOUSEHOLD');
  INSERT INTO organization_memberships(organization_id,user_id,role) VALUES
    (enterprise,owner_a,'OWNER'),(household,owner_b,'OWNER');

  invite_a := (org_invite_staff(owner_a,enterprise,'worker@staff.example','EMPLOYEE','Cuối tuần')->>'id')::uuid;
  invite_b := (org_invite_staff(owner_b,household,'worker@staff.example','FACILITY_MANAGER',NULL)->>'id')::uuid;
  result := org_invitations(owner_a,NULL);
  IF jsonb_array_length(result->'invitations') <> 1
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(result->'invitations') i
      WHERE (i->>'id')::uuid=invite_a AND i->>'direction'='OUTGOING' AND (i->>'canCancel')::boolean) THEN
    RAISE EXCEPTION 'Sender must see their outgoing invitation in the shared inbox';
  END IF;
  BEGIN
    result := org_invite_staff(owner_a,enterprise,' WORKER@STAFF.EXAMPLE ','EMPLOYEE',NULL);
    IF (result->>'id')::uuid IS DISTINCT FROM invite_a THEN
      RAISE EXCEPTION 'Duplicate pending invitation created';
    END IF;
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  IF (SELECT count(*) FROM organization_invitations WHERE organization_id=enterprise AND status='PENDING') <> 1 THEN
    RAISE EXCEPTION 'Email normalization failed to prevent a duplicate pending invitation';
  END IF;

  INSERT INTO auth.users(id,email) VALUES(worker,'worker@staff.example');
  INSERT INTO user_profiles(id,full_name,email,role) VALUES(worker,'Worker','worker@staff.example','FARMER');
  BEGIN
    PERFORM org_respond_invite(worker,invite_a,true,'worker@staff.example');
    RAISE EXCEPTION 'Unverified email accepted an invitation';
  EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PT404' THEN NULL;
  END;
  BEGIN
    PERFORM org_respond_invite(outsider,invite_a,true,'outsider@staff.example');
    RAISE EXCEPTION 'A mismatched email accepted an invitation';
  EXCEPTION WHEN insufficient_privilege OR SQLSTATE 'PT404' THEN NULL;
  END;
  UPDATE auth.users SET email_confirmed_at=clock_timestamp() WHERE id=worker;
  IF jsonb_array_length(org_invitations(worker,'worker@staff.example')->'invitations') <> 2 THEN
    RAISE EXCEPTION 'Verified account must see its pre-registration invitations';
  END IF;
  PERFORM org_respond_invite(worker,invite_a,true,'worker@staff.example');
  PERFORM org_respond_invite(worker,invite_b,true,'worker@staff.example');
  result := org_workspace(worker);
  IF jsonb_array_length(result->'memberships') <> 2
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(result->'memberships') m WHERE m->>'role'='EMPLOYEE')
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(result->'memberships') m WHERE m->>'role'='FACILITY_MANAGER')
    OR EXISTS(SELECT FROM jsonb_array_elements(result->'memberships') m
      WHERE jsonb_array_length(coalesce(m->'assigned_ponds','[]')) <> 0
        OR jsonb_array_length(coalesce(m->'assigned_farms','[]')) <> 0) THEN
    RAISE EXCEPTION 'Acceptance must grant membership with its invited role and no production scope';
  END IF;
  BEGIN
    PERFORM org_invite_staff(owner_a,enterprise,'worker@staff.example','EMPLOYEE',NULL);
    RAISE EXCEPTION 'Already active employee could be invited again';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  revoked := (org_invite_staff(owner_a,enterprise,'outsider@staff.example','EMPLOYEE',NULL)->>'id')::uuid;
  PERFORM org_cancel_invite(owner_a,revoked);
  BEGIN
    PERFORM org_respond_invite(outsider,revoked,true,'outsider@staff.example');
    RAISE EXCEPTION 'Revoked invitation was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE 'PT404' THEN NULL;
  END;
  expired := (org_invite_staff(owner_a,enterprise,'outsider@staff.example','EMPLOYEE',NULL)->>'id')::uuid;
  UPDATE organization_invitations SET created_at=now()-interval '2 days', expires_at=now()-interval '1 day'
    WHERE id=expired;
  BEGIN
    PERFORM org_respond_invite(outsider,expired,true,'outsider@staff.example');
    RAISE EXCEPTION 'Expired invitation was accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' OR SQLSTATE 'PT404' THEN NULL;
  END;
  rejected := (org_invite_staff(owner_a,enterprise,'outsider@staff.example','EMPLOYEE',NULL)->>'id')::uuid;
  IF rejected IS NULL OR rejected=expired THEN RAISE EXCEPTION 'Expired invitation was reused'; END IF;
  PERFORM org_respond_invite(outsider,rejected,false,'outsider@staff.example');
  IF NOT EXISTS(SELECT FROM organization_invitations WHERE id=rejected AND status='REJECTED')
    OR EXISTS(SELECT FROM organization_memberships WHERE user_id=outsider) THEN
    RAISE EXCEPTION 'Rejecting an invitation created membership or lost the rejection';
  END IF;
  IF has_function_privilege('authenticated','public.org_invite_staff(uuid,uuid,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Direct client must not impersonate actor when inviting a user';
  END IF;
END $$;

ROLLBACK;
