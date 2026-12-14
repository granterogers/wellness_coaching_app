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
- 2026-12-14 · **Re-review fixes to protected files** (PR `claude/p1-integrity-fixes`; the plan was
  approved in chat by Grant, the repo owner: "merge PR #1, then one fix PR"; on 2026-12-14 he
  approved in chat applying the two protected files below with a one-time guardrail bypass; the PR
  also needs his `integrity-change` label):
  - `scripts/test-integrity/check.ts`: `.claude/hooks/`, `.claude/settings.json` and
    `scripts/merge-when-green.sh` are now protected in CI too; only `ci.yml` / `integrity-gate.yml`
    may name a job `ci-gate*` / `test-integrity*`; a label counts only if applied after the PR's
    latest push, and every page of label events is read; git paths read with `-z`, so unusual file
    names can't hide a test; label lookups fail closed without crashing the check.
  - `.claude/hooks/pre-tool-use.ts`: `policy.ts` is loaded inside the `try`, so a broken policy
    denies the call instead of letting it through.
  - Both files were then run through the repo's Prettier config (formatting only: quotes and line wrapping).
  - `scripts/merge-when-green.sh`: checks are matched by workflow file and event, never by name
    alone.
  - `scripts/checks/integrity-hardening.test.ts`: the two existing trusted-label tests now pass the
    push time and give events a timestamp (required by the new `trustedLabels` signature); their
    assertions are unchanged. New tests cover each fix.
- 2026-12-14 · **Trusted gate fetch fix and one-off merge override** (approved in chat by Grant, the
  repo owner, on 2026-12-14):
  - `.github/workflows/integrity-gate.yml`: the gate checks out `main` without stored credentials,
    so it could not fetch the PR's commits from this private repo and failed on every PR. The
    read-only token is now passed to that one fetch only (never written to `.git/config`). Applied
    with a one-time guardrail bypass.
  - Because `pull_request_target` always runs `main`'s copy, this PR cannot get a green
    `test-integrity (trusted)` check. The owner approved merging it with only that check red, provided
    every other check (including `ci.yml`'s integrity job, which runs `main`'s `check.ts` and needs the
    coach-applied `integrity-change` label) is green. The trusted gate must then pass for real on the
    next PR before anything else merges.
