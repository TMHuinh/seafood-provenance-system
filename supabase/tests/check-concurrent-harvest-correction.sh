#!/bin/sh
# Runs against the disposable database created by run-postgres.sh.
set -eu
if [ "$(psql -XAtc "SELECT current_database() = 'seafood_org_test' AND inet_server_addr() IS NULL")" != t ]; then
  echo 'Use the disposable seafood_org_test database over its Unix socket.' >&2
  exit 1
fi

fixture=$(psql -XqAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT gen_random_uuid() AS owner, gen_random_uuid() AS org, gen_random_uuid() AS farm, gen_random_uuid() AS pond,
       gen_random_uuid() AS batch, gen_random_uuid() AS request \gset
INSERT INTO auth.users(id) VALUES (:'owner');
INSERT INTO public.user_profiles(id,full_name,role) VALUES (:'owner','Harvest concurrency fixture','FARMER');
INSERT INTO public.organizations(id,name,type) VALUES (:'org','Harvest concurrency unit','ENTERPRISE');
INSERT INTO public.organization_memberships(organization_id,user_id,role) VALUES (:'org',:'owner','OWNER');
INSERT INTO public.farms(id,organization_id,owner_id,farm_name) VALUES (:'farm',:'org',:'owner','Harvest concurrency farm');
INSERT INTO public.ponds(id,farm_id,pond_code,pond_name)
  VALUES (:'pond',:'farm','HARVEST-RACE','Harvest concurrency pond');
INSERT INTO public.batches(id,pond_id,batch_code,species,seed_quantity,stocking_date,status,note)
  VALUES (:'batch',:'pond','HARVEST-RACE','SHRIMP',100,now()-interval '5 days','GROWING','Original note');
SELECT :'owner' || ' ' || :'pond' || ' ' || :'batch' || ' ' || :'request';
SQL
)
set -- $fixture
if [ "$#" -ne 4 ]; then
  echo 'Expected four concurrency fixture IDs.' >&2
  exit 1
fi
actor=$1
pond=$2
batch=$3
request=$4
harvest_app="harvest-$batch"
correction_app="correction-$batch"
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
mkfifo "$tmp/harvest.in"

PGAPPNAME=$harvest_app psql -XqAt -v ON_ERROR_STOP=1 -v actor="$actor" -v pond="$pond" \
  -v batch="$batch" -v request="$request" < "$tmp/harvest.in" > "$tmp/harvest.log" 2>&1 &
harvest_pid=$!
exec 3<> "$tmp/harvest.in"
cat >&3 <<'SQL'
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL idle_in_transaction_session_timeout = '15s';
SELECT public.record_batch_harvest(:'batch',:'pond',:'actor',:'request',
  (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,12.34,true,NULL) #>> '{batch,status}';
SQL

wait_for_sessions() {
  attempts=0
  until [ "$(psql -XqAt -v ON_ERROR_STOP=1 -v harvest="$harvest_app" \
    -v correction="$correction_app" -v blocked="$1" <<'SQL'
SELECT EXISTS (
  SELECT FROM pg_stat_activity h
  WHERE h.application_name = :'harvest' AND h.state = 'idle in transaction'
    AND h.query LIKE 'SELECT public.record_batch_harvest(%'
    AND (NOT :'blocked'::boolean OR EXISTS (
      SELECT FROM pg_stat_activity c
      WHERE c.application_name = :'correction' AND h.pid = ANY(pg_blocking_pids(c.pid))
    ))
);
SQL
  )" = t ]; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 50 ]; then
      cat "$tmp/"*.log
      echo 'Timed out waiting for the harvest and correction sessions.' >&2
      exit 1
    fi
    sleep 0.1
  done
}

wait_for_sessions false
PGAPPNAME=$correction_app psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose \
  -v actor="$actor" -v pond="$pond" -v batch="$batch" > "$tmp/correction.log" 2>&1 <<'SQL' &
BEGIN;
SET LOCAL ROLE service_role;
SET LOCAL lock_timeout = '10s';
SELECT (public.correct_batch(:'batch',:'pond',1,'{"note":"Stale note"}','Edit note',:'actor')).status;
COMMIT;
SQL
correction_pid=$!
wait_for_sessions true
printf 'COMMIT;\n\\q\n' >&3
exec 3>&-

correction_status=0
wait "$correction_pid" || correction_status=$?
if ! wait "$harvest_pid" || [ "$correction_status" -ne 3 ] ||
  ! grep -q '^HARVESTED$' "$tmp/harvest.log" ||
  ! grep -q 'PT409' "$tmp/correction.log"; then
  cat "$tmp/"*.log
  echo 'Expected harvest to commit and the stale correction to fail with PT409.' >&2
  exit 1
fi

consistent=$(psql -XqAt -v ON_ERROR_STOP=1 -v batch="$batch" -v request="$request" <<'SQL'
SELECT EXISTS (
  SELECT
  FROM public.batches b
  JOIN public.harvests h ON h.batch_id = b.id
  JOIN public.harvest_lots l ON l.harvest_id = h.id AND l.batch_id = b.id
  JOIN public.batch_versions v ON v.batch_id = b.id AND v.version_number = 2
  JOIN public.blockchain_outbox o ON o.event_id = l.blockchain_event_id
  WHERE b.id = :'batch' AND b.status = 'HARVESTED' AND b.current_version = 2
    AND b.note = 'Original note' AND b.yield_quantity = 12.34 AND b.actual_harvest_date = h.harvest_date
    AND h.is_final AND h.quantity = 12.34 AND l.quantity = h.quantity AND l.request_id = :'request'
    AND v.blockchain_event_id = l.blockchain_event_id AND v.snapshot = to_jsonb(b)
    AND o.event_type = 'HARVEST_RECORDED' AND o.payload = l.provenance
    AND (SELECT count(*) FROM public.harvests WHERE batch_id = b.id) = 1
    AND (SELECT count(*) FROM public.harvest_lots WHERE batch_id = b.id) = 1
    AND (SELECT count(*) FROM public.batch_versions WHERE batch_id = b.id) = 2
    AND (SELECT count(*) FROM public.blockchain_outbox WHERE batch_id = b.id) = 2
);
SQL
)
if [ "$consistent" != t ]; then
  echo 'Concurrent correction changed the harvest, its version, or the outbox.' >&2
  exit 1
fi
echo 'PASS final harvest serialized with a stale correction'
