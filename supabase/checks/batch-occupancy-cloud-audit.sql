-- Read-only audit for schemas before and after 202612060002.
-- Recheck before applying 202612060003 while application writers are paused.
-- A null period marks an unknown or inapplicable interval. Review it before
-- concluding that a log is outside the actual growing period.
WITH dates AS (
  SELECT b.id, b.pond_id, b.batch_code, b.status,
    (b.stocking_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS start_day,
    (b.actual_harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS harvest_day,
    (to_jsonb(b)->>'cancelled_end_date')::date AS cancel_day,
    (to_jsonb(b)->>'cancelled_before_stocking')::boolean AS cancelled_before_stocking
  FROM public.batches b
), periods AS (
  SELECT d.*, CASE
    WHEN status IN ('GROWING','READY_FOR_HARVEST') THEN daterange(start_day, NULL, '[)')
    WHEN status IN ('HARVESTED','COMPLETED') AND harvest_day >= start_day
      THEN daterange(start_day, harvest_day, '[]')
    WHEN status = 'CANCELLED' AND cancel_day >= start_day
      THEN daterange(start_day, cancel_day, '[]')
  END AS days
  FROM dates d
), issues AS (
  SELECT 'MULTIPLE_OPEN_BATCHES' AS issue, pond_id, NULL::uuid AS batch_id, NULL::uuid AS related_id,
    jsonb_agg(jsonb_build_object('batch_code', batch_code, 'status', status) ORDER BY batch_code) AS details
  FROM periods WHERE status IN ('PREPARING','GROWING','READY_FOR_HARVEST')
  GROUP BY pond_id HAVING count(*) > 1
  UNION ALL
  SELECT 'OVERLAPPING_PERIODS', a.pond_id, a.id, b.id,
    jsonb_build_object('batch', b.batch_code, 'first_period', a.days, 'second_period', b.days)
  FROM periods a JOIN periods b ON b.pond_id = a.pond_id AND b.id > a.id AND a.days && b.days
  UNION ALL
  SELECT 'MISSING_OR_INVALID_END', pond_id, id, NULL,
    jsonb_build_object('status', status, 'start_day', start_day, 'harvest_day', harvest_day,
      'cancel_day', cancel_day, 'cancelled_before_stocking', cancelled_before_stocking)
  FROM periods
  WHERE (status IN ('HARVESTED','COMPLETED') AND days IS NULL)
    OR (status IN ('PREPARING','GROWING','READY_FOR_HARVEST','CANCELLED') AND harvest_day IS NOT NULL)
    OR (status = 'CANCELLED' AND NOT (
      (cancelled_before_stocking IS TRUE AND cancel_day IS NULL)
      OR (cancelled_before_stocking IS FALSE AND days IS NOT NULL)))
    OR (status <> 'CANCELLED' AND (cancelled_before_stocking IS NOT NULL OR cancel_day IS NOT NULL))
  UNION ALL
  SELECT 'LOG_OUTSIDE_PERIOD', p.pond_id, p.id, l.id,
    jsonb_build_object('log_day', (l.log_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
      'period', p.days, 'lifecycle_status', l.lifecycle_status)
  FROM periods p JOIN public.farming_logs l ON l.batch_id = p.id
  WHERE p.days IS NULL OR NOT (p.days @> (l.log_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
  UNION ALL
  SELECT 'STOCKING_STATE_NEEDS_REVIEW', p.pond_id, p.id, NULL, jsonb_build_object('status', p.status)
  FROM periods p
  WHERE (p.status = 'PREPARING' OR (p.status = 'CANCELLED' AND p.cancelled_before_stocking IS TRUE))
    AND (EXISTS (SELECT 1 FROM public.harvests h WHERE h.batch_id = p.id)
      OR EXISTS (SELECT 1 FROM public.batch_versions v WHERE v.batch_id = p.id
        AND v.snapshot->>'status' IN ('GROWING','READY_FOR_HARVEST','HARVESTED','COMPLETED')))
  UNION ALL
  SELECT 'HARVEST_OUTSIDE_PERIOD', p.pond_id, p.id, h.id,
    jsonb_build_object('harvest_day', (h.harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'period', p.days)
  FROM periods p JOIN public.harvests h ON h.batch_id = p.id
  WHERE p.days IS NULL OR NOT (p.days @> (h.harvest_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
)
SELECT i.issue, i.pond_id, p.pond_code, i.batch_id, b.batch_code, i.related_id, i.details
FROM issues i JOIN public.ponds p ON p.id = i.pond_id
LEFT JOIN dates b ON b.id = i.batch_id
ORDER BY i.issue, p.pond_code, i.pond_id, b.batch_code, i.related_id;
