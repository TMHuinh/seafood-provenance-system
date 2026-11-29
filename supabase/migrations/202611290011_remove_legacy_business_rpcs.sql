BEGIN;

-- Drain the old API and workers first. The replacement writes snapshots and jobs
-- in its own transactions, so the former automatic enqueues stop here.
LOCK TABLE public.organizations,public.farms,public.ponds,public.organization_memberships,
  public.pond_assignments,public.staff_activations IN ACCESS EXCLUSIVE MODE;

DROP TRIGGER capture_batch_creation ON public.batches;
DROP TRIGGER queue_batch_proof ON public.batch_versions;
DROP TRIGGER queue_harvest_proof ON public.harvest_lots;
DROP TRIGGER pond_assignments_protect_organization ON public.pond_assignments;
DROP TRIGGER organization_memberships_protect_history ON public.organization_memberships;

DROP FUNCTION public.capture_batch_creation(), public.queue_batch_proof(), public.queue_harvest_proof(),
  public.protect_farming_scope();

DROP FUNCTION public.mutate_farm(uuid,uuid,text,jsonb),
  public.mutate_pond(uuid,uuid,uuid,text,jsonb), public.mutate_batch(uuid,uuid,uuid,text,jsonb),
  public.correct_batch(uuid,uuid,integer,jsonb,text,uuid),
  public.commit_farming_log(uuid,uuid,text,integer,timestamptz,jsonb,text,jsonb,text,text),
  public.create_farming_log_draft(uuid,uuid,timestamptz,public.farming_log_type,jsonb,text),
  public.reserve_farming_log_anchor(uuid,uuid,timestamptz,text,text),
  public.apply_farming_log_change(uuid,uuid,timestamptz,text,jsonb,uuid,text),
  public.record_batch_harvest(uuid,uuid,uuid,uuid,date,numeric,boolean,text),
  public.create_harvest_draft(uuid,uuid,uuid,uuid,date,numeric,boolean,text),
  public.edit_harvest_draft(uuid,uuid,uuid,uuid,integer,date,numeric,boolean,text),
  public.confirm_harvest_draft(uuid,uuid,uuid,uuid,integer),
  public.harvest_actor_names(uuid,uuid,uuid);
DROP FUNCTION public.record_lot_transport(uuid,uuid,uuid,uuid,text,timestamptz,numeric,text,text,text,text,numeric,text,uuid),
  public.assign_lot_transport_recipient(uuid,uuid,uuid), public.claim_lot_transport(uuid,uuid),
  public.update_lot_transport_status(uuid,uuid,public.transport_status,text,text,numeric,boolean,jsonb),
  public.record_lot_transport_tracking_update(uuid,uuid,text,text,text,numeric,text),
  public.record_transport_checkpoint(uuid,uuid,numeric,text,text),
  public.confirm_lot_transport_delivery(uuid,uuid,text,numeric,text),
  public.revoke_legacy_lot_qr(uuid,uuid,text), public.persist_lot_packaging(uuid,uuid,jsonb),
  public.insert_lot_trace_code_if_current(uuid,uuid,uuid,uuid,text);
DROP FUNCTION public.claim_blockchain_signer(text), public.release_blockchain_signer(text,uuid),
  public.claim_blockchain_outbox(text), public.finish_blockchain_outbox(text,uuid,public.blockchain_status,text,integer),
  public.claim_transport_event_outbox(integer,integer);
DROP FUNCTION public.append_transport_event(uuid,uuid,text,jsonb),
  public.commit_pond_harvest(uuid,uuid,uuid,uuid,uuid,date,numeric,boolean,text),
  public.require_harvest_batch(uuid,uuid,uuid,text), public.validate_harvest_draft(public.batches,date,numeric,boolean,text),
  public.farming_log_anchor_event(public.farming_logs,text), public.farming_log_change_target(uuid,uuid,timestamptz,text),
  public.farming_log_response(public.farming_logs), public.require_farming_change_fields(jsonb,text[]),
  public.org_audit(uuid,text,uuid,public.audit_action,jsonb,jsonb);
DROP FUNCTION public.production_lots(uuid), public.production_harvests(uuid);
DROP FUNCTION public.production_batches(uuid), public.production_farms(uuid), public.production_ponds(uuid);
DROP FUNCTION public.farm_can_manage(uuid,uuid), public.farm_manageable(uuid), public.farm_org_can_create(uuid,uuid),
  public.pond_can(uuid,uuid,text), public.pond_accessible(uuid,text);
