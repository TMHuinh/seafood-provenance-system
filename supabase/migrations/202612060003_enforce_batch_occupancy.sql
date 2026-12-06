BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.batches
  ADD CONSTRAINT batches_occupancy_state_check CHECK (
    CASE WHEN status IN ('HARVESTED','COMPLETED')
      THEN actual_harvest_date IS NOT NULL
      ELSE actual_harvest_date IS NULL END
    AND CASE WHEN status = 'CANCELLED' THEN
      (cancelled_before_stocking IS TRUE AND cancelled_end_date IS NULL)
      OR (cancelled_before_stocking IS FALSE
          AND cancelled_end_date IS NOT NULL
          AND cancelled_end_date >= (stocking_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
    ELSE cancelled_before_stocking IS NULL AND cancelled_end_date IS NULL END
  ),
  ADD CONSTRAINT batches_occupancy_days_excl EXCLUDE USING gist
    (pond_id WITH =, private.batch_occupancy_days(status, stocking_date, actual_harvest_date, cancelled_end_date) WITH &&);

CREATE UNIQUE INDEX batches_one_open_per_pond ON public.batches (pond_id)
  WHERE status IN ('PREPARING','GROWING','READY_FOR_HARVEST');

DROP TRIGGER protect_batch_harvest_totals ON public.batches;
DROP FUNCTION public.protect_batch_harvest_totals();

GRANT UPDATE (cancelled_end_date, cancelled_before_stocking) ON public.batches TO seafood_api;
COMMIT;
