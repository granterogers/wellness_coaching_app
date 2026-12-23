#!/usr/bin/env bash
# The restore drill against local Supabase (CI's db job, after its tests have written data): back up the
# local database the way backup.yml does (dump, pack, encrypt to a throwaway age key), wipe it back to the
# migrations alone, then:
#   - restore a copy with one row duplicated: it must fail, restore nothing and quote no row;
#   - decrypt and restore the real backup, and check every table holds what it held before.
# It wipes the local database, so it runs only in CI unless given --yes-wipe-local. Needs `age`.
#   scripts/backup/drill.sh [--yes-wipe-local]
set -euo pipefail

if [ -z "${CI:-}" ] && [ "${1:-}" != --yes-wipe-local ]; then
  echo "this wipes the local database (127.0.0.1:54322): pass --yes-wipe-local to run it outside CI"
  exit 1
fi

here=$(cd "$(dirname "$0")" && pwd)
db=postgresql://postgres:postgres@127.0.0.1:54322/postgres
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Every listed table's rows now, in one statement (one snapshot).
counts() {
  psql "$db" -X -q -At -v ON_ERROR_STOP=1 -c "
    select string_agg(format('%s %s', t,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %s', t), false, true, '')))[1]),
           E'\n' order by t)
      from unnest(string_to_array('$1', ',')) t"
}
public_tables() {
  psql "$db" -X -q -At -v ON_ERROR_STOP=1 -c "
    select string_agg(format('%I.%I', n.nspname, c.relname), ',' order by 1)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind = 'r' and n.nspname in ('public', 'app', 'auth', 'storage')"
}

# Counted before and after the dump: equal, or something wrote meanwhile and the comparison below
# would mean nothing.
tables=$(public_tables)
before=$(counts "$tables")
bash "$here/dump.sh" "$db" "$work/dump"
[ "$(counts "$tables")" = "$before" ] || { echo "the database changed while it was dumped"; exit 1; }
[ "$(printf '%s\n' "$before" | awk '$2 > 0' | wc -l)" -ge 10 ] || { echo "too little data to drill with"; exit 1; }

age-keygen -o "$work/key.txt" 2> /dev/null
age-keygen -y "$work/key.txt" > "$work/recipients.txt"
BACKUP_RECIPIENTS="$work/recipients.txt" bash "$here/encrypt.sh" "$work/dump" "$work/backup.tar.age"

# A copy with the first profiles row twice (checksums made again, so the load itself is what fails).
cp -r "$work/dump" "$work/bad"
row=$(awk 'f { print; exit } /^COPY "public"."profiles"/ { f = 1 }' "$work/bad/data.sql")
[ -n "$row" ] && [ "$row" != '\.' ] || { echo "no profiles row to duplicate"; exit 1; }
# The row is printed twice inside awk, never passed through -v (which would rewrite COPY's \N).
awk '{ print } f == 1 { print; f = 2 } f == 0 && /^COPY "public"."profiles"/ { f = 1 }' \
  "$work/dump/data.sql" > "$work/bad/data.sql"
[ "$(grep -cxF -- "$row" "$work/bad/data.sql")" -eq 2 ] || { echo "the bad copy wasn't made"; exit 1; }
(cd "$work/bad" && sha256sum roles.sql schema.sql data.sql migrations.txt counts.tsv > SHA256SUMS)
rm -rf "$work/dump"

reset() {
  if ! pnpm --dir "$here/../.." exec supabase db reset --no-seed > "$work/reset.log" 2>&1; then
    tail -20 "$work/reset.log"
    exit 1
  fi
}
reset

if bash "$here/restore.sh" "$db" "$work/bad" > "$work/bad.log" 2>&1; then
  echo "a backup with a duplicated row restored"
  exit 1
fi
first_field=$(printf '%s' "$row" | cut -f1)
if grep -qF "$first_field" "$work/bad.log"; then
  echo "the failed restore quoted the row it failed on"
  exit 1
fi
grep -q 'SQLSTATE 23505, loading "public"."profiles"' "$work/bad.log" || { cat "$work/bad.log"; exit 1; }
[ "$(psql "$db" -X -q -At -c 'select count(*) from public.profiles')" = 0 ] || { echo "the failed load left rows"; exit 1; }
echo "a corrupt backup is refused, quoting nothing"

mkdir "$work/restored"
age -d -i "$work/key.txt" "$work/backup.tar.age" | tar -C "$work/restored" -xf -
bash "$here/restore.sh" "$db" "$work/restored"

after=$(counts "$tables")
if [ "$before" != "$after" ]; then
  diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") || true
  echo "the restored database differs from the one backed up"
  exit 1
fi
echo "drill passed: $(printf '%s\n' "$before" | wc -l) tables back as they were"
