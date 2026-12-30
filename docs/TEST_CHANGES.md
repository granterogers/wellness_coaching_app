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
- 2026-12-15 · `supabase/functions/_shared/invite_test.ts` (PR `claude/p3-invite-form`, reviewer
  note on the invite form). The function's 200 reply now also carries `full_name` and `locale`, the
  details the email used (the saved ones for someone who has signed in before), so the coach's
  screen can say when what they typed was not applied. The one exact-match assertion on the reply
  body gains those two fields; every other assertion is unchanged and nothing is removed.
- 2026-12-15 · `src/adapters/auth.test.ts` (PR `claude/p3-coach-today-redirect`). The one-line
  import of the module under test becomes a multi-line list that also imports `forgetCoach`,
  `isKnownCoach`, `onCoachKnown` and `rememberCoach` for the new `isKnownCoach` tests. No existing
  test or assertion changes; the file only gains tests.
- 2026-12-15 · `e2e/delivery.spec.ts`, `e2e/join-auth.spec.ts` (PR `claude/p4-today-screen`). Today
  now reads its data from Supabase when it opens. In delivery's "makes no request outside our own
  origin", on `/today` only, requests to our own back end (`BACKEND`, the Supabase origin) no
  longer count as foreign, and Today's reads are answered (`routeTodayReads`); any other origin,
  and any back-end request from `/styleguide`, still fails the test, so the no-third-party rule
  is still enforced. In
  join-auth's "a signed-in client who opens /join goes to Today" and "an app start retries
  activation…", a new `routeTodayReads(page)` line (`e2e/session.ts`) answers Today's three reads
  with an empty day, so `attempted` stays empty and still catches any other unrouted call. The
  join-auth import gains that name. No assertion is removed or loosened otherwise.
- 2026-12-16 · `e2e/today.spec.ts` (PR `claude/e2e-undo-clock`). In "undo takes the tick back",
  `page.clock.install()` moves from after the feeling sheet opens to the start of the test, as in
  the other undo tests. Installed midway, timers already running on the real clock could fire
  during the test: on WebKit the snackbar re-rendered under the Undo click (detached, timeout).
  Every step and assertion is unchanged; nothing is removed or loosened.
- 2026-12-16 · `src/shared/queue.test.ts` (PR `claude/p4-week-screen`). The queue gains a sixth
  write kind, the weekly reflection. In the existing property test of held writes, the kind
  generator also draws `'reflection'` (built with a mood and no text), and `about`, which names the
  thing a write is about, gains a `week/<day>` branch for it. Every existing assertion is unchanged
  and nothing is removed; the property now covers one more kind. New reflection tests are added.
- 2026-12-16 · `e2e/session.ts` (PR `claude/p4-me-settings`). The client shell now reads the
  client's settings and consents on every screen, to apply their saved language and theme.
  `routeTodayReads` also answers those two reads (`client_settings`, `current_consents`) with
  defaults, so tests that use it and check `attempted` still catch any other unrouted call. The
  helper only gains two routes; no test or assertion changes.
- 2026-12-16 · `e2e/me.spec.ts` (PR `claude/p4-delete-account`). The import line gains
  `AUTH_STORAGE_KEY` and `fakeSession` for the new delete-account tests; no existing test or
  assertion changes.
- 2026-12-16 · `e2e/session.ts` and `e2e/me.spec.ts` (PR `claude/p4-onboarding`). Client screens
  now send a client who hasn't onboarded to `/welcome`. `signIn` (and the delete-account tests' own
  sign-in) also record the client as onboarded on the device, as an installed app holds after its
  first sign-in, so tests about other screens land where they did; `signIn(page, { onboarded:
false })` gives a client who hasn't been through it. No test or assertion changes.
- 2026-12-16 · `supabase/tests/011_auth_schema_audit.sql`, `014_link_transitions.sql`,
  `020_today.sql`, `021_week.sql` (PR `claude/p4-ended-window`). A former coach now reads only
  health data recorded while the link was open. These fixtures ended links months ago but created
  the ended client's screening or rest day today, which no real client could do (an ended client is
  read-only). Each gains one line dating that row inside the link; no test or assertion changes.
- 2026-12-16 · `playwright.config.ts` (PR `claude/p4-live-e2e`). Adds the `live-chromium` and
  `live-webkit` projects for `e2e/live/*.spec.ts`, present only with `E2E_LIVE=1`; the existing
  projects ignore those files and are otherwise unchanged (same devices, retries, timeouts and
  test files). With `E2E_LIVE=1` the run uses one worker, as the live tests share one client.
- 2026-12-16 · `src/ui/PracticeCard.test.tsx` (PR `claude/p4-live-e2e`). The import line gains
  `DOUBLE_TAP_MS` for the new double-tap tests; no existing test or assertion changes.
- 2026-12-16 · `e2e/today.spec.ts`, "undo takes the tick back" (PR `claude/p4-live-e2e`). Flaky on
  WebKit under load, on main too (failed in 4 of 5 local loops of 25 runs; once in CI on this PR):
  an installed fake clock keeps moving with real time, so a slow runner could let the 5 s undo offer
  lapse before the tap. The clock is now paused once Today shows and stepped by hand (the sheet,
  its closing, then 3.5 s into the offer), and resumed after the tap. Same steps and assertions;
  315 of 315 runs pass.
- 2026-12-16 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/p5-flags`). The new
  `coach_client_summary` view joins the fuzzed relations (its own test checks every relation is
  fuzzed): one line in the relation table and its rule in the oracle (a coach's own links whose
  client's profile they may see). Lines only added: also a new section 5 and two assertions (plan 21
  → 23) checking the view's figures against the oracle for every actor. No existing assertion
  changes.
- 2026-12-16 · `e2e/coach.ts` (PR `claude/p5-roster`). The shared `routeCoach` helper now also
  answers the roster's `coach_client_summary` read with no rows, as the coach home loads the roster;
  without it the specs that check no unrouted call was made would see one. It also holds the
  roster's realtime WebSocket open unanswered, so no coach spec reaches a real local Supabase. Lines
  only added; tests that need rows or pulses route their own.
- 2026-12-17 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/points-db`). Two new RPCs join the
  fuzz, as its list check requires: `progress_days` is read by every actor about every other client
  (one more count in each read outcome, so the expected "nothing" strings gain a `0`), and
  `set_game_settings` is tried by every actor on every client with its oracle (a coach at AAL2 on an
  active or paused link, as for the rest allowance). Both names join the list of callable RPCs.
  Also new (plan 23 → 26): `progress_days` figures against the oracle for every allowed reader, its
  control, and a pin on the `client_settings` columns clients may write; the client-write oracle's
  comment now says settings means reminders and theme. Two fixture clients' consent grants are
  dated 18 months back (consent comes before anything recorded, and `progress_days` reads days
  before a grant as paused); `supabase/seed.sql` does the same for the seed clients. No assertion is
  removed or loosened.
