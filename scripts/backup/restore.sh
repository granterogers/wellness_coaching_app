#!/usr/bin/env bash
# Restores a backup made by dump.sh (after decrypting and unpacking it). Usage:
#   scripts/backup/restore.sh <target database url> <backup directory>
#
# The target must be a fresh project with this repository's migrations applied up to the backup's last
# one (`supabase db push`, or `supabase db reset --no-seed` locally), and no seed. The migrations, not
# schema.sql, rebuild the schema: they also hold what pg_dump leaves out (Storage and Realtime policies,
# the scheduled jobs). schema.sql stays in the backup as a record. The data then goes in as one
# transaction with triggers off (so foreign keys and guards don't fire on rows that were valid when
# dumped), and every table's row count is checked against the manifest. Prints table names only.
set -euo pipefail

target=${1:?target database url}
dir=${2:?backup directory}
cd "$dir"

sha256sum --quiet -c SHA256SUMS || { echo "the backup's checksums don't match"; exit 1; }

applied=$(psql "$target" -X -q -At -v ON_ERROR_STOP=1 \
  -c "select version from supabase_migrations.schema_migrations order by version")
if [ "$applied" != "$(cat migrations.txt)" ]; then
  echo "the target's migrations differ from the backup's: apply exactly those up to $(tail -1 migrations.txt)"
  exit 1
fi

tables=$(cut -f1 counts.tsv)
# Tables the migrations filled (the time-zone list, the voice-notes bucket) are emptied first; any
# other table with rows means the target isn't fresh.
clear=""
for t in $tables; do
  n=$(psql "$target" -X -q -At -v ON_ERROR_STOP=1 -c "select count(*) from $t")
  [ "$n" = 0 ] && continue
  case $t in
    '"app"."known_timezones"' | '"storage"."buckets"') clear+="delete from $t; " ;;
    *) echo "the target already has rows in $t: restore into a fresh project"; exit 1 ;;
  esac
done

# A failed load would otherwise quote the row it failed on (psql's DETAIL and CONTEXT), and this runs
# in public logs: only the SQLSTATE and the table being loaded are shown.
load_log=$(mktemp)
trap 'rm -f "$load_log"' EXIT
prelude=$(printf 'begin;\nset local session_replication_role = replica;\n%s' "$clear")
if ! {
  printf '%s\n' "$prelude"
  cat data.sql
  echo "commit;"
} | psql "$target" -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -v SHOW_CONTEXT=never -f - > /dev/null 2> "$load_log"; then
  state=$(grep -o 'ERROR: *[0-9A-Z]\{5\}' "$load_log" | head -1 | grep -o '[0-9A-Z]\{5\}$' || true)
  line=$(grep -o '^psql:<stdin>:[0-9]*' "$load_log" | head -1 | cut -d: -f3 || true)
  table=""
  # The prelude's lines precede data.sql; the failing line (a COPY header, or a block's end for a
  # bad row) falls in the last COPY up to and including it.
  if [ -n "$line" ]; then
    skip=$(printf '%s\n' "$prelude" | wc -l)
    table=$(head -n $((line - skip)) data.sql | awk '/^COPY / { t = $2 } END { print t }')
  fi
  echo "the load failed (SQLSTATE ${state:-unknown}${table:+, loading $table}); nothing was restored"
  exit 1
fi

bad=0
while IFS=$'\t' read -r t want; do
  got=$(psql "$target" -X -q -At -v ON_ERROR_STOP=1 -c "select count(*) from $t")
  if [ "$got" != "$want" ]; then
    echo "row count differs in $t"
    bad=1
  fi
done < counts.tsv
[ "$bad" = 0 ] || exit 1
echo "restored $(wc -l < counts.tsv) tables; every row count matches"
