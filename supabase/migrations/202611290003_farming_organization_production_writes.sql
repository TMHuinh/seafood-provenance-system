BEGIN;

-- Keep existing write transactions and canonical payloads. Recheck the new scope
-- after taking the pond lock, so a completed assignment revocation takes effect.
CREATE OR REPLACE FUNCTION public.farming_log_change_target(p_actor uuid,p_log uuid,p_updated_at timestamptz,p_mode text)
RETURNS public.farming_logs LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE pond uuid; previous public.farming_logs;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('EDIT','CONFIRM','CORRECT','REVOKE') THEN
    RAISE EXCEPTION 'Invalid log operation' USING ERRCODE='22023';
  END IF;
  SELECT p.id INTO pond FROM public.ponds p JOIN public.batches b ON b.pond_id=p.id
    JOIN public.farming_logs l ON l.batch_id=b.id WHERE l.id=p_log FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing log' USING ERRCODE='P0002'; END IF;
  IF (p_mode IN ('EDIT','CORRECT') AND NOT public.pond_can(p_actor,pond,'LOG_EDIT'))
    OR (p_mode IN ('CONFIRM','CORRECT','REVOKE') AND NOT public.pond_can(p_actor,pond,'LOG_CONFIRM')) THEN
    RAISE EXCEPTION 'Missing accessible log' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO previous FROM public.farming_logs WHERE id=p_log FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing log' USING ERRCODE='P0002'; END IF;
  IF NOT EXISTS(SELECT FROM public.user_profiles WHERE id=p_actor AND role='ADMIN')
    AND NOT public.pond_can(p_actor,pond,'MANAGE')
    AND ((p_mode='EDIT' AND previous.created_by IS DISTINCT FROM p_actor) OR p_mode IN ('CORRECT','REVOKE')) THEN
    RAISE EXCEPTION 'Missing accessible log' USING ERRCODE='P0002';
  END IF;
  IF previous.updated_at IS DISTINCT FROM p_updated_at
    OR (p_mode IN ('EDIT','CONFIRM') AND previous.lifecycle_status <> 'DRAFT')
    OR (p_mode IN ('CORRECT','REVOKE') AND (previous.lifecycle_status <> 'CONFIRMED' OR previous.current_version_id IS NULL)) THEN
    RAISE EXCEPTION 'Log changed' USING ERRCODE='PT409';
  END IF;
  RETURN previous;
END
$$;

CREATE OR REPLACE FUNCTION public.correct_batch(
  p_id UUID, p_pond_id UUID, p_expected_version INTEGER,
  p_changes JSONB, p_reason TEXT, p_actor UUID
) RETURNS public.batches
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  old_batch public.batches;
  candidate public.batches;
  result public.batches;
