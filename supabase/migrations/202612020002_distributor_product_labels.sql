BEGIN;

CREATE TABLE public.product_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trace_code uuid NOT NULL UNIQUE REFERENCES public.lot_trace_codes(trace_code),
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.product_label_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id uuid NOT NULL REFERENCES public.product_labels(id),
  version integer NOT NULL CHECK (version > 0),
  request_id uuid NOT NULL,
  configuration jsonb NOT NULL CHECK (jsonb_typeof(configuration) = 'object'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  width_mm numeric(5,1) NOT NULL CHECK (width_mm BETWEEN 50 AND 210),
  height_mm numeric(5,1) NOT NULL CHECK (height_mm BETWEEN 70 AND 297),
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (label_id, version),
  UNIQUE (label_id, request_id)
);

CREATE TABLE public.product_label_print_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  request_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('PDF', 'PRINT')),
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organization_id, request_id)
);

CREATE TABLE public.product_label_print_items (
  print_request_id uuid NOT NULL REFERENCES public.product_label_print_requests(id),
  position integer NOT NULL CHECK (position >= 0),
  version_id uuid NOT NULL REFERENCES public.product_label_versions(id),
  group_name text NOT NULL CHECK (group_name IN ('STANDARD', 'REMAINDER')),
  copies integer NOT NULL CHECK (copies BETWEEN 1 AND 5000),
  PRIMARY KEY (print_request_id, position)
);
CREATE INDEX product_label_print_history ON public.product_label_print_requests
  (organization_id, created_at DESC, id DESC);

ALTER TABLE public.product_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_label_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_label_print_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_label_print_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY seafood_api_runtime ON public.product_labels TO seafood_api USING (true) WITH CHECK (true);
CREATE POLICY seafood_api_runtime ON public.product_label_versions TO seafood_api USING (true) WITH CHECK (true);
CREATE POLICY seafood_api_runtime ON public.product_label_print_requests TO seafood_api USING (true) WITH CHECK (true);
CREATE POLICY seafood_api_runtime ON public.product_label_print_items TO seafood_api USING (true) WITH CHECK (true);
REVOKE ALL ON public.product_labels, public.product_label_versions,
  public.product_label_print_requests, public.product_label_print_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.product_labels, public.product_label_versions,
  public.product_label_print_requests, public.product_label_print_items TO seafood_api;
-- PostgreSQL requires UPDATE privilege on one column to lock a row. Versions stay append-only.
GRANT UPDATE (id) ON public.product_labels TO seafood_api;

NOTIFY pgrst, 'reload schema';
COMMIT;
