BEGIN;

ALTER TABLE public.product_label_print_items
  ALTER COLUMN version_id DROP NOT NULL,
  ADD COLUMN draft_trace_code uuid REFERENCES public.lot_trace_codes(trace_code),
  ADD COLUMN draft jsonb,
  ADD CONSTRAINT product_label_print_items_one_design CHECK (
    (version_id IS NOT NULL AND draft_trace_code IS NULL AND draft IS NULL)
    OR (version_id IS NULL AND draft_trace_code IS NOT NULL
      AND jsonb_typeof(draft->'configuration') IS NOT DISTINCT FROM 'object'
      AND jsonb_typeof(draft->'snapshot') IS NOT DISTINCT FROM 'object')
  );

COMMIT;
