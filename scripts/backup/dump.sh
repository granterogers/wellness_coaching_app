#!/usr/bin/env bash
# Dumps a Supabase database into a directory, ready to encrypt (brief §16). Usage:
#   scripts/backup/dump.sh <database url> <output directory>
# Writes roles.sql, schema.sql and data.sql (the Supabase CLI's pg_dump, matched to the server's
# version), plus a manifest: the migrations applied (restore.sh needs a target at the same ones), each
# data table's row count in the dump (restore.sh checks them) and checksums. Nothing about the data is
# printed.
set -euo pipefail

db_url=${1:?database url}
out=${2:?output directory}
here=$(cd "$(dirname "$0")" && pwd)
supabase() { pnpm --dir "$here/../.." exec supabase "$@"; }

mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$out"

# Storage's own bookkeeping tables (multipart uploads, vectors, analytics, Iceberg) are left out: the
# app doesn't use them, and some can't be written by postgres on a restore. Storage keeps a row per
# file in storage.objects; the files themselves are in the weekly voice-note backup.
exclude=storage.migrations,storage.buckets_vectors,storage.vector_indexes,storage.buckets_analytics
exclude+=,storage.iceberg_namespaces,storage.iceberg_tables,storage.bucket_lifecycle_states
exclude+=,storage.lifecycle_abandoned_artifacts,storage.s3_multipart_uploads,storage.s3_multipart_uploads_parts

# The CLI's messages can name the database URL, so a failure shows them with any password masked.
dump() {
  if ! supabase db dump --db-url "$db_url" "$@" > dump.log 2>&1; then
    sed -E 's#(://[^:/@]*:)[^@]*@#\1***@#g' dump.log
    rm -f dump.log
    echo "pg_dump failed"
    exit 1
  fi
  rm -f dump.log
}
dump -f "$out/roles.sql" --role-only
dump -f "$out/schema.sql"
# The data dump warns about the circular keys between sessions (rescheduled_from); restore.sh loads with
# triggers off, so the order doesn't matter.
dump -f "$out/data.sql" --data-only --use-copy -x "$exclude"

psql "$db_url" -X -q -At -v ON_ERROR_STOP=1 \
  -c "select version from supabase_migrations.schema_migrations order by version" > migrations.txt
[ -s migrations.txt ] || { echo "no migrations recorded in the source"; exit 1; }

# Each table's rows, counted in data.sql itself (COPY's text format is one line per row), so restore.sh
# checks it loaded all of the backup, whatever was written while the dump ran.
awk '/^COPY / { t = $2; n = 0; next } t != "" && $0 == "\\." { print t "\t" n; t = ""; next } t != "" { n++ }' \
  data.sql | sort > counts.tsv
[ -s counts.tsv ] || { echo "the data dump names no tables"; exit 1; }

sha256sum roles.sql schema.sql data.sql migrations.txt counts.tsv > SHA256SUMS
echo "dumped $(wc -l < counts.tsv) tables at migration $(tail -1 migrations.txt)"
