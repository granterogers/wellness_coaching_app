#!/usr/bin/env bash
# Squash-merges a PR only when, on its CURRENT head commit:
#   - the PR is open and not a draft;
#   - no `ci` workflow run for that commit is queued or in progress;
#   - the newest ci-gate check run is "ci-gate (full)" and succeeded;
#   - "test-integrity (trusted)" succeeded (required once integrity-gate.yml exists on main);
#   - the newest run of every other check on that commit did not fail, cancel or time out.
# Branch protection is not enforced on private GitHub Free repos, so this is the gate (brief §20.3).
# Usage: scripts/merge-when-green.sh <pr-number>
set -euo pipefail
pr="${1:?usage: merge-when-green.sh <pr-number>}"
repo="${GITHUB_REPOSITORY:-granterogers/wellness_coaching_app}"
api() { gh api "repos/$repo/$1"; }

info=$(api "pulls/$pr")
state=$(jq -r .state <<<"$info"); draft=$(jq -r .draft <<<"$info")
sha=$(jq -r .head.sha <<<"$info"); title=$(jq -r .title <<<"$info")
[ "$state" = "open" ] || { echo "Refusing: PR #$pr is $state"; exit 1; }
[ "$draft" = "false" ] || { echo "Refusing: PR #$pr is a draft (full lane not run)"; exit 1; }

pending=$(api "actions/runs?head_sha=$sha&per_page=100" |
  jq '[.workflow_runs[] | select(.status != "completed")] | length')
[ "$pending" = "0" ] || { echo "Refusing: $pending workflow run(s) still running for $sha"; exit 1; }

runs=$(api "commits/$sha/check-runs?per_page=100")
gate=$(jq -r '[.check_runs[] | select(.name | startswith("ci-gate"))] | sort_by(.id) | last |
  if . == null then "missing" else "\(.name)|\(.status)|\(.conclusion)" end' <<<"$runs")
echo "head $sha · newest gate: $gate"
[ "$gate" = "ci-gate (full)|completed|success" ] || { echo "Refusing: newest ci-gate is not a green full lane"; exit 1; }

if gh api "repos/$repo/contents/.github/workflows/integrity-gate.yml?ref=main" >/dev/null 2>&1; then
  trusted=$(jq -r '[.check_runs[] | select(.name == "test-integrity (trusted)")] | sort_by(.id) | last |
    if . == null then "missing" else "\(.status)|\(.conclusion)" end' <<<"$runs")
  echo "trusted integrity: $trusted"
  [ "$trusted" = "completed|success" ] || { echo "Refusing: trusted test-integrity is not green"; exit 1; }
else
  echo "integrity-gate.yml is not on main yet (bootstrap PR): relying on ci-gate's integrity job"
fi

# Judge only the newest run of each check (superseded runs cancelled by concurrency don't count).
failed=$(jq '[.check_runs | group_by(.name)[] | sort_by(.id) | last
  | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")
  | select(.name | startswith("ci-gate") | not)] | length' <<<"$runs")
[ "$failed" = "0" ] || { echo "Refusing: $failed check run(s) on the head commit failed or were cancelled"; exit 1; }

gh api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" -f commit_title="$title (#$pr)" >/dev/null
echo "Merged #$pr"
