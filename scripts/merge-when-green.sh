#!/usr/bin/env bash
# Squash-merges a PR only if it is not a draft and `ci-gate` succeeded on its current head commit.
# Branch protection is not enforced on private GitHub Free repos, so this is the gate (brief §20.3).
# Usage: scripts/merge-when-green.sh <pr-number>
set -euo pipefail
pr="${1:?usage: merge-when-green.sh <pr-number>}"
repo="${GITHUB_REPOSITORY:-granterogers/wellness_coaching_app}"

info=$(gh api "repos/$repo/pulls/$pr")
draft=$(jq -r .draft <<<"$info"); state=$(jq -r .state <<<"$info"); sha=$(jq -r .head.sha <<<"$info")
title=$(jq -r .title <<<"$info")
[ "$state" = "open" ] || { echo "PR #$pr is $state"; exit 1; }
[ "$draft" = "false" ] || { echo "PR #$pr is a draft: the full lane has not run"; exit 1; }

runs=$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100")
gate=$(jq -r '[.check_runs[] | select(.name == "ci-gate")] | sort_by(.started_at) | last | "\(.status) \(.conclusion)"' <<<"$runs")
failed=$(jq -r '[.check_runs[] | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")] | length' <<<"$runs")
echo "head $sha · ci-gate: $gate · failed checks: $failed"
[ "$gate" = "completed success" ] || { echo "Refusing: ci-gate is not green on the head commit"; exit 1; }
[ "$failed" = "0" ] || { echo "Refusing: some checks on the head commit failed"; exit 1; }

gh api -X PUT "repos/$repo/pulls/$pr/merge" -f merge_method=squash -f sha="$sha" \
  -f commit_title="$title (#$pr)" >/dev/null
echo "Merged #$pr"
