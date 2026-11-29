BEGIN;

ALTER TABLE public.organization_memberships
  ADD COLUMN active boolean,
  ADD COLUMN farm_id uuid,
  ADD CONSTRAINT organization_memberships_farm_identity_key UNIQUE (id, farm_id),
  ADD CONSTRAINT organization_memberships_farm_organization_fkey
    FOREIGN KEY (farm_id, organization_id) REFERENCES public.farms(id, organization_id);
CREATE UNIQUE INDEX organization_one_active_employer
  ON public.organization_memberships(user_id) WHERE active IS TRUE AND role='EMPLOYEE';
ALTER TABLE public.ponds ADD CONSTRAINT ponds_farm_identity_key UNIQUE(id, farm_id);
ALTER TABLE public.pond_assignments
  ADD COLUMN farm_id uuid,
  ADD CONSTRAINT pond_assignments_membership_farm_fkey
    FOREIGN KEY (membership_id, farm_id) REFERENCES public.organization_memberships(id, farm_id),
  ADD CONSTRAINT pond_assignments_pond_farm_fkey
    FOREIGN KEY (pond_id, farm_id) REFERENCES public.ponds(id, farm_id);

CREATE TABLE public.staff_activations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  farm_id uuid NOT NULL,
  full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 255),
  email_normalized text NOT NULL CHECK (
    email_normalized=lower(btrim(email_normalized))
    AND length(email_normalized) BETWEEN 3 AND 255
  ),
  user_id uuid REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  idempotency_key uuid NOT NULL,
  token_hash text CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz,
  consumed_at timestamptz,
  cancelled_at timestamptz,
  membership_id uuid,
  requires_setup boolean NOT NULL DEFAULT false,
  delivery_status text NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING','SENT','RETRY')),
  FOREIGN KEY (farm_id, organization_id) REFERENCES public.farms(id, organization_id),
  FOREIGN KEY (membership_id, farm_id) REFERENCES public.organization_memberships(id, farm_id),
  UNIQUE (organization_id, idempotency_key),
  CHECK ((token_hash IS NULL)=(expires_at IS NULL)),
  CHECK ((consumed_at IS NULL)=(membership_id IS NULL)),
  CHECK (expires_at IS NULL OR expires_at>created_at),
  CHECK (consumed_at IS NULL OR (cancelled_at IS NULL AND user_id IS NOT NULL)),
  CHECK (cancelled_at IS NULL OR cancelled_at>=created_at),
  CHECK (consumed_at IS NULL OR consumed_at>=created_at)
);
CREATE UNIQUE INDEX staff_activations_token_hash_key ON public.staff_activations(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX staff_activations_org_email_pending_idx ON public.staff_activations(organization_id,email_normalized)
  WHERE consumed_at IS NULL AND cancelled_at IS NULL;

-- Provisioned by the database owner. Installing a login/password is an explicit
-- operator step, so no application principal can create or alter database roles.
DO $$
BEGIN
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='seafood_api') THEN
    CREATE ROLE seafood_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='seafood_api'
    AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls)) OR EXISTS (
      SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname='seafood_api'
  ) THEN
    RAISE EXCEPTION 'seafood_api must have restricted role attributes and no inherited role memberships';
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS private;
CREATE VIEW private.staff_auth_accounts WITH (security_barrier=true) AS
SELECT id,email,email_confirmed_at FROM auth.users;
REVOKE ALL ON private.staff_auth_accounts FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA private TO seafood_api;
GRANT SELECT ON private.staff_auth_accounts TO seafood_api;

GRANT USAGE ON SCHEMA public TO seafood_api;
REVOKE ALL ON public.staff_activations FROM PUBLIC,anon,authenticated,service_role;
-- Data API browser roles cannot read these tables. Node receives only the
-- applicable operation and column grants on the tables it uses.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations','user_profiles','farms','ponds','batches','batch_versions','farming_logs',
    'farming_log_versions','harvests','harvest_drafts','harvest_lots','transport_logs',
    'distribution_logs','transport_events','lot_packaging','lot_trace_codes',
    'blockchain_records','blockchain_outbox','blockchain_signer_leases','audit_logs',
    'organization_memberships','pond_assignments','staff_activations'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
    EXECUTE format('CREATE POLICY seafood_api_runtime ON public.%I TO seafood_api USING (true) WITH CHECK (true)',t);
    EXECUTE format('GRANT SELECT ON public.%I TO seafood_api',t);
  END LOOP;
