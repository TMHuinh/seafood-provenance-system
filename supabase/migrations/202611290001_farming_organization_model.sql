BEGIN;

-- Preflight under the same locks as the conversion, so old writes cannot race cleanup.
LOCK TABLE public.organizations, public.user_profiles, public.farms, public.ponds,
  public.organization_memberships, public.organization_invitations, public.pond_assignments,
  public.cooperative_households, public.pond_handovers, public.pond_operating_periods IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE blocked uuid[];
BEGIN
  SELECT ARRAY(SELECT id FROM public.pond_operating_periods WHERE ends_at IS NULL OR ends_at>clock_timestamp() LIMIT 20)
    INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Resolve active or scheduled pond handovers before migration. Operating periods: %', blocked
      USING ERRCODE='23514';
  END IF;
  SELECT ARRAY(SELECT f.id FROM public.farms f
    JOIN public.user_profiles u ON u.id=f.owner_id
    LEFT JOIN public.organizations o ON o.id=f.organization_id
    WHERE o.type='COOPERATIVE' OR (u.role='FARMER' AND (
      NOT u.status OR (f.organization_id IS NOT NULL AND o.type NOT IN ('FARMER_HOUSEHOLD','COMPANY'))
      OR (o.type='COMPANY' AND (NOT o.status OR u.organization_id IS DISTINCT FROM o.id
        OR EXISTS (SELECT FROM public.farms x WHERE x.organization_id=o.id AND x.owner_id<>u.id)))
      OR (o.type='FARMER_HOUSEHOLD' AND NOT public.org_is_manager(u.id,o.id))
    )) OR (o.type='FARMER_HOUSEHOLD' AND u.role<>'FARMER') LIMIT 20) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Verify facility ownership and organization affiliation before migration. Facilities: %', blocked
      USING ERRCODE='23514';
  END IF;
  SELECT ARRAY(SELECT o.id FROM public.organizations o WHERE o.type='FARMER_HOUSEHOLD' AND o.status
    AND NOT EXISTS(SELECT FROM public.organization_memberships m
      JOIN public.user_profiles u ON u.id=m.user_id AND u.role='FARMER' AND u.status
      WHERE m.organization_id=o.id AND m.role='REPRESENTATIVE' AND m.starts_at<=clock_timestamp()
      AND m.ends_at IS NULL) LIMIT 20) INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Verify an active representative for these household organizations before migration: %', blocked
      USING ERRCODE='23514';
  END IF;
  SELECT ARRAY(SELECT u.id FROM public.user_profiles u JOIN public.organizations o ON o.id=u.organization_id
    WHERE o.type='COOPERATIVE' AND u.role IN ('TRANSPORTER','DISTRIBUTOR') AND u.status LIMIT 20)
    INTO blocked;
  IF cardinality(blocked)>0 THEN
    RAISE EXCEPTION 'Resolve active logistics affiliations to retired organizations before migration. Profiles: %', blocked
      USING ERRCODE='23514';
  END IF;
END $$;

CREATE SCHEMA farming_history;
REVOKE ALL ON SCHEMA farming_history FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE farming_history.retired_records (
  source_table text NOT NULL,
  source_id uuid NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (source_table,source_id)
);
ALTER TABLE farming_history.retired_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farming_history.retired_records FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO farming_history.retired_records(source_table,source_id,snapshot)
SELECT 'organizations',id,to_jsonb(o) FROM public.organizations o WHERE type='COOPERATIVE'
UNION ALL SELECT 'user_profiles',u.id,jsonb_build_object('organization_id',u.organization_id)
  FROM public.user_profiles u JOIN public.organizations o ON o.id=u.organization_id
  WHERE o.type='COOPERATIVE' AND u.role='FARMER'
UNION ALL SELECT 'organization_memberships',m.id,to_jsonb(m)
  FROM public.organization_memberships m JOIN public.organizations o ON o.id=m.organization_id WHERE o.type='COOPERATIVE'