- 2026-12-17 · `src/shared/points.test.ts` (PR `claude/protected-streak`). The property "showing up
  on one more day never shortens the streak" failed on a random seed (seed 127719845): the protected
  streak spent pause days as misses came, so showing up earlier in a month could use up the pause
  days a longer run needed later, and the best fell from 9 to 5. The rule now forgives the misses
  that keep a run going (the longest stretch where no month has more misses than the pause days),
  which the property and a new brute-force reference property agree on. One example assertion was written for
  the old greedy rule: 28 Nov – 6 Dec with misses on 2, 3 and 5 December now has a current streak of
  2 (3 and 5 December forgiven, so 4 and 6 count), not 1; its best (3) is unchanged. A new example
  pins the counterexample's shape. No assertion is removed or loosened.
- 2026-12-17 · `e2e/today.spec.ts` (PR `claude/today-escape-flake`). "Partly done from the
  practice's details" failed about 2 in 30 runs under load, on main as well. Radix's dialog works out
  whether it is the top layer during render, and it re-renders just after it mounts; an Escape sent
  in that window is ignored by every layer. A person can't press that fast, but the tests pressed
  Escape on the page the moment the sheet was visible. Three tests that do that now press Escape on
  the sheet itself, which waits until the sheet has stopped moving. Same steps and assertions;
  120 of 120 runs of a probe of the same steps pass; before, it failed several times in 120.
- 2026-12-17 · `e2e/client-detail.spec.ts` (PR `claude/coach-points`). Client detail now reads the
  client's streak settings, `progress_days` and the week starts of the link's reflections for its
  points section, so `openDetail` routes `client_settings`, `progress_days` and `set_game_settings` (lines
  only added; the first test still checks that nothing unrouted was asked). The check that the
  detail's reflections read starts at the twelve-week window now picks that read by its columns
  (`select=id,…`) instead of taking the last reflections read, since the points read every week's
  start too; it asserts the same filter. Eight tests added.
- 2026-12-17 · `supabase/tests/019_logging.sql`, `supabase/tests/024_voice_purge.sql`,
  `supabase/tests/025_ended_link_window.sql`, `supabase/tests/030_rls_fuzz.sql`,
  `supabase/functions/tests/voice_notes_test.ts` (PR `claude/voice-note-url`). The rule changed: the
  coach no longer reads voice-note files straight from Storage (the `voice_notes_objects_select_coach`
  policy goes, DECISIONS 2026-12-15); they play a note through `voice-note-url`, which signs a file
  only once `voice_note_to_play` says they may hear it. So the checks that the coach could read a
  file now check that they can't, and that `voice_note_to_play` gives them exactly the files they
  could read before (019: one file, and nothing for a note not yet uploaded; 024: only the note
  since agreeing again, not an earlier one; 025: the note from the ended link's time, not a later
  one). 019's policy list loses the dropped policy. The fuzz oracle says no coach reads
  `storage.objects` (a stricter rule), so its two coach controls ("may read some rows and not
  others", "reads every relation") leave that relation out; the RPC is fuzzed with the write RPCs
  (every actor on every client's latest note, succeeding exactly when the oracle lets them read
  it) and joins the pinned RPC list; a dead `'storage.objects'` in the voice-note branch goes. The Storage integration test's "the coach downloads it" step
  now checks the download is refused; `supabase/functions/tests/voice_note_url_test.ts` checks the
  signed URL plays. `e2e/client-detail.spec.ts`: `openDetail` routes the function and the signed
  file and returns them (one changed line); two tests added.
- 2026-12-17 · `supabase/tests/030_rls_fuzz.sql`, `e2e/client-detail.spec.ts` (PR
  `claude/coach-notes`). New relation `coach_notes`: the fuzz lists it (fixture notes by every coach,
  including one from the second coach's ended time with Ana, one on a withdrawn invite and one with
  no link), its oracle adds it to the relations clients never read (one changed line) and gives it
  its own read rule (the writing coach, while they have the person), and adds it to the coach writes
  allowed while the link is open (one changed line); four forged inserts are added. The blind update
  set its column to null, which a NOT NULL column refuses before any row is judged, so a blind
  update on such a column checked nothing; it now sets a constant for NOT NULL text columns (still
  reading no column; two changed lines and the comment). `openDetail` routes `coach_notes` and
  returns it (one changed line); five tests added.
- 2026-12-17 · `e2e/client-detail.spec.ts` (PR `claude/voice-can-play`). Client detail now reads each
  voice note's `mime_type`, to ask the browser (`canPlayType`) before offering Play, so the voice-note
  fixtures carry one: the first is now WebM, written over several lines instead of one, and the
  others MP4 (lines added). Same notes otherwise; every assertion unchanged. One test added.
- 2026-12-17 · `scripts/checks/checks.test.ts` (PR `claude/coach-strings-lazy`). The import line also
  names the new `coachKeysOutsideCoach` (one changed line); every existing test unchanged, one added.
- 2026-12-17 · `e2e/client-detail.spec.ts` (PR `claude/coach-health`). The page and the brief now read
  the client's screening versions, so `openDetail` routes `screenings` and `mark_health_seen` and
  returns their state (`health`), added to its one return line (one changed line). Every existing
  assertion unchanged; four tests added.
- 2026-12-18 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/ended-coach-consents`). The rule changed:
  an ended link's coach reads only the health-data and voice-note consents, and not the client's
  settings (the game settings in force are kept on the link). The oracle's one line for settings and
  consents becomes those rules (one changed line, rules added), and a fixture adds a reminders
  change Nuno makes after his link ends. Each old policy, put back, fails the read check.
- 2026-12-18 · `supabase/tests/032_roster_pulse.sql` (same PR). `plan` 39 → 40 for one added test: an
  ended link's coach hears nothing of a reminders change (one changed line).
- 2026-12-21 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/programme-rpcs`). Three new write RPCs
  (`revise_programme_item`, `end_programme_item`, `start_programme`) are fuzzed like the others: the
  list of write RPCs tried and the pinned list of callable RPCs each name them, and the comment
  above the oracle describes their rules (three changed lines); the oracle's `case` gains their
  rules before its `end` (lines added). Every existing case and assertion unchanged.
- 2026-12-21 · `supabase/tests/018_programmes.sql` (PR `claude/programme-rpcs`). "One active programme
  per client" now starts its second live programme tomorrow instead of today (one changed line): a
  programme goes live only from the client's today or later, and the client's London date runs a day
  ahead of the database's UTC date for an hour each night in summer, when the new rule would answer
  first. The assertion (23505 from the one-live-programme index) is unchanged.
- 2026-12-21 · `supabase/functions/tests/record_completion_test.ts` (same PR). The live programme that
  started five days ago is made with the local service key instead of the coach's token (one changed
  line, plus the key read and checked): the coach can no longer start a programme before the client's
  today. Every assertion unchanged.
