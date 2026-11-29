CREATE SCHEMA employment_fixture;
CREATE TABLE employment_fixture.saved(label text PRIMARY KEY,value jsonb NOT NULL);

DO $$
DECLARE
  owner_worker uuid:=gen_random_uuid(); farm_owner uuid:=gen_random_uuid();
  normal_worker uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); overlap_worker uuid:=gen_random_uuid();
  ambiguous_worker uuid:=gen_random_uuid(); ambiguous_membership uuid;
  unit_a uuid:=gen_random_uuid(); unit_b uuid:=gen_random_uuid(); farm_a uuid:=gen_random_uuid(); farm_b uuid:=gen_random_uuid();
  farm_b2 uuid:=gen_random_uuid(); pond_other_farm uuid:=gen_random_uuid();
  pond_a uuid:=gen_random_uuid(); pond_b uuid:=gen_random_uuid(); pond_b2 uuid:=gen_random_uuid();
  batch uuid:=gen_random_uuid(); log_id uuid:=gen_random_uuid(); v_lot uuid;
  known_assignment constant uuid:='53fb3260-2681-4f13-876c-fbfe54ec3da8';
  incident_membership uuid; worker_membership uuid; manager_membership uuid;
  overlap_a uuid; overlap_b uuid; invite uuid; manager_assignment uuid;
  harvest_result jsonb;