UNION ALL SELECT 'organization_invitations',i.id,to_jsonb(i) FROM public.organization_invitations i
  JOIN public.organizations o ON o.id=i.organization_id WHERE i.kind<>'STAFF' OR o.type='COOPERATIVE'
UNION ALL SELECT 'cooperative_households',r.id,to_jsonb(r) FROM public.cooperative_households r
UNION ALL SELECT 'pond_handovers',h.id,to_jsonb(h) FROM public.pond_handovers h
UNION ALL SELECT 'pond_operating_periods',p.id,to_jsonb(p) FROM public.pond_operating_periods p
UNION ALL SELECT 'pond_assignments',a.id,to_jsonb(a)
  FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id JOIN public.farms f ON f.id=p.farm_id
  WHERE f.organization_id IS DISTINCT FROM a.organization_id OR NOT EXISTS(
    SELECT FROM public.organization_memberships m WHERE m.organization_id=a.organization_id AND m.user_id=a.user_id
      AND m.role='STAFF' AND m.starts_at<=a.starts_at AND (m.ends_at IS NULL OR m.ends_at>=a.starts_at));

-- Refuse to discard an unclassifiable current household assignment.
DO $$
BEGIN
  IF EXISTS(SELECT FROM public.pond_assignments a JOIN public.ponds p ON p.id=a.pond_id
    JOIN public.farms f ON f.id=p.farm_id WHERE f.organization_id=a.organization_id
    AND (a.ends_at IS NULL OR a.ends_at>clock_timestamp())
    AND EXISTS(SELECT FROM farming_history.retired_records r WHERE r.source_table='pond_assignments' AND r.source_id=a.id)) THEN
    RAISE EXCEPTION 'Resolve current pond assignments without matching membership before migration' USING ERRCODE='23514';
  END IF;
END $$;

DROP VIEW public.org_legacy_review;
DROP FUNCTION public.org_household_setup_options(uuid), public.org_create_household_profile(uuid,uuid,text,text,uuid[]),
  public.org_attach_household_farms(uuid,uuid,uuid[],uuid);
DROP FUNCTION public.org_link_owned_farms(uuid,uuid,uuid[]);
DROP FUNCTION public.org_household_search(uuid,uuid,text), public.org_invite_household(uuid,uuid,uuid),
  public.org_respond_invite(uuid,uuid,boolean,boolean,uuid[]), public.org_households(uuid,uuid),
  public.org_share_candidates(uuid,uuid), public.org_change_sharing(uuid,uuid,uuid,boolean,uuid[]),
  public.org_household_data(uuid,uuid,uuid), public.org_leave_cooperative(uuid,uuid,uuid),
  public.org_request_pond_handover(uuid,uuid,uuid,uuid), public.org_respond_pond_handover(uuid,uuid,uuid,boolean),
  public.org_end_pond_handover(uuid,uuid,uuid), public.org_pond_operations(uuid,uuid);
DROP FUNCTION public.org_respond_household_invite(uuid,uuid,boolean,boolean,uuid[]),
  public.org_validate_shared_batches(uuid,uuid[],uuid[],timestamptz);
DROP FUNCTION public.org_leave_staff(uuid,uuid,uuid), public.org_remove_staff(uuid,uuid,uuid),
  public.org_set_assignment(uuid,uuid,uuid,uuid,text[],text,uuid,timestamptz),
  public.org_end_assignment(uuid,uuid,uuid), public.org_invite_staff(uuid,uuid,text),
  public.org_respond_staff_invite(uuid,uuid,boolean), public.org_invitations(uuid),
  public.org_update_profile(uuid,uuid,text,text),
  public.org_provision_manager(uuid,uuid,uuid),
  public.register_production_profile(uuid,text,text,text,public.user_role,text,text,public.organization_type,text);
