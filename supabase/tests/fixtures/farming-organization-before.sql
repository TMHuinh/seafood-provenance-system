CREATE SCHEMA migration_fixture;
CREATE TABLE migration_fixture.saved (
  label text PRIMARY KEY,
  value jsonb NOT NULL
);

DO $$
DECLARE
  household uuid := gen_random_uuid(); cooperative uuid := gen_random_uuid();
  company uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid();
  company_owner uuid := gen_random_uuid(); operator uuid := gen_random_uuid();
  farm uuid := gen_random_uuid(); company_farm uuid := gen_random_uuid(); unlinked_farm uuid := gen_random_uuid();
  pond uuid := gen_random_uuid(); batch uuid := gen_random_uuid();
  lot uuid; invite uuid; operating_period uuid;
  harvest_result jsonb;
BEGIN
  INSERT INTO public.organizations(id,name,type) VALUES
    (household,'Hộ lịch sử','FARMER_HOUSEHOLD'),(cooperative,'HTX lịch sử','COOPERATIVE'),
    (company,'Cơ sở doanh nghiệp cũ','COMPANY');
  INSERT INTO auth.users(id) VALUES (owner_id),(company_owner),(operator);
  INSERT INTO public.user_profiles(id,full_name,role,organization_id) VALUES
    (owner_id,'Chủ hộ','FARMER',household),(company_owner,'Chủ công ty','FARMER',company),
    (operator,'Quản lý HTX cũ','FARMER',cooperative);
  INSERT INTO public.organization_memberships(organization_id,user_id,role,permissions) VALUES
    (household,owner_id,'REPRESENTATIVE',ARRAY['HARVEST_CONFIRM']),
    (cooperative,operator,'MANAGER',ARRAY[]::text[]);
  INSERT INTO public.farms(id,organization_id,owner_id,farm_name) VALUES
    (farm,household,owner_id,'Cơ sở lịch sử'),(company_farm,company,company_owner,'Cơ sở công ty'),
    (unlinked_farm,NULL,company_owner,'Cơ sở độc lập');
  INSERT INTO public.ponds(id,farm_id,pond_code,pond_name)
    VALUES (pond,farm,'LEGACY-POND','Ao lịch sử');
  INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status)
    VALUES (batch,pond,'LEGACY-BATCH','SHRIMP',100,now()-interval '10 days','GROWING');
  harvest_result := public.record_batch_harvest(batch,pond,owner_id,gen_random_uuid(),
    (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,10,false,'Historical harvest');
  lot := (harvest_result->'lot'->>'id')::uuid;
  INSERT INTO public.lot_trace_codes(lot_id) VALUES (lot);
  INSERT INTO public.blockchain_records(batch_id,entity_type,entity_id,event_type,event_id,data_hash,transaction_hash,status)
    VALUES (batch,'HARVEST',lot,'HARVEST_RECORDED',harvest_result->'lot'->>'blockchain_event_id',
      repeat('a',64),'0x'||repeat('b',64),'SUCCESS');
  invite := (org_invite_household(operator,cooperative,household)->>'id')::uuid;
  PERFORM org_respond_household_invite(owner_id,invite,true,true,ARRAY[batch]);
  INSERT INTO public.pond_operating_periods(pond_id,organization_id,granted_by)
    VALUES (pond,cooperative,operator) RETURNING id INTO operating_period;

  INSERT INTO migration_fixture.saved(label,value) VALUES
    ('id',jsonb_build_object('household',household,'cooperative',cooperative,'company',company,
      'owner',owner_id,'operator',operator,'company_owner',company_owner,'farm',farm,'company_farm',company_farm,
      'unlinked_farm',unlinked_farm,'pond',pond,'batch',batch,'lot',lot,'operating_period',operating_period)),
    ('lot',(SELECT to_jsonb(l) FROM public.harvest_lots l WHERE l.id=lot)),
    ('qr',(SELECT to_jsonb(q) FROM public.lot_trace_codes q WHERE q.lot_id=lot)),
    ('versions',(SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version_number) FROM public.batch_versions v WHERE v.batch_id=batch)),
    ('outbox',(SELECT jsonb_agg(to_jsonb(b) ORDER BY b.event_id) FROM public.blockchain_outbox b WHERE b.batch_id=batch)),
    ('proof',(SELECT to_jsonb(p) FROM public.blockchain_records p WHERE p.entity_id=lot));
END $$;
