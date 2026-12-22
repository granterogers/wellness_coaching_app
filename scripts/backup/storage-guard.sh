#!/usr/bin/env bash
# Fails before an upload that would take the repository's unexpired artifacts past 400 MB (brief §16:
# GitHub's free artifact storage is 500 MB). Usage, with GH_TOKEN and GITHUB_REPOSITORY set:
#   scripts/backup/storage-guard.sh <directory about to be uploaded>
set -euo pipefail

dir=${1:?directory}
limit=$((400 * 1024 * 1024))
new=$(du -sb "$dir" | cut -f1)

used=0
for page in $(seq 1 50); do
  body=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100&page=$page")
  # Until a page with no artifacts at all (a page of expired ones still goes on).
  [ "$(jq '.artifacts | length' <<< "$body")" -gt 0 ] || break
  for s in $(jq '.artifacts[] | select(.expired | not) | .size_in_bytes' <<< "$body"); do used=$((used + s)); done
done

mb() { echo $(($1 / 1024 / 1024)); }
echo "artifacts $(mb "$used") MB + this backup $(mb "$new") MB (limit $(mb "$limit") MB)"
if [ $((used + new)) -gt "$limit" ]; then
  echo "::error::This backup would take artifact storage past 400 MB. Delete old artifacts (Actions → a run → Artifacts) or ask Claude to shorten retention."
  exit 1
fi