DROP FUNCTION public.org_finish_staff_membership(uuid,uuid,uuid,boolean), public.org_pond_operator(uuid,timestamptz);
DROP FUNCTION public.org_close_pond_assignment(uuid,uuid,timestamptz,boolean);
DROP TABLE public.pond_handovers, public.pond_operating_periods, public.cooperative_households;
DROP INDEX public.org_relationship_audit_idx;

UPDATE public.pond_assignments SET previous_assignment_id=NULL WHERE previous_assignment_id IN (
  SELECT source_id FROM farming_history.retired_records WHERE source_table='pond_assignments');
DELETE FROM public.pond_assignments WHERE id IN (
  SELECT source_id FROM farming_history.retired_records WHERE source_table='pond_assignments');
DELETE FROM public.organization_invitations WHERE id IN (
  SELECT source_id FROM farming_history.retired_records WHERE source_table='organization_invitations');
DELETE FROM public.organization_memberships WHERE id IN (
  SELECT source_id FROM farming_history.retired_records WHERE source_table='organization_memberships');
UPDATE public.user_profiles u SET organization_id=NULL FROM public.organizations o
  WHERE u.organization_id=o.id AND o.type='COOPERATIVE' AND u.role='FARMER';

-- Retain only the retired organization rows still referenced by live foreign keys.
-- The private archive keeps their complete metadata for historical lookups.
DELETE FROM public.organizations o WHERE o.type='COOPERATIVE'
  AND NOT EXISTS (SELECT FROM public.user_profiles u WHERE u.organization_id=o.id)
  AND NOT EXISTS (SELECT FROM public.farms f WHERE f.organization_id=o.id)
  AND NOT EXISTS (SELECT FROM public.distribution_logs d WHERE d.receiver_organization_id=o.id)
  AND NOT EXISTS (SELECT FROM public.transport_logs t WHERE t.recipient_organization_id=o.id)
  AND NOT EXISTS (SELECT FROM public.lot_trace_codes q WHERE q.issuer_organization_id=o.id);
UPDATE public.organizations SET status=false WHERE type='COOPERATIVE';
ALTER TYPE public.organization_type RENAME TO retired_organization_type;
CREATE TYPE public.organization_type AS ENUM (
  'HOUSEHOLD','ENTERPRISE','COMPANY','PROCESSOR','DISTRIBUTOR','RETAILER','EXPORTER'
);
ALTER TABLE public.organizations ALTER COLUMN type DROP NOT NULL,
  ALTER COLUMN type TYPE public.organization_type USING (
    CASE type::text WHEN 'COOPERATIVE' THEN NULL WHEN 'FARMER_HOUSEHOLD' THEN 'HOUSEHOLD'
      ELSE type::text END
  )::public.organization_type,
  ADD CONSTRAINT organizations_live_type_check CHECK (type IS NOT NULL OR NOT status);
DROP TYPE public.retired_organization_type;

ALTER TABLE public.organization_memberships DROP CONSTRAINT organization_memberships_role_check;
UPDATE public.organization_memberships SET role=CASE role WHEN 'REPRESENTATIVE' THEN 'OWNER' ELSE 'EMPLOYEE' END;
ALTER TABLE public.organization_memberships
  ADD CONSTRAINT organization_memberships_role_check CHECK (role IN ('OWNER','FACILITY_MANAGER','EMPLOYEE')),
  ADD CONSTRAINT organization_memberships_assignment_identity_key UNIQUE (id,organization_id,user_id,role);

-- Only companies in which the same eligible farmer already owns every facility
-- qualify for this conversion. Non-farming organizations retain their types.
WITH company_owner AS (
  SELECT DISTINCT o.id,u.id AS owner_id FROM public.organizations o
  JOIN public.farms f ON f.organization_id=o.id
  JOIN public.user_profiles u ON u.id=f.owner_id
  WHERE o.type='COMPANY' AND u.role='FARMER'
), enterprises AS (
  UPDATE public.organizations o SET type='ENTERPRISE' FROM company_owner co
  WHERE o.id=co.id RETURNING o.id,co.owner_id
)
INSERT INTO public.organization_memberships(organization_id,user_id,role,permissions,granted_by)
SELECT id,owner_id,'OWNER',ARRAY['LOG_CONFIRM','HARVEST_CONFIRM'],owner_id FROM enterprises;

