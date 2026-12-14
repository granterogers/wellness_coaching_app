#!/usr/bin/env bash
# PostToolUse: format and lint the edited file. Lint errors are fed back (exit 2).
set -uo pipefail
file=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(j.tool_input?.file_path??"")})')
[ -z "$file" ] || [ ! -f "$file" ] && exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
case "$file" in
  *.ts|*.tsx|*.js|*.json|*.css|*.md|*.yml|*.yaml|*.html) pnpm exec prettier --write --log-level=warn "$file" >/dev/null 2>&1 || true ;;
esac
case "$file" in
  */supabase/functions/*) exit 0 ;;
  *.ts|*.tsx|*.js)
    if ! out=$(pnpm exec eslint --max-warnings=0 "$file" 2>&1); then echo "$out" >&2; exit 2; fi ;;
esac
exit 0