BEGIN
  INSERT INTO auth.users(id) VALUES(owner_worker),(farm_owner),(normal_worker),(manager),(overlap_worker),(ambiguous_worker);
  INSERT INTO public.user_profiles(id,full_name,role) VALUES
    (owner_worker,'Fixture owner with old employment','FARMER'),(farm_owner,'Fixture farm owner','FARMER'),
    (normal_worker,'Fixture worker','FARMER'),(manager,'Fixture old manager','FARMER'),(overlap_worker,'Fixture overlap','FARMER'),
    (ambiguous_worker,'Fixture former worker with multiple facilities','FARMER');
  INSERT INTO public.organizations(id,name,type) VALUES
    (unit_a,'Fixture household','HOUSEHOLD'),(unit_b,'Fixture enterprise','ENTERPRISE');
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_a,owner_worker,'OWNER',now()-interval '3 day'),(unit_b,farm_owner,'OWNER',now()-interval '3 day');
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_b,owner_worker,'EMPLOYEE',now()-interval '3 day') RETURNING id INTO incident_membership;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_b,normal_worker,'EMPLOYEE',now()-interval '3 day') RETURNING id INTO worker_membership;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_b,manager,'FACILITY_MANAGER',now()-interval '3 day') RETURNING id INTO manager_membership;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_a,overlap_worker,'EMPLOYEE',now()-interval '3 day') RETURNING id INTO overlap_a;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at)
  VALUES(unit_b,overlap_worker,'EMPLOYEE',now()-interval '3 day') RETURNING id INTO overlap_b;
  INSERT INTO public.organization_memberships(organization_id,user_id,role,starts_at,ends_at)
  VALUES(unit_b,ambiguous_worker,'EMPLOYEE',now()-interval '10 day',now()-interval '1 day') RETURNING id INTO ambiguous_membership;
  INSERT INTO public.farms(id,organization_id,owner_id,farm_name) VALUES
    (farm_a,unit_a,owner_worker,'Fixture farm A'),(farm_b,unit_b,farm_owner,'Fixture farm B'),
    (farm_b2,unit_b,farm_owner,'Fixture second farm in unit B');
  INSERT INTO public.ponds(id,farm_id,pond_code,pond_name) VALUES
    (pond_a,farm_a,'EMP-A-1','Fixture pond A'),(pond_b,farm_b,'EMP-B-1','Fixture pond B'),
    (pond_b2,farm_b,'EMP-B-2','Fixture second pond B'),(pond_other_farm,farm_b2,'EMP-B-3','Fixture pond of another farm');
  INSERT INTO public.pond_assignments(id,pond_id,organization_id,user_id,permissions,starts_at,granted_by,membership_id)
  VALUES(known_assignment,pond_b,unit_b,owner_worker,ARRAY['READ','LOG_CREATE'],now()-interval '3 day',farm_owner,incident_membership);
  INSERT INTO public.pond_assignments(pond_id,organization_id,user_id,permissions,starts_at,granted_by,membership_id)
  VALUES(pond_b2,unit_b,owner_worker,ARRAY['READ'],now()-interval '3 day',farm_owner,incident_membership),
    (pond_b,unit_b,normal_worker,ARRAY['READ'],now()-interval '3 day',farm_owner,worker_membership);
  INSERT INTO public.pond_assignments(pond_id,organization_id,user_id,permissions,starts_at,ends_at,granted_by,membership_id)
  VALUES(pond_b,unit_b,ambiguous_worker,ARRAY['READ'],now()-interval '7 day',now()-interval '1 day',farm_owner,ambiguous_membership),
    (pond_other_farm,unit_b,ambiguous_worker,ARRAY['READ'],now()-interval '7 day',now()-interval '1 day',farm_owner,ambiguous_membership);
  INSERT INTO public.facility_assignments(farm_id,organization_id,user_id,membership_id,permissions,starts_at,granted_by)
  VALUES(farm_b,unit_b,manager,manager_membership,ARRAY['LOG_CONFIRM'],now()+interval '2 day',farm_owner)
    RETURNING id INTO manager_assignment;

  INSERT INTO public.organization_invitations(organization_id,sender_id,target_email,intended_role,created_at,expires_at)
  VALUES(unit_b,farm_owner,'past@employment.example','EMPLOYEE',now()-interval '10 day',now()-interval '2 day')
    RETURNING id INTO invite;
  INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status)
  VALUES(batch,pond_b,'EMP-BATCH','SHRIMP',100,now()-interval '3 day','GROWING');
  INSERT INTO public.farming_logs(id,batch_id,created_by,log_type,details)
  VALUES(log_id,batch,owner_worker,'FEEDING','{}');
  harvest_result:=public.record_batch_harvest(batch,pond_b,farm_owner,gen_random_uuid(),
    (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,13.11,false,'Fixture proof');
  v_lot:=(harvest_result#>>'{lot,id}')::uuid;
  INSERT INTO public.lot_trace_codes(lot_id) VALUES(v_lot);
  INSERT INTO public.blockchain_records(batch_id,entity_type,entity_id,event_type,event_id,data_hash,transaction_hash,status)
  VALUES(batch,'HARVEST',v_lot,'HARVEST_RECORDED',harvest_result#>>'{lot,blockchain_event_id}',
    repeat('a',64),'0x'||repeat('b',64),'SUCCESS');
  INSERT INTO employment_fixture.saved(label,value) VALUES
    ('incident',jsonb_build_object('assignmentId',known_assignment,'membershipId',incident_membership,'employeeUserId',owner_worker,
      'pondId',pond_b,'farmId',farm_b,'organizationId',unit_b,'ownerUserId',farm_owner)),
    ('ids',jsonb_build_object('batch',batch,'log',log_id,'lot',v_lot,'unitA',unit_a,'unitB',unit_b,
      'farmA',farm_a,'pondA',pond_a,'pondB2',pond_b2,'worker',normal_worker,'workerMembership',worker_membership,
      'manager',manager,'managerMembership',manager_membership,'managerAssignment',manager_assignment,
      'overlapA',overlap_a,'overlapB',overlap_b,'ambiguousMembership',ambiguous_membership,'invitation',invite)),
    ('lot',(SELECT to_jsonb(l) FROM public.harvest_lots l WHERE l.id=v_lot)),
    ('log',(SELECT to_jsonb(l) FROM public.farming_logs l WHERE l.id=log_id)),
    ('proof',(SELECT to_jsonb(r) FROM public.blockchain_records r WHERE r.entity_id=v_lot)),
    ('qr',(SELECT to_jsonb(q) FROM public.lot_trace_codes q WHERE q.lot_id=v_lot)),
    ('versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM public.batch_versions v WHERE v.batch_id=batch)),
    ('outbox',(SELECT jsonb_agg(to_jsonb(j) ORDER BY j.event_id) FROM public.blockchain_outbox j WHERE j.batch_id=batch));
END $$;