END $$;

GRANT INSERT (name,type,address,phone,email,tax_code,representative,certification)
  ON public.organizations TO seafood_api;
GRANT UPDATE (name,address,phone,email,tax_code,representative,certification,updated_at)
  ON public.organizations TO seafood_api;
GRANT INSERT (id,organization_id,full_name,email,phone,role,wallet_address)
  ON public.user_profiles TO seafood_api;
GRANT UPDATE (organization_id,full_name,email,phone,role,wallet_address,status,updated_at)
  ON public.user_profiles TO seafood_api;
GRANT INSERT (owner_id,organization_id,farm_name,address,area,certification,status)
  ON public.farms TO seafood_api;
GRANT UPDATE (farm_name,address,area,certification,status,updated_at) ON public.farms TO seafood_api;
GRANT INSERT (farm_id,pond_code,pond_name,area,depth,water_type,status) ON public.ponds TO seafood_api;
GRANT UPDATE (pond_name,area,depth,water_type,status,updated_at) ON public.ponds TO seafood_api;
GRANT INSERT (pond_id,batch_code,species,seed_source,seed_quantity,stocking_date,expected_harvest_date,status,note)
  ON public.batches TO seafood_api;
GRANT UPDATE (species,seed_source,seed_quantity,stocking_date,expected_harvest_date,actual_harvest_date,
  yield_quantity,status,note,current_version,updated_at) ON public.batches TO seafood_api;
GRANT DELETE ON public.farms,public.ponds,public.batches,public.blockchain_signer_leases TO seafood_api;
GRANT INSERT ON public.batch_versions,public.farming_logs,public.farming_log_versions,public.harvests,
  public.harvest_drafts,public.harvest_lots,public.transport_logs,public.transport_events,public.lot_packaging,
  public.lot_trace_codes,public.blockchain_records,public.blockchain_outbox,public.blockchain_signer_leases,
  public.audit_logs,public.organization_memberships,public.pond_assignments,public.staff_activations TO seafood_api;
GRANT UPDATE (log_date,log_type,details,image_url,data_hash,tx_hash,current_version,current_version_id,lifecycle_status,updated_at)
  ON public.farming_logs TO seafood_api;
GRANT UPDATE (data_hash,tx_hash,block_number,status,revoked_at,revoked_by,revocation_reason)
  ON public.farming_log_versions TO seafood_api;
GRANT UPDATE (harvest_date,quantity,is_final,note,version,confirmed_harvest_id,updated_at)
  ON public.harvest_drafts TO seafood_api;
GRANT UPDATE (status) ON public.harvest_lots TO seafood_api;
GRANT UPDATE (recipient_organization_id,handler_id,claimed_at,delivery_reported_at,delivery_reported_by,delivery_report,
  status,vehicle,driver,temperature,receipt_outcome,received_quantity,updated_at) ON public.transport_logs TO seafood_api;
GRANT UPDATE (previous_hash,data_hash,blockchain_status,transaction_hash,block_number,contract_address,attempt_count,
  retry_after,last_error,lease_token,lease_until,recorded_at) ON public.transport_events TO seafood_api;
GRANT UPDATE (status,revoked_at,revocation_reason) ON public.lot_trace_codes TO seafood_api;
GRANT UPDATE (data_hash,status,transaction_hash,block_number,contract_address,recorded_at,
  chain_id,signed_transaction,signer_address) ON public.blockchain_records TO seafood_api;
GRANT UPDATE (status,attempt_count,retry_after,last_error,lease_token,lease_until) ON public.blockchain_outbox TO seafood_api;
GRANT UPDATE (token,expires_at) ON public.blockchain_signer_leases TO seafood_api;
GRANT UPDATE (active,ends_at,updated_at) ON public.organization_memberships TO seafood_api;
GRANT UPDATE (ends_at) ON public.pond_assignments TO seafood_api;
GRANT UPDATE (user_id,token_hash,expires_at,consumed_at,cancelled_at,membership_id,requires_setup,delivery_status)
  ON public.staff_activations TO seafood_api;

NOTIFY pgrst,'reload schema';
COMMIT;
