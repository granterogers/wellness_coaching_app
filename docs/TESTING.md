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
  reason; baselines also need the `update-baselines` PR label.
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

## RLS fuzzing

`supabase/tests/030_rls_fuzz.sql` checks zero cross-client access from every side, over the seeded
data plus a few fixtures (a second coach with their own client and an ended link, a coach with no
clients, a client with no rows, an ended link, withdrawn consent). Actors: every client at both
AALs, a token whose account is gone, the coach at AAL1 and AAL2, the other coaches and anon. What
each may see or write comes from an oracle in the test, written from the rules in
`ARCHITECTURE.md`, not from the policies.

- Reads are exhaustive: every actor reads every relation; nothing outside the oracle comes back.
- Writes: three seeded random rounds of actor × relation × update/delete/insert on rows the actor
  may not write, plus every coach on every programme, item and practice.
- Blind writes: `UPDATE`/`DELETE` with no `WHERE`, so no column is read and only the write
  policies decide (a keyed write also passes the select policies, which would hide a write-only
  mistake). Every actor with nothing of its own to write in a relation must touch nothing.
- RPCs: the read RPCs and `export_my_data` say nothing about another client; the `SECURITY DEFINER`
  writes refuse other people's clients.
- Controls: clients and the coach read their own rows through the same queries; owners and the
  coach write through the same statements (the list of writes that go only through an RPC, or are
  append-only, is pinned); every refusal is a permission, constraint or guard error.
- The relation list is checked against the database (every `public` relation the API roles can
  touch, every storage bucket), so a new table fails the test until it is added to `fuzz_rel` and
  the oracle.

Planting 15 realistic mistakes (a forgotten `client_id = auth.uid()` in a write policy, an
uncorrelated coach read, a coach forging ticks, consent ignored, a definer RPC without its link
check, and so on) fails it every time (2026-12-16).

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

## Local

- `pnpm test:fast` before every commit (the Stop hook runs it too).
- E2E locally on Chromium: `pnpm build:e2e && pnpm test:e2e --project=desktop-chromium`. `build:e2e`
  points the app at a placeholder back end (`http://127.0.0.1:54321`, the same as CI's build step);
  tests route the Supabase calls they expect and abort the rest (`e2e/session.ts`).
- Database: `pnpm db:start && pnpm db:reset && pnpm db:test`.
