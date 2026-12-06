BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.batches
  ADD COLUMN cancelled_end_date date,
  ADD COLUMN cancelled_before_stocking boolean;

CREATE FUNCTION private.batch_occupancy_days(
  state public.batch_status, stocked_at timestamptz, harvested_at timestamptz, cancelled_on date
) RETURNS daterange
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  WITH dates AS (
    SELECT (stocked_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS start_day,
      CASE WHEN state = 'CANCELLED' THEN cancelled_on
        ELSE (harvested_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date END AS end_day
  )
  SELECT CASE
    WHEN state IN ('GROWING','READY_FOR_HARVEST') THEN daterange(start_day, NULL, '[)')
    WHEN state IN ('HARVESTED','COMPLETED','CANCELLED') AND end_day >= start_day
      THEN daterange(start_day, end_day, '[]')
  END FROM dates
$$;

REVOKE ALL ON FUNCTION private.batch_occupancy_days(public.batch_status,timestamptz,timestamptz,date)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.batch_occupancy_days(public.batch_status,timestamptz,timestamptz,date) TO seafood_api;
COMMIT;
