#!/usr/bin/env bash
# Stop: run the fast lane locally. Failures are fed back once (no infinite loop).
set -uo pipefail
active=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).stop_hook_active??false))}catch{process.stdout.write("false")}})')
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -f package.json ] || exit 0
if ! out=$(pnpm -s test:fast 2>&1); then
  if [ "$active" = "true" ]; then echo "Fast lane still failing; record it in PROGRESS.md." >&2; exit 0; fi
  echo "$out" | tail -40 >&2
  echo "Fast lane failed: fix the root cause before stopping (never weaken tests)." >&2
  exit 2
fi
exit 0
