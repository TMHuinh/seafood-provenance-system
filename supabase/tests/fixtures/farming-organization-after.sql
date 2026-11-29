DO $$
DECLARE
  ids jsonb := (SELECT value FROM migration_fixture.saved WHERE label='id');
  batch uuid := (ids->>'batch')::uuid;
  lot uuid := (ids->>'lot')::uuid;
  pond uuid := (ids->>'pond')::uuid;
  owner_id uuid := (ids->>'owner')::uuid;
  independent_org uuid;
BEGIN
  IF (SELECT to_jsonb(l) FROM public.harvest_lots l WHERE l.id=lot)
      IS DISTINCT FROM (SELECT value FROM migration_fixture.saved WHERE label='lot')
    OR (SELECT to_jsonb(q) FROM public.lot_trace_codes q WHERE q.lot_id=lot)
      IS DISTINCT FROM (SELECT value FROM migration_fixture.saved WHERE label='qr')
    OR (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version_number) FROM public.batch_versions v WHERE v.batch_id=batch)
      IS DISTINCT FROM (SELECT value FROM migration_fixture.saved WHERE label='versions')
    OR (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.event_id) FROM public.blockchain_outbox b WHERE b.batch_id=batch)
      IS DISTINCT FROM (SELECT value FROM migration_fixture.saved WHERE label='outbox')
    OR (SELECT to_jsonb(p) FROM public.blockchain_records p WHERE p.entity_id=lot)
      IS DISTINCT FROM (SELECT value FROM migration_fixture.saved WHERE label='proof') THEN
    RAISE EXCEPTION 'Migration modified a historical snapshot, queue entry, transaction hash or QR code';
  END IF;
  SELECT f.organization_id INTO independent_org FROM public.farms f
    WHERE f.id=(ids->>'unlinked_farm')::uuid AND f.owner_id=(ids->>'company_owner')::uuid;
  IF independent_org IS NULL OR NOT EXISTS (SELECT FROM public.organizations WHERE id=independent_org AND type='HOUSEHOLD')
    OR NOT EXISTS(SELECT FROM public.organizations WHERE id=(ids->>'company')::uuid AND type='ENTERPRISE')
    OR NOT EXISTS(SELECT FROM public.farms WHERE id=(ids->>'farm')::uuid
      AND public.farms.owner_id=(ids->>'owner')::uuid AND organization_id=(ids->>'household')::uuid)
    OR NOT public.pond_can(owner_id,pond,'HARVEST_CONFIRM') OR NOT public.pond_can(owner_id,pond,'LOG_CONFIRM')
    OR public.pond_can((ids->>'operator')::uuid,pond,'READ') THEN
    RAISE EXCEPTION 'Migrated owners, confirmation grants or retired operator access are incorrect';
  END IF;
  IF to_regclass('public.cooperative_households') IS NOT NULL OR to_regclass('public.pond_handovers') IS NOT NULL
    OR to_regclass('public.pond_operating_periods') IS NOT NULL
    OR EXISTS(SELECT FROM pg_enum WHERE enumtypid='public.organization_type'::regtype AND enumlabel='COOPERATIVE')
    OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND prokind='f'
      AND (proname ~ '(cooperative|handover|household)' OR
        prosrc ~ '\m(cooperative_households|pond_handovers|pond_operating_periods|FARMER_HOUSEHOLD|COOPERATIVE)\M'))
    OR EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_invitations'
      AND column_name IN ('kind','target_organization_id','requested_share_logs','requested_shared_batch_ids'))
    OR has_schema_privilege('service_role','farming_history','USAGE')
    OR NOT EXISTS(SELECT FROM farming_history.retired_records WHERE source_table='cooperative_households')
    OR NOT EXISTS(SELECT FROM farming_history.retired_records WHERE source_table='pond_operating_periods'
      AND source_id=(ids->>'operating_period')::uuid) THEN
    RAISE EXCEPTION 'Retired structures are still operational or historical archive is incomplete';
  END IF;
  BEGIN
    PERFORM public.revoke_legacy_lot_qr((ids->>'operator')::uuid,lot,'Expired operator');
    RAISE EXCEPTION 'Former operator could revoke the historical QR';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF public.revoke_legacy_lot_qr(owner_id,lot,'Fixture revocation')->>'status' IS DISTINCT FROM 'REVOKED' THEN
    RAISE EXCEPTION 'Current owner could not revoke the legacy QR';
  END IF;
END $$;
