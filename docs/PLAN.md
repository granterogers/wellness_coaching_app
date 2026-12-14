# Build plan: Grant Rogers Wellness PWA

Source brief: `COACH_APP_BUILD_PROMPT.md` (v3). Living status: `PROGRESS.md`. Decisions and
platform facts: `docs/DECISIONS.md`.

## Ground rules (from the brief and the coach's answers, 2026-12-14)

- £0/month, absolute. Anything that could cost money stops work and asks first.
- Plan → build → verify for every task; a task is done only when its check passes.
- Short-lived branches → PR → squash-merge into `main` by Claude **only** when the
  `ci-gate` job (which `needs:` every required job, including `test-integrity`) is green on the
  PR's head commit. Never merge red. Release-please PR is merged only when §21 is met.
- Draft PRs run the fast lane; marking a PR ready runs the full lane. `main` pushes run the
  fast lane + release-please. Release commits run full + heavy, then deploy (same run).
- Brand: Grant's own Sage & Saffron / Moss & Honey identity (not INNERGY's).

## Phases

Each phase ends green in CI; exit criteria are tracked in `PROGRESS.md`.

### Phase 1: Foundations, pipeline and spikes

| #    | Task                                                                                                                                                                                                               | Verify                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 1.1  | `docs/PLAN.md`, `PROGRESS.md`, `docs/DECISIONS.md`, `docs/TEST_CHANGES.md`                                                                                                                                         | files exist, reviewed                                           |
| 1.2  | Vite + React + TS strict SPA scaffold (pnpm, Router, TanStack Query, i18n, Tailwind v4), placeholder routes `/today`, `/join`, `/coach` (lazy), `/styleguide`                                                      | `pnpm build` + unit smoke test                                  |
| 1.3  | Static checks: ESLint flat config with `no-restricted-imports` boundaries, Prettier, i18n key parity, no raw hex/px outside `tokens.css`, bundle budget (≤170 KB gz initial client JS, no coach chunk on `/today`) | each script has a failing fixture test                          |
| 1.4  | `CLAUDE.md` (<200 lines), `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `.claude/agents/{reviewer,rls-auditor,design-critic}.md`, `.claude/settings.json` hooks                                                       | hook scripts unit-tested with fixture payloads                  |
| 1.5  | Supabase project skeleton: `config.toml` (signups off, OTP 6/600 s, TOTP on), baseline migration, `seed.sql`, pgTAP "every public table has RLS + policies" guard                                                  | `supabase test db` green locally and in CI                      |
| 1.6  | CI lanes: `ci.yml` (fast/full), `test-integrity.yml`, `ci-gate`, minutes reporter, caching, concurrency                                                                                                            | lanes green on the empty app                                    |
| 1.7  | Cloudflare Pages preview deploy per PR (`wrangler pages deploy --branch=pr-<n>`) + PR comment; skipped with a notice until secrets exist                                                                           | preview URL loads (after Cloudflare secrets)                    |
| 1.8  | Web-push spike: `jsr:@negrel/webpush` inside Supabase Edge Runtime → local receiver that decrypts (RFC 8291)                                                                                                       | Deno test decrypts payload ≤4,096 bytes; result in DECISIONS.md |
| 1.9  | `scripts/configure-auth.ts` (Management API, dry-run by default), `scripts/gen-vapid.ts`, `scripts/make-coach.sql`                                                                                                 | unit tests on payload builder; smoke run once projects exist    |
| 1.10 | release-please config, Dependabot, gitleaks, staging keep-alive workflow                                                                                                                                           | workflow lint (actionlint) green                                |

_Exit:_ fast and full lanes green on an empty app; spike results recorded in `docs/DECISIONS.md`.

### Phase 2: Design system

Tokens + self-hosted fonts copied from `granterogers/wellness_coaching` (read-only access
requested at the start of this phase), logo from that repo, `docs/design-direction.md`,
seventh tint (OKLCH) proposal, line icons for 7 practice types, 5 mood glyphs, orbit SVG
component, motion tokens, `/styleguide` state matrix (both themes × both languages),
design-critic loop, visual baselines, Lighthouse CI.
_Exit:_ design critic reports nothing above "minor".

### Phase 3: Auth and invites

Full schema migration for `profiles`, `coach_clients`, `client_settings`, `consents`,
`screenings` + RLS + pgTAP; `invite-client` function (AAL2 check, admin createUser,
Resend mock); `/join` with iOS install-first path; 6-digit code input; coach TOTP enrolment
and AAL2 gate; sign-out clears IndexedDB.
_Exit:_ invite end-to-end test passes on WebKit (iPhone 15), Pixel 7 and desktop Chromium.

### Phase 4: Client core

Practices/programmes/items (versioned trigger), completions (upsert, idempotent),
rest days (weekly allowance trigger), feedback, voice notes (+ storage policies),
reflections; `todays_items`, `consistency`, `export_my_data`; onboarding; Today tick flow
with Vaul sheet; offline queue (IndexedDB, `client_generated_id`); Week; voice recorder;
Me (preferences, consents, export ZIP via fflate, delete account).
_Exit:_ concurrency/offline e2e tests and RLS fuzzing green.

### Phase 5: Coach core

`coach_client_summary`, attention flags (unit + seeded), roster with sparklines and
realtime (one channel), client detail (heatmap, mood line, feed, voice-note player,
mark heard, printable brief, session notes), programme editor (drag + keyboard),
practice library, client management, usage panel.
_Exit:_ flag tests, coach e2e tests and axe green.

### Phase 6: Sessions and reminders

Sessions table, `calendly-webhook` (HMAC, dedupe, any order), `sync-calendly` (60-day
reconcile, rate limit, re-subscribe), real test subscription to confirm Free-plan webhooks
(fallback: polling every 15 min), ICS feed with hashed tokens, push subscription flow,
`send-reminders` (pg_cron every 15 min, `notification_log` idempotency), weekly reflection
reminder, session reminders (push + email).
_Exit:_ Calendly fixtures and one-push-per-day tests green under concurrency.

### Phase 7: Hardening and release

k6 load test, 90-day simulation, Stryker mutation testing, security scans, retention
job, nightly encrypted backup + weekly voice-note sync + restore drill, release workflow
(staging → smoke → prod, functions, Pages), production smoke + rollback, hand-over.
The release workflow must also (rls-auditor, Phase 1): run `supabase config push` so hosted auth
matches `config.jsonc` (sign-ups off, 6-digit / 600 s codes, TOTP), smoke-test
`/auth/v1/settings` on staging and prod (`disable_signup: true`, no anonymous or phone sign-in), and
deploy Edge Functions by explicit name, never `push-selftest` (asserted in CI).
_Exit:_ §21 definition of done.

## Actions minutes budget (private repo, 2,000 free/month; target < 1,500)

GitHub bills each job rounded **up** to the whole minute, so small checks are folded into
few jobs. The estimate sits above the 1,500 target and just over the 1,600 brake below, so the
brake may pause non-release full lanes late in a busy month; local-first iteration is the lever.

| Workload                                                                                                                            | Per run | Runs/month (build period)        | Minutes    |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------- | ---------- |
| Fast lane (static + unit, one job)                                                                                                  | ~3      | ~100 pushes (cancel-in-progress) | 300        |
| Full lane (5 jobs: static+unit, db+functions, e2e WebKit ×2 shards, e2e Chromium core + a11y + installability, visual + Lighthouse) | ~45     | ~20 ready PRs/re-runs            | 900        |
| Heavy lane (load, 90-day sim, Stryker, scans)                                                                                       | ~40     | 4 weekly + releases              | 160        |
| Nightly backup (Phase 7; also keeps prod awake)                                                                                     | ~2      | 30                               | 60         |
| Keep-alive (staging + prod, every 2 days, 2 one-minute jobs)                                                                        | 2       | 15                               | 30         |
| Security (gitleaks history + audit; `main` pushes and weekly; PR scans ride in the static job)                                      | 1       | ~25                              | 25         |
| Dependabot PRs (npm, monthly, ≤2; fast lane per push, one full lane before merging)                                                 | ~48     | 2                                | 95         |
| Weekly voice-note sync, monthly restore drill                                                                                       | ~2–6    | ~5                               | 20         |
| release-please (every push to `main`, from Phase 7; its PR runs the full lane once, counted above)                                  | 1       | ~25                              | 25         |
| **Total**                                                                                                                           |         |                                  | **~1,615** |

Controls: `concurrency: cancel-in-progress` per branch; path filters (docs-only changes
skip e2e); every job summary prints minutes used this month; above 1,600 the full lane runs
only on release PRs (non-release PRs get fast lane only and cannot be merged until the
month resets or the coach approves). Most iteration happens locally (Docker + local
Supabase are available in the build environment), so CI runs mostly confirm green.

Pixel 7 Chromium and desktop Chromium run a tagged `@core` subset on PRs; the full set on
all three projects runs on release commits.

## Key risks and mitigations

| Risk                                                    | Mitigation                                                                                                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Minutes budget overrun                                  | Budget above, minutes reporter, local-first iteration, fast-lane fallback                                                         |
| Calendly webhooks not on Free                           | Confirm with a real subscription in Phase 6; fallback polling every 15 min (coach approved)                                       |
| `@negrel/webpush` fails in Edge Runtime                 | Phase 1 spike; fallback `npm:web-push`                                                                                            |
| Free projects pause after 7 days                        | Keep-alive job touches staging and prod every 2 days; nightly backup also touches prod from Phase 7                               |
| No automatic backups                                    | Nightly encrypted dump + weekly storage sync + monthly restore drill                                                              |
| Branch protection not enforced (private Free)           | `ci-gate` + `test-integrity` + merge script that refuses non-green heads; production credentials only in `production` environment |
| Visual-regression flakiness                             | Fonts ready, animations off, fixed clock/seed, Linux-only baselines, no retries                                                   |
| iOS-only behaviours untestable in CI (standalone, push) | Covered by the hand-over iPhone checklist                                                                                         |
| Health data (special category)                          | RLS + pgTAP fuzzing, explicit consent, retention job, UK hosting, PRIVACY.md                                                      |
| Free email limits (100/day)                             | Auth rate limit 60/h; usage panel shows emails sent today                                                                         |
