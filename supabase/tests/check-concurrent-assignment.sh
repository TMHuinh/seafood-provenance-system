#!/bin/sh
# Run after the fixtures on the disposable PostgreSQL database.
set -eu
scratch=$1
if [ "$(psql -XAtc 'select current_database()')" != seafood_org_test ]; then
  echo 'Use the disposable seafood_org_test database.' >&2
  exit 1
fi

fixture=$(psql -XqAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT gen_random_uuid() AS org, gen_random_uuid() AS owner,
       gen_random_uuid() AS employee, gen_random_uuid() AS farm, gen_random_uuid() AS pond \gset
INSERT INTO auth.users(id) VALUES (:'owner'),(:'employee');
INSERT INTO public.user_profiles(id,full_name,role) VALUES
  (:'owner','Concurrent owner','FARMER'),(:'employee','Concurrent employee','FARMER');
INSERT INTO public.organizations(id,name,type) VALUES (:'org','Concurrency fixture','ENTERPRISE');
INSERT INTO public.organization_memberships(organization_id,user_id,role) VALUES
  (:'org',:'owner','OWNER'),(:'org',:'employee','EMPLOYEE');
INSERT INTO public.farms(id,organization_id,owner_id,farm_name) VALUES (:'farm',:'org',:'owner','Concurrent farm');
INSERT INTO public.ponds(id,farm_id,pond_code,pond_name) VALUES (:'pond',:'farm','CONCURRENCY','Concurrent pond');
SELECT :'org' || ' ' || :'owner' || ' ' || :'employee' || ' ' || :'pond';
SQL
)
set -- $fixture
test "$#" -eq 4
org=$1
owner=$2
employee=$3
pond=$4

assign() {
  psql -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -v org="$org" -v owner="$owner" \
    -v employee="$employee" -v pond="$pond" <<'SQL'
BEGIN;
SET LOCAL ROLE service_role;
SELECT jsonb_array_length(public.org_set_assignment(:'owner',:'org','POND',ARRAY[:'pond'::uuid],
  :'employee','{}',NULL,NULL,NULL,NULL)->'assignments');
SELECT pg_sleep(0.3);
COMMIT;
SQL
}
assign > "$scratch/assignment-a.log" 2>&1 &
a=$!
assign > "$scratch/assignment-b.log" 2>&1 &
b=$!
status_a=0
status_b=0
wait "$a" || status_a=$?
wait "$b" || status_b=$?
if [ "$status_a" -eq "$status_b" ] ||
  ! grep -q '^1$' "$scratch/assignment-a.log" "$scratch/assignment-b.log" ||
  ! grep -qE '23P01|PT409' "$scratch/assignment-a.log" "$scratch/assignment-b.log"; then
  cat "$scratch/assignment-a.log" "$scratch/assignment-b.log"
  exit 1
fi
count=$(psql -XqAt -v ON_ERROR_STOP=1 -v pond="$pond" <<'SQL'
SELECT count(*) FROM public.pond_assignments WHERE pond_id=:'pond' AND ends_at IS NULL;
SQL
)
test "$count" -eq 1
echo 'PASS concurrent duplicate assignments commit once'
