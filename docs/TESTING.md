# Testing

## Lanes

| Lane  | Layers                                                                                                                                         | When                                                   | Budget              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------- |
| Fast  | static (tsc, ESLint incl. import boundaries, Prettier, i18n parity, raw tokens, bundle budget) + unit (Vitest, coverage ≥90% on `src/shared`)  | draft PRs, pushes to `main`, locally via the Stop hook | < 4 min             |
| Full  | fast + pgTAP + Edge Functions + e2e (WebKit all tests; Chromium `@core` on PRs, all on releases) + a11y + installability + visual + Lighthouse | PRs marked ready, manual runs, releases                | < 15 min wall clock |
| Heavy | k6 load, 90-day simulation, Stryker, security scans                                                                                            | weekly + before every release                          | —                   |

`ci-gate` is the single check that decides mergeability; it `needs:` every job and
`test-integrity`.

## Rules (brief §0.5, §19.3, §19.7)

- No `.only`, `.skip`, `.fixme`, `.fail`, `todo`, `x`-prefixed tests, Deno `ignore/only`, pgTAP
  `skip()`, or retries anywhere. Thresholds live in `quality/thresholds.json` and may only get
  stricter.
- Adding tests needs nothing extra. Changing an existing test so it loses lines, deleting a test,
  or changing a visual baseline needs an entry in `docs/TEST_CHANGES.md` naming the file and the
  reason; baselines also need the coach's `integrity-change` label and may not share a PR with UI
  changes (see "Visual baselines").
- A flaky test may be quarantined only with an issue and a `- QUARANTINED: <file> (<issue>)` line
  in `docs/TEST_CHANGES.md`; releases are blocked while any line exists.
- Platform limits are declared, not skipped: a test tagged `@chromium-only` does not run on the
  WebKit project because Playwright's WebKit build cannot run service workers. Each tag is listed
  here:
  - `@chromium-only`: service worker registration/control, offline reload.

## test-integrity

`scripts/test-integrity/check.ts`. On pull requests the trusted copy runs from
`.github/workflows/integrity-gate.yml` (`pull_request_target`: the base branch's workflow and the
**base commit's** script, never code from the PR), so a change cannot weaken the check that judges
it. The same check also runs inside `ci.yml` (and the release run) via `test-integrity.yml`.
`scripts/merge-when-green.sh` requires both `ci-gate (full)` and `test-integrity (trusted)`. It fails
when: protected files change; markers appear; retries are added; thresholds loosen or disappear;
the per-layer test count drops (unit, e2e, pgTAP plan totals, Deno, load); existing tests or
baselines change without a `docs/TEST_CHANGES.md` entry; or a release is attempted with a
quarantined test. Changing the protected files themselves needs the coach (label
`integrity-change` plus an entry), and Claude's hooks block editing them. Labels count only when
the repository owner applied them outside the Claude GitHub App (verified via the API); see
`docs/SETUP.md` for the coach's steps.

## Concurrency checks (manual)

pgTAP runs in one session, so races are checked by hand with two `psql` sessions against local
Supabase whenever the functions below change (last run 2026-12-14, all as expected):

- `set_client_status` vs `set_client_status`: the second waits for the row lock, then sees the
  first's status (ended → paused refused).
- coach withdraws vs client's first sign-in: whichever commits first wins; the other updates nothing
  (sign-in) or fails with 22023 (withdrawal).
- `set_rest_allowance` vs ending the link: the ending waits for the allowance write.
- two screening versions based on the same version: one lands, the other fails with PT409.
- `invite_client` vs `invite_client` for the same person (2026-12-15): the second waits for the
  first's lock, then returns the same `invited_at`, so both emails carry one idempotency key.
- `invite_client` (resend) vs the client's first sign-in (2026-12-15): the sign-in waits for the
  resend, then activates; a resend after that returns `active`.

## Visual baselines

`e2e/visual.spec.ts` (tag `@visual`, on its own PR) compares `/today` and every `/styleguide`
section, light and dark, on all three Playwright projects. Baselines live in `e2e/__baselines__/`
and are rendered only on GitHub's Linux runners, never on a laptop. Claude's hooks block writing
them in any git checkout of this repo (not in copies without `.git`). The coach's conditions
(2026-12-14) are enforced by the trusted `check.ts`:

- **Only through a PR that shows before/after.** Claude dispatches the protected `baselines`
  workflow **from `main`** (`gh workflow run baselines.yml --ref main -f pr=<n>`), so `main`'s
  reviewed copy of the workflow and its actions runs, never the PR's. Its run is titled
  `Baselines for PR #<n>`. It renders the PR's merge commit (what CI tests), uploads Playwright's
  HTML report (`visual-diff-webkit`, `visual-diff-chromium`: expected, actual and diff for each
  image; new images show the actual only), and its `Commit the reviewed images` job commits exactly
  the "actual" images from that report, checked byte for byte against it, to the PR's branch if
  head and base haven't moved. That job prints a manifest line
  `baseline-report: <path> <blob sha|deleted>` per image and links the report in a PR comment.
  `check.ts` trusts only the **newest** such run: it must have succeeded, its commit must be in
  `main`'s history (checked against `refs/heads/main`, so a tag or branch named `main` doesn't
  count) and it must have run the same `baselines.yml` that `main` has now (after a workflow change,
  Claude dispatches again), and the manifest in that job's
  log must list exactly the PR's changed images, once each, by blob. Baselines must be regular
  files (no symlinks). No update flag is used anywhere; `check.ts` refuses all of them.