- 2026-12-21 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/usage-panel`). The pinned list of RPCs
  the API roles can call gains `usage_summary` (one changed line, one added): it returns
  project-wide figures (sizes in whole MiB) to a coach at AAL2 only, accepted with one coach
  (DECISIONS, "Before a second coach account"), and `039_usage.sql` tests who may call it. The
  assertion is unchanged.
- 2026-12-21 · `e2e/points.spec.ts` (PR `claude/usage-panel`). "leaving Today before a card shows
  keeps it for next time" was flaky on CI: it stops the clock 50 ms after the tick, and the points
  total updates on timers, so on a slow runner the total could stay at 440 while the clock stood
  still. The check for "450 points" now moves the stopped clock on 10 ms at a time until it shows
  (one changed line becomes a poll), far short of the card's 700 ms wait. The assertion and the rest
  of the test are unchanged.
- 2026-12-21 · `supabase/tests/020_today.sql` (PR `claude/sessions-schema`). The pinned list of the
  export's sections gains `sessions` (one changed line): Download my data now includes the client's
  sessions (not the coach's notes on them, which `040_sessions.sql` checks). The assertion is
  unchanged.
- 2026-12-21 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/sessions-schema`). The new `sessions`
  and `session_notes` tables are fuzzed like `coach_notes`: the oracle's list of coach-only tables
  and its coach-notes rule name them, and the comment above `may_write` and its list of what a
  coach writes while coaching is open include them, and a session from a deleted link is out of
  its coach's sight (changed and added lines in the oracle); the pinned list of writes
  that never land gains `public.sessions delete` (a line added); the loop that tries every coach
  write on every programme, item and practice also takes sessions and session notes (its comment and
  relation list change: three lines). Fixtures, relations and forgeries are added. Every existing
  case and assertion unchanged.
- 2026-12-21 · `e2e/client-detail.spec.ts` (PR `claude/coach-sessions-ui`). The helper that opens a
  client's page also returns the fake sessions back end it sets up (`sessions` added to its return
  object: one changed line), for the new sessions tests. Every existing test and assertion unchanged.

- 2026-12-22 · `e2e/coach-gate.spec.ts` (4 lines), `e2e/coach-routing.spec.ts` (1),
  `e2e/roster.spec.ts` (3), `e2e/client-detail.spec.ts` (1) (PR `claude/coach-polish`). The coach
  home's h1 is now "Clients" (it was "Coach"), and it names the roster, whose own h2 "Clients" is
  gone; "Past clients" moves up from h3 to h2 so the headings don't skip a level. The checks look for
  the level-1 "Clients" / "Clientes" heading and the level-2 "Past clients" instead. Where a check
  used the roster's own heading to show the roster had rendered (`client-detail.spec.ts`, and the
  first roster test), a new line checks the "Clients" region the title names. No lines lost.
- 2026-12-22 · `supabase/tests/030_rls_fuzz.sql` (PR `claude/fuzz-programme-link`). The oracle's rule
  for a client reading programmes and programme items gains the link test the rules give (from a
  coach they have or had: not a withdrawn invite's, nor a deleted link's): two changed lines, and a
  comment. Before, it checked only owner and not draft, so it allowed more than the policies and the
  reads couldn't catch a policy that dropped the link test. New fixtures (C2's published programmes
  for Sam, under the withdrawn invite, and for B0, under no link) make the difference visible: with
  the old rule the clients' read control (B0's) fails. A new assertion checks that the coach's own
  schedule for these clients carries none of their ticks or rest days. Every existing case and
  assertion unchanged.

- 2026-12-22 `e2e/client-detail.spec.ts` (a private note on a session): the check that "Note saved."
  is said again as a new node now polls, like `e2e/me.spec.ts`'s. The note text shows at once
  (optimistic) and the announcement changes only when the save returns, so the old node, with the
  same words, could still be there (3 failures in 20 runs on main). Same assertion, no lines lost.

- 2026-12-22 · `e2e/points.spec.ts` (PR `claude/bundle-split`). "a tick made offline counts at once,
  on Today and on Me" went offline as soon as Today showed, then opened Me. Me's code is now its own
  chunk, fetched once Today is idle; on a device the service worker keeps it, but Playwright's WebKit
  has no service worker, so the test failed whenever the chunk hadn't arrived yet (once in CI). It now
  waits for Me's chunk before going offline, as `e2e/route-error.spec.ts` does. Lines added only;
  every assertion unchanged.

- 2026-12-22 · `e2e/me.spec.ts` "Delete my account › asks twice, can be kept at either step, then
  deletes and signs out" (PR `claude/delete-test-clock`). The test checks that a tap the moment the
  last question appears is ignored (the app ignores taps within 700 ms, the end of a double tap). It
  installed Playwright's clock but let time flow, so on a loaded machine more than 700 ms passed
  before the tap, which then counted: 17 of 50 failed with ten workers, on main. The clock now stands
  still from just before the last question, so the tap lands at the same instant, as the test means.
  It then checks a tap at 690 ms is still ignored and one at 710 ms counts (the single `runFor(800)`
  became `runFor(690)` and `runFor(20)`), and lets the clock run again for the deletion and sign-out.
  No assertion changed or removed; lines only added.

- 2026-12-23 · `e2e/calendar-feed.spec.ts` "Me: calendar feed › turning it on shows the link once,
  to open in the calendar or copy" (PR `claude/calendar-date-test`). After a reload the test expects
  "since 22 December 2026", but the app dates a new link by the device's clock
  (`src/client/calendar/data.ts`), so from 23 December the test failed on main and every branch. The
  browser's clock is now set to 22 December at the start of the test. Two lines added; no assertion
  changed.

