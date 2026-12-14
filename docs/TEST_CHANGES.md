# Test changes

Every change that removes lines from an existing test, deletes a test, or changes a visual
baseline is recorded here with the file path and the reason (also in the PR description).
Quarantined tests are listed as `- QUARANTINED: <file> (<issue link>)`; releases are blocked while
any such line exists.

## Log

- 2026-12-14 · **Owner-approved update to protected files** (approved in chat by Grant, the repo
  owner, on 2026-12-14, before PR #1 merged). Claude applied the reviewed proposals with a one-time
  bypass of its own guardrail, as approved:
  - `.github/workflows/test-integrity.yml`: `bash -eo pipefail` (the check's exit code was being
    swallowed by `tee`, so it could never fail); permission and token to verify coach-applied labels.
  - `.github/workflows/integrity-gate.yml` (new): trusted `pull_request_target` copy of the check, so a
    PR cannot edit the workflow that judges it.
  - `scripts/test-integrity/check.ts`: renames count as delete + add; merge-base comparison; wider
    skip/focus detection; forbidden retry/selection flags; runner-config changes need an entry;
    ci-gate must keep its needs; labels count only when the owner applied them outside the Claude
    app. One change beyond the saved proposal: a redundant `?? ''` removed to satisfy lint.
  - `.claude/hooks/policy.ts`, `pre-tool-use.ts`, `policy.test.ts`: the reviewer's probed holes
    closed, the hook fails closed on error, and patch application / index rewriting is now blocked
    (the route used for this one-time bypass).
  - New tests: `scripts/checks/integrity-hardening.test.ts`. No existing assertion was removed.
