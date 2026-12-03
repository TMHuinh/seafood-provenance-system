BEGIN;

ALTER TABLE public.lot_trace_codes
  ADD COLUMN public_expires_at timestamptz,
  ADD COLUMN public_closed_at timestamptz,
  ADD COLUMN publication_version integer NOT NULL DEFAULT 0 CHECK (publication_version >= 0);

GRANT UPDATE (public_expires_at, public_closed_at, publication_version)
  ON public.lot_trace_codes TO seafood_api;

CREATE INDEX distributor_qr_by_issuer
  ON public.lot_trace_codes (issuer_organization_id, created_at DESC, trace_code)
  WHERE issuance_transport_id IS NOT NULL;
CREATE INDEX distributor_receipts_by_recipient
  ON public.transport_logs (recipient_organization_id, transport_date DESC, id DESC);
CREATE INDEX distributor_qr_audit
  ON public.audit_logs (entity_id, created_at DESC, id DESC) WHERE entity_type = 'QR_PUBLICATION';

NOTIFY pgrst, 'reload schema';
COMMIT;
