BEGIN;

-- Restore both guards regardless of which historical 202611290001 file was recorded.
-- Harvest, assignment revocation and correction share the same pond lock.

CREATE OR REPLACE FUNCTION public.correct_batch(
  p_id UUID, p_pond_id UUID, p_expected_version INTEGER,
  p_changes JSONB, p_reason TEXT, p_actor UUID
) RETURNS public.batches
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  old_batch public.batches;
  candidate public.batches;
  result public.batches;
BEGIN
  PERFORM 1 FROM public.ponds WHERE id=p_pond_id FOR UPDATE;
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
  IF p_changes ?| ARRAY['actual_harvest_date', 'yield_quantity'] THEN
    RAISE EXCEPTION 'Harvest totals are managed by harvest records' USING ERRCODE = '22023';
  END IF;

  candidate := jsonb_populate_record(old_batch, p_changes);
  IF candidate.status IS DISTINCT FROM old_batch.status THEN
    IF old_batch.status IN ('HARVESTED', 'COMPLETED')
        AND candidate.status NOT IN ('HARVESTED', 'COMPLETED') THEN
      RAISE EXCEPTION 'A harvested batch cannot be reopened by a correction' USING ERRCODE = '22023';
    END IF;
    IF candidate.status IN ('HARVESTED', 'COMPLETED') AND (
      old_batch.status NOT IN ('HARVESTED', 'COMPLETED') OR NOT EXISTS (
        SELECT 1 FROM public.harvests h
        JOIN public.harvest_lots l ON l.harvest_id = h.id AND l.batch_id = h.batch_id
        WHERE h.batch_id = old_batch.id AND h.is_final AND l.quantity = h.quantity
          AND h.harvest_date = old_batch.actual_harvest_date
      )
    ) THEN
      RAISE EXCEPTION 'A confirmed final harvest and lot are required' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.batches SET
    batch_code = candidate.batch_code, species = candidate.species,
    seed_source = candidate.seed_source, seed_quantity = candidate.seed_quantity,
    stocking_date = candidate.stocking_date,
    expected_harvest_date = candidate.expected_harvest_date,
    status = candidate.status, note = candidate.note,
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

NOTIFY pgrst, 'reload schema';
COMMIT;
