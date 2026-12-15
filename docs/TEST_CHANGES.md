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
- 2026-12-14 · Supabase audit fixes (rls-auditor on PR `claude/p1-supabase`):
  - `supabase/tests/000_security_guards.sql`: rewritten so that each guard is a shared query that
    also runs against a planted violation (a self-test), because the old guards passed vacuously on
    an empty schema. The five original guards are all still there, most wider: RLS and policies now
    cover `app` as well as `public`; SECURITY DEFINER search_path covers every schema;
    `security_invoker` is read properly; anon covers everything except an explicit allow-list. New
    guards: permissive policies, Data-API-readable materialized views and foreign tables,
    authenticated-callable SECURITY DEFINER functions without an `rpc:` allow-list comment, and a
    default-privilege canary (which fails against the old baseline migration). Plan 5 → 20.
  - `supabase/functions/_shared/webpush_test.ts`: the three existing `sendPush` calls pass
    `LOCAL`, because `sendPush` now refuses endpoints that aren't https push services (SSRF guard)
    and the fake push service is local http. Assertions unchanged; two tests added.
- 2026-12-14 · `supabase/functions/tests/push_runtime_test.ts`: sends the local stack's anon key
  (JWT verification stays on instead of `--no-verify-jwt`), and the header comment says so. The
  first CI run failed because the readiness probe accepted any status, including the stale
  runtime's 401, so the test raced the restart. The probe now waits for the self-test's own 400.
  Assertions unchanged.
- 2026-12-14 · `scripts/configure-auth.test.ts`, `scripts/gen-vapid.test.ts` (PR `claude/p1-scripts`,
  reviewer findings): only the import lines changed, to import the new `run()`, validation and
  `saveVapid()` helpers. No assertion was removed or loosened; new tests cover argument validation,
  dry run / check / apply against a fake API, secret scrubbing, the magic-link `{{ .Token }}` check,
  and the 0600 VAPID key file.
- 2026-12-14 · `supabase/tests/000_security_guards.sql` (PR `claude/p1-repo-hygiene`): the anon
  allow-list `pg_temp.anon_callable_allowed()` gains its first entry, `public.keepalive()`, which
  returns only `now()` (not SECURITY DEFINER). The keep-alive workflow calls it with the anon key so
  the free projects register activity (the coach approved the keep-alive). The guard still fails for
  every other anon-executable function, and its self-test still catches a planted one. The guard's
  allow-list comparison now builds the schema-qualified signature explicitly instead of relying on
  `regprocedure::text`, which omits the schema when it is on the search path. Four assertions pin
  `keepalive()` (returns a timestamp; not SECURITY DEFINER; sets nothing but `search_path`; callable
  as anon). After the rls-auditor review, the two SECURITY DEFINER guards also treat a function that
  SETs `role` or `session_authorization` as definer-equivalent (stricter: such a function runs as
  that role). New self-tests prove that, and that `keepalive(text)` / `app.keepalive()` are not
  covered by the allow-list. Plan count 20 → 26.
- 2026-12-14 · `scripts/checks/tokens-contrast.test.ts` (PR `claude/p2-orbit`): the two selectors it
  reads change from `:root {` / `:root[data-theme='dark']` to `[data-theme='light'] {` /
  `[data-theme='dark'] {`, because `tokens.css` now scopes each theme to a `data-theme` attribute so
  `/styleguide` can show both side by side. The same tokens are read and every assertion is
  unchanged.
- 2026-12-14 · `src/shared/orbit.test.ts` (PR `claude/p2-orbit`, reviewer findings): the three
  `fractionDone and dashOffset` tests are removed with the two functions, which the orbit stopped
  using when it moved to one arc per practice (and `fractionDone(0, 0) = 1` contradicted the empty
  ring the UI draws). The tiling test now computes the lit share as `done / total` directly instead
  of through `fractionDone`; its assertions are unchanged. Their replacements are stronger: exact
  chord spacing for ring points, halo-aware week layouts with day-count validation, and `arcStroke`
  property tests pinning the SVG rotation, dash lengths and the unlit offset (= the dash length).
- 2026-12-14 · `lighthouserc.cjs` (PR `claude/p3-join`, reviewer findings): the audited URLs change
  from `/today` + `/styleguide` to `/join` + `/styleguide`. `/today` now sends a signed-out visitor
  to `/join`, and Lighthouse runs signed out, so it would only have measured the redirect. Thresholds
  are unchanged (`quality/thresholds.json`). Existing e2e specs that visit `/today` gain a
  `signIn(page)` line (`e2e/session.ts`) and lose nothing; `e2e/join.spec.ts` gains a `beforeEach`
  that aborts back-end calls and refuses codes, so its assertions hold now that the tested build has
  a (placeholder) back end.
