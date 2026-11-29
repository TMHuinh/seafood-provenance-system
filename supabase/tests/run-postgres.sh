#!/bin/sh
# Runs inside a temporary postgres:17-alpine container with no external network.
set -eu
export PGHOST=/tmp PGUSER=postgres PGDATABASE=seafood_org_test
pgdata=$(mktemp -d)
initdb -D "$pgdata" --auth=trust >/dev/null
pg_ctl -D "$pgdata" -o '-k /tmp -h ""' -l "$pgdata/log" -w start >/dev/null
PGDATABASE=postgres psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
SQL

init_db() {
  PGDATABASE=postgres createdb "$1"
  psql -Xq -d "$1" -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
SQL
}

apply() {
  echo "Apply $1"
  sed '/^-- migrate:down/,$d' "$1" | psql -Xq -v ON_ERROR_STOP=1
}

replay_until() {
  for migration in migrations/*.sql; do
    [ "$migration" != "$1" ] || break
    # Its changes are combined with the scope guard by forward migration 006.
    [ "$migration" != migrations/202611290001_batch_harvest_integrity.sql ] || continue
    apply "$migration"
  done
}

run_test() {
  psql -Xq -v ON_ERROR_STOP=1 -f "$1"
  echo "PASS $1"
}

cd /repo/supabase
expand=migrations/202611290007_farming_unit_type.sql
cutover=migrations/202611290009_farming_employment_cutover.sql
cleanup=migrations/202611290010_farming_employment_cleanup.sql
retire=migrations/202611290011_remove_legacy_business_rpcs.sql
init_db "$PGDATABASE"
replay_until "$expand"

if [ "$#" -gt 0 ]; then
  fresh=0
  for test in "$@"; do
    case "$test" in
      tests/farming_employment_*.sql) fresh=1 ;;
      tests/*.sql) run_test "$test" ;;
      *) echo "Invalid test path: $test" >&2; exit 1 ;;
    esac
  done
  if [ "$fresh" -eq 1 ]; then
    export PGDATABASE=seafood_employment_empty_test
    init_db "$PGDATABASE"
    replay_until "$retire"
    for test in "$@"; do
      case "$test" in tests/farming_employment_cleanup.sql) run_test "$test" ;; esac
    done
    apply "$retire"
    for test in "$@"; do
      case "$test" in
        tests/farming_employment_cleanup.sql) ;;
        tests/farming_employment_*.sql) run_test "$test" ;;
      esac
    done
  fi
  exit 0
fi
for test in tests/*.sql; do
  case "$test" in tests/farming_employment_*.sql) ;; *) run_test "$test" ;; esac
done
sh tests/check-concurrent-assignment.sh "$pgdata"
sh tests/check-concurrent-harvest-correction.sh

export PGDATABASE=seafood_org_legacy_test
init_db "$PGDATABASE"
model=migrations/202611290001_farming_organization_model.sql
replay_until "$model"
psql -Xq -v ON_ERROR_STOP=1 -f tests/fixtures/farming-organization-before.sql
if apply "$model" > "$pgdata/preflight.log" 2>&1; then
  echo 'Migration unexpectedly accepted an active handover' >&2
  exit 1
fi
if ! grep -q 'Resolve active or scheduled pond handovers' "$pgdata/preflight.log"; then
  cat "$pgdata/preflight.log" >&2
  exit 1
fi
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
UPDATE public.pond_operating_periods SET ends_at=clock_timestamp() WHERE ends_at IS NULL;
SQL
echo 'PASS migration preflight refused active handover and left the legacy schema available'
for migration in migrations/20261129*.sql; do
  [ "$migration" != "$expand" ] || break
  [ "$migration" != migrations/202611290001_batch_harvest_integrity.sql ] || continue
  apply "$migration"
done
run_test tests/fixtures/farming-organization-after.sql
echo 'PASS legacy migration preserved provenance, outbox, proof and QR records and retired HTX access'

export PGDATABASE=seafood_employment_empty_test
init_db "$PGDATABASE"
replay_until "$retire"
run_test tests/farming_employment_cleanup.sql
apply "$retire"
run_test tests/farming_employment_constraints.sql
run_test tests/farming_employment_final.sql

export PGDATABASE=seafood_employment_legacy_test
init_db "$PGDATABASE"
replay_until "$cutover"
run_test tests/fixtures/farming-employment-before.sql
psql -Xq -v ON_ERROR_STOP=1 -f checks/farming-employment-preflight.sql > "$pgdata/employment-preflight.log"
grep -q 'VERIFY_IDENTITIES_AGAINST_APPROVED_RECORD' "$pgdata/employment-preflight.log"

expect_cutover_failure() {
  if "$@" > "$pgdata/cutover.log" 2>&1; then
    echo 'Cutover unexpectedly accepted unresolved data.' >&2
    exit 1
  fi
}
expect_cutover_failure apply "$cutover"
grep -q 'Verify employment incident' "$pgdata/cutover.log"

apply_verified_cutover() {
  psql -Xq -v ON_ERROR_STOP=1 -v cutover="$cutover" -v resolve="$1" <<'SQL'
SELECT set_config('seafood.verified_employment_53fb3260',
  (SELECT value::text FROM employment_fixture.saved WHERE label='incident'),false);
\if :resolve
SELECT set_config('seafood.employment_end_ids',jsonb_build_array(value->>'overlapB')::text,false),
  set_config('seafood.employment_farm_map',jsonb_build_object(value->>'overlapA',value->>'farmA')::text,false)
FROM employment_fixture.saved WHERE label='ids';
\endif
\i :cutover
SQL
}
expect_cutover_failure apply_verified_cutover false
grep -q 'Resolve inactive, overlapping, or owner-held employment' "$pgdata/cutover.log"
psql -XAt -v ON_ERROR_STOP=1 <<'SQL' | grep -qx t
SELECT NOT EXISTS(SELECT FROM public.organizations WHERE type='FARMING_UNIT')
  AND NOT EXISTS(SELECT FROM farming_history.retired_records WHERE source_table='facility_assignments');
SQL
echo 'PASS unresolved legacy employment rolls back the cutover'
apply_verified_cutover true
run_test tests/fixtures/farming-employment-after.sql
apply "$cleanup"
run_test tests/farming_employment_cleanup.sql
psql -Xq -v ON_ERROR_STOP=1 -f checks/farming-employment-cleanup-preflight.sql > "$pgdata/employment-cleanup-preflight.log"
grep -q 'correct_batch' "$pgdata/employment-cleanup-preflight.log"
apply "$retire"
run_test tests/farming_employment_final.sql
run_test tests/fixtures/farming-employment-cleanup-after.sql
