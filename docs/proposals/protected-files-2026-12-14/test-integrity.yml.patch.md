# Proposed changes to protected files (not applied; needs the coach's OK)

Branch: `claude/p1-scaffold` (PR #1, not yet merged, so neither file exists on `main`).

## 1. `.github/workflows/test-integrity.yml`, the critical fix

Add, under `permissions:`:

```yaml
defaults:
  run:
    shell: bash # bash -eo pipefail: `check | tee` now fails when check fails
```

Also pass the token so coach-applied labels can be verified on pushes to `main`:

```yaml
permissions:
  contents: read
  pull-requests: read
  issues: read
...
env:
  GITHUB_TOKEN: ${{ github.token }}
  PR_NUMBER: ${{ github.event.pull_request.number }}
```

## 2. `scripts/test-integrity/check.ts`

The full replacement is in `check.ts.proposed` next to this file. It changes:

- `--no-renames`, so a renamed test counts as a deletion plus an addition and needs an entry (review #5)
- files compared at the merge-base, not main's tip (#9)
- wider markers: `skipIf`/`runIf`/`fails`, chained `.skip`, `{ skip: true }`, `ctx.skip()`, `.jsx/.cjs/.mts/.cts` specs (#6, #7)
- forbidden flags in `package.json` and workflows (`--retries`, `--grep-invert`, `--pass-with-no-tests`, etc.) (#7)
- any change to `vitest.config.ts`, `playwright.config.ts` or `supabase/functions/deno.json` needs an entry (#7)
- `ci-gate` must keep every job it needed before, and must need `integrity` (#2)
- labels count only if the repo owner applied them **not** via the Claude GitHub App, checked via the API (#8)
- arrays in thresholds compared deeply (#10); crashes reported clearly and fail
- `integrity-gate.yml` added to the protected list