DROP FUNCTION public.pond_permissions_at(uuid,uuid,timestamptz), public.facility_permissions_at(uuid,uuid,timestamptz),
  public.org_is_manager(uuid,uuid), public.org_is_manager_at(uuid,uuid,timestamptz);

-- Historical employee periods retain their old ID and farm when all of their
-- scoped assignments point to one facility. Keep the original snapshots for
-- the data that cannot be represented by a single facility.
WITH eligible_history AS (
  SELECT a.membership_id,(array_agg(DISTINCT p.farm_id))[1] AS farm_id
  FROM public.pond_assignments a
  JOIN public.organization_memberships m ON m.id=a.membership_id
    AND m.role='EMPLOYEE' AND NOT m.active AND m.farm_id IS NULL
  JOIN public.ponds p ON p.id=a.pond_id
  JOIN public.farms f ON f.id=p.farm_id AND f.organization_id=m.organization_id
  GROUP BY a.membership_id HAVING count(DISTINCT p.farm_id)=1
)
UPDATE public.organization_memberships m SET farm_id=h.farm_id
FROM eligible_history h WHERE m.id=h.membership_id;

UPDATE public.pond_assignments a SET farm_id=m.farm_id
FROM public.organization_memberships m,public.ponds p
WHERE a.farm_id IS NULL AND a.membership_id=m.id AND a.pond_id=p.id AND p.farm_id=m.farm_id;

DO $$
DECLARE unsafe uuid[];
BEGIN
  SELECT ARRAY(
    SELECT a.id FROM public.pond_assignments a WHERE a.farm_id IS NULL AND
      (a.ends_at IS NULL OR (a.ends_at>a.starts_at AND a.ends_at>clock_timestamp()))
    ORDER BY a.id LIMIT 25
  ) INTO unsafe;
  IF cardinality(unsafe)>0 THEN
    RAISE EXCEPTION 'Resolve pond assignments with no verified historical facility: %',unsafe USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT FROM public.organization_memberships WHERE role='FACILITY_MANAGER' AND active)
    OR EXISTS(SELECT FROM public.staff_activations s JOIN public.organization_memberships m ON m.id=s.membership_id
      WHERE m.role='FACILITY_MANAGER') THEN
    RAISE EXCEPTION 'Resolve active or referenced legacy facility-manager memberships before cleanup' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT FROM public.organizations WHERE type IN ('HOUSEHOLD','ENTERPRISE')) THEN
    RAISE EXCEPTION 'Farming units still require type backfill before enum cleanup' USING ERRCODE='23514';
  END IF;
END $$;

INSERT INTO farming_history.retired_records(source_table,source_id,snapshot)
SELECT '202611290011:organization_memberships',m.id,to_jsonb(m)
FROM public.organization_memberships m WHERE m.role='FACILITY_MANAGER' OR cardinality(m.permissions)>0;
INSERT INTO farming_history.retired_records(source_table,source_id,snapshot)
SELECT '202611290011:pond_assignments',a.id,to_jsonb(a)
FROM public.pond_assignments a
WHERE a.farm_id IS NULL OR EXISTS (
  SELECT FROM public.pond_assignments previous WHERE previous.id=a.previous_assignment_id AND previous.farm_id IS NULL
);

UPDATE public.pond_assignments a SET previous_assignment_id=NULL
WHERE EXISTS (SELECT FROM public.pond_assignments previous WHERE previous.id=a.previous_assignment_id AND previous.farm_id IS NULL);
DELETE FROM public.pond_assignments WHERE farm_id IS NULL;
DELETE FROM public.organization_memberships WHERE role='FACILITY_MANAGER';

ALTER TABLE public.pond_assignments
  DROP CONSTRAINT pond_assignments_membership_fkey,
  DROP CONSTRAINT pond_assignments_member_period_excl,
  DROP CONSTRAINT pond_assignments_open_farm_check;
ALTER TABLE public.pond_assignments
  DROP COLUMN organization_id,DROP COLUMN user_id,DROP COLUMN member_role,
  ALTER COLUMN farm_id SET NOT NULL,
  ADD CONSTRAINT pond_assignments_member_pond_period_excl EXCLUDE USING gist (
    membership_id WITH =,pond_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&
  );
