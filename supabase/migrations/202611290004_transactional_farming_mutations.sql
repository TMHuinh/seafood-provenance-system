BEGIN;

CREATE FUNCTION public.require_farming_change_fields(p_changes jsonb,p_allowed text[]) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Expected a change object' USING ERRCODE='22023';
  END IF;
  IF p_changes='{}'::jsonb OR EXISTS(
    SELECT FROM jsonb_object_keys(p_changes) AS field WHERE NOT field=ANY(p_allowed)
  ) THEN
    RAISE EXCEPTION 'Unsupported or empty change object' USING ERRCODE='22023';
  END IF;
END $$;

CREATE FUNCTION public.mutate_farm(p_actor uuid,p_farm uuid,p_operation text,p_changes jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_before public.farms; v_candidate public.farms; v_result jsonb;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Invalid facility operation' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_before FROM public.farms WHERE id=p_farm FOR UPDATE;
  IF NOT FOUND OR NOT public.farm_can_manage(p_actor,p_farm) THEN
    RAISE EXCEPTION 'Missing accessible facility' USING ERRCODE='P0002';
  END IF;
  IF p_operation='DELETE' THEN
    DELETE FROM public.farms WHERE id=p_farm;
    RETURN jsonb_build_object('id',p_farm);
  END IF;
  PERFORM public.require_farming_change_fields(p_changes,ARRAY['farm_name','address','area','certification','status']);
  v_candidate:=jsonb_populate_record(v_before,p_changes);
  IF length(btrim(coalesce(v_candidate.farm_name,'')))=0 THEN
    RAISE EXCEPTION 'Facility name is required' USING ERRCODE='22023';
  END IF;
  UPDATE public.farms f SET farm_name=v_candidate.farm_name,address=v_candidate.address,
    area=v_candidate.area,certification=v_candidate.certification,status=v_candidate.status
    WHERE f.id=p_farm RETURNING to_jsonb(f) INTO v_result;
  RETURN v_result;
END $$;

CREATE FUNCTION public.mutate_pond(p_actor uuid,p_farm uuid,p_pond uuid,p_operation text,p_changes jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_before public.ponds; v_candidate public.ponds; v_result jsonb;
  v_columns text[]:=ARRAY['pond_name','area','depth','water_type','status'];
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('CREATE','UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Invalid pond operation' USING ERRCODE='22023';
  END IF;

  -- Facility assignment changes take this same facility lock before locking any pond.
  PERFORM 1 FROM public.farms WHERE id=p_farm FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing accessible facility' USING ERRCODE='P0002'; END IF;
  IF p_operation='CREATE' THEN
    IF NOT public.farm_can_manage(p_actor,p_farm) THEN
      RAISE EXCEPTION 'Missing accessible facility' USING ERRCODE='P0002';
    END IF;
    PERFORM public.require_farming_change_fields(p_changes,v_columns || ARRAY['pond_code']);
    v_candidate:=jsonb_populate_record(NULL::public.ponds,p_changes);
    IF length(btrim(coalesce(v_candidate.pond_name,'')))=0 OR length(btrim(coalesce(v_candidate.pond_code,'')))=0 THEN
      RAISE EXCEPTION 'Pond name and code are required' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.ponds AS p (farm_id,pond_code,pond_name,area,depth,water_type,status)
    VALUES(p_farm,v_candidate.pond_code,v_candidate.pond_name,v_candidate.area,v_candidate.depth,
      v_candidate.water_type,coalesce(v_candidate.status,'ACTIVE')) RETURNING to_jsonb(p) INTO v_result;
    RETURN v_result - 'latitude' - 'longitude';
  END IF;

  SELECT * INTO v_before FROM public.ponds WHERE id=p_pond AND farm_id=p_farm FOR UPDATE;
  IF NOT FOUND OR NOT public.pond_can(p_actor,p_pond,'MANAGE') THEN
    RAISE EXCEPTION 'Missing accessible pond' USING ERRCODE='P0002';
  END IF;
  IF p_operation='DELETE' THEN
    DELETE FROM public.ponds WHERE id=p_pond;
    RETURN jsonb_build_object('id',p_pond);
  END IF;
  PERFORM public.require_farming_change_fields(p_changes,v_columns);
  v_candidate:=jsonb_populate_record(v_before,p_changes);
  IF length(btrim(coalesce(v_candidate.pond_name,'')))=0 THEN
    RAISE EXCEPTION 'Pond name is required' USING ERRCODE='22023';
  END IF;
  UPDATE public.ponds p SET pond_name=v_candidate.pond_name,area=v_candidate.area,depth=v_candidate.depth,
    water_type=v_candidate.water_type,status=v_candidate.status
    WHERE p.id=p_pond RETURNING to_jsonb(p) INTO v_result;
  RETURN v_result - 'latitude' - 'longitude';
END $$;

CREATE FUNCTION public.mutate_batch(p_actor uuid,p_pond uuid,p_batch uuid,p_operation text,p_changes jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_candidate public.batches; v_status public.batch_status; v_result jsonb;
BEGIN
  IF p_operation IS NULL OR p_operation NOT IN ('CREATE','DELETE') THEN
    RAISE EXCEPTION 'Invalid farming season operation' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.ponds WHERE id=p_pond FOR UPDATE;
  IF NOT FOUND OR NOT public.pond_can(p_actor,p_pond,CASE p_operation WHEN 'CREATE' THEN 'BATCH_CREATE' ELSE 'MANAGE' END) THEN
    RAISE EXCEPTION 'Missing accessible pond' USING ERRCODE='P0002';
  END IF;
  IF p_operation='DELETE' THEN
    DELETE FROM public.batches WHERE id=p_batch AND pond_id=p_pond;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing farming season' USING ERRCODE='P0002'; END IF;
    RETURN jsonb_build_object('id',p_batch);
  END IF;

  PERFORM public.require_farming_change_fields(p_changes,ARRAY['batch_code','species','seed_source','seed_quantity',
    'stocking_date','expected_harvest_date','status','note','actual_harvest_date','yield_quantity']);
  v_candidate:=jsonb_populate_record(NULL::public.batches,p_changes);
  v_status:=coalesce(v_candidate.status,'PREPARING');
  IF v_status NOT IN ('PREPARING','GROWING') OR v_candidate.actual_harvest_date IS NOT NULL
    OR v_candidate.yield_quantity IS NOT NULL OR length(btrim(coalesce(v_candidate.batch_code,'')))=0 THEN
    RAISE EXCEPTION 'Invalid initial season state' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.batches AS b (pond_id,batch_code,species,seed_source,seed_quantity,stocking_date,expected_harvest_date,status,note)
    VALUES(p_pond,v_candidate.batch_code,v_candidate.species,v_candidate.seed_source,v_candidate.seed_quantity,
      v_candidate.stocking_date,v_candidate.expected_harvest_date,v_status,v_candidate.note)
    RETURNING to_jsonb(b) INTO v_result;
  RETURN v_result;
END $$;

-- Farm creation already enters this trigger. Lock the owning organization before checking
-- the farmer's membership so an owner change cannot race the production write.
CREATE OR REPLACE FUNCTION public.protect_farming_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='farms' THEN
    IF TG_OP='INSERT' THEN
      PERFORM 1 FROM public.organizations WHERE id=NEW.organization_id FOR SHARE;
      IF EXISTS(SELECT FROM public.user_profiles WHERE id=NEW.owner_id AND role='FARMER')
        AND NOT public.farm_org_can_create(NEW.owner_id,NEW.organization_id) THEN
        RAISE EXCEPTION 'Active organization owner required' USING ERRCODE='42501';
      END IF;
    ELSIF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
      RAISE EXCEPTION 'Facility ownership cannot be reassigned' USING ERRCODE='42501';
    END IF;
  ELSIF TG_TABLE_NAME='ponds' THEN
    IF NEW.farm_id IS DISTINCT FROM OLD.farm_id THEN
      RAISE EXCEPTION 'Pond facility cannot be reassigned' USING ERRCODE='42501';
    END IF;
  ELSIF NOT EXISTS (SELECT FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id
    WHERE p.id=NEW.pond_id AND f.organization_id=NEW.organization_id) THEN
    RAISE EXCEPTION 'Pond and assignment must belong to the same organization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

REVOKE EXECUTE ON FUNCTION public.require_farming_change_fields(jsonb,text[]),
  public.mutate_farm(uuid,uuid,text,jsonb),public.mutate_pond(uuid,uuid,uuid,text,jsonb),
  public.mutate_batch(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.require_farming_change_fields(jsonb,text[]),
  public.mutate_farm(uuid,uuid,text,jsonb),public.mutate_pond(uuid,uuid,uuid,text,jsonb),
  public.mutate_batch(uuid,uuid,uuid,text,jsonb) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