BEGIN
  PERFORM FROM public.ponds WHERE id=p_pond_id FOR UPDATE;
  IF NOT FOUND OR NOT public.pond_can(p_actor,p_pond_id,'BATCH_EDIT') THEN
    RAISE EXCEPTION 'Batch not found' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO old_batch FROM public.batches
    WHERE id = p_id AND pond_id = p_pond_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found' USING ERRCODE = 'P0002'; END IF;
  IF p_expected_version IS NULL OR old_batch.current_version <> p_expected_version THEN
    RAISE EXCEPTION 'Batch version conflict' USING ERRCODE = 'PT409';
  END IF;
  IF p_reason IS NULL OR LENGTH(BTRIM(p_reason)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Invalid correction reason' USING ERRCODE = '22023';
  END IF;
  candidate := jsonb_populate_record(old_batch, p_changes);
  UPDATE public.batches SET
    batch_code = candidate.batch_code, species = candidate.species,
    seed_source = candidate.seed_source, seed_quantity = candidate.seed_quantity,
    stocking_date = candidate.stocking_date,
    expected_harvest_date = candidate.expected_harvest_date,
    actual_harvest_date = candidate.actual_harvest_date,
    yield_quantity = candidate.yield_quantity, status = candidate.status, note = candidate.note,
    current_version = old_batch.current_version + 1
  WHERE id = p_id RETURNING * INTO result;
  INSERT INTO public.batch_versions (
    batch_id, version_number, snapshot, correction_reason, corrected_by, blockchain_event_id
  ) VALUES (
    result.id, result.current_version, to_jsonb(result), BTRIM(p_reason), p_actor,
    'BATCH_CORRECTED:' || result.id::TEXT || ':v' || result.current_version::TEXT
  );
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_lot_transport(
  p_batch UUID, p_lot UUID, p_actor UUID, p_request UUID, p_code TEXT,
  p_date TIMESTAMPTZ, p_quantity NUMERIC, p_vehicle TEXT, p_driver TEXT,
  p_from TEXT, p_to TEXT, p_temperature NUMERIC, p_note TEXT,
  p_recipient_organization UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.harvest_lots; t public.transport_logs; shipped NUMERIC; v_event UUID; v_pond UUID;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE id = p_actor AND role IN ('FARMER', 'ADMIN') AND status = TRUE
  ) THEN RAISE EXCEPTION 'Farm owner role required' USING ERRCODE = '42501'; END IF;
  IF p_recipient_organization IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.organizations o
    JOIN public.user_profiles u ON u.organization_id = o.id
    WHERE o.id = p_recipient_organization AND o.status = TRUE
      AND u.role = 'DISTRIBUTOR' AND u.status = TRUE
  ) THEN RAISE EXCEPTION 'Active distributor recipient required' USING ERRCODE = '23514'; END IF;

  SELECT p.id INTO v_pond FROM public.ponds p JOIN public.batches b ON b.pond_id=p.id
    WHERE b.id=p_batch FOR UPDATE OF p;
  IF NOT FOUND OR NOT public.pond_can(p_actor,v_pond,'TRANSPORT_CREATE') THEN
    RAISE EXCEPTION 'Transport permission required' USING ERRCODE='42501';
  END IF;

  SELECT * INTO l FROM public.harvest_lots
  WHERE id = p_lot AND batch_id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing lot' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO t FROM public.transport_logs WHERE request_id = p_request;
  IF FOUND THEN
    IF t.harvest_lot_id IS DISTINCT FROM p_lot OR t.created_by IS DISTINCT FROM p_actor
       OR t.recipient_organization_id IS DISTINCT FROM p_recipient_organization
       OR t.quantity IS DISTINCT FROM p_quantity OR t.transport_code IS DISTINCT FROM p_code
       OR t.transport_date IS DISTINCT FROM p_date OR t.vehicle IS DISTINCT FROM p_vehicle
       OR t.driver IS DISTINCT FROM p_driver OR t.from_location IS DISTINCT FROM p_from
       OR t.to_location IS DISTINCT FROM p_to OR t.temperature IS DISTINCT FROM p_temperature
       OR t.note IS DISTINCT FROM p_note THEN
      RAISE EXCEPTION 'Request already used with different data' USING ERRCODE = 'PT409';
    END IF;
    RETURN jsonb_build_object('transport', to_jsonb(t), 'replayed', TRUE);
  END IF;

  SELECT COALESCE(SUM(quantity), 0) INTO shipped FROM public.transport_logs
  WHERE harvest_lot_id = p_lot AND status <> 'CANCELLED';
  IF p_quantity IS NULL OR p_quantity <= 0 OR p_quantity <> ROUND(p_quantity, 2)
     OR shipped + p_quantity > l.quantity THEN
    RAISE EXCEPTION 'Transport quantity exceeds available lot quantity' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.transport_logs(
    batch_id, harvest_lot_id, created_by, recipient_organization_id, handler_id,
    request_id, transport_code, transport_date, quantity, vehicle, driver,
    from_location, to_location, temperature, note
  ) VALUES (
    p_batch, p_lot, p_actor, p_recipient_organization, NULL,
    p_request, p_code, p_date, p_quantity, p_vehicle, p_driver,
    p_from, p_to, p_temperature, p_note
  ) RETURNING * INTO t;

  v_event := public.append_transport_event(t.id, p_actor, 'REQUESTED', jsonb_build_object(
    'transportId', t.id, 'batchId', t.batch_id, 'harvestLotId', t.harvest_lot_id,
    'transportCode', t.transport_code, 'quantity', t.quantity, 'status', t.status,
    'transportDate', t.transport_date, 'fromLocation', t.from_location,
    'toLocation', t.to_location, 'recipientOrganizationId', t.recipient_organization_id,
    'vehicle', t.vehicle, 'driver', t.driver, 'temperature', t.temperature, 'note', t.note
  ));
  RETURN jsonb_build_object('transport', to_jsonb(t), 'replayed', FALSE, 'event_id', v_event);
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_lot_transport_recipient(
  p_transport UUID, p_actor UUID, p_recipient_organization UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.transport_logs; v_event UUID; v_pond UUID;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE id = p_actor AND role IN ('FARMER', 'ADMIN') AND status = TRUE
  ) THEN RAISE EXCEPTION 'Farm owner role required' USING ERRCODE = '42501'; END IF;
  SELECT p.id INTO v_pond FROM public.ponds p JOIN public.batches b ON b.pond_id=p.id
    JOIN public.transport_logs t ON t.batch_id=b.id WHERE t.id=p_transport FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing transport' USING ERRCODE='P0002'; END IF;
  IF NOT EXISTS(SELECT FROM public.user_profiles WHERE id=p_actor AND role='ADMIN')
    AND NOT public.pond_can(p_actor,v_pond,'TRANSPORT_CREATE') THEN
    RAISE EXCEPTION 'Transport permission required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO t FROM public.transport_logs WHERE id = p_transport FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing transport' USING ERRCODE = 'P0002'; END IF;
  IF (p_actor IS DISTINCT FROM t.created_by AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles WHERE id = p_actor AND role = 'ADMIN'
  )) THEN RAISE EXCEPTION 'Only the requesting farm can assign the recipient' USING ERRCODE = '42501'; END IF;
  IF t.recipient_organization_id IS NOT NULL OR t.status IN ('DELIVERED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Recipient is already assigned or trip is closed' USING ERRCODE = 'PT409';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations o
    JOIN public.user_profiles u ON u.organization_id = o.id
    WHERE o.id = p_recipient_organization AND o.status = TRUE
      AND u.role = 'DISTRIBUTOR' AND u.status = TRUE
  ) THEN RAISE EXCEPTION 'Active distributor recipient required' USING ERRCODE = '23514'; END IF;

  UPDATE public.transport_logs SET recipient_organization_id = p_recipient_organization
  WHERE id = p_transport RETURNING * INTO t;
  v_event := public.append_transport_event(t.id, p_actor, 'RECIPIENT_ASSIGNED', jsonb_build_object(
    'transportId', t.id, 'transportCode', t.transport_code,
    'recipientOrganizationId', t.recipient_organization_id, 'toLocation', t.to_location
  ));
  RETURN jsonb_build_object('transport', to_jsonb(t), 'event_id', v_event);
