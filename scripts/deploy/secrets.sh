#!/usr/bin/env bash
# The deploy's secrets for one Supabase project (deploy.yml): the scheduled jobs' shared secret in
# Vault and as a function secret, the project URL in Vault, and the functions' other secrets from the
# environment. Prints names only, never a value.
#
#   DB_URL=… PROJECT_REF=… APP_URL=… [RESEND_API_KEY=… VAPID_KEYS_JWK=… …] bash scripts/deploy/secrets.sh
set -euo pipefail
: "${DB_URL:?}" "${PROJECT_REF:?}" "${APP_URL:?}"
here=$(cd "$(dirname "$0")" && pwd)
# Terse errors: psql's default would echo the failing statement, values and all.
q() { psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$@"; }

# CRON_SECRET: Vault's copy is the source (pg_cron sends it); made once, at the first deploy.
cron=$(q -c "select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'")
# Not a GitHub secret, so GitHub wouldn't mask it by itself (in Actions only: elsewhere the line
# would print it).
[ -z "$cron" ] || [ -z "${GITHUB_ACTIONS:-}" ] || echo "::add-mask::$cron"
if [ -z "$cron" ]; then
  cron=$(openssl rand -hex 32)
  [ -z "${GITHUB_ACTIONS:-}" ] || echo "::add-mask::$cron"
  q -v s="$cron" <<< "select vault.create_secret(:'s', 'cron_secret');" > /dev/null
  echo "made cron_secret in Vault"
fi
url="https://$PROJECT_REF.supabase.co"
if [ -n "$(q -c "select 1 from vault.secrets where name = 'project_url'")" ]; then
  q -v u="$url" <<< "select vault.update_secret(id, :'u') from vault.secrets where name = 'project_url';" > /dev/null
else
  q -v u="$url" <<< "select vault.create_secret(:'u', 'project_url');" > /dev/null
fi
echo "project_url in Vault"

env_file=$(mktemp)
trap 'rm -f "$env_file"' EXIT
chmod 600 "$env_file"
# Single-quoted, as the CLI's dotenv parser would otherwise cut an unquoted value at a '#'.
names=""
put() {
  case "$2" in
    *$'\n'* | *"'"*) echo "::error::$1 holds a line break or a single quote"; exit 1 ;;
  esac
  printf "%s='%s'\n" "$1" "$2" >> "$env_file"
  names="$names $1"
}
put CRON_SECRET "$cron"
put APP_URL "$APP_URL"
for name in RESEND_API_KEY EMAIL_REPLY_TO VAPID_KEYS_JWK CALENDLY_TOKEN CALENDLY_SIGNING_KEY CALENDLY_COACH_ID; do
  if [ -n "${!name:-}" ]; then put "$name" "${!name}"; fi
done
pnpm --dir "$here/../.." exec supabase secrets set --remote="$PROJECT_REF" --yes --env-file "$env_file" > /dev/null
echo "function secrets set:$names"