ALTER TABLE public.organization_memberships
  DROP CONSTRAINT organization_memberships_assignment_identity_key,
  DROP CONSTRAINT organization_memberships_active_role_check,
  DROP CONSTRAINT organization_memberships_role_check,
  DROP COLUMN permissions,
  ADD CONSTRAINT organization_memberships_role_check CHECK (role IN ('OWNER','EMPLOYEE'));

ALTER TYPE public.organization_type RENAME TO retired_farming_organization_type;
CREATE TYPE public.organization_type AS ENUM ('FARMING_UNIT','COMPANY','PROCESSOR','DISTRIBUTOR','RETAILER','EXPORTER');
ALTER TABLE public.organizations ALTER COLUMN type TYPE public.organization_type USING type::text::public.organization_type;
DROP TYPE public.retired_farming_organization_type;

-- Retain the last-owner guard as a private dependency of integrity triggers.
ALTER FUNCTION public.org_require_other_owner(uuid,uuid) SET SCHEMA private;
ALTER FUNCTION private.org_require_other_owner(uuid,uuid) RENAME TO require_other_farming_owner;
REVOKE EXECUTE ON FUNCTION private.require_other_farming_owner(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.require_other_farming_owner(uuid,uuid) TO seafood_api;

CREATE OR REPLACE FUNCTION public.protect_organization_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Lịch sử thành viên cần được bảo toàn' USING ERRCODE='42501';
  END IF;
  IF ROW(NEW.id,NEW.organization_id,NEW.user_id,NEW.role,NEW.starts_at,NEW.farm_id)
    IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.user_id,OLD.role,OLD.starts_at,OLD.farm_id)
    OR (OLD.ends_at IS NOT NULL AND NEW.ends_at IS DISTINCT FROM OLD.ends_at) THEN
    RAISE EXCEPTION 'Thay đổi giai đoạn thành viên cần một bản ghi mới' USING ERRCODE='42501';
  END IF;
  IF OLD.role='OWNER' AND OLD.active AND NOT NEW.active THEN
    PERFORM private.require_other_farming_owner(OLD.organization_id,OLD.user_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER organization_memberships_protect_history BEFORE UPDATE OR DELETE ON public.organization_memberships
  FOR EACH ROW EXECUTE FUNCTION public.protect_organization_membership();

CREATE OR REPLACE FUNCTION public.protect_farming_owner_account() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE v_org uuid;
BEGIN
  IF OLD.status AND OLD.role='FARMER' AND (NOT NEW.status OR NEW.role<>'FARMER') THEN
    FOR v_org IN SELECT organization_id FROM public.organization_memberships WHERE user_id=OLD.id
      AND role='OWNER' AND active ORDER BY organization_id
    LOOP
      PERFORM private.require_other_farming_owner(v_org,OLD.id);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

-- Kept triggers touch update timestamps or enforce row integrity. They are
-- invoked by PostgreSQL during a write and are not application entry points.
REVOKE EXECUTE ON FUNCTION public.set_traceability_updated_at(),
  public.guard_blockchain_outbox(),public.guard_transport_event_immutability(),
  public.protect_batch_harvest_totals(),public.protect_organization_membership(),public.protect_farming_owner_account()
  FROM PUBLIC,anon,authenticated,service_role,seafood_api;

-- Retain service-role reads for projected trace and logistics queries. The
-- transition still uses service-role record/event updates for worker results.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.organizations,public.user_profiles,public.farms,public.ponds,
  public.batches,public.batch_versions,public.farming_logs,public.farming_log_versions,public.harvests,
  public.harvest_drafts,public.harvest_lots,public.transport_logs,public.distribution_logs,public.lot_packaging,
  public.lot_trace_codes,public.blockchain_outbox,public.blockchain_signer_leases,public.audit_logs,
  public.organization_memberships,public.pond_assignments FROM service_role;
-- The cutover briefly regranted UPDATE on these specific mutable columns.
REVOKE UPDATE (farm_name,address,area,certification,status,updated_at) ON public.farms FROM service_role;
REVOKE UPDATE (pond_name,area,depth,water_type,status,updated_at) ON public.ponds FROM service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
