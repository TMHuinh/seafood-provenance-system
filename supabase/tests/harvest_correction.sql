BEGIN;

DO $$
DECLARE
  farmer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  organization_id uuid := gen_random_uuid();
  outside_org uuid := gen_random_uuid();
  farm_id uuid := gen_random_uuid();
  pond_id uuid := gen_random_uuid();
  active_batch uuid := gen_random_uuid();
  legacy_batch uuid := gen_random_uuid();
  final_request uuid := gen_random_uuid();
  harvest_day date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  original public.batches;
  corrected public.batches;
  changes jsonb;
  first_partial jsonb;
  final_result jsonb;
  replay jsonb;
  first_snapshot jsonb;
  first_job jsonb;
BEGIN
  INSERT INTO auth.users(id) VALUES (farmer),(outsider);
  INSERT INTO public.user_profiles(id,full_name,role) VALUES
    (farmer,'Harvest correction farmer','FARMER'),(outsider,'Other farm owner','FARMER');
  INSERT INTO public.organizations(id,name,type) VALUES
    (organization_id,'Harvest correction unit','HOUSEHOLD'),(outside_org,'Other farm','ENTERPRISE');
  INSERT INTO public.organization_memberships(organization_id,user_id,role)
    VALUES (organization_id,farmer,'OWNER'),(outside_org,outsider,'OWNER');
  INSERT INTO public.farms(id,organization_id,owner_id,farm_name)
    VALUES (farm_id,organization_id,farmer,'Harvest correction farm');
  INSERT INTO public.ponds(id,farm_id,pond_code,pond_name) VALUES (pond_id,farm_id,'HARVEST-CORRECTION','Pond');
  INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status)
    VALUES (active_batch,pond_id,'CORRECTION-ACTIVE','SHRIMP',100,now()-interval '5 days','GROWING')
    RETURNING * INTO original;
  INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status,yield_quantity)
    VALUES (legacy_batch,pond_id,'CORRECTION-LEGACY','CRAB',100,now()-interval '5 days','HARVESTED',15);

  BEGIN
    PERFORM public.correct_batch(active_batch,pond_id,1,'{"note":"valid correction, wrong tenant"}','Fixture correction',outsider);
    RAISE EXCEPTION 'Outside owner corrected a batch';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  FOREACH changes IN ARRAY ARRAY[
    '{"status":"HARVESTED","note":"must not persist"}'::jsonb,
    '{"status":"COMPLETED"}'::jsonb,
    '{"yield_quantity":42}'::jsonb,
    '{"actual_harvest_date":null}'::jsonb
  ] LOOP
    BEGIN
      PERFORM public.correct_batch(active_batch,pond_id,1,changes,'Fixture correction',farmer);
      RAISE EXCEPTION 'DOM-01: correction bypassed the harvest transaction';
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
  END LOOP;
  IF (SELECT to_jsonb(b) FROM public.batches b WHERE b.id=active_batch) IS DISTINCT FROM to_jsonb(original)
    OR (SELECT count(*) FROM public.batch_versions v WHERE v.batch_id=active_batch) <> 1
    OR (SELECT count(*) FROM public.blockchain_outbox o WHERE o.batch_id=active_batch) <> 1
    OR EXISTS (SELECT FROM public.harvests h WHERE h.batch_id=active_batch)
    OR EXISTS (SELECT FROM public.harvest_lots l WHERE l.batch_id=active_batch) THEN
    RAISE EXCEPTION 'Rejected corrections changed the original batch, version, or outbox';
  END IF;

  corrected := public.correct_batch(legacy_batch,pond_id,1,'{"status":"HARVESTED","note":"metadata only"}','Legacy correction',farmer);
  IF corrected.status <> 'HARVESTED' OR corrected.yield_quantity IS DISTINCT FROM 15 OR corrected.note <> 'metadata only' THEN
    RAISE EXCEPTION 'Legacy metadata correction changed harvest history';
  END IF;
  BEGIN
    PERFORM public.correct_batch(legacy_batch,pond_id,2,'{"status":"COMPLETED"}','Legacy correction',farmer);
    RAISE EXCEPTION 'Legacy terminal transition did not require a final harvest and lot';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.correct_batch(legacy_batch,pond_id,2,'{"status":"GROWING"}','Legacy correction',farmer);
    RAISE EXCEPTION 'Legacy terminal batch reopened through correction';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  corrected := public.correct_batch(active_batch,pond_id,1,'{"status":"READY_FOR_HARVEST","note":"ready"}','Set readiness',farmer);
  IF corrected.current_version <> 2 OR corrected.status <> 'READY_FOR_HARVEST' OR corrected.note <> 'ready' THEN
    RAISE EXCEPTION 'Normal metadata and readiness correction failed';
  END IF;

  first_partial := public.record_batch_harvest(active_batch,pond_id,farmer,gen_random_uuid(),harvest_day,12.50,false,NULL);
  IF first_partial->'batch'->>'status' <> 'READY_FOR_HARVEST'
    OR (first_partial->'batch'->>'yield_quantity')::numeric IS DISTINCT FROM 12.50
    OR first_partial->'batch'->>'actual_harvest_date' IS NOT NULL THEN
    RAISE EXCEPTION 'Partial harvest did not preserve readiness and add its quantity';
  END IF;
  SELECT v.snapshot INTO STRICT first_snapshot FROM public.batch_versions v
    WHERE v.batch_id=active_batch AND v.version_number=3;
  SELECT o.payload INTO STRICT first_job FROM public.blockchain_outbox o
    WHERE o.event_id=first_partial->'lot'->>'blockchain_event_id';

  BEGIN
    PERFORM public.correct_batch(active_batch,pond_id,3,'{"status":"HARVESTED"}','Partial correction',farmer);
    RAISE EXCEPTION 'Partial harvest was treated as a final harvest';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  PERFORM public.record_batch_harvest(active_batch,pond_id,farmer,gen_random_uuid(),harvest_day,7.25,false,NULL);
  final_result := public.record_batch_harvest(active_batch,pond_id,farmer,final_request,harvest_day,5.25,true,NULL);
  replay := public.record_batch_harvest(active_batch,pond_id,farmer,final_request,harvest_day,5.25,true,NULL);
  IF final_result->'batch'->>'status' <> 'HARVESTED'
    OR (final_result->'batch'->>'yield_quantity')::numeric IS DISTINCT FROM 25.00
    OR final_result->'batch'->>'actual_harvest_date' IS DISTINCT FROM final_result->'harvest'->>'harvest_date'
    OR (final_result->'lot'->>'quantity')::numeric IS DISTINCT FROM 5.25
    OR (replay->>'replayed')::boolean IS DISTINCT FROM true
    OR replay->'lot'->>'id' IS DISTINCT FROM final_result->'lot'->>'id'
    OR (SELECT count(*) FROM public.harvests h WHERE h.batch_id=active_batch) <> 3
    OR (SELECT count(*) FROM public.harvest_lots l WHERE l.batch_id=active_batch) <> 3
    OR (SELECT count(*) FROM public.blockchain_outbox o WHERE o.batch_id=active_batch AND o.event_type='HARVEST_RECORDED') <> 3 THEN
    RAISE EXCEPTION 'Harvest totals, final lot, proof jobs, or replay are inconsistent';
  END IF;
  corrected := public.correct_batch(active_batch,pond_id,5,'{"status":"COMPLETED"}','Complete final batch',farmer);
  IF corrected.current_version <> 6 OR corrected.status <> 'COMPLETED' OR corrected.yield_quantity IS DISTINCT FROM 25.00
    OR first_snapshot IS DISTINCT FROM (SELECT v.snapshot FROM public.batch_versions v WHERE v.batch_id=active_batch AND v.version_number=3)
    OR first_job IS DISTINCT FROM (SELECT o.payload FROM public.blockchain_outbox o WHERE o.event_id=first_partial->'lot'->>'blockchain_event_id')
    OR (SELECT count(*) FROM public.blockchain_outbox o WHERE o.batch_id=active_batch) <> 6 THEN
    RAISE EXCEPTION 'Finishing a valid batch changed its historical snapshot or proof payload';
  END IF;
END $$;

ROLLBACK;