-- Unaffiliated farmer-owned facilities keep their owner, their IDs and all previously
-- published snapshots. Each verified owner gets one organization for those facilities.
WITH farmers AS MATERIALIZED (
  SELECT u.id,u.full_name,u.email,u.phone,gen_random_uuid() AS org_id
  FROM public.user_profiles u WHERE u.role='FARMER' AND EXISTS(
    SELECT FROM public.farms f WHERE f.owner_id=u.id AND f.organization_id IS NULL)
), households AS (
  INSERT INTO public.organizations(id,name,type,representative,email,phone)
  SELECT org_id,full_name,'HOUSEHOLD',full_name,email,phone FROM farmers RETURNING id
), owners AS (
  INSERT INTO public.organization_memberships(organization_id,user_id,role,permissions,granted_by)
  SELECT h.id,f.id,'OWNER',ARRAY['LOG_CONFIRM','HARVEST_CONFIRM'],f.id
  FROM households h JOIN farmers f ON f.org_id=h.id RETURNING organization_id,user_id
)
UPDATE public.farms f SET organization_id=o.organization_id
FROM owners o WHERE f.organization_id IS NULL AND f.owner_id=o.user_id;

DROP INDEX public.pending_staff_invite_key, public.org_invite_user;
ALTER TABLE public.organization_invitations
  DROP CONSTRAINT organization_invitations_parties_check,
  DROP CONSTRAINT organization_invitations_requested_sharing_check,
  DROP CONSTRAINT organization_invitations_kind_check,
  DROP CONSTRAINT organization_invitations_status_check,
  DROP COLUMN target_organization_id,
  DROP COLUMN requested_share_logs,
  DROP COLUMN requested_shared_batch_ids,
  DROP COLUMN kind,
  ADD COLUMN target_email text,
  ADD COLUMN note text CHECK (length(note)<=2000);
UPDATE public.organization_invitations i SET
  target_email=COALESCE(NULLIF(lower(trim(u.email)),''),i.target_user_id::text || '@invalid.invalid'),
  intended_role='EMPLOYEE',
  status=CASE i.status WHEN 'CANCELLED' THEN 'REVOKED'
    ELSE CASE WHEN (u.email IS NULL OR trim(u.email)='') AND i.status='PENDING' THEN 'REVOKED' ELSE i.status END END
FROM public.user_profiles u WHERE u.id=i.target_user_id;
-- Profiles could change email after the original user-bound invitation was created.
-- Keep every row, while only the newest pending invitation for an address survives.
WITH ranked AS (
  SELECT id,row_number() OVER (PARTITION BY organization_id,target_email ORDER BY created_at DESC,id DESC) AS position
  FROM public.organization_invitations WHERE status='PENDING'
)
UPDATE public.organization_invitations i SET status='REVOKED' FROM ranked r WHERE i.id=r.id AND r.position>1;

ALTER TABLE public.organization_invitations
  ALTER COLUMN intended_role SET NOT NULL,
  ALTER COLUMN target_email SET NOT NULL,
  ADD CONSTRAINT organization_invitations_target_email_check CHECK (
    target_email=lower(trim(target_email)) AND length(target_email) BETWEEN 3 AND 255),
  ADD CONSTRAINT organization_invitations_intended_role_check CHECK (intended_role IN ('FACILITY_MANAGER','EMPLOYEE')),
  ADD CONSTRAINT organization_invitations_status_check CHECK (status IN ('PENDING','ACCEPTED','REJECTED','REVOKED','EXPIRED'));
