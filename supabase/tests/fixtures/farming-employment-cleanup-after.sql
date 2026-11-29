DO $$
DECLARE
  incident jsonb:=(SELECT value FROM employment_fixture.saved WHERE label='incident');
  ids jsonb:=(SELECT value FROM employment_fixture.saved WHERE label='ids');
  v_batch uuid:=(ids->>'batch')::uuid;
  lot uuid:=(ids->>'lot')::uuid;
BEGIN
  IF EXISTS(SELECT FROM public.organization_memberships m WHERE m.id=(ids->>'managerMembership')::uuid)
    OR NOT EXISTS(SELECT FROM farming_history.retired_records h
      WHERE h.source_table='202611290011:organization_memberships' AND h.source_id=(ids->>'managerMembership')::uuid
      AND h.snapshot->>'role'='FACILITY_MANAGER') THEN
    RAISE EXCEPTION 'Legacy facility manager was not retired with complete data';
  END IF;

  IF NOT EXISTS(SELECT FROM public.pond_assignments a WHERE a.id=(incident->>'assignmentId')::uuid
      AND a.membership_id=(incident->>'membershipId')::uuid AND a.farm_id=(incident->>'farmId')::uuid AND a.ends_at IS NOT NULL)
    OR NOT EXISTS(SELECT FROM public.pond_assignments a WHERE a.membership_id=(ids->>'workerMembership')::uuid
      AND a.farm_id=(incident->>'farmId')::uuid AND a.permissions=ARRAY['READ'] AND a.ends_at IS NULL)
    OR (SELECT count(*) FROM farming_history.retired_records h
      WHERE h.source_table='202611290011:pond_assignments'
        AND (h.snapshot->>'membership_id')::uuid=(ids->>'ambiguousMembership')::uuid)<>2
    OR EXISTS(SELECT FROM public.pond_assignments a WHERE a.membership_id=(ids->>'ambiguousMembership')::uuid) THEN
    RAISE EXCEPTION 'Cleanup removed resolved assignment history or kept unrepresentable scopes in live tables';
  END IF;

  IF (SELECT to_jsonb(l) FROM public.harvest_lots l WHERE l.id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='lot')
    OR (SELECT to_jsonb(q) FROM public.lot_trace_codes q WHERE q.lot_id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='qr')
    OR (SELECT to_jsonb(l) FROM public.farming_logs l WHERE l.id=(ids->>'log')::uuid)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='log')
    OR (SELECT to_jsonb(p) FROM public.blockchain_records p WHERE p.entity_id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='proof')
    OR (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM public.batch_versions v WHERE v.batch_id=v_batch)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='versions')
    OR (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.event_id) FROM public.blockchain_outbox j WHERE j.batch_id=v_batch)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='outbox') THEN
    RAISE EXCEPTION 'Final cleanup changed a production, proof, outbox or QR snapshot';
  END IF;
END $$;
