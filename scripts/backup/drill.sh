#!/usr/bin/env bash
# The restore drill against local Supabase (CI's db job, after its tests have written data): back up the
# local database the way backup.yml does (dump, pack, encrypt to a throwaway age key), wipe it back to the
# migrations alone, decrypt, restore, and check every table holds what it held before. Needs `age`.
#   scripts/backup/drill.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
db=postgresql://postgres:postgres@127.0.0.1:54322/postgres
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Every data table's rows now, in one statement (one snapshot).
counts() {
  psql "$db" -X -q -At -v ON_ERROR_STOP=1 -c "
    select string_agg(format('%s %s', t,
             (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %s', t), false, true, '')))[1]),
           E'\n' order by t)
      from unnest(string_to_array('$1', ',')) t"
}

bash "$here/dump.sh" "$db" "$work/dump"
tables=$(cut -f1 "$work/dump/counts.tsv" | paste -sd,)
before=$(counts "$tables")
[ "$(printf '%s\n' "$before" | awk '$2 > 0' | wc -l)" -ge 10 ] || { echo "too little data to drill with"; exit 1; }

age-keygen -o "$work/key.txt" 2> /dev/null
tar -C "$work/dump" -cf - . | age -r "$(age-keygen -y "$work/key.txt")" > "$work/backup.tar.age"
rm -rf "$work/dump"

pnpm --dir "$here/../.." exec supabase db reset --no-seed > /dev/null 2>&1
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
