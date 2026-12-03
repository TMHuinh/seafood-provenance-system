BEGIN;

ALTER TABLE public.product_label_print_requests
  ADD COLUMN pdf_mode text CHECK (pdf_mode IS NULL OR (operation = 'PDF' AND pdf_mode IN ('templates', 'all-copies')));

COMMIT;