END;
$$;

CREATE FUNCTION public.revoke_legacy_lot_qr(p_actor UUID, p_lot UUID, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE qr public.lot_trace_codes; v_pond UUID; v_org UUID; v_legacy_owner UUID; v_now timestamptz;
BEGIN
  SELECT p.id,f.organization_id,f.owner_id INTO v_pond,v_org,v_legacy_owner
    FROM public.harvest_lots l JOIN public.batches b ON b.id=l.batch_id
    JOIN public.ponds p ON p.id=b.pond_id JOIN public.farms f ON f.id=p.farm_id
    WHERE l.id=p_lot FOR UPDATE OF p;
  v_now:=clock_timestamp();
  IF v_pond IS NULL OR NOT (public.org_is_manager_at(p_actor,v_org,v_now)
    OR (v_legacy_owner=p_actor AND 'MANAGE'=ANY(public.pond_permissions_at(p_actor,v_pond,v_now))
      AND EXISTS(SELECT FROM public.user_profiles WHERE id=p_actor AND role='ADMIN'))) THEN
    RAISE EXCEPTION 'Farm owner required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO qr FROM public.lot_trace_codes WHERE lot_id = p_lot AND issuance_transport_id IS NULL
    ORDER BY status, created_at DESC, trace_code DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing QR' USING ERRCODE = 'P0002'; END IF;
  IF qr.issuer_organization_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only legacy owner codes can be revoked here' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR LENGTH(BTRIM(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Invalid revocation reason' USING ERRCODE = '22023';
  END IF;
  IF qr.status = 'ACTIVE' THEN
    UPDATE public.lot_trace_codes SET status = 'REVOKED', revoked_at = clock_timestamp(), revocation_reason = BTRIM(p_reason)
    WHERE trace_code = qr.trace_code RETURNING * INTO qr;
  END IF;
  RETURN (to_jsonb(qr) - 'issued_by' - 'issuance_transport_id') || jsonb_build_object('issuer', NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_legacy_lot_qr(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_legacy_lot_qr(uuid,uuid,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
