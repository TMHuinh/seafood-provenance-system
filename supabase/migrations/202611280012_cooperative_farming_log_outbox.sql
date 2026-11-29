BEGIN;

-- Commit the log and its proof job under the same pond permissions as draft writes.
CREATE OR REPLACE FUNCTION public.commit_farming_log(
  p_id UUID, p_actor UUID, p_action TEXT, p_expected_version INTEGER, p_expected_updated TIMESTAMPTZ,
  p_changes JSONB, p_reason TEXT, p_payload JSONB, p_hash TEXT, p_evidence TEXT DEFAULT NULL
) RETURNS public.farming_logs LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE old_log public.farming_logs; result public.farming_logs; version_id UUID := gen_random_uuid();
  candidate public.farming_logs; event TEXT; competing_event TEXT; next_version INTEGER;
BEGIN
  old_log := public.farming_log_change_target(p_actor, p_id, p_expected_updated, p_action);
  IF old_log.current_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Log changed' USING ERRCODE = 'PT409';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('CONFIRM', 'CORRECT', 'REVOKE') OR
    (p_action = 'CONFIRM' AND old_log.lifecycle_status <> 'DRAFT') OR
    (p_action <> 'CONFIRM' AND old_log.lifecycle_status <> 'CONFIRMED') THEN
    RAISE EXCEPTION 'Invalid lifecycle transition' USING ERRCODE = 'PT409';
  END IF;
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_payload IS NULL THEN
    RAISE EXCEPTION 'Invalid proof payload' USING ERRCODE = '22023';
  END IF;
  IF p_action <> 'CONFIRM' AND LENGTH(BTRIM(COALESCE(p_reason, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Invalid reason' USING ERRCODE = '22023';
  END IF;
  next_version := old_log.current_version + CASE WHEN p_action = 'CORRECT' THEN 1 ELSE 0 END;
  event := public.farming_log_anchor_event(old_log, p_action);
  competing_event := CASE p_action
    WHEN 'CORRECT' THEN public.farming_log_anchor_event(old_log, 'REVOKE')
    WHEN 'REVOKE' THEN public.farming_log_anchor_event(old_log, 'CORRECT')
  END;
  IF EXISTS (SELECT FROM public.blockchain_records
    WHERE event_id = competing_event OR (event_id = event AND data_hash IS DISTINCT FROM p_hash)) THEN
    RAISE EXCEPTION 'Log proof already reserved for different data' USING ERRCODE = 'PT409';
  END IF;
  IF p_action = 'REVOKE' THEN
    UPDATE public.farming_log_versions SET status = 'REVOKED', revoked_by = p_actor,
      revoked_at = NOW(), revocation_reason = BTRIM(p_reason) WHERE id = old_log.current_version_id;
    UPDATE public.farming_logs SET lifecycle_status = 'REVOKED' WHERE id = p_id RETURNING * INTO result;
  ELSE
    candidate := jsonb_populate_record(old_log, COALESCE(p_changes, '{}'::JSONB));
    INSERT INTO public.farming_log_versions(id, farming_log_id, version_number, log_date, log_type, details,
      image_url, data_hash, blockchain_event_id, correction_reason, corrected_by, status, confirmed_at, confirmed_by, supersedes_version_id, evidence_url)
    VALUES (version_id, p_id, next_version, candidate.log_date, candidate.log_type, candidate.details,
      candidate.image_url, p_hash, event, CASE WHEN p_action = 'CORRECT' THEN BTRIM(p_reason) END, p_actor,
      'ACTIVE', NOW(), p_actor, old_log.current_version_id, p_evidence);
    IF old_log.current_version_id IS NOT NULL THEN
      UPDATE public.farming_log_versions SET status = 'SUPERSEDED' WHERE id = old_log.current_version_id;
    END IF;
    UPDATE public.farming_logs SET log_date = candidate.log_date, log_type = candidate.log_type,
      details = candidate.details, image_url = candidate.image_url, data_hash = p_hash, tx_hash = NULL,
      current_version = next_version, current_version_id = version_id, lifecycle_status = 'CONFIRMED'
      WHERE id = p_id RETURNING * INTO result;
  END IF;
  INSERT INTO public.blockchain_outbox(event_id, batch_id, entity_type, entity_id, event_type, payload)
    VALUES (event, old_log.batch_id, 'FARMING_LOG', p_id, 'FARMING_LOG_RECORDED', p_payload);
  PERFORM public.org_audit(p_actor, 'FARMING_LOG', p_id,
    CASE WHEN p_action = 'CORRECT' THEN 'UPDATE' ELSE p_action END::public.audit_action,
    to_jsonb(old_log), to_jsonb(result));
  RETURN result;
END;
$$;

COMMIT;