- 2026-12-23 · `supabase/tests/030_rls_fuzz.sql` (branch `claude/supplements`, DECISIONS 2026-12-23
  "Supplements"). The new read RPC `supplement_days` joins the fuzz, as every API-reachable RPC must:
  it is added to the list of RPCs, to the read RPCs tried against every other client (so the expected
  "says nothing" outcome gains one more `0`: `0 0 0 0` → `0 0 0 0 0`, `0 0 0 0 false` →
  `0 0 0 0 0 false`), and to "a coach who no longer has the person" (with a fixture: a supplement C2
  recommended Sam in 2025, taken once). The roster oracle's "last activity" now leaves out a supplement
  taken, as the roster does (a supplement is not practice). Fixtures added: a supplement and a tick on
  the deleted link's programme (B0) too, and supplements with ticks for Lucía (paused) and Nuno (ended
  today). Two new Figures assertions compare `supplement_days`' taken days with the oracle for every
  allowed reader (paused link, a client after the link ended, a coach within an ended link's window),
  with a control; the plan goes from 28 to 30. Four existing lines changed in place (the plan, the two
  RPC lists and the "no longer has the person" check, each extended), no assertion removed or
  loosened.

- 2026-12-23 · `supabase/tests/056_supplements.sql` (branch `claude/supplement-amounts`, RLS re-audit of
  supplements, DECISIONS 2026-12-23 "Supplement amounts in both languages"). `revise_programme_item`
  now refuses an amount in one language only (22023): taking one and filling the other from the item
  stored a different dose per language. Test 49 ("a new amount for a supplement under way is a new
  version") called it with only `'300 mg'`, which encoded that bug (the new version was `300 mg` /
  `200 mg`); it now passes the Spanish amount too (`'300 mg', '300 mg'`). One line changed in place;
  what it asserts (a new version, its id, and test 50's amount and dates) is unchanged. The one-language
  refusal itself is tested in the new `057_supplement_amounts.sql`.

- 2026-12-23 · `e2e/refused-writes.spec.ts` "Refused writes on Today › giving the health-data consent
  again in Me opens ticks again" (branch `claude/refused-writes-race`). Flaky on main: under one CPU it
  failed 25 of 32 runs (WebKit and Chromium). After the tick the test looked for the orbit ("1 of 1
  practice done today") straight away, which raced two things. (1) The feeling sheet rises 150 ms after
  a tick and, being modal, hides the page behind it from the accessibility tree (as `today.spec.ts`
  asserts); the failure snapshots held only the dialog. (2) This file's `routeToday` answered
  `todays_items` with the same list every time, so the reload the app makes after an accepted tick
  brought back "not done" and the orbit rightly went back to "0 of 1". The test now waits for the
  sheet, closes it with Escape and waits for it to go before checking the orbit, as `today.spec.ts`
  does; and the default (accepting) answer to `record_completion` now stores the tick, so later reads
  of `todays_items` show it, as `today.spec.ts`'s mock does. Only this test ticks with the default
  answer; the tests that pass their own refusal are unchanged. No assertion changed or removed. After
  the change: 32 of 32 on each project under `taskset -c 0`.
- 2026-12-24 · `e2e/touch.spec.ts` "touch › tabs slide in from their side without getting in the way
  of navigation or focus": the check of each tab's transition class now waits for it
  (`expect.poll`) instead of reading it once. The test's own recorder writes the class just after the
  transition's update resolves, so a read straight after the heading appears could see the empty
  placeholder. Same assertion, same expected class for every step; nothing removed. (The failure in
  release 1.0.1's Chromium run, 51478925194, was a real fault this test caught, fixed in the app:
  DECISIONS 2026-12-24.)
- 2026-12-24 · `scripts/configure-auth.test.ts`: the two import lines at the top now also import
  `readFileSync` and `dirname`, for the new tests on the repository's email templates. No test or
  assertion changed.
- 2026-12-24 · `e2e/today.spec.ts` "an undo offer held under the pointer keeps “not done yet”
  unsent": the fake clock now moves 30 s at a time (90 s in all, as before), each step once the
  untick's renewed minute-long hold is stored in IndexedDB. Moving it 90 s at once could let the
  queue judge an older stored hold (7 s, or the last renewal) against a clock already past it, and
  send the untick (failed once locally and once on WebKit in CI). Nothing removed; same assertions.
- 2026-12-24 · `src/coach/roster/roster.test.ts`: the import line now also imports
  `PULSE_MAX_WAIT_MS`, for the new test that a burst of pulses that never settles still refetches.
  No test or assertion changed.
- 2026-12-24 · `supabase/tests/030_rls_fuzz.sql`: app membership (DECISIONS 2026-12-24) joins the
  fuzzed write RPCs. `set_app_member` is added to the RPC list, to `rpc_write` and `rpc_may` (only
  the coach of an active or paused link, at AAL2) and to the rounds, and the comment above `rpc_may`
  names it. Nothing is removed or loosened; the edited lines only add the new RPC.
- 2026-12-24 · `e2e/client-detail.spec.ts` (`routeStatus`): the link read back after a lost answer
  now asks for `status,member_since`, so the helper answers any read-back whose `select` starts with
  `status` (it matched `status` exactly, so the read-back fell through to an empty answer and the
  lost-answer test passed only through the refetch), returns the membership with it, and answers
  `set_app_member` from the same list of answers. Its summary carries `member_since`. No assertion is
  removed or loosened; the lost-answer test now exercises the read-back again.
- 2026-12-24 · `supabase/tests/030_rls_fuzz.sql`: Priya and paused Lucía are app members in the
  fixtures (so every oracle runs over member links), and `set_app_member(..., false)` joins the write
  rounds as `unmember`, with the same oracle.
- 2026-12-24 · `e2e/today.spec.ts` ("DAY 3 · 90" → "DAY 3 OF 90") and `e2e/sessions.spec.ts`
  ("Cancelled · 10:00–10:50" → "10:00–10:50 · Cancelled"): polish round. Today's day line now says
  what the second number is, and a session's status always follows its time, as "Done" already did.
  Same assertions on the new wording; nothing removed or loosened. The two day-line lookups in
  today.spec.ts are now `exact` (case-sensitive), since the shown line and the spoken one differ only
  in case and a loose lookup finds both.
- 2026-12-24 · `e2e/invite.spec.ts`: three tests now wait for the coach home's first load (the
  roster's "Invite your first client below.") before typing, as the first test already waits for its
  heading. On a loaded WebKit (CI, and locally with 8 workers: 1 in 24 on main, 3 in 24 on the polish
  branch) a name typed in the same instant the form first appeared was lost, so the invite went out
  without a name and the expected message never came. Lines added only; no assertion removed or
  loosened. With the wait: 48 of 48.
- 2026-12-24 · `e2e/programme.spec.ts` ("shows the live programme…"): two lines added, checking that a
  programme with one practice (the Spring draft) shows no Up or Down buttons but still its Edit.
  Nothing removed or loosened.
- 2026-12-25 · `e2e/voice.spec.ts`, `e2e/today.spec.ts`, `e2e/supplements.spec.ts`,
  `e2e/coaching-ended.spec.ts`, `e2e/me.spec.ts`: the copy they look for no longer names the coach
  (the coach's request: "Send to Grant" is now "Send", "Note for Grant" is "Note for your coach", and
  so on). The same assertions, with the new words; the Send button is matched exactly, so it can't
  match another button. Nothing removed or loosened.
- 2026-12-25 · `e2e/welcome.spec.ts`, `e2e/coach-gate.spec.ts`, `e2e/coach-routing.spec.ts`: the same
  change. The coach's photo slot is labelled "Your coach", and the heading a client sees in the coach
  area reads "This area is for your coach". The same assertions, with the new words. Nothing removed
  or loosened.
- 2026-12-26 · `supabase/tests/019_logging.sql` (storage has exactly these policies) and
  `supabase/tests/057_supplement_amounts.sql` (authenticated inserts and updates exactly these practices
  columns): the pinned lists gain the practice-recording policies and the guided-practice columns
  (DECISIONS 2026-12-26), which `059_practice_guides.sql` tests. Names added only; none removed (019's
  description now says files are played through signed URLs, which is true of both buckets).
- 2026-12-26 · `supabase/tests/030_rls_fuzz.sql`: the fuzz covers the new `practice-audio` bucket.
  Its files join the fuzzed rows and the coaches' every-write pass, the oracle says who may read and
  write them, the bucket list names it, `practice_audio_to_play` is tried by every actor on every
  practice with a recording, and two new controls check the fixture (plan 30 → 33). Nothing removed or loosened. Planted: a
  client rule open to every file, and a coach delete rule without the folder test; the fuzz failed on
  both.
- 2026-12-26 · `scripts/deploy/smoke.test.ts` ("checks the app's preflight for exactly the functions
  the app calls"): the list gains `practice-audio-url`, which the app calls from the next PR (the
  practice sheet's recording player). Nothing removed.
- 2026-12-26 · `scripts/headers.test.ts` ("names the build's own Supabase project, never a wildcard"):
  `media-src` now allows `blob:`, so a practice's recording, downloaded once and kept on the device,
  plays from a Blob URL (DECISIONS 2026-12-26). The line that banned `blob:` anywhere now checks that
  the only directive naming it is `media-src`, exactly as expected; scripts, workers, images and
  connections still can't use it.
- 2026-12-26 · The practice and supplement cards are now a card that opens and a round tick (or square)
  that logs (option B, the coach's choice; DECISIONS 2026-12-26), so tests that found "the card" and
  tapped it to tick now find the tick, and those that opened details through "About …" tap the card.
  Same assertions, new locators: `e2e/today.spec.ts`, `e2e/touch.spec.ts` (the press test presses the
  tick; the next-practice mark is read on the card), `e2e/depth.spec.ts`, `e2e/voice.spec.ts`,
  `e2e/points.spec.ts`, `e2e/headers.spec.ts`, `e2e/refused-writes.spec.ts`, `e2e/supplements.spec.ts`,
  `e2e/live/ticks.spec.ts` (its own tick locator, `e2e/live/backend.ts` unchanged), `src/ui/PracticeCard.test.tsx` and `src/ui/controls.test.tsx` (each card now
  takes the tick's name, `tickLabel`). Text on a card is read on the card, not the tick. In
  `controls.test.tsx` the two name tests now check both buttons: the tick keeps "Done: Yoga" ticked and
  queued, and the card's own button keeps "Yoga, 20 minutes" with the queued note as its description,
  not its name. Nothing removed or loosened; new tests in `e2e/guides.spec.ts` (and a guided practice
  under the deployed headers in `e2e/headers.spec.ts`), `src/client/today/Guide.test.tsx`,
  `src/client/today/recording.test.ts`, `src/adapters/{wakeLock,chime,player}.test.ts` and
  `PracticeCard.test.tsx`.
- 2026-12-26 · The coach's practice editor now writes the guide too (DECISIONS 2026-12-26, "The coach
  sets the guide"), so three existing tests that pin exactly what a practice holds gain its fields:
  `src/shared/library.test.ts` (`rowOf`'s exact row gains the guide's empty columns; the `practice()`
  helper gains the guide's empty fields; the property test spreads `emptyDraft()` under the fields it
  generates, so each draft is whole) and `e2e/library.spec.ts` (the exact insert body gains the
  guide's empty columns). Same assertions, nothing removed or loosened; new tests in
  `src/shared/library.test.ts` ("the guide", `recordingFile`) and `e2e/library-guide.spec.ts`.
- 2026-12-28 · Video notes (DECISIONS 2026-12-28): `voice_notes` rows with a video type, their files in
  their own `video-notes` bucket. `supabase/tests/019_logging.sql`: the storage policy list gains the
  three video-note policies (the voice-notes bucket test is unchanged). `supabase/tests/024_voice_purge.sql`:
  the voice-only helpers became helpers by kind, so its calls name the kind
  (`app.note_withdrawn(…, 'voice_notes')`, `app.coach_hears_note(…, 'audio/mp4')`); same checks.
  `supabase/tests/030_rls_fuzz.sql` gains a video note per client with an open link (inserted before
  the voice notes, so the write RPCs still aim at a voice note), two more (Nuno's, Ana's expired one),
  video consent rows, a forged video note, the oracle's consent by the note's type and the 30 days,
  `note_file_to_play` (exact bucket and file per actor) and the new bucket in its list.
  `supabase/functions/_shared/delete_account_test.ts`: the fake listing in the time-limit test passes
  the bucket on. `supabase/functions/_shared/purge_voice_notes_test.ts`: the purge now removes each
  batch's files from both buckets and then sweeps files no note names, so the recorded steps gain a
  line per bucket and the orphan look, the result gains `orphans: 0`, and the step count after rows
  that won't go is one more; same checks. `supabase/functions/tests/voice_purge_test.ts`: the
  function's answer gains `orphans: 0`. Nothing removed or loosened. New tests in `supabase/tests/060_video_notes.sql`,
  `supabase/functions/tests/video_notes_test.ts`, and new tests appended to
  `supabase/functions/_shared/voice_note_url_test.ts`, `supabase/functions/_shared/delete_account_test.ts`,
  `supabase/functions/_shared/retention_test.ts`, `supabase/functions/tests/voice_note_url_test.ts`
  and `supabase/functions/tests/delete_account_test.ts` (two steps: a video note, then its folder
  emptied).

### 2026-12-28 · video notes, client and coach UI

- `src/adapters/recording.test.ts`: its import line also names the new video functions
  (`canRecordVideo`, `openCamera`, `recordVideo`); no existing test changed. New tests appended there
  and to `src/adapters/voiceOutbox.test.ts`, `src/client/me/export.test.ts`,
  `src/coach/client/voice.test.ts` and `e2e/client-detail.spec.ts`; new files
  `src/shared/videoNote.test.ts` and `e2e/video.spec.ts`. Nothing removed or loosened.

### 2026-12-28 · fact of the day (DECISIONS 2026-12-28)

- `src/shared/quotes.test.ts`: the lines are now findings from research with a source each, so the
  length check allows a finding with its numbers (110 characters in English, 125 in Spanish, was 70)
  and the test also checks that every line ends a sentence, names its source and links its paper by
  DOI; the any-list property builds rows with the two new fields. No check removed.
- `e2e/launch.spec.ts`: the line now stays 8 s (was 5.5 s), long enough to read a finding and its
  source, so "goes by itself" waits 7 s (still there), then 1.1 s more (gone), where it waited 5.6 s;
  it also checks the source beneath. New test appended to `src/app/launch.test.ts`. Nothing removed.
- `src/app/launch.test.ts`: the status that is set once a quote is shown now sits on the finding and
  its source together (`.launch-words`), so a screen reader hears the source too; the assertion names
  that element where it named `.launch-quote`, and the shared fixture now has the same markup as
  `index.html` (the finding and its source inside `.launch-words`). Same check, one element wider.

### 2026-12-28 · the saved theme inlined (DECISIONS 2026-12-28, first paint)

- `scripts/headers.test.ts`: the CSP's `script-src` now names, besides `'self'`, the hash of the one
  inline script (the saved theme, set before the first paint), so the exact directive it expects
  carries that hash, and a new line checks the hash's shape. Inline scripts are still refused otherwise
  (`e2e/headers.spec.ts`, unchanged). Nothing removed.

### 2026-12-28 · points from the client deep test (DECISIONS 2026-12-28)

- `src/shared/points.test.ts`: "a rest day earns its own points…" expected a rest day with every
  practice done to earn the rest day's 5 in place of the full day's 10 (35), the very rule that took
  points away when a rest day followed a full day (930 to 925). It now expects the full day's bonus to
  stay (40), and gains a line for a rest day with practice partly done (still 5 more); renamed to
  say so. New tests appended there (930 stays 930; a property: a rest day never lowers a day). Nothing
  removed or loosened.
- `e2e/week.spec.ts`: Week's orbit is named "This week: 3 of 6 practices done and 1 partly done"
  where it said "4 of 6 practices done": its fixture has Thursday partly done, which the orbit now
  draws and names as partly done. Same check, the new wording.
- `supabase/tests/030_rls_fuzz.sql`: a fixture feeling that says a recording went with it
  (`feedback.spoken`) on Ana's latest past day with no other feeling; the progress oracle counts a
  feeling with `spoken` as a note, as `progress_days` now does (the oracle written from the rule, not
  the function); and a control that this feeling is that day's note for Ana and her coach (plan 34 to
  35). The rest of the oracle and every assertion are as they were. Adding the column shifts which
  writable column the seeded random update rounds pick, as any new column does.
- New tests appended to `src/shared/queue.test.ts`, `src/shared/week.test.ts`,
  `src/shared/orbit.test.ts`, `src/adapters/sync.test.ts`,
  `src/ui/Orbit.test.tsx`, `src/ui/PracticeCard.test.tsx`, `e2e/points.spec.ts`,
  `e2e/today.spec.ts`, `e2e/voice.spec.ts` and `e2e/video.spec.ts`; new files
  `src/client/orbitLabel.test.ts` and `supabase/tests/061_spoken_notes.sql` (and
  `supabase/migrations/20270123150000_spoken_guard.sql` behind its new cases).

### 2026-12-28 · client fixes after the deep test (DECISIONS 2026-12-28, "Client fixes after the deep test")

- `e2e/sessions.spec.ts` ("keeps to the zone in their settings, says so, and speaks Spanish"): the
  Spanish zone hint now reads "Zona horaria: …, según tus ajustes en Yo." (it read "Las horas son de
  la hora de …", which doubled "hora"), so the expected pattern names the new wording. Same check: the
  zone by its name for people and its city, never its id. Nothing removed; new tests appended.
- `e2e/client-detail.spec.ts` ("in Spanish, with dark mode"): the coach's feed in Spanish now reads
  "Saludo al sol · se sintió con soltura" (it read "· ánimo ligero"): the Spanish feelings no longer
  depend on gender and the feed's line changed to fit them. Same check, the new words.

### 2026-12-28 · coach deep-test fixes (DECISIONS 2026-12-28, coach area)

- `e2e/client-detail.spec.ts`: "Each practice, last 28 days" no longer counts a practice not done yet
  today as missed (the day is still open), so the fixture's box breathing reads `1 of 6` where it read
  `1 of 7`. Its `openDetail` helper also answers the rest-day reads and `set_rest_allowance` (the
  `client_settings` route answers the streak settings as before), and returns `rest`, written over
  several lines. The attention flag now reads "Voice or video note waiting" (it counts video notes
  too, and a video isn't heard), in two assertions. New tests appended. Nothing removed or loosened.
- `e2e/roster.spec.ts`: the same flag text, in two assertions; new lines pin the next session's
  one date shape. Nothing removed.
- `e2e/supplements-coach.spec.ts`: its `open` helper takes `onlyTodayOpen` (a supplement new today,
  not taken yet) for a new test; with it unset the routes answer as before. Nothing removed.
- `e2e/bookings.spec.ts`, `e2e/library-guide.spec.ts`, `e2e/programme.spec.ts`: new tests only.

### 2026-12-28 · the smoke wait asks as a visitor does (DECISIONS 2026-12-28, the app's domain)

- `scripts/deploy/smoke.test.ts`: its import line also names `SHELL_REQUEST`, for the new test that
  pins the wait and the check to the same request. No existing test changed or removed.

### 2026-12-28 · Spanish loads as its own chunk (DECISIONS 2026-12-28, the Spanish strings)

- `src/app/preferences.test.ts`: two tests read `i18n.language` straight after a switch to Spanish
  (or back). Spanish now loads as a chunk first, so those three assertions wait for it
  (`vi.waitFor`) and the tests became `async`. Same expectations, nothing removed.
- `src/i18n/locale.test.ts`: "starts in the language chosen on this device" awaits `i18nReady`
  before checking the language, and also checks a Spanish string. Nothing removed.

### 2026-12-28 · The offline Week test uses the partly-done wording (PR #170, after #169 merged)

- `e2e/week.spec.ts`: "offline, it says the week will show once back online, then shows it" (added
  by #169 while this PR was open) named Week's orbit "This week: 4 of 6 practices done", counting
  Thursday's half-done practice as done. Its data is the same as the test at line 180, so it now
  expects the same name, "This week: 3 of 6 practices done and 1 partly done". Nothing removed.

### 2026-12-29 · Onboarding's install step has a way forward

- `e2e/welcome.spec.ts`: "a new client is welcomed…" and "declining health consent…" left the
  install step by "Not now". Without the browser's install offer (as in these tests) the step's
  button is now "Continue" (with the offer: "Install the app" and "Not now"), so both click
  "Continue". Nothing removed; new tests cover the offer, Not now, a dismissed dialog, an install from
  the browser's menu, focus, and the browser's own bar once onboarding is done.

### 2026-12-29 · profile photos (DECISIONS 2026-12-29)

- `supabase/tests/062_profile_photos.sql` is renamed `supabase/tests/063_profile_photos.sql` (the coach-email
  change has its own `062`). It is new in this change, so nothing that was on `main` moves.
- `supabase/tests/011_auth_schema_audit.sql`: three assertions on `profiles.avatar_path` written
  directly by the client. The API roles can no longer write the column (`set_my_photo` checks the
  file), so the two refused paths now fail with 42501 (no privilege) where they failed with 23514
  (the old check), and the path that was accepted (`a1/me.jpg`) is now refused too, with 42501: the
  app's own name for a photo is `{user id}/{uuid}.jpg`, and the stricter check is tested in `063`.
  Same three cases, none removed.
- `supabase/tests/019_logging.sql`: the exact list of `storage.objects` policies names the four
  profile-photo policies, and its description says so. Still exact; nothing removed.
- `supabase/tests/030_rls_fuzz.sql`: the plan grows by one (a control that photos were seen); the
  bucket list and the RPC list name `profile-photos` and `set_my_photo`; the oracle gains the photo
  rules, and the forged inserts a photo in each actor's own folder. Additions only.
- `scripts/headers.test.ts`: the CSP's `img-src` now allows `blob:` (a photo is shown from an object
  URL, never from a link). The assertion on `img-src` names `blob:`, and the one that pinned `blob:`
  to `media-src` alone now pins it to `img-src` and `media-src`. Still exact; nothing loosened
  beyond that one source.
- `src/client/me/export.test.ts`, `supabase/functions/_shared/{purge_voice_notes,delete_account,retention}_test.ts`:
  new tests only.

### 2026-12-29 · coach-notify is called from the browser (DECISIONS 2026-12-29, the coach's email updates)

- `scripts/deploy/smoke.test.ts`: "checks the app's preflight for exactly the functions the app
  calls" lists the functions the app calls with `functions.invoke`; Notifications now calls
  `coach-notify` (a code for another address, a test email), so the list names it too and the smoke
  check also tests that function's preflight. Nothing removed.

### 2026-12-29 · Every coach email address needs a code (DECISIONS 2026-12-29, coach email updates: follow-ups)

The sign-in address shortcut (`use_sign_in_email_for_updates`) is gone: with Auth's autoconfirm on,
`email_confirmed_at` may not prove an email change, so the sign-in address needs a code like any other.

- `supabase/tests/062_coach_email_updates.sql`: the tests that used the shortcut now ask for a code and
  confirm it (Zoe's sign-in address, and Cora's typed in upper case, which now waits for its code; a
  `codes_sent` reset keeps the hourly-cap test counting as before). The privilege list drops the
  removed RPC, and a `hasnt_function` test says it is gone. The refusals that called it (the coach at
  AAL1, a client) now call `confirm_coach_email` and `set_coach_email_settings`; the unconfirmed
  coach's refusal now checks that the sign-in address is still offered to fill in. Nothing else
  removed; the plan grows from 130 to 150 (the new follow-up tests: re-saving ends a waiting code, no
  news lost, unheard notes counted again).
- `supabase/tests/030_rls_fuzz.sql`: the RPC list no longer names the removed RPC.
- `src/coach/notifications/data.test.ts`: "a refusal (no longer at AAL2) asks to sign in again…"
  checked the error mapping through `toSignInAddress`, now removed; the same four answers are checked
  through `saveSwitches`. "the sign-in address is confirmed at once" is now "the address already
  confirmed is confirmed at once" (same assertions).
- `supabase/functions/_shared/coach_notify_test.ts`: "a code: the sign-in address needs none…" is
  renamed "a code: the address already confirmed needs none…" (same cases).
- `supabase/functions/tests/coach_notify_test.ts`: the clean-up no longer calls the removed RPC (the
  coach stays on the confirmed test address, everything off); a new step checks that asking again for
  the confirmed address sends nothing.
- `e2e/notifications.spec.ts`: "@core the sign-in address needs no code…" is now "@core the sign-in
  address is confirmed with a code too…": the button sends a code to the sign-in address (the request
  checked), the code is typed and confirmed, then the same checks follow; the later "no request to
  coach-notify" check now expects that one request. The route for the removed RPC is gone.

### 2026-12-29 · Practice demo videos (DECISIONS 2026-12-29, practice demo videos)

A practice can carry a demo video (`practices.video_path`, the private `practice-video` bucket).

- `supabase/tests/019_logging.sql`: the pinned list of storage policies names the three demo-video
  policies (insert, read and remove, the coach's own folder at AAL2), and its description says so.
  Names added only; none removed.
- `supabase/tests/057_supplement_amounts.sql`: both pinned lists of the columns a coach may write on
  `practices` name `video_path`. Names added only; none removed.
- `supabase/tests/030_rls_fuzz.sql`: the fixtures give each coach's recorded practices a demo video
  (row and file) and one file no practice names; the oracle reads and writes `practice-video` as it
  does `practice-audio`; the bucket list, the forged rows, the controls and the RPC list gain the
  demo videos, `practice_video_to_play` is tried by every actor on every practice with a video, and
  the plan grows from 36 to 39. Nothing removed.
- `src/shared/guide.test.ts`, `src/shared/library.test.ts`, `src/client/today/Guide.test.tsx`: the
  exact guide and practice objects carry the new `video_path` / `videoPath` (null). Lines added only.
- `e2e/library.spec.ts`: "@core adds a practice in both languages…" checks the exact row written;
  it now carries `video_path: null`. One line added; nothing removed.

### 2026-12-29 · A reload's check asked mid-navigation (PR #182, sign-in arrives drawn)

- `e2e/route-error.spec.ts`, "a screen whose code cannot load says so calmly and offers a reload":
  the poll that waits for the reloaded page (no `before` mark) called `page.evaluate`, which throws
  when it lands while the reload is replacing the page ("Execution context was destroyed"), and
  `expect.poll` doesn't retry a callback that throws. It failed that way once on CI's WebKit (PR #182,
  shard 2/2), the reload having happened. The call now counts that moment as "not reloaded yet" and
  asks again; the test still passes only once a new page answers with no mark, on `/week`. Nothing
  removed from what it checks.

### 2026-12-29 · `/join` is revalidated on every load (PR #182, sign-in arrives drawn)

- `scripts/headers.test.ts`, "writes a file Pages reads…": the exact list of `_headers` rules now
  includes `/join` (between `/` and `/sw.js`), and `/join` joins the paths checked for
  `Cache-Control: no-cache`. Nothing removed from what it checks.

### 2026-12-30 · WebKit e2e flakes: first view transition, a clock race, a hidden tick, an early Escape (PR claude/points-leave-flake)

- `e2e/points.spec.ts`, "leaving Today before a card shows keeps it for next time": the clock is
  paused a second ahead (`pauseAt(now + 1000)`, as `voice.spec.ts` does) instead of 50 ms: on a
  busy machine reading the page's clock and pausing it took longer than 50 ms and Playwright refused
  with "Cannot fast-forward to the past" (12 of 30 and 9 of 40 runs locally with two to four cores kept busy). The pause is
  still before the tick. And the clock now resumes once Week's heading is up rather than right after
  the tap, as the test's own comment says ("time stands still from the tick until Today has gone"):
  resuming first let the card's 700 ms wait run while WebKit held the page for its view transition,
  racing Today's unmounting. Nothing removed; the same assertions in the same order.
- `e2e/points.spec.ts`, "when the points can't load, Today works as before…": the check that the tick
  landed (`aria-pressed`) now looks in the hidden part of the accessibility tree too (`includeHidden`).
  The feeling sheet rises 150 ms after the tick and is modal, so when the check came later than that
  (12 of 20 runs at six workers locally) the card was out of the tree and the check found nothing.
  Same card, same attribute.
- `e2e/today.spec.ts`, "a practice partly done…": Escape is pressed once the feeling sheet has risen
  fully into view (`toBeInViewport({ ratio: 1 })`), not as soon as it counts as visible. It is visible
  from the frame it is added, still below the screen, and until it has registered as the topmost
  layer (its effects, a few renders later) Escape goes to the practice's details, already closing;
  on a slow CI WebKit run the Escape was lost that way and the sheet stayed. A key sent in the frame
  the sheet is added is lost locally too; 16 ms later it closes it. One wait added; nothing removed.
- `playwright.config.ts`, new `e2e/webkit-warm-up.setup.ts`: a setup project the WebKit project depends
  on, one tab change in a browser of its own so Mesa compiles its view-transition shaders before any
  test taps a tab (DECISIONS 2026-12-30). It asserts only that the tap happened. No test's timeout,
  retry or assertion changes.

### 2026-12-30 · The recording's failure line on one line (PR claude/record-practice)

- `src/client/today/Guide.test.tsx`, "says why when it can’t, and tries again from the same button" and
  "a file that won’t play says so, lets go of the screen and of the kept copy":
  the expected status changes from "The recording didn’t load. Try again in a moment." to "The
  recording didn’t load." The copy changed (design check of PR #151): at 390 px the longer line
  wrapped to two and the practice's sheet grew 26 px as it failed, and the button beside it already
  says Try again. Both checks now match the whole line (`/^…$/`), where before they matched a part
  of it, so they are stricter, not looser. Same element, same moment.

### 2026-12-30 · The client guide film at /guide (PR claude/guide-video-invite)

- `scripts/headers.test.ts`, "writes a file Pages reads…": the exact list of `_headers` rules now
  ends with `/films/*` (the guide film's day-long cache). The list is written one rule a line, so
  the old one-line list is replaced. Nothing removed from what it checks; a new test checks the new
  rule's value.
- `supabase/functions/_shared/invite_email_test.ts`, "copy never guilts, and both languages have the
  same parts": the plain-text email has 14 lines, not 12, as it gains the guide line and a blank
  line before it, in both languages. Same assertion; new tests check the guide link and its copy.

### 2026-12-30 · Weekly check-in questions (PR claude/checkin-questions)

- `supabase/tests/020_today.sql`: the pinned list of the export's sections gains `checkin_answers`
  and `checkin_questions` (1 line changed).
- `supabase/tests/030_rls_fuzz.sql`: the oracle learns the two new tables. 11 existing lines change
  (each replaced, nothing removed from what they check):
  - the header comment's line listing the relations ("…and people's profile photos. What may be
    seen…"), now naming the check-in questions and answers (1 line);
  - the comment on `pg_temp.recorded` ("reflections can be edited later"), now naming check-in
    answers (1 line);
  - the two-line comment on the coach's own rows ("Private notes and sessions: …" / "Sessions are
    the coach's diary…"), rewrapped to name check-in questions (2 lines);
  - that rule's `if f.rel in ('public.coach_notes', 'public.sessions', 'public.session_notes')`, now
    naming `checkin_questions` too (1 line);
  - the comment `return true; -- feedback, reflections, rest days, screenings`, now naming check-in
    answers (1 line);
  - the two-line comment on `pg_temp.may_write` ("writes only their own practices, and programmes,
    items, notes and sessions…" / "clients still coached. Everything"), now naming check-in
    questions (2 lines);
  - the client's health-data write list's last line (`'public.screenings') then …`), now naming
    `checkin_answers` (1 line);
  - the coach's open-link write list's last line (`'public.session_notes')`), now naming
    `checkin_questions` (1 line);
  - the forged-insert fixture's closing line of its `free_day` subquery (ending `as free_day)`),
    which moves as it gains a sibling column, `question` (1 line).

  Nothing an existing rule allowed or refused changes.

### 2026-12-30 · Level, points and streak move from Me to Progress (DECISIONS 2026-12-30, Progress)

- `e2e/points.spec.ts`: the three tests that read the facts on Me now read them on Progress, where
  they moved (Me no longer shows them, so nothing is shown twice). "a tick made offline counts at
  once, on Today and on Progress" waits for Progress's code instead of Me's and opens the Progress
  tab; "no streak on Week when the coach turned it off" opens `/progress` first instead of `/me`;
  "Progress lists the level, points and streak" reads the same three values, and the third term is
  "Streak" (the best streak is the streak standing now, so it is said once). The region is "Level
  and points". Same values, same assertions otherwise. A new test in `e2e/progress.spec.ts` checks
  that Me no longer shows them.
- `scripts/checks/orbit-tokens.test.ts`: the new `weekring` size (Progress's twelve small rings) joins
  the sizes whose stroke token is checked. One line changed to add it; nothing removed or loosened.
- `src/ui/Glyph.test.tsx`: the import line adds `UiGlyph` for a new test that the five tabs each have
  their own line glyph. Nothing removed.

### 2026-12-30 · Progress review round (PR #194)

- `e2e/points.spec.ts`, "on a first open, several marks already passed show as the latest card":
  the milestone card's heading is now "7 days reached" (was "7 days in a row"). The card shows the
  last mark passed, which can be shorter than the streak standing now (13 days here), so its words
  say it is a mark reached. Same card, same check.
- `src/shared/points.test.ts`: new tests for `streakByDay` (matches `streakOf` on every day, a daily
  run holds exactly its days shown up) and `bestToShow`; the import list gains them. Nothing removed.
- `src/shared/progress.test.ts`: a new test that `todayRow` keeps the server's rest day when nothing
  is listed on Today. Nothing removed.

- 2026-12-30 · Messages (DECISIONS 2026-12-30, branch `claude/messages`). Lines changed in existing
  tests so they cover the new table and write kind; nothing they checked was removed:
  - `supabase/tests/020_today.sql`: the export's list of keys gains `messages`.
  - `supabase/tests/030_rls_fuzz.sql`: plan 39 → 40 (one more check: a control that the roster's
    unread counts were compared where there are some), and the write-RPC list line gains `read`
    (`mark_messages_read`); everything else is added.
  - `src/shared/queue.test.ts`: the property test's write generator can now make a `message` write,
    and its key function names a message's thread; the property itself is unchanged.
  - `supabase/tests/062_coach_email_updates.sql`: one added line. The summary's facts are compared
    with the coach's own `coach_client_summary` rows column by column, and the view gains
    `unread_messages`, so the comparison names it too; nothing removed.