- 2026-12-15 · `e2e/join-auth.spec.ts` (PR `claude/p3-join-followups`, PR #13 reviewer notes). In
  "an app start retries activation until the link is accepted", `waitForTimeout(200)` becomes a
  wait for the link request to finish plus one page task before the same "not marked" assertion; the
  reload that follows still proves retries continue. The comment now says the link "still reads as
  invited" (the route always answered `invited`; "withdrawn" was wrong). Every assertion stays. The email-step offline test finds the message as the
  alert with text, because the field's own alert region is always present and now stays empty
  (offline is no longer shown as a field error), checks the same wording, and gains assertions: the
  message is the field's accessible description, the field is not marked invalid, typing clears it.
  `src/adapters/auth.test.ts` only gains tests (coach role, missing link, a withdrawn invite that is
  re-sent and accepted).
- 2026-12-15 · `supabase/tests/000_security_guards.sql` (PR #14, rls-auditor L3 and N1): only
  additions. A new guard counts tables, views and other relations in `public`/`app` on which `anon`,
  `authenticated` or `service_role` holds TRUNCATE, TRIGGER or REFERENCES (must be 0). Canaries
  check that a new table gets none of those, nor MAINTAIN, and that a new identity sequence gives
  no API role `setval`. A self-test plants a TRUNCATE grant and expects the guard to catch it. The
  only existing line that changes is the plan count, 26 → 31; every earlier assertion is untouched.
- 2026-12-14 · Protected batch for PR `claude/ci-baselines-workflow` (coach approval 2026-12-14:
  "add the narrow --update-snapshots=changed exemption for the baselines workflow only ... baseline
  images may only change through a PR that shows the before/after images ... and carries my
  integrity-change label. Never update baselines in the same PR as a UI change ... Batch any other
  protected-file changes into that PR"). Needs the coach-applied `integrity-change` label.
  - `scripts/test-integrity/check.ts`:
    - The `=changed` exemption turned out to be unnecessary and is **not** used: the baselines
      workflow commits the "actual" images from Playwright's report instead of re-rendering, so
      every update flag stays refused everywhere. Update flags are now also caught in their short
      and long forms (`-u`, `-uall`, `"-u"`, `pnpm test:e2e -u`, Vitest's `--update`), next to a
      test command or Playwright's `--project`/`--grep`.
    - Every baseline change (added, changed or deleted; added ones were unlabelled before) needs
      `integrity-change` instead of `update-baselines` and a TEST_CHANGES entry naming it. A PR that
      changes baselines may otherwise only change docs, `PROGRESS.md` and new e2e specs.
    - New: every `ci.yml` job that runs tests must end with the clean-tree guard step (so no update
      flag, however spelled, can rewrite a snapshot and pass); `continue-on-error` is refused
      outside `.github/workflows/baselines.yml` and `||` after a test command everywhere.
    - `.github/workflows/baselines.yml` joins the protected files, and it may only be triggered
      by `workflow_dispatch`.
    - TEST_CHANGES entries must name a whole path (`a.png` is not covered by `a.png.old`).
    - Every baseline change also needs the before/after report: the newest run of the protected
      baselines workflow for the PR (dispatched from `main`, titled `Baselines for PR #<n>`) must
      have succeeded, and the manifest its commit job prints in its log must list exactly the PR's
      changed images by blob. Lookups fail closed. Baselines must be regular files.
    - Declared redesigns (coach decision 2026-12-14, option A, "with all four conditions exactly as
      you described"): a PR that adds `- REDESIGN: <screen>, …` may also change app code and assets
      (`src/`, `public/`, `index.html`), docs and new specs (an allow list), but only those screens'
      baselines; it still needs the label, the entry and the report.
    - The run must also be in the default branch's history (checked against `refs/heads/<default>`,
      so a tag named `main` doesn't count) and have run the same `baselines.yml` the default branch
      has now; its manifest may list each image once; and the baselines workflow must have exactly
      one `Commit the reviewed images` job, which runs no PR code.
    - These now need the label as well as an entry (stricter): changing an existing spec that calls
      `toHaveScreenshot`/`toMatchSnapshot`/`toMatchAriaSnapshot`, `playwright.config.ts`'s
      screenshot settings, adding or deleting a Playwright config, any `tsconfig*.json` or
      `jsconfig*.json`, `.npmrc`,
      `pnpm-workspace.yaml`, and existing non-spec files under `e2e/`.
    - The fallback PR lookup (when `PR_NUMBER` is unset) only accepts a PR whose head or merge
      commit is the checked commit.
  - `.github/workflows/test-integrity.yml`, `.github/workflows/integrity-gate.yml`: `actions: read`,
    so the check can read the baselines workflow's runs and job logs.
  - `scripts/test-integrity/check.test.ts`: these existing baseline tests now apply
    `integrity-change` instead of `update-baselines` and supply a report through the shared
    `labelled` / `reportFor` helpers: "requires the label, an entry and the report for baseline
    changes" (which without them now expects three problems instead of two, the report being a new
    requirement), "new baselines need the integrity-change label and an entry too", "deleted
    baselines need the label and an entry", "the old update-baselines label no longer counts" and
    "an entry must name the whole path, not a longer one". None of their assertions was loosened.
    New tests cover the rules above: the verified run (workflow, event, branch, PR, newest-run
    success), log parsing, exact-set matching, symlinks, every redesign condition and allow-list
    case, and the visual-spec and config rules.
  - `.claude/hooks/policy.ts`, `.claude/hooks/pre-tool-use.ts`, `.claude/hooks/policy.test.ts`: the
    hook resolved paths only against `CLAUDE_PROJECT_DIR`, so a git worktree or clone elsewhere on
    disk, or nested inside the project (e.g. `.claude/worktrees/x`), was unguarded. It now resolves
    each path against the nearest enclosing checkout of this repository (`.git` plus the guard
    files, and the same git directory or origin), reads that checkout's TEST_CHANGES for test
    deletions, follows `git -C`, and protects `scripts/merge-when-green.sh` and the baselines
    workflow like `check.ts` does. The coach's one-time exception for this batch was used exactly
    through that gap: all these protected files, the hook included, were edited in a worktree outside
    the project directory. This change closes it. Tests added; none removed.
  - `.github/workflows/ci.yml` (not protected): the clean-tree guard step at the end of `static`,
    `db`, `e2e-webkit` and `e2e-chromium`.
  - `.github/workflows/baselines.yml` itself follows in its own PR once this is on `main` (the
    trusted gate runs `main`'s `check.ts`). It is new there, so it lands without a second label;
    every later change needs one.
