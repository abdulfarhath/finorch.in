#!/usr/bin/env bash
# D-rev20 (review 9): proves migrations 0000..0020 on THROWAWAY databases only, then drops them.
# Usage: scripts/pg-migration-check/run.sh (PG_CONTAINER = the local postgres container). Never touches the dev database:
# it creates core2_5_check_<random>_a/_b, runs every migration there, checks them, and drops both (also on failure).
set -euo pipefail
MIG="$(cd "$(dirname "$0")/../../packages/db/migrations" && pwd)"
C="${PG_CONTAINER:-orchesh-build-kit-postgres-1}"
SUF=$(head -c4 /dev/urandom | od -An -tx1 | tr -d ' \n')
DB1=core2_5_check_${SUF}_a
DB2=core2_5_check_${SUF}_b
psql_on() { docker exec -i "$C" sh -c "PGOPTIONS=--client-min-messages=warning psql -X -q -v ON_ERROR_STOP=1 -U \"\$POSTGRES_USER\" -d $1"; }
cleanup() {
  for d in "$DB1" "$DB2"; do echo "DROP DATABASE IF EXISTS $d;" | psql_on postgres; done
  echo "dropped $DB1 $DB2"
}
trap cleanup EXIT
for d in "$DB1" "$DB2"; do echo "CREATE DATABASE $d;" | psql_on postgres; done
echo "created $DB1 $DB2"

files=$(ls "$MIG"/0*.sql | sort)
# 1) As drizzle does it: ALL migrations in ONE transaction (0019 ADD VALUE + 0020 in the same transaction).
{ echo "BEGIN;"; for f in $files; do cat "$f"; echo; done; echo "COMMIT;"; } | psql_on "$DB1"
echo "OK all migrations in one transaction"

# 2) Backfill check: 0000..0019, then old-style rows, then 0020.
{ echo "BEGIN;"; for f in $files; do case "$f" in *0020_*) ;; *) cat "$f"; echo;; esac; done; echo "COMMIT;"; } | psql_on "$DB2"
cat "$(dirname "$0")/fixtures.sql" | psql_on "$DB2"
cat "$MIG"/0020_runs_per_chat.sql | psql_on "$DB2"
cat "$(dirname "$0")/checks.sql" | psql_on "$DB2"
echo "OK backfill, trigger, per-chat index, controller_events"