CREATE UNIQUE INDEX pending_staff_invite_email_key ON public.organization_invitations(organization_id,target_email)
  WHERE status='PENDING';
CREATE INDEX organization_invitations_target_email_idx ON public.organization_invitations(target_email,created_at DESC);
DROP INDEX public.organization_staff_email_idx;

-- Assignments reference the specific membership period, so a later rehire does
-- not reactivate any former assignment.
ALTER TABLE public.pond_assignments DROP CONSTRAINT pond_assignments_pond_id_tstzrange_excl,
  DROP CONSTRAINT pond_assignments_permissions_check,
  ADD COLUMN membership_id uuid,
  ADD COLUMN member_role text GENERATED ALWAYS AS ('EMPLOYEE'::text) STORED;
UPDATE public.pond_assignments a SET membership_id=(
  SELECT m.id FROM public.organization_memberships m WHERE m.organization_id=a.organization_id
    AND m.user_id=a.user_id AND m.role='EMPLOYEE' AND m.starts_at<=a.starts_at
    AND (m.ends_at IS NULL OR m.ends_at>=a.starts_at) ORDER BY m.starts_at DESC LIMIT 1);
ALTER TABLE public.pond_assignments ALTER COLUMN membership_id SET NOT NULL,
  ADD CONSTRAINT pond_assignments_membership_fkey FOREIGN KEY (membership_id,organization_id,user_id,member_role)
    REFERENCES public.organization_memberships(id,organization_id,user_id,role),
  ADD CONSTRAINT pond_assignments_permissions_check CHECK (permissions <@ ARRAY[
    'READ','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
    'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE'
  ] AND 'READ'=ANY(permissions) AND array_position(permissions,NULL) IS NULL),
  ADD CONSTRAINT pond_assignments_member_period_excl EXCLUDE USING gist (
    pond_id WITH =, user_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&);

ALTER TABLE public.farms ADD CONSTRAINT farms_organization_identity_key UNIQUE (id,organization_id);
CREATE TABLE public.facility_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farm_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  user_id uuid NOT NULL,
  member_role text GENERATED ALWAYS AS ('FACILITY_MANAGER'::text) STORED,
  permissions text[] NOT NULL CHECK (permissions <@ ARRAY['LOG_CONFIRM','HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM',
    'TRANSPORT_CREATE'] AND array_position(permissions,NULL) IS NULL),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ends_at timestamptz,
  granted_by uuid NOT NULL REFERENCES public.user_profiles,
  note text CHECK (length(note)<=2000),
  previous_assignment_id uuid REFERENCES public.facility_assignments,
  FOREIGN KEY (farm_id,organization_id) REFERENCES public.farms(id,organization_id),
  FOREIGN KEY (membership_id,organization_id,user_id,member_role)
    REFERENCES public.organization_memberships(id,organization_id,user_id,role),
  CHECK (ends_at IS NULL OR ends_at>=starts_at),
  EXCLUDE USING gist (farm_id WITH =, user_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&)
);
CREATE INDEX facility_assignments_membership_idx ON public.facility_assignments(membership_id,farm_id);
CREATE INDEX pond_assignments_membership_idx ON public.pond_assignments(membership_id,pond_id);
ALTER TABLE public.facility_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.facility_assignments FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.facility_assignments TO service_role;

CREATE FUNCTION public.protect_farming_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='farms' THEN
    IF TG_OP='INSERT' THEN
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
CREATE TRIGGER farms_protect_ownership BEFORE INSERT OR UPDATE OF owner_id,organization_id ON public.farms
  FOR EACH ROW EXECUTE FUNCTION public.protect_farming_scope();
CREATE TRIGGER ponds_protect_facility BEFORE UPDATE OF farm_id ON public.ponds
  FOR EACH ROW EXECUTE FUNCTION public.protect_farming_scope();
