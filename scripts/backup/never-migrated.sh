#!/usr/bin/env bash
# Says whether a database has never been migrated: no migration history and no table in `public`, as a
# new Supabase project is before its first release. Then there is nothing to back up, and the backups
# skip with a notice instead of failing. Anything else, including a failure to ask, counts as migrated,
# so the backup goes ahead (and fails loudly if it can't).
#   scripts/backup/never-migrated.sh <database url>   exit 0: never migrated; 1: migrated; 2: couldn't ask
set -uo pipefail

db_url=${1:?database url}
answer=$(psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 -c "
  select to_regclass('supabase_migrations.schema_migrations') is null
     and not exists (select 1 from pg_catalog.pg_tables where schemaname = 'public')" 2> /dev/null) \
  || { echo "couldn't reach the database to see whether it has been migrated"; exit 2; }
[ "$answer" = t ] && exit 0
exit 1
