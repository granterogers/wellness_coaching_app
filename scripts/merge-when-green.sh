#!/usr/bin/env bash
# Squash-merges a PR only when, on its CURRENT head commit:
#   - the PR is open and not a draft;
#   - no workflow run for that commit is queued or in progress;
#   - "ci-gate (full)" from the newest ci.yml pull_request run succeeded;
#   - "test-integrity (trusted)" from the newest integrity-gate.yml pull_request_target run succeeded
#     (required once integrity-gate.yml exists on main);
#   - no check in the newest run of any workflow failed, was cancelled or timed out.
# Checks are matched by workflow file, never by name alone (a PR could add a look-alike job).
# PROTECTED (scripts/test-integrity/check.ts).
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

wfruns=$(api "actions/runs?head_sha=$sha&per_page=100")
pending=$(jq '[.workflow_runs[] | select(.status != "completed")] | length' <<<"$wfruns")
[ "$pending" = "0" ] || { echo "Refusing: $pending workflow run(s) still running for $sha"; exit 1; }

# Check names alone can be spoofed by a workflow a PR adds, so every verdict below comes only from the
# newest run of each workflow file (by path and event), and the gate checks from their own files.
latest=$(jq -c '[.workflow_runs | group_by("\(.path)|\(.event)")[] | sort_by(.id) | last
  | {path, event, suite: .check_suite_id}]' <<<"$wfruns")
suite_of() { jq -r --arg p "$1" --arg e "$2" '[.[] | select(.path == $p and .event == $e)] | last | .suite // empty' <<<"$latest"; }
runs=$(api "commits/$sha/check-runs?per_page=100")
verdict() { # <suite id> <check name> -> "status|conclusion" of the newest such run, or "missing"
  jq -r --argjson s "${1:-0}" --arg n "$2" '[.check_runs[] | select(.check_suite.id == $s and .name == $n)]
    | sort_by(.id) | last | if . == null then "missing" else "\(.status)|\(.conclusion)" end' <<<"$runs"
}

gate=$(verdict "$(suite_of .github/workflows/ci.yml pull_request)" "ci-gate (full)")
echo "head $sha · ci-gate (full) from ci.yml: $gate"
[ "$gate" = "completed|success" ] || { echo "Refusing: ci-gate (full) from ci.yml is not green"; exit 1; }

if gh api "repos/$repo/contents/.github/workflows/integrity-gate.yml?ref=main" >/dev/null 2>&1; then
  trusted=$(verdict "$(suite_of .github/workflows/integrity-gate.yml pull_request_target)" "test-integrity (trusted)")
  echo "test-integrity (trusted) from integrity-gate.yml: $trusted"
  [ "$trusted" = "completed|success" ] || { echo "Refusing: trusted test-integrity is not green"; exit 1; }
else
  echo "integrity-gate.yml is not on main yet (bootstrap PR): relying on ci-gate's integrity job"
fi

# Every check in the newest run of every workflow must not have failed (a spoofing workflow can only
# add failures here, never hide one: runs are grouped per suite, not per name).
suites=$(jq -c '[.[].suite]' <<<"$latest")
failed=$(jq --argjson s "$suites" '[.check_runs[] | select(.check_suite.id as $id | $s | index($id))
  | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")] | length' <<<"$runs")
[ "$failed" = "0" ] || { echo "Refusing: $failed check run(s) in the newest workflow runs failed or were cancelled"; exit 1; }

gh api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" -f commit_title="$title (#$pr)" >/dev/null
echo "Merged #$pr"