CREATE TRIGGER pond_assignments_protect_organization BEFORE INSERT OR UPDATE OF pond_id,organization_id ON public.pond_assignments
  FOR EACH ROW EXECUTE FUNCTION public.protect_farming_scope();
REVOKE EXECUTE ON FUNCTION public.protect_farming_scope() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.org_is_manager_at(p_actor uuid,p_org uuid,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (SELECT FROM public.organization_memberships m
 JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
 JOIN public.organizations o ON o.id=m.organization_id AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE')
 WHERE m.user_id=p_actor AND m.organization_id=p_org AND m.role='OWNER'
 AND tstzrange(m.starts_at,m.ends_at,'[)') @> p_at);
$$;

CREATE FUNCTION public.facility_permissions_at(p_actor uuid,p_farm uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce((
  SELECT CASE m.role
    WHEN 'OWNER' THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT',
      'HARVEST_CREATE','HARVEST_EDIT','TRANSPORT_CREATE'] || m.permissions
    WHEN 'FACILITY_MANAGER' THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT'] || a.permissions
    ELSE ARRAY[]::text[] END
  FROM public.farms f
  JOIN public.organizations o ON o.id=f.organization_id AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE')
  JOIN public.organization_memberships m ON m.organization_id=o.id AND m.user_id=p_actor
    AND tstzrange(m.starts_at,m.ends_at,'[)') @> p_at
  JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
  LEFT JOIN public.facility_assignments a ON a.farm_id=f.id AND a.membership_id=m.id
    AND tstzrange(a.starts_at,a.ends_at,'[)') @> p_at
  WHERE f.id=p_farm AND (m.role='OWNER' OR a.id IS NOT NULL)
 ),'{}'::text[]);
$$;

CREATE OR REPLACE FUNCTION public.farm_manageable(p_actor uuid) RETURNS TABLE(farm_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS checked_at)
 SELECT f.id FROM public.farms f CROSS JOIN instant
 JOIN public.user_profiles u ON u.id=p_actor AND u.status
 LEFT JOIN public.organizations o ON o.id=f.organization_id
 WHERE 'MANAGE'=ANY(public.facility_permissions_at(p_actor,f.id,checked_at))
   OR (u.role='ADMIN' AND u.id=f.owner_id AND (o.id IS NULL OR o.type NOT IN ('HOUSEHOLD','ENTERPRISE')));
$$;

CREATE OR REPLACE FUNCTION public.farm_org_can_create(p_actor uuid,p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT public.org_is_manager(p_actor,p_org) OR EXISTS(
   SELECT FROM public.user_profiles u JOIN public.organizations o ON o.id=u.organization_id
   WHERE u.id=p_actor AND u.status AND u.role='ADMIN' AND o.id=p_org AND o.status
     AND o.type NOT IN ('HOUSEHOLD','ENTERPRISE'));
$$;

CREATE FUNCTION public.pond_permissions_at(p_actor uuid,p_pond uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce((
   SELECT CASE WHEN u.role='ADMIN' AND (o.id IS NULL OR o.type NOT IN ('HOUSEHOLD','ENTERPRISE')) THEN
     CASE WHEN u.id=f.owner_id THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
       'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE']
     ELSE ARRAY['READ','LOG_CREATE','LOG_EDIT','LOG_CONFIRM'] END
   WHEN u.role='FARMER' AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE') THEN
     public.facility_permissions_at(p_actor,f.id,p_at) ||
       CASE WHEN a.id IS NULL THEN '{}'::text[]
         ELSE ARRAY(SELECT DISTINCT permission FROM unnest(a.permissions || ARRAY['READ','LOG_CREATE','LOG_EDIT'])
           permission ORDER BY permission) END
   ELSE '{}'::text[] END
   FROM public.ponds p JOIN public.farms f ON f.id=p.farm_id
   JOIN public.user_profiles u ON u.id=p_actor AND u.status AND u.role IN ('ADMIN','FARMER')
   LEFT JOIN public.organizations o ON o.id=f.organization_id
   LEFT JOIN public.organization_memberships m ON m.organization_id=o.id AND m.user_id=u.id AND m.role='EMPLOYEE'
     AND tstzrange(m.starts_at,m.ends_at,'[)') @> p_at
   LEFT JOIN public.pond_assignments a ON a.pond_id=p.id AND a.membership_id=m.id
     AND tstzrange(a.starts_at,a.ends_at,'[)') @> p_at
   WHERE p.id=p_pond
 ),'{}'::text[]);
$$;

CREATE OR REPLACE FUNCTION public.pond_accessible(p_actor uuid,p_action text) RETURNS TABLE(pond_id uuid,farm_id uuid)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS checked_at)
 SELECT p.id,p.farm_id FROM public.ponds p CROSS JOIN instant
 WHERE p_action=ANY(public.pond_permissions_at(p_actor,p.id,checked_at));
$$;

CREATE OR REPLACE FUNCTION public.pond_can(p_actor uuid,p_pond uuid,p_action text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce(p_action=ANY(public.pond_permissions_at(p_actor,p_pond,clock_timestamp())),false);
$$;

CREATE OR REPLACE FUNCTION public.production_ponds(p_actor uuid)
RETURNS TABLE(id uuid, farm_id uuid, pond_code text, pond_name text, area numeric, depth numeric,
  water_type text, status text, created_at timestamptz, updated_at timestamptz, permissions text[])
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS checked_at),
 allowed AS MATERIALIZED (
   SELECT p.id,public.pond_permissions_at(p_actor,p.id,checked_at) AS permissions FROM public.ponds p CROSS JOIN instant
 )
 SELECT p.id,p.farm_id,p.pond_code::text,p.pond_name::text,p.area,p.depth,p.water_type::text,p.status::text,
   p.created_at,p.updated_at,a.permissions
 FROM public.ponds p JOIN allowed a ON a.id=p.id WHERE 'READ'=ANY(a.permissions);
$$;

-- Replace the old workspace body within the same schema transaction, before PostgREST can call it.
CREATE OR REPLACE FUNCTION public.org_workspace(p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS checked_at)
 SELECT jsonb_build_object('memberships',coalesce(jsonb_agg(jsonb_build_object(
   'membership_id',m.id,'organization_id',o.id,'organization_name',o.name,'organization_type',o.type,
   'organization_address',o.address,'organization_representative',o.representative,'organization_phone',o.phone,
   'organization_email',o.email,'organization_tax_code',o.tax_code,'role',m.role,'permissions',m.permissions,
   'assigned_farms',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'farm_name',f.farm_name,'status',f.status,'can_manage',f.can_manage,
       'permissions',public.facility_permissions_at(p_actor,f.id,checked_at)) ORDER BY f.farm_name,f.id)
     FROM public.production_farms(p_actor) f WHERE f.organization_id=o.id),'[]'::jsonb),
   'assigned_ponds',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'farm_id',p.farm_id,
       'pond_name',p.pond_name,'pond_code',p.pond_code,'status',p.status,'permissions',p.permissions) ORDER BY p.pond_name,p.id)
     FROM public.production_ponds(p_actor) p JOIN public.farms f ON f.id=p.farm_id WHERE f.organization_id=o.id),'[]'::jsonb)
   ) ORDER BY o.name,o.id),'[]'::jsonb))
 FROM instant CROSS JOIN public.organization_memberships m
 JOIN public.organizations o ON o.id=m.organization_id AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE')
 JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
 WHERE m.user_id=p_actor AND tstzrange(m.starts_at,m.ends_at,'[)') @> checked_at;
$$;

REVOKE EXECUTE ON FUNCTION public.facility_permissions_at(uuid,uuid,timestamptz), public.pond_permissions_at(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.facility_permissions_at(uuid,uuid,timestamptz), public.pond_permissions_at(uuid,uuid,timestamptz) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
