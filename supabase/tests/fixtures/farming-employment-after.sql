DO $$
DECLARE
  incident jsonb:=(SELECT value FROM employment_fixture.saved WHERE label='incident');
  ids jsonb:=(SELECT value FROM employment_fixture.saved WHERE label='ids');
  former_membership uuid:=(incident->>'membershipId')::uuid;
  former_worker uuid:=(incident->>'employeeUserId')::uuid;
  farm_owner uuid:=(incident->>'ownerUserId')::uuid;
  old_pond uuid:=(incident->>'pondId')::uuid;
  retained_worker uuid:=(ids->>'worker')::uuid;
  batch uuid:=(ids->>'batch')::uuid;
  lot uuid:=(ids->>'lot')::uuid;
BEGIN
  IF (SELECT count(*) FROM public.organizations o
      WHERE o.id IN ((ids->>'unitA')::uuid,(ids->>'unitB')::uuid) AND o.type='FARMING_UNIT')<>2
    OR NOT public.pond_can(former_worker,(ids->>'pondA')::uuid,'LOG_CONFIRM')
    OR NOT public.pond_can(farm_owner,old_pond,'HARVEST_CONFIRM')
    OR public.pond_can(former_worker,old_pond,'READ')
    OR public.pond_can(former_worker,(ids->>'pondB2')::uuid,'READ')
    OR public.pond_can((ids->>'manager')::uuid,old_pond,'READ')
    OR NOT public.pond_can(retained_worker,old_pond,'READ')
    OR public.pond_can(retained_worker,old_pond,'LOG_CREATE') THEN
    RAISE EXCEPTION 'Cutover changed owner scope or elevated former employees, managers or stored grants';
  END IF;
  IF NOT EXISTS(SELECT FROM public.organization_memberships m WHERE m.id=former_membership AND NOT m.active)
    OR EXISTS(SELECT FROM public.pond_assignments a WHERE a.membership_id=former_membership AND a.ends_at IS NULL)
    OR NOT EXISTS(SELECT FROM public.organization_memberships m WHERE m.id=(ids->>'workerMembership')::uuid
      AND m.active AND m.farm_id=(incident->>'farmId')::uuid)
    OR NOT EXISTS(SELECT FROM public.organization_memberships m WHERE m.id=(ids->>'overlapA')::uuid
      AND m.active AND m.farm_id=(ids->>'farmA')::uuid)
    OR NOT EXISTS(SELECT FROM public.organization_memberships m WHERE m.id=(ids->>'overlapB')::uuid AND NOT m.active)
    OR NOT EXISTS(SELECT FROM public.organization_invitations i WHERE i.id=(ids->>'invitation')::uuid AND status='EXPIRED')
    OR NOT EXISTS(SELECT FROM farming_history.retired_records h WHERE h.source_table='facility_assignments'
      AND h.source_id=(ids->>'managerAssignment')::uuid AND h.snapshot->>'ends_at' IS NULL)
    OR NOT EXISTS(SELECT FROM farming_history.retired_records h WHERE h.source_table='pond_assignments'
      AND h.source_id=(incident->>'assignmentId')::uuid AND h.snapshot->>'ends_at' IS NULL) THEN
    RAISE EXCEPTION 'Cutover lost original affiliation history or chose the wrong scope';
  END IF;

  IF (SELECT to_jsonb(l) FROM public.harvest_lots l WHERE l.id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='lot')
    OR (SELECT to_jsonb(q) FROM public.lot_trace_codes q WHERE q.lot_id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='qr')
    OR (SELECT to_jsonb(l) FROM public.farming_logs l WHERE l.id=(ids->>'log')::uuid AND l.created_by=former_worker)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='log')
    OR (SELECT to_jsonb(p) FROM public.blockchain_records p WHERE p.entity_id=lot)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='proof')
    OR (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM public.batch_versions v WHERE v.batch_id=batch)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='versions')
    OR (SELECT jsonb_agg(to_jsonb(j) ORDER BY j.event_id) FROM public.blockchain_outbox j WHERE j.batch_id=batch)
      IS DISTINCT FROM (SELECT value FROM employment_fixture.saved WHERE label='outbox') THEN
    RAISE EXCEPTION 'Cutover changed an authored log, immutable version, lot, proof, outbox job, or QR';
  END IF;
END $$;