- **What the workflow must guarantee** (its own PR designs it; `check.ts` enforces the second):
  - The job that runs the PR's code is isolated from `main`'s cache scope. A run dispatched from
    `main` writes caches that every later run restores, and PR code can steal the job's runtime
    token, so "saves no caches" isn't enough: that job runs the PR in a container with no host
    process access, has `permissions: {}`, and no JavaScript action runs after it in the same job.
  - Exactly one `Commit the reviewed images` job, which runs no PR code and prints no PR-controlled text: no
    `pnpm`/`npm`/`npx`/`node`, no Playwright, no `git log`/`git show`, no local actions. It works
    out blobs with `git hash-object`.
- **Only with the coach's `integrity-change` label**, on any added, changed or deleted baseline,
  plus a `docs/TEST_CHANGES.md` entry naming each image.
- **Never with anything that could explain away a regression.** A PR that changes baselines may
  only also change docs, `PROGRESS.md` and brand-new e2e specs: no code, styles, dependencies,
  configs or existing specs (one exception below).
- **No quiet loosening.** These also need the label and an entry:
  - changing an existing spec that calls `toHaveScreenshot`, `toMatchSnapshot` or
    `toMatchAriaSnapshot`;
  - changing a screenshot setting in `playwright.config.ts` (lines mentioning snapshots,
    screenshots, `maxDiffPixel*`, `threshold` or `stylePath`), or adding or deleting any
    Playwright config;
  - anything that decides how tests are compiled or run: any
    `tsconfig*.json` or `jsconfig*.json`, `.npmrc`,
    `pnpm-workspace.yaml`, and existing non-spec files under `e2e/` (helpers).

  Known limit: a brand-new spec runs in the same Playwright workers as the visual tests. Giving
  the visual spec its own project is a follow-up.

- **No silent updates elsewhere.** Every `ci.yml` job that runs tests ends with a guard step that
  fails if the tests wrote any file, so no update flag, however spelled, can rewrite a snapshot and
  pass. `continue-on-error` and `||` after a test command are refused outside the baselines
  workflow's compare step.

Sequence:

1. Claude opens the baseline PR and dispatches `baselines` from `main` for it.
2. The bot's commit starts no workflows (GITHUB_TOKEN pushes never do), so Claude pushes the
   TEST_CHANGES entry naming the images on top. That push runs the full lane, whose integrity job
   fails until the label is on.
3. The coach opens the report from the PR comment and, if the images are right, applies
   `integrity-change` from their own account **after that last push** (a label older than the
   latest push doesn't count). The trusted gate re-runs on the label; Claude re-runs `ci.yml`'s
   failed integrity job, which reads labels from the API.
4. Claude merges only when every check is green.

### Declared redesigns (coach decision 2026-12-14, option A)

A deliberate redesign of a screen that already has baselines can't go green in either order: the UI
PR fails the visual tests, and a baselines-only PR fails against `main`'s old UI. So one narrow
exception: a redesign PR may carry its own new baselines when **all four** hold:

1. Its `docs/TEST_CHANGES.md` entry adds a line `- REDESIGN: <screen>, <screen> · <why>`. A
   screen is a baseline file-name prefix up to a hyphen: `today` covers `today-light-….png` and
   `today-dark-….png` in every spec; `visual.spec.ts/today` covers only that spec's; `styleguide`
   covers every styleguide section.
2. It changes baselines of those screens only; any other screen that changes still fails. Besides
   them it may change only app code and assets (`src/`, `public/`, `index.html`), docs,
   `PROGRESS.md` and brand-new `e2e/*.spec.ts` files. Everything else is refused: existing or new
   e2e helpers and tsconfigs, any config (`playwright.config.ts`, `vite.config.ts`, `tsconfig.json`,
   `.npmrc`, `pnpm-workspace.yaml`), `package.json`, the lockfile, workflows, scripts and protected
   files.
3. The baselines workflow's before/after report covers every changed image (the verified run, as
   above).
4. The coach applies `integrity-change` after looking at the images.

Everything else in this section still applies: the images are rendered by the workflow, never by
hand, and the label must be newer than the last push.

A baseline PR can't carry other protected-file changes (they aren't docs), so a phase needs at most
two labels: one for its baselines PR and one for its batch of protected-file changes, and only one
when either is empty.

## Local

- `pnpm test:fast` before every commit (the Stop hook runs it too).
- E2E locally on Chromium: `pnpm build:e2e && pnpm test:e2e --project=desktop-chromium`. `build:e2e`
  points the app at a placeholder back end (`http://127.0.0.1:54321`, the same as CI's build step);
  tests route the Supabase calls they expect and abort the rest (`e2e/session.ts`).
- Database: `pnpm db:start && pnpm db:reset && pnpm db:test`.
