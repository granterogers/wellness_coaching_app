# Decisions and platform facts

Platform facts were re-checked on 2026-12-14; sources are in
`docs/research/platform-facts-2026-12.md`. Newest entries first within each section.

## Platform facts that differ from the brief

| Topic                | Brief                            | Verified (2026-12-14)                                                                                                                          | Consequence                                                                                                                                                                                  |
| -------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Free Actions  | 2,000 min/month                  | Now $12/month of compute ≈ 2,000 min on 2-core Linux ($0.006/min); 500 MB storage shared by artifacts + Packages                               | Budget unchanged in minutes; only `ubuntu-latest` 2-core runners; reporter reads the billing usage API (needs a fine-grained PAT with Plan:read as `BILLING_TOKEN`, otherwise "unavailable") |
| Supabase CLI         | config.toml                      | CLI 3.x (Dec 2026) writes `config.jsonc`; still reads `config.toml`; same key names. Local mail: Mailpit on 54324, config section `local_smtp` | Use `supabase/config.jsonc` (CLI 3 default); CLI pinned as a devDependency (`supabase@3.6.0`)                                                                                                |
| Hosted OTP length    | may default to 8                 | Undocumented; API accepts 6–10                                                                                                                 | `configure-auth.ts` always sets `mailer_otp_length = 6` and the smoke test asserts it                                                                                                        |
| Resend Free          | 1 domain                         | 3 domains; received mail counts toward 3,000/month; 10 req/s                                                                                   | No change                                                                                                                                                                                    |
| Realtime Free        | 200 conn, 100 msg/s              | Also 2M messages/month                                                                                                                         | One channel for the coach roster only; clients don't subscribe                                                                                                                               |
| Declarative Web Push | Safari                           | iOS/iPadOS 18.4 (Home Screen apps), macOS Safari 18.5; not Chrome/Firefox                                                                      | Send both classic fields and the declarative object; SW handles `push`                                                                                                                       |
| iOS 18.4 media       | can't play WebM/Opus before 18.4 | 18.4 added Ogg/Opus playback and WebM recording                                                                                                | Keep `audio/mp4` first; player checks `canPlayType` + download fallback                                                                                                                      |
| Cloudflare Pages     | 500 deploys                      | "500 builds/month" (one at a time); Pages not deprecated, docs steer to Workers Static Assets                                                  | Stay on Pages (brief); revisit if a deprecation is announced                                                                                                                                 |
| Calendly webhooks    | re-check Free                    | Docs/FAQ: available on all plans incl. Free                                                                                                    | Confirm with a real test subscription in Phase 6; fallback polling every 15 min (coach approved)                                                                                             |

## Stack versions (Phase 1)

- **TypeScript 6.0.x, not 7.x**: typescript-eslint 8.75 supports `<6.1`. Revisit when it supports 7.
- **ESLint 9.39, not 10**: `eslint-plugin-jsx-a11y` 6.10 does not declare ESLint 10 support.
- **Playwright 1.63.0**: matches the browsers preinstalled in the build container (local
  Chromium runs); CI installs its own browsers. Bump with Dependabot.
- Vite 8 (Rolldown), React 19.3, React Router 8, TanStack Query 5, Zod 4, i18next 27,
  vite-plugin-pwa 2 (injectManifest), Tailwind 4.3, Vitest 5.
- Initial client JS on an empty app: ~122 KB gzipped of the 170 KB budget (React, Router, Query,
  i18next). Supabase JS and Motion must be weighed carefully; lazy-load where possible.

## Pipeline

- **test-integrity runs the base commit's copy of its script**, so a PR cannot weaken the check
  that judges it. It counts tests statically per layer (unit/e2e call sites, pgTAP `plan(n)`
  totals, `Deno.test`), so the count compares like with like without a second install.
- **Adding tests needs no TEST_CHANGES entry**; removing lines from an existing test, deleting a
  test, or changing a baseline does (baselines also need the coach's `integrity-change` label and a PR that changes nothing else but
  docs and new specs; the protected `baselines` workflow produces the before/after report; coach
  decision 2026-12-14). This keeps
  normal growth frictionless while making any weakening explicit.
- **Thresholds in one file** (`quality/thresholds.json`), read by Vitest, Playwright, the bundle
  check and (later) Lighthouse/axe/k6/Stryker, so one protected file guards them all.
- **WebKit service-worker tests are declared platform limits** (`@chromium-only` via
  `grepInvert` on the WebKit project), not skips. Home Screen mode and push on iOS are covered by
  the hand-over iPhone checklist.
- **`ci-gate`** is the single merge check; GitHub Free does not enforce branch protection on
  private repos, so `scripts/merge-when-green.sh` refuses to merge unless `ci-gate` succeeded on
  the PR's current head commit and the PR is not a draft.
- **main pushes run the fast lane only** (coach decision 2026-12-14); release commits run full +
  heavy before deploying.

## CI artifacts

- **Artifact storage is the account's 500 MB** (shared by every private repo on the Free plan, and
  GitHub recalculates it only every few hours). It ran out on 2026-12-14 with this repo holding
  12 MB, which failed every job that uploads. So CI no longer needs artifacts to pass: the build
  goes from `static` to the e2e jobs through the Actions cache (a separate 10 GB per repository,
  keyed by run), and test reports and coverage are uploaded only when a job fails (3 days).
- The `baselines` workflow (pending, branch `claude/ci-baselines-workflow`) will need artifacts for
  its before/after report; if storage is full it fails before writing anything. The coach can see
  usage under Settings → Billing → Usage.

## Security scanning

- **gitleaks** (pinned version, SHA-256 checked, download retried) runs in `ci.yml`'s static job,
  so it costs no extra billed job. On a PR it scans every commit in `base..head`: a secret pushed
  and removed again is still readable on GitHub through the PR's refs, so it fails the PR and must
  be rotated. `security.yml` also scans `main`'s whole history on each push and weekly.
- **`pnpm audit --audit-level=high --prod`** runs on `main` and weekly, not on PRs, so a new
  advisory in an untouched dependency can't block unrelated work. A failure gets a fix PR (update
  or override). If no fixed version exists and the code path isn't reachable from the app:
  `pnpm audit --ignore <CVE>` records the CVE in `package.json` under `pnpm.auditConfig.ignoreCves`;
  an advisory without a CVE goes by hand into `pnpm.auditConfig.ignoreGhsas`. Either way, add an
  entry here naming it, why it's unreachable, and a review date. Never ignore a whole package.
- **Dependabot** covers npm only: monthly, at most two grouped PRs, no automatic rebases.
  Dependabot's own pushes run the fast lane; Claude marks a PR ready for its one full-lane run
  before merging. TypeScript and ESLint majors are done by hand.
- **GitHub Actions versions** are bumped by hand in each phase's protected batch PR, because the
  same action appears in the protected workflows and any bump there needs the coach's label.
  Actions that get a write token pin a commit SHA (release-please); the others use major tags.
- **Release PR**: release-please opens and updates it with GITHUB_TOKEN, so its frequent updates
  start no workflows. Before merging, Claude converts it to draft and back to ready (Claude-app
  events), which runs the full lane and the trusted gate once on its final head. The release job is
  off until the coach enables it in Phase 7 (`RELEASE_ENABLED`, docs/SETUP.md step 8).

## Approved cost exceptions

The app itself stays at £0/month. Exceptions below were approved by the coach in writing; nothing
else may cost money without asking first.

- 2026-12-14 · **Calendly Standard plan** (the coach's own subscription, approved in chat by Grant).
  It covers the secret booking event type. The app adds no other cost: webhooks and API v2 calls
  stay within the plan, and the 15-minute polling fallback remains if a test subscription fails.

## Bookings (Calendly)

- 2026-12-14 · Clients book a secret **"Coaching session"** event type; the coach sends its link
  before Phase 6. `calendly-webhook` and `sync-calendly` sync **only** bookings of that event type,
  matched by its event type URI (stable when the name changes), resolved from the link when it
  arrives and stored as configuration. Bookings of any other event type, such as **Discovery call**,
  are ignored: they are not stored, logged or matched to a client (no client data from them).
  A fixture for an ignored event type is part of the Phase 6 tests.

## Coach account

- 2026-12-14 · The coach gave their email for the coach account (`scripts/make-coach.sql`, TOTP
  enrolment) and wherever the brief needs the coach's address. It is kept out of the repository
  (public since 2026-12-15) and goes only into Supabase Auth, Resend and GitHub secrets, never to
  other third-party services.

## Public repository

- 2026-12-15 · **The repository is public** (the coach's choice) so GitHub Actions runs on free
  standard runners: the private repo's free minutes ran out mid-month. Before the switch the full
  history was scanned: gitleaks found only the e2e placeholder anon key and the well-known local
  Supabase demo key; the coach's email appears in two earlier commits of `docs/DECISIONS.md` and is
  removed from the current text (history is not rewritten). Rules that follow from being public:
  no real names, emails, links to the secret Calendly event, or client data in code, docs, issues,
  PRs or logs; secrets only in GitHub and Supabase secrets; fork PRs get no secrets
  (`pull_request_target` runs only the base branch's integrity check), and first-time
  contributors' workflows wait for approval (GitHub's default).
- 2026-12-15 · **`pull_request_target` is allowed for this repository** (coach's choice, set in
  Settings → Actions). Since 2026-12-02 GitHub blocks that trigger by default in public
  repositories, so the trusted integrity gate (`integrity-gate.yml`) ended in `startup_failure` with
  no jobs on every PR once the repo went public. The gate is the kind of workflow the block is
  meant to protect: it checks out only the base commit, fetches the PR's git objects without
  running anything from them, holds a read-only token, and runs the base commit's
  `scripts/test-integrity/check.ts`. The alternative, moving it to a `workflow_run` trigger, would
  change protected files under the coach's label and stop every merge until it landed. Keep the
  allowance limited to this repository. If the gate ever gains write permissions or secrets, or
  runs PR code, revisit this.

## Coach sign-in (Phase 3)

- 2026-12-15 · **One sign-in, then a second step.** The coach signs in with the same email code as
  clients, at `/join?next=coach` (no install guide on that path; `next` accepts only `coach`, so it
  can't send anyone elsewhere). `/coach` then checks, in order: a session the server accepts
  (`listFactors` asks Auth, so a revoked session is cleared and goes back to sign in), the coach
  role (a client is shown "This area is for Grant" and never offered enrolment), and AAL2. A coach
  with a verified TOTP factor gets the code prompt; one without gets the QR code and key. Coach
  RLS already requires `aal2`, so the gate is the way in, not the lock.
- 2026-12-15 · **An abandoned enrolment is removed before a new one.** Checked live against local
  Supabase (CLI 2.x, auth-js 2.120): a second `enroll` with the same friendly name answers 422
  `mfa_factor_name_conflict`, so the screen unenrols unverified TOTP factors first. The same run
  confirmed: a wrong code answers 422 `mfa_verification_failed`; after `challengeAndVerify` the
  session's `aal` is `aal2` with `otp` + `totp` in `amr`; `invite_client` refuses the coach at
  AAL1 (42501) and runs at AAL2. The QR code arrives as raw SVG behind `data:image/svg+xml;utf-8,`;
  the screen percent-encodes it into a proper data URI and sits it on light paper in both themes.
- 2026-12-15 · **Recovery** for a lost authenticator is deleting the factor in the Supabase
  dashboard (SETUP step 2); no recovery codes in the app for one coach account.
- 2026-12-15 · **Sign-out from the coach area** uses the same clean-up as clients' and returns to
  `/join?next=coach`.

## Auth settings script

- 2026-12-14 · `scripts/configure-auth.ts` pins, besides the brief's OTP and sign-up rules,
  `external_phone_enabled`, `external_anonymous_users_enabled` and `security_manual_linking_enabled`
  to false (anonymous sign-ins would get round `disable_signup`). `mailer_autoconfirm` stays false
  even though local config skips confirmations: with sign-ups off it has no effect, because
  `invite-client` creates users already confirmed. Field names follow the Management API
  `config/auth` schema; the first `--check` against staging confirms them (and whether the API
  normalises `site_url` or `uri_allow_list`). `--redirects` is refused for production and limited to
  `https://[*.]host.domain[/path][/**]` for staging; `--project` must equal the target's own
  `SUPABASE_PROJECT_REF_STAGING` / `SUPABASE_PROJECT_REF_PRODUCTION`.

## Auth schema (Phase 3)

- 2026-12-14 · A withdrawn invite is its own link status (`withdrawn`), not "ended with no start
  date": access must never depend on inferring state from dates. Withdrawing (`invited → withdrawn`)
  and ending (`active/paused → ended`) are separate requests, so a withdrawal that loses the race
  with the client's first sign-in fails instead of ending a programme on day one. A re-invite
  (`invite_client` under the coach's JWT, see Invites below) moves a withdrawn row back to `invited`; constraints force its dates
  clear. A trigger holds the lifecycle for every API role, the service role included, so no
  Edge Function can shortcut it: a link is born invited with no dates and is never re-pointed;
  only the client accepts (invited → active); invited → withdrawn; withdrawn → invited; active ⇄
  paused → ended; nothing about an ended link changes; API roles delete only open or withdrawn
  invites, or ended links past retention (account deletion cascades as the table owner). A client
  has at most one open link, so a sign-in can only accept the invite actually sent. An ended link
  keeps its history and retention dates; the same coach taking back a returning client needs link
  history (a later migration, raised with the coach when it comes up).
- 2026-12-14 · After a link ends the client keeps full access to their own data (reading, settings,
  consents, screening versions); "read-only until retention" applies to the coach.
- 2026-12-14 · Consent changes are online-only (never queued offline), so the server's event order
  is the order the person acted in; `consents.client_generated_id` (unique) turns a retried insert
  after a lost response into a duplicate-key no-op. Screenings carry one too. Both are unique per user, so
  another person's id can never collide with yours; the queue replays with PostgREST
  `on_conflict` + `resolution=ignore-duplicates`.
- 2026-12-14 · The RPCs call `now()` directly. When the 90-day simulation (brief §19.1) adds
  `app.now_override()`, every `now()` in `supabase/migrations` moves behind one `app.now()` helper.
- 2026-12-14 · Health screenings are versioned (coach, in chat with Claude, 2026-12-14, replacing
  brief §6's one row per client): clients update theirs at any time from Me ("Update my health
  information"). Append-only: each update is a new timestamped version; versions are never changed
  (a trigger blocks updates for every role) or deleted except through account deletion and
  retention. The coach sees the latest (`current_screenings`) with earlier versions in client
  detail. Any update raises a "Health info updated" roster flag until the coach opens it: the
  coach-only `coach_health_reviews` row (never on a table the client can read, brief §6) holds the
  version id the coach actually saw, moved only by `mark_health_seen(client, seen_id)` and never
  backwards, so a version committed while the coach was looking still raises the flag. Each new
  version names the one it replaces (`based_on_id`, cleared rather than cascaded when that version
  is deleted, so deleting one version never removes the others); a stale edit from another device is refused
  (PT409, HTTP 409 "updated elsewhere") instead of becoming current. The client is prompted to
  review their screening when a new programme starts. Same consent and privacy rules as the
  original screening.

## Sign-in and sessions

- 2026-12-14 · **Client screens need a local session.** `/today` (and every client screen after it)
  sends a visitor with no stored session to `/join`; `/join` sends a signed-in client to Today. The
  check reads the session supabase-js stored under the fixed key `grw-auth` and never refreshes, so
  an installed app opened offline still opens. A session the server has revoked is caught by the
  first request that needs it.
- 2026-12-14 · **Home Screen steps on iPhone (iOS 26).** In iOS 26 Safari's default Compact tab
  bar, Share sits behind the "•••" button, so the path is ••• → Share → Add to Home Screen; the
  Bottom and Top layouts still show Share directly. Since iOS 26 every site added to the Home Screen
  opens as a web app. The install step says "Tap Share (in Safari on newer iPhones, it’s under •••).", which
  also reads right in Chrome on iOS (Add to Home Screen sits in its Share menu too).
  Checked by web search on 2026-12-14 (not yet on a device; recheck on an iPhone before release):
  https://community.glideapps.com/t/ios-26-add-to-home-screen-workflow-change/84599 ,
  https://www.macrumors.com/guide/ios-26-safari-features/ ,
  https://9to5mac.com/2025/06/12/iphone-ios-26-safari-new-compact-design/
- 2026-12-14 · **Lighthouse audits `/join` and `/styleguide`, not `/today`.** Lighthouse runs signed
  out, so `/today` would only measure the redirect to `/join`. `/join` is the first screen every
  client sees. Today gets its own audit once it has content, with a signed-in Lighthouse run.
- 2026-12-14 · **The OTP endpoint still reveals who is invited.** The UI shows the same screen
  whatever the server answers (routed e2e for 200, 422 and 429), but anyone calling
  `/auth/v1/otp` directly with the publishable key sees 422 for an unknown email and 200 for an
  invited one. Accepted for now: brief §5 prescribes `signInWithOtp` from the client, and sign-ups
  are off, so knowing an address is invited gives no access. If it matters later, sending codes
  through an Edge Function that always answers 200 closes it.
- 2026-12-14 · **Tested builds use a placeholder back end.** CI's build step and `pnpm build:e2e`
  set `VITE_SUPABASE_URL=http://127.0.0.1:54321` and a placeholder key (not secrets). That `dist` is
  only tested, never deployed (deploys build their own). e2e routes the calls it expects and aborts
  the rest (`e2e/session.ts`).

## Invites (Phase 3)

- 2026-12-15 · **Postgres decides who may invite.** `invite-client` calls `public.invite_client`
  with the coach's own JWT, so the same `app.is_coach()` check (coach role at AAL2) as every coach
  policy makes the decision, and pgTAP covers it. The function only creates the sign-in account
  (Auth admin API, service-role key) after Postgres has answered `no_user` for a caller it accepted,
  then calls again. A non-coach therefore never causes an account to be created.
- 2026-12-15 · **Re-inviting is idempotent.** The same email always finds the same account and
  link: an open invite is resent (its `invited_at` restarts, which the "not accepted after 3 days"
  flag counts from), a withdrawn one becomes invited again, and the details given replace the
  profile's only while the client has never accepted any invite. Active, paused and ended clients,
  coaches, and clients with another coach's open invite get a 409 with the reason and no email.
  Re-engaging an ended client is out of scope for now (that link stays read-only until retention).
- 2026-12-15 · **No supabase-js in Edge Functions.** `invite-client` calls PostgREST and the Auth
  admin endpoint with `fetch`: two requests do not justify a dependency that must be downloaded at
  every cold start (and could not be fetched through the build sandbox's proxy).
- 2026-12-15 · **Invite email.** Sent through Resend's REST API from `EMAIL_FROM` (default
  `Grant Rogers Wellness <hello@mail.grantrogerswellness.com>`), optional `EMAIL_REPLY_TO`, in the
  client's language, linking to `APP_URL/join#email=…`. An `Idempotency-Key` of
  `invite/<client>/<invited_at>/<hash of language and name>` stops a retried request sending twice; a resend has a new
  `invited_at`, so it sends. `invite_client` keeps `invited_at` for a repeat within a minute (a
  double click, a retried request, two invites racing), so those repeat the key and Resend sends
  once (Resend keeps keys for 24 hours). If the email fails the invite still stands and the response says
  `email: "failed"`, so the coach can resend. `RESEND_API_URL` (the tests' mock) is honoured only
  when Supabase is the local stack. Logs carry status codes only, never addresses or names.

- 2026-12-15 · **The email copies colours from `tokens.css`.** Email clients cannot read CSS
  variables, so `invite_email.ts` holds the light theme's hex values (hard rule 1 covers `src/`,
  which `check:tokens` scans). `scripts/checks/email-colours.test.ts` fails if they drift.
- 2026-12-15 · **CORS.** `invite-client` answers browsers from the app's origin (`APP_URL`) plus any
  listed in `ALLOWED_ORIGINS` (comma-separated, e.g. `http://localhost:5173` on staging); other
  origins get the app's origin back, which the browser refuses.
- 2026-12-15 · **One coach for now.** `invite_client`'s results tell an AAL2 coach whether an
  address has an account, belongs to a coach or has another coach's open invite. Harmless with a
  single coach; collapse them into one refusal before a second coach is ever added.
- 2026-12-15 · **Check at staging creation:** new hosted projects may issue only `sb_publishable_` /
  `sb_secret_` keys and asymmetric JWT signing. `invite-client` uses the legacy
  `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` and gateway `verify_jwt`; confirm both exist and
  behave on the staging project, and record the result here. The projects must run Postgres 17
  (`config.jsonc` `major_version`; migration 20261215000000 revokes PG17's `MAINTAIN`).
- 2026-12-15 · **Health records need open coaching.** A withdrawn invite leaves an account that can
  still sign in, so granting health-data consent and recording a screening also require an
  invited, active or paused coach link (`app.i_am_linked()`, statuses listed rather than excluded
  so a new status stays shut). Invited counts because onboarding can run before activation lands.
  Ended clients are read-only: what they recorded stays readable to the coach until retention,
  nothing new is added. Withdrawing a consent is always allowed; reminder and voice-note consents
  hold no health information and are unchanged. Accepted gap (rls-auditor L1 on PR #17): an
  invitee who records a screening and is then withdrawn before accepting leaves records no coach
  sees; they go with account deletion, and retention (Phase 7) deletes never-accepted withdrawn
  accounts. Every later client-written health table (logs, voice notes and their storage policy)
  needs the same `app.i_am_linked()` check (docs/ARCHITECTURE.md).
- 2026-12-15 · **A withdrawn invite reads the profile only while nobody else has the person**
  (rls-auditor, invite form PR). Before, any link status opened the profile, so a coach could invite
  an address, withdraw, and keep reading that person's live profile after they became another
  coach's client. `app.coach_can_see_profile` now allows invited, active, paused and ended links as
  before, and withdrawn only while the person has no link to another coach except withdrawn ones,
  for as long as those rows exist. pgTAP 017 also pins `invite_client`'s refusals to `{result}`
  only, because coaches can call the RPC directly and its reply is the real boundary.
- 2026-12-15 · **Before a second coach account** (none can happen with one coach; rls-auditor on
  the withdrawn-profile PR). Fix these first:
  - **Client logs belong to the client, not to a link.** A former coach (ended link) still reads a
    client's new logs and voice notes, and can mark notes heard. Scope coach reads of logs to the
    coach whose link covers the date (as completions already are, through the programme).
  - **Expired links of a client who stays** (retention, 2026-12-22). A client still coached, or with a
    later link inside its 12 months, keeps every expired link, so that link's coach keeps reading
    what an ended link shows. Deleting it as things stand would hide the client's own programmes from
    them (`app.client_programmes` asks for a link with the programme's coach) while that coach still
    reads them (`programmes_select_coach` checks only the coach). Scope programme reads to the link
    first, then delete expired links daily.
  - **Re-inviting another coach's former client.** `invite_client` refuses only open links
    elsewhere, so a coach can re-invite someone whose link with another coach has ended. That
    brings back profile access, and the success reply echoes the person's own saved name and
    language. Refuse it, or echo only what the coach typed.
  - **Unseen acceptance.** `activate_my_membership` accepts any invited link on the next app
    start. Health-data consent belongs to the person, not the link, so a former client's health
    data would reach a coach whose invite they never saw. Make accepting explicit for anyone who
    has signed in before, and tie consent to the link or ask again when a new link starts.
  - **The usage panel is project-wide** (2026-12-21, rls-auditor on the usage PR). Any coach at
    AAL2 reads the whole project's figures, so a second coach would see totals move with the first
    coach's clients' uploads, purges, invites and plays. Sizes are rounded up to whole MiB so a
    single upload rarely shows, but counts are exact. Limit `usage_summary` to an owner coach first,
    and `download_summary` with it (2026-12-30: the month's downloads, whole MiB, and files signed).
  - **Withdrawn rows never expire.** They keep reading the live profile, and the "nobody else has
    the person" rule reopens once another coach's row is deleted at retention. Time-limit them, or
    delete them at retention.
- 2026-12-15 · **Accepted: refusals say whether an account exists.** `not_client` tells the coach
  the address belongs to a coach, `linked_elsewhere` that it has an open link to another coach, and
  `no_user` versus the rest shows whether an account existed. With one coach this reveals nothing
  the coach doesn't already know. Revisit if a second coach account is ever added.

## Programmes and completions (Phase 4)

- 2026-12-15 · Programme status is `draft | active | ended` (the brief names the column only):
  draft → active → ended, only drafts are deleted, one active programme per client, and the client
  never sees a draft. The coach writes programmes and items while the link is invited, active or
  paused; an ended client's programmes are read-only. A withdrawn invitee sees no programme. A
  programme references the coach and client profiles, not the link, so retention removing a link
  never deletes a client's history.
- 2026-12-15 · `programme_items.valid_to` is exclusive: a new version starts on the day the old one
  stops (`old.valid_to = new.valid_from`). Versioning is by date, never by reading ticks (rls-auditor
  H1 on the programmes PR: a lock that read completions told the coach about ticks that withdrawn
  consent hides). Once an item in a live programme has started (`valid_from` on or before the
  client's local today), only `valid_to` and `sort_order` change, `valid_to` only to a day after
  today, an ended version doesn't change, and the item is end-dated rather than deleted. "Today"
  is the latest date anywhere on earth (UTC+14), because a tick is accepted for any day that has
  started in the zone the device sends (rls-auditor re-audit M1); so a change takes effect from the
  day after that. The guards run as the caller and step aside when RLS would
  refuse the write anyway, so no message describes rows the caller can't see. `time_of_day` is a
  slot (`morning | afternoon | evening | anytime`), shown on the card.
- 2026-12-15 · A started programme keeps its start date and can't end before today. Once a started
  programme uses a practice, its type and duration are fixed (they feed the coach's figures);
  titles, instructions and media can still be corrected. Ending coaching or withdrawing an invite
  (`set_client_status`) ends the active programme; drafts stay.
- 2026-12-15 · Server code never deletes programme rows or started items directly: the guards refuse
  it for the service role too. Account deletion (`delete-account`) and Phase 7 retention remove a
  client's data through the auth-user cascade (or an owner-run SQL job), which the guards allow.
- 2026-12-15 · The coach's account is never deleted by a cascade (that would remove every client's
  programmes and history). Offboarding the coach is a deliberate script that sets
  `app.allow_coach_deletion = on` for its own transaction (written when it's needed).
- 2026-12-15 · Ticks go through `record_completion` (SECURITY INVOKER): a replayed
  `client_generated_id` returns its row unchanged, and reusing it for another practice or day is
  refused; a tick for the same practice and day from another device merges into the first row (which
  keeps the first device's id, so the queue matches replies by row id); a tick that would change
  nothing returns the existing row without writing, so a replay succeeds even after logging has
  closed; done never goes back to partial. `client_generated_id` is unique per
  client, like consents. `completed_at` is when the client ticked (an offline replay sends it
  later), never in the future nor more than a day before the day ticked. A client can't tick a day
  that hasn't started in the zone they send. Logging needs an open link to the programme's coach and
  current health-data consent; changing or undoing a tick also needs its programme to be active
  (ticks in an ended programme are history). The coach reads ticks on their own programmes, past the
  invite, with consent.

- 2026-12-15 · Rest days, feedback, voice notes and reflections are health data: the client logs
  them only while linked with current consent (`app.i_can_log()`), always reads their own, and the
  coach reads them past the invite with consent. A rest day is for today or the past week (not after
  the latest date anywhere, as for ticks), within the weekly allowance per ISO week; a per-client
  lock makes two devices queue, so only one gets the last rest day, and a replayed day is a
  duplicate, not a used allowance. Feedback is one per tick, on the client's own tick in an active
  programme, and goes when the tick is undone; a voice note attached to it stays, on its own.
  Voice notes also need the separate voice-note consent (brief §8): to send them, and for the coach
  to read or mark them heard. They never change after upload except `heard_by_coach_at`
  (`mark_voice_note_heard`, coach at AAL2), at most 20 a day per client (free-tier storage), and a
  client can always delete their own, rows and files, whatever their consent or link. Reflections
  are one per ISO week (`week_start` a Monday, this week or last).
- 2026-12-15 · The `voice-notes` bucket is private, 2 MiB per file, `audio/mp4` or `audio/webm`,
  names `{client_id}/{uuid}.{m4a|webm}`. Every file has its `voice_notes` row, made first: a client
  uploads only to the path of their own unheard row from the last hour, and the coach reads a file
  only through a row they may read, so a file without a row is neither writable nor readable. On
  the way out it's the file, then the row (the row's delete policy waits for its file), so no file
  outlives its row or the daily cap. If an upload hasn't landed within the hour, the app deletes the
  row and makes a new one. Until a note is heard, within that hour, the client may replace its audio
  (accepted). No update policy, so a file is never overwritten or moved. Storage rows are deleted only through the
  Storage API (Supabase blocks SQL deletes) and have no foreign key to the user, so a profile can't
  be deleted while it still has voice-note files: `delete-account` and retention remove the
  `{client_id}/` files first (brief §8).
- 2026-12-15 · Accepted until Phase 5: the Storage API signs URLs for any lifetime, so "signed URLs
  ≤ 10 minutes" is enforced by the app, not the server. Phase 5's voice-note player signs through an
  Edge Function that checks AAL2 and consent and caps expiry at 600 s; the coach's direct read policy
  on `storage.objects` goes then. Done 2026-12-17: `voice-note-url` asks `voice_note_to_play` with the coach's
  JWT (the checks of marking a note heard: AAL2, a link that lets them hear it then, voice-note
  consent, nothing from before the latest withdrawal), signs only a `{client}/{uuid}.m4a|webm` path
  for 600 s and answers the signed path, which the app joins to its project URL. A note whose upload
  hasn't landed answers "not yet" (404) instead of a URL to nothing. The player fetches nothing until
  Play, asks again when the URL is within a minute of expiring, plays one note at a time, offers 1.5×,
  and a download when the browser can't play the format (Safari and WebM). A signed URL can't be taken back: for up to
  600 s it outlives a consent withdrawal or the link ending, and the browser may keep the audio for
  the upload's cache life (an hour); deleting the file (the purge) ends it (accepted). The RPC refuses
  anyone but a coach at AAL2 before looking the note up, so timing says nothing about which notes exist.
- 2026-12-15 · What's due (brief §8): an item is due on a local date when its programme is live
  (active, `starts_on`..`ends_on`), the item version applies (`valid_from` ≤ day < `valid_to`) and
  its cadence says so. Twice-a-week style items (`times_per_week` N) are offered every day of the
  ISO week until N ticks of that practice in that programme are in; ticks of earlier versions count,
  so editing an item mid-week doesn't reset the week, and a practice ticked today stays on today's
  list. Another item of the same practice running alongside (overlapping dates) is a separate slot
  and its ticks don't count. Ending a
  programme early brings `ends_on` back to the client's today, so the days after never count as
  missed; one ended before it started ends the day before its start, so it's never due. Ticks
  aren't consulted, so whoever ends it learns nothing from `ends_on`; a tick a device ahead of the
  profile's zone already made for the next day stays (exported, not counted), as does one racing the
  end (accepted). Ticks and rest days are read only when the caller may see them (`app.sees_logs`,
  once per call), so a coach without consent can't tell from the response time whether any exist. The
  rules live twice, `app.due_items` for online and `src/shared/cadence.ts` for offline
  (whose cache must hold ended item versions and the whole week's ticks), and one worked example is
  checked on both sides.
- 2026-12-15 · Consistency is "practised days of scheduled days", never a streak: a scheduled day
  had something due (live or ended programmes) and wasn't a rest day; practised means at least one
  tick that day, on any item. Ranges are 1–91 days (13 weeks of history), worked out in one set-based pass. Anyone who
  can't see the client's ticks (a coach without health-data
  consent) gets nulls rather than a false "0 of N"; such a coach still sees the programme's items,
  with no tick status.
- 2026-12-16 · `delete-account` never takes an id from the request: Postgres names the caller from
  their own JWT (`public.my_account()`, invoker rights), and only a client may continue (the coach
  is offboarded by script). The voice-note files go first, listed and removed with the client's
  own token (their storage policies allow it), so the service key is used for one call: deleting
  the auth user, whose cascade removes every row in one transaction. That is the brief's "files,
  then rows, then the auth user" with the last two as one step. A note sent from another device
  mid-way makes Auth refuse (the profile keeps its files), so the function sweeps again and retries
  once. Sessions aren't revoked separately: deleting the user ends them, and an access token that
  outlives it finds no account. The request must carry `{"confirm": "delete my account"}`, sent
  only from the second confirmation in Me, where the confirm button never sits where Continue was
  and ignores taps for 0.7 s. Only the function's own `no_account` 404 counts as "already
  deleted"; after no answer or a server error the app asks `my_account` whether the account is
  still there before saying anything. Sign-in shows "deleted" only from a one-time flag the app
  sets after the local clean-up, never from the address. A sign-in account with no profile (made by
  `invite-client` when the invite itself then failed) is still the caller's, so it is deleted too.
  Deletion needs no fresh sign-in: anyone holding a signed-in phone can already read everything in
  it, and a new code for each deletion would mostly stop the person it's meant for. The coach's
  records about that client (programmes, link history, health reviews) go with the account, before
  any retention period: the client's right to erasure wins. Left outside the database rows: Auth's
  own audit log (`auth.audit_log_entries`, no link to the user) keeps sign-in events with the email
  address and IP, and Resend keeps its log of the invite email. Production turns off Auth's
  database audit log (Phase 7 checklist) and relies on Resend's own retention.
- 2026-12-16 · Onboarding needs no new column: it is due while the client has never answered the
  health-data consent, or agreed but has no screening (the app closed between the two, so it picks
  up at the screening). Declining is allowed and recorded (`granted = false`): the client can look
  around, can't log, and can agree later in Me; the screening, being health data, waits for
  consent. Once a client has agreed and has a screening, that is remembered on the device
  (`grw-onboarded:<id>`), so the installed app never waits on the network to open; a client who
  declined is checked again each time the app opens, so agreeing later in Me brings the screening
  back. Onboarding never traps anyone: a save that fails or is refused offers "Not now" (the
  screening, which keeps practices safe, offers it only then), which opens the
  app for the rest of that session (sessionStorage), and once a session has opened Today it isn't
  sent back to onboarding by a later refetch; without it, client screens wait at most 2 s for the server
  (the client library retries a failed request for several seconds) and then open, moving to
  onboarding if the answer, when it comes, says so. A saved "not done" waits for the server's
  fresh answer, so onboarding on one device isn't repeated on another. The reminders question asks
  for notification permission and persistent storage on the tap; subscribing to push comes with
  `send-reminders` (Phase 6).
- 2026-12-16 · Voice notes record AAC in MP4 where `MediaRecorder` can, else Opus in WebM, at
  48 kbps, and store the type the recorder reports (the bare container when its codecs wouldn't
  pass the database check). A note is kept on the device (IndexedDB, as an ArrayBuffer: Blobs in
  IndexedDB have been unreliable on iOS) and sent in the background: the row first (its
  `client_generated_id` makes a resend land once), then the file, because the storage policy only
  takes a file for the client's own row less than an hour old. A resent row older than 45 minutes
  without its file is deleted and made again (the delete policy keeps a row whose file arrived, so
  "nothing deleted" means it's there). A note the server refuses for good (consent withdrawn,
  logging closed, the 20-a-day cap) leaves the device with its row; Storage answers HTTP 400 with
  the real status in `statusCode` ("409" already there, "403" refused, checked against local
  Supabase). A voice note stands on its own (no `feedback_id`): the feeling's feedback may still be
  queued, and the coach's feed shows both by time. The explanation ("Only Grant hears this.") shows
  before the browser's first microphone prompt on each device; the microphone only shows to clients
  who agreed to voice notes, on a browser that records.
- 2026-12-16 · Voice-note sending, after review: only real server faults (5xx, 408/425/429, PostgREST
  connection errors) count towards giving up on a note; being offline never does. A refused file
  (403) renews the row once on the server's word before giving up, because the 45-minute freshness
  check uses the device clock and a wrong clock would otherwise lose the note; the row's own policy
  re-checks consent and logging. Each note's audio has its own IndexedDB key (the list holds only
  metadata), so changing the list never rewrites every recording, and a listed note whose audio is
  gone is dropped. Recordings over 2 MiB (the bucket's limit) or empty aren't kept, and the screen
  says why. If something else takes the microphone (a call, the screen locking, the recorder
  failing) the recording stops, the screen says so and the client can send what there is. While
  the microphone is on or a note is being kept, the feeling sheet can't be swiped, tapped or
  Escaped away and a mood tap only picks the mood (saved when the sheet closes): only Send or
  Cancel ends it. A muted track counts as taken (iOS is reported to mute, not end, the track for a
  call or Siri; to confirm on a device). The recorder stops itself at 1.75 MiB as well as at two
  minutes, in case a browser ignores the 48 kbps asked for (Safari's handling unconfirmed). A
  failed IndexedDB read never rewrites the list or drops a note; each request has its own 30 s
  limit, and a file still uploading in this tab isn't sent again alongside it.
- 2026-12-16 · Download my data fetches each voice note's audio with the client's own session (the
  storage policies let a client read their own folder) instead of the signed URLs the brief
  mentions: nothing shareable is created, and the result is the same. A note whose upload never
  landed has no file (Storage answers `NoSuchKey`), so the ZIP leaves it out while the data still
  lists it; any other failed file (a refused session gets the same HTTP 400 and "404", with another
  code) stops the download rather than handing over an incomplete copy without saying so. The ZIP
  is built as the files arrive and named by the client's own date.
- 2026-12-16 · Me shows two consents: health data and voice notes. Reminders depend only on
  `client_settings.reminders_enabled` (the switch in Me), so they stop as easily as they start;
  the seeded `reminders` consent row is not shown and `send-reminders` must not read it. Language
  and theme are kept on the device for the first paint; a copy older than the device's last choice
  changes nothing, and a choice made in Me drops a `?lang=` link from the address.
- 2026-12-16 · The Week screen. `week_items` lists what was due each day, including ended
  programmes for the days they ran. While an ended programme's last day is still the client's today
  (the coach ended it early), only what was ticked that day shows: nothing else can be ticked any
  more. Consistency still counts that unfinished day as due, as it does every day until it ends.
  "Welcome back" needs three or more missed practice days since the last one practised (rest days
  and days with nothing due don't count), something due today, and today not a rest day, so keeping
  to a sparse plan never triggers it. The reflection opens on Friday; a reflection being written
  keeps its week on screen past midnight until it's saved.
- 2026-12-15 · `export_my_data()` returns the caller's own rows as JSON (profile, settings, links,
  consents, screenings, programmes past draft and their items and practices, ticks, rest days,
  feedback, voice-note metadata, reflections). Coach-only tables never appear. The app adds the
  audio through signed URLs and builds the download in the browser.

## Brand

- 2026-12-14 · Practice tints approved by the coach (in chat with Claude, 2026-12-14: "Tints:
  approved (heather as the seventh tint, deeper light honey, dark sage)"): heather `#DDD8E5` as the seventh tint
  (meditation, paired with the website's dusk in dark), the deeper light honey `#EDC78E`, and the
  dark sage `#3B4332`. Rationale in `docs/design-direction.md`.
- 2026-12-15 · Secondary text is 15/20, not the brief's 15/22 (§14): 22 px put every label, hint
  and error off the 4 px grid. The practice card's minimum grows from 76 to 80 px so a one-line card
  stays at 80 px. The sign-in code digits are set in IBM Plex Mono, as data.

## Spikes

- **Web push (`jsr:@negrel/webpush@0.5.0`)**: works in Deno 2.9. It encrypts to a local push
  service, the fake browser decrypts per RFC 8291/8188, the VAPID ES256 JWT verifies, the largest
  allowed payload (3,993 bytes plaintext) encrypts to ≤ 4,096 bytes, and 404/410 map to "gone"
  (`supabase/functions/_shared/webpush_test.ts`). Inside Supabase **Edge Runtime** it is proven by
  `supabase/functions/tests/push_runtime_test.ts` against the test-only `push-selftest` function in
  the CI `db + functions` job. The build sandbox's TLS proxy stops the local Edge Runtime container
  from downloading JSR modules, so that half runs only in CI. A fresh application-server key pair is
  generated per message. Fallback `npm:web-push` is not needed unless the runtime test fails.
  _Result: recorded after the first full-lane run of the Supabase skeleton PR._
- 2026-12-16 · Voice notes recorded before a client withdraws voice-note consent are deleted within
  the hour (brief §15 promises 24 h): pg_cron runs `app.call_purge_voice_notes()` at :23 each hour,
  which posts to the `purge-voice-notes` Edge Function with the shared secret from Vault
  (`x-cron-secret`, compared in constant time; JWT verification is off for this function only, as
  no user is involved). The function lists due notes with `voice_notes_to_purge` (service role
  only: notes created at or before the client's latest withdrawal, so re-consenting later doesn't
  save older notes), removes their files, then their rows, 200 at a time within a 20 s budget, and
  logs only counts and error codes. A note whose file removal fails keeps its row and is retried
  next hour. The same rule (`app.voice_note_withdrawn`) is in the access rules, so a due note is out
  of reach at once, not only once purged: the coach can't read it, open its file or mark it heard,
  and the client can't upload its file, even after agreeing again. Without both Vault secrets
  (`project_url`, `cron_secret`) the job sends nothing; since pg_net reports no failures, the
  release smoke must check the secrets and the function's answer (PROGRESS). pg_net's grants on
  its `net` schema to the API roles come from Supabase's admin role and can't be revoked by
  migrations; they're unreachable while the API exposes only `public`, so `net` must never be
  exposed. Signed-in callers reach the rule only through helpers tied to them
  (`coach_hears_voice_note`, `my_voice_note_kept`), so nobody can learn when another client
  withdrew. A note inserted in the microseconds while a withdrawal is committing can escape the
  rule (both are stamped with their transaction's start); it stays hidden while consent is
  withdrawn. Accepted.

## 2026-12-16 · A former coach reads only what was recorded while they coached

Found by the RLS fuzz: an ended link read every health row of the client, so a former coach saw
their reflections, feedback, screenings, rest days and voice notes from their next coaching too.
Links now carry `ended_at`, stamped by a trigger when the link ends (however it ends) and never
changed; links that had already ended get the end of their last day in the client's zone. An ended
link reads rows recorded before `ended_at` (`app.coach_reads_health(client, recorded)`): "recorded"
is `created_at`, or `updated_at` for reflections, which can be edited later. A fixed moment, so
neither the next coach resending an invite nor the client changing time zone moves the window (an
earlier version computed it from those, and the audit showed both could). The coach policies on
screenings, rest days, feedback, reflections and voice notes, `coach_hears_voice_note`,
`mark_voice_note_heard` and `mark_health_seen` use it; the unwindowed `coach_reads_voice_notes` is
gone. Ending or withdrawing a link now ends the coach's live programmes in a trigger, not only in
`set_client_status`, so ticks and feedback on them can't change afterwards. There is no lower
bound: a former coach keeps the history they could read while coaching, including what came before
them. Consent, settings and the profile stay readable, as before (narrowed on 2026-12-18, below).

## 2026-12-16 · A double tap ticks once

Brief §19.5 asks that a double tap make exactly one completion. Until now a second tap ticked and
then took the tick back (held for undo, then sent). The practice card now ignores a tap within
400 ms of a tap that ticked it (`DOUBLE_TAP_MS`), about a double-tap interval and well under the
pause before anyone deliberately takes a tick back. Taps after "not done yet" are not limited, so
tapping straight back still restores the tick. Found by the live e2e (`e2e/live/ticks.spec.ts`).

## 2026-12-16 · Attention flags: what each rule reads

The roster's flags (brief §7) are worked out in `src/shared/flags.ts` from the facts the
`coach_client_summary` view returns (a security-invoker view, so the coach's own RLS decides what
it holds). Where the brief leaves room:

- **No activity**: a tick, a feeling, a voice note, a rest day or a reflection all count. The flag
  shows when the client's local today is 2 or more days after their last one (or after coaching
  started, if nothing yet), only while the link is active and the active programme runs today
  (started and not past its end date: nothing ends a programme automatically when its dates pass).
- **Mood**: the 7-day mean of individual feelings against the 28-day mean, with at least 3 feelings
  in the 7 days.
- **Low week**: from Wednesday, done ÷ due over Monday to yesterday (today isn't over), rest days
  left out; partly done counts as done.
- **Health info updated** (from the Phase 3 decision) joins the list. Data flags never show while
  the coach can't read the data (consent withdrawn); "consent withdrawn" shows instead, while the
  link is active or paused.
- **Ended links** keep the flags for things from the coaching still to review (an unheard voice
  note, unopened health information, both recorded before the end) and drop the ones about the
  coaching going on (consent, no activity, mood, low week).
- Order: consent, voice note, no activity, mood, low week, health, invite. The roster sorts by the
  most urgent flag, then the number of flags, then name.

Every flag has a seeded example (Sam, Lucía, Priya, Mei, Tomás), checked against the real view by
`e2e/live/flags.spec.ts`.

## 2026-12-16 · The roster stays live through an empty pulse, not Postgres Changes

The brief asks for realtime on completions, feedback and voice notes over one channel. Postgres
Changes would send row contents through the `supabase_realtime` publication, and Supabase applies
no RLS to delete events: every subscriber to a table gets the old row's key. Instead, a trigger on
each table the roster reads (ticks, feelings, voice notes, rest days, reflections, screenings,
consents and the link itself) sends an empty private broadcast, `roster`, on `roster:<coach id>`,
and the roster refetches `coach_client_summary` through the coach's RLS. The message names no
client and no row. The triggers are per statement, so a bulk write sends one pulse per coach, and an
update that changes nothing (besides `updated_at`) sends none. A pulse goes only to coaches who could
read the change: an active or paused link, health consent for health rows, and for voice notes also
voice-note consent and a note recorded outside a withdrawn voice consent; consent changes reach
coaches of open links, and of ended links for health-data and voice-note consent only (a withdrawal
hides the client's data from either roster; since 2026-12-18), profile
changes (name, time zone) also an invite's coach, link changes the link's coach. An invite's or an
ended link's coach gets no health pulse, and a coach whose invite was withdrawn hears nothing. Only that coach at AAL2 may receive on the topic (a policy on `realtime.messages`
that also checks the topic being joined is the coach's own), and nobody may send on it. Pulses are
debounced by 600 ms on the coach's side, and refetched at least every 2 s while a burst lasts
(`PULSE_MAX_WAIT_MS`, 2026-12-24, from a stress run where steady activity put the refresh off; the
last change of a burst still lands, and a refetch already on its way is not cancelled); rejoining after a drop also refetches, focus refetches as
usual and a 15-minute interval backs that up, so a missed pulse is caught up.

Realtime's "Allow public access" setting is on by default, which lets any signed-in user join
public channels (nothing here uses them). At deploy (Phase 7) it is turned off in the staging and
production Realtime settings, so only private channels with a policy can be joined. Broadcast rows
stay in `realtime.messages` until Supabase drops the day's partition; they hold only `{}`.

Pulses are not throttled: a throttle would drop the last change of a burst (a tick, then its
feeling seconds later) until the 15-minute refetch. A linked client writing in a tight loop could
spend the monthly message quota (about 50 statements a second for half a day). That can only
restrict Realtime (the roster falls back to refetching), costs nothing and exposes nothing, and the
person is one the coach invited; accepted, and revisited if the usage panel (Phase 5) shows it.

Free-plan Realtime limits (checked 2026-12-16 on supabase.com: 200 concurrent connections, 100
messages a second, 2 million messages a month; a project far over quota can be restricted, never
billed) are far above one coach's needs: a pulse per client write, a few dozen a day. The roster's "next session" column came with sessions (2026-12-21, "The roster's next session").

## 2026-12-17 · Points, levels and a weekly streak (the coach's change to the brief)

The brief said "never gamified" and banned badges, confetti and streak flames. The coach asked for
a points system in the spirit of Duolingo, so finishing a practice feels like progress rather than a
chore. The coach's choices (2026-12-17):

- **Streak:** weekly by default: weeks in a row where the client hit a weekly target (for example,
  practised on 5 of 7 days; a rest day counts as a day). The week in progress never breaks it, and
  one bad day can't wipe it. The coach can change it per client from the coach area: the streak
  type (weekly, a daily streak that rest days and a few pause days a month protect, a classic daily
  streak, or none) and the weekly target.
- **Private:** each client sees only their own points, level and personal bests; the coach sees
  everyone's on the roster. No leaderboards or leagues (they would tell clients who else the coach
  coaches, which is health information).
- **Calm but rewarding:** points appear as a practice is ticked, levels show as the client's orbit
  growing brighter, milestones are cards drawn in the line style, with a soft haptic and the
  optional bell. Still no confetti, flames, badges or emoji, and never guilt: nothing is ever "lost"
  in words, a streak that ends just starts again ("Every week is a fresh start").
- **When:** straight after the coach's client detail page.

So the "never gamified" line and the streak-count ban in `docs/design-direction.md` give way for
points, levels and the streak; the other bans stand. Points come from what the client already
records (ticks, feelings, notes, rest days, reflections), so there is no separate ledger to edit,
and the rules live in `src/shared` with property tests like the other domain logic.

**The rules** (`src/shared/points.ts`, 2026-12-17):

- Points: a practice done 10, partly done 5 (showing up is the habit), a feeling with a tick 2, a
  note with a tick 3, every practice due that day done +10, a rest day taken 5, the weekly
  reflection 15 (once a week however often saved). Nothing counts twice and nothing is ever taken
  away.
- Levels: level 1 at 0, then 100, 250, 450, 700… (25 × (n − 1) × (n + 2)), so early levels come
  within days and later ones still move. A level shows as the orbit growing brighter, never a bar or
  a percentage.
- On the client (2026-12-17): the level is a warm wash inside Today's ring (`--color-warm`, from
  `--orbit-wash-min` at level 1 to `--orbit-wash-max` from level 10), visible whatever is ticked,
  kept on the device so Today opens at it. Today's points line sits under the orbit ("+10" beside it
  for a moment); a milestone card appears below the practice list, so nothing moves under a finger,
  and counts as shown only once it has appeared. Week shows the current run only (the best is on
  Me). After midnight the history is read again; Week and Me count ticks still waiting to be sent.
- Each day is one of three: showed up (something done or partly done, or a rest day taken),
  nothing asked (no programme yet, nothing due that day, or logging paused), or missed. The
  history has a row for every day; a day without one reads as missed, never as kept.
- Streaks, per client (defaults for anyone the coach hasn't set): weekly with a target of 5 days. A
  week counts when the client showed up at least once and the days they showed up plus the days
  nothing was asked reach the target, so a Monday/Wednesday/Friday plan can reach 5 and an empty
  week never counts. A first week started midweek asks for its share (5 a week, started Thursday: 3
  of its 4 days). Protected daily: each day showed up adds one, a day with nothing asked keeps it
  without adding, and up to 2 missed days in each calendar month of a run (0–4) are forgiven: the
  ones that keep the run going, so showing up on one more day never shortens a streak (2026-12-17:
  spending them as the misses came let an early start use up a month's pause days). A miss past
  the month's pause days doesn't take the streak back to nothing: it starts again from the day
  after that month's earliest miss in the run. Classic daily: the same without forgiven days. Or
  none. The day or week in progress never breaks a streak; it adds once it counts. A rest day gives
  its points instead of the full-day bonus.
- Milestone cards: each new level; weekly streaks of 2, 4, 8, 12, 26, 52 weeks; daily streaks of 7,
  14, 30, 60, 100, 200, 365 days. Each card is shown once ever (kept on the device), so an undo and
  a retick never repeat one, and a mark passed overnight still shows.
- Stored (2026-12-17): the coach's choices are three columns on `client_settings` (streak mode,
  weekly target, pause days), written only through `set_game_settings` (coach at AAL2, active or
  paused link); the client reads them and can't change them. When a link ends they are kept on it
  (`coach_clients.ended_*`, 2026-12-18), and its coach reads those. Points have no table: the app scores
  `progress_days` (one row per day, up to 366 a call, through the caller's RLS). A day when logging
  was paused all day (health-data consent withdrawn, in the client's zone) comes back with nothing
  due (and a tick or rest day backfilled for it later scores nothing), so it reads as nothing asked.
  Days are read in the profile's zone as it is now. An ended programme's last day counts only what
  was ticked (ending early brings it to that day), the same whenever asked, so points never shrink.
  A paused coaching link isn't recorded over time, so its days count like any other (open with the
  coach). A tick on a day its practice wasn't due scores nothing (consistency still counts the day
  as practised; open with the coach).
- Open with the coach: a "3 times a week" practice counts as due each day until its 3 are done, so
  in the daily streaks skipping a day it didn't need breaks the streak. The weekly streak (the
  default) is unaffected.

## 2026-12-17 · Private coach notes

- `coach_notes` (brief §5) is a table of its own that no client policy touches, so a note can never
  reach the client through a row they may read. Only the coach who wrote a note reads it, and only
  while they have the person: invited, active, paused or ended (their own record of the work), not
  a withdrawn invite. They write and delete notes only while the link is invited, active or paused,
  so an ended client's are read-only.
- Notes go with the link: deleting it (a withdrawn invite, the 12-month retention purge in Phase 7)
  deletes that coach's notes about the person, by a trigger that runs as the owner (the service role
  has no rights on the table). They also go when the client deletes their account (cascade).
- A new note is filed under the programme running now (`programme_id`, optional); the database
  checks it is that coach's programme for that client. Only `body` can change; the app writes and
  deletes but doesn't edit yet. Up to 4,000 characters, never blank. Each save carries a write id
  (`client_generated_id`, unique per coach), kept while the coach retries the same text, so a save
  whose answer was lost lands once.
- Accepted: a note saved in the same instant as the link is ended can land just after it ends (the
  insert doesn't take the link's lock, unlike the status RPCs). It is the coach's own note, read
  only by them, so this is not worth an RPC.
- Notes are not in `export_my_data` (they are the coach's, not the client's). A subject access
  request would need them exported by hand: open with the coach (PROGRESS).

## 2026-12-18 · What a former coach reads of consents and settings

Until now a coach whose link had ended read every consent event and the client's current settings,
including the game settings a later coach chose. Now:

- **Consents:** the health-data and voice-note events, whenever made, and never reminders. Those
  two decide what the former coach may still read of their own time, so a withdrawal reads the same
  on the roster as in the data it hides. A first version windowed consents by `ended_at`; the RLS
  audit showed the roster then said "consent given" while the logs were hidden.
- **Settings:** the game settings in force when the link ends are kept on the link
  (`ended_streak_mode`, `ended_weekly_target`, `ended_pause_days`, set by the trigger that stamps
  `ended_at`, tied to `status = 'ended'` by a check). The former coach reads those, and their points
  for their time are scored as the client saw them; `client_settings` is read only by an open
  link's coach. A first version let the former coach read the row until a later coach took the
  client on, which told them when the client moved on and scored by defaults after it.
- Realtime follows: no pulse to an ended link's coach for a reminders change.
- Open question for the coach (pre-existing): a client who withdrew health-data consent and agrees
  again for a new coach also re-opens a former coach's view of their own time.

## 2026-12-21 · The practice library's writes

- **A new practice's id is made on the device** (`insert (id)` granted on `practices`), kept while
  the form is open. A save whose answer was lost, sent again, hits the duplicate key and is then
  written over by id (RLS: only the coach's own), so it lands once and as last typed. An id is only a
  uuid: whose practice it is stays RLS's and `practices_check_coach`'s decision.
  Accepted (RLS audit): a coach at AAL2 who already knows another coach's practice id learns from a
  23505 that it is taken, and nothing else; ids are random and only a client of both could pass one
  on. Everyone else sending an existing id gets the same refusal as with a new one (pgTAP 036).
- **Archive time is the database's** (`practices_archived_at`): archiving stamps `now()`,
  archiving again keeps the first time, restoring clears it. The device's clock is not believed.
- **A practice a started programme uses keeps its type and length** (`practices_guard`, Phase 4).
  The editor locks both with the reason; if a programme takes the practice up while the editor is
  open, the refusal is named and the form goes back to the stored type and length, keeping the
  other changes for the next save. Only a refusal of a save that changed either is named that way;
  any other refusal is a plain failure.
- **Delete** only a practice no programme has used (any status, drafts included: the foreign key
  refuses it); otherwise archive. A delete whose answer was lost is done once the practice is gone.
- **Templates** are practices marked `is_template`: listed first, and a new practice can start
  from one (copied as an ordinary practice). Typed work is replaced only after asking.

## 2026-12-21 · The programme editor's writes

- **Multi-row edits are RPCs that run as the coach** (`revise_programme_item`,
  `end_programme_item`, `start_programme`): the policies and guards still decide; the functions
  only make the change atomic and date it by the database. A change to a started item is a new
  version from the day after the latest date on earth (UTC+14), the guards' own "today", so no
  tick already possible anywhere falls outside its version; for a client in the west that can be
  two of their days ahead, so the editor shows the date the new version starts. A new version
  names the one it replaces (`replaces`, written once, one successor each, checked to be in the
  same programme and to start the day it stops), so versions stay linked whatever is reordered.
  Reordering is a plain `sort_order` update (allowed on started items).
- **Each lands once when sent again after a lost answer.** A new version takes an id made on the
  device (`new_id`), so a resend finds it and returns it; an in-place change is the same change;
  taking out an item already stopping after today, with nothing after it, is already done;
  starting a programme already live leaves it as it is. Only the current version of a started
  item changes or is taken out: a version replaced today refuses both, so a replaced version
  can't be ended while its successor keeps running.
- **Starting a draft ends the coach's live programme for that client** in the same step. A
  programme goes live only from the client's today or later (never backdated: days nobody could
  practise would be due and counted), only while the link is open, and under a share lock on the
  link taken before the live programme ends (the order `set_client_status` takes), so it can't
  race the link ending and the two never deadlock (checked by hand, TESTING.md). A draft starting
  later leaves the days until then without a programme, and a draft already over doesn't start.
- **A programme that hasn't started takes its practices along when its start moves**
  (`programmes_move_items`, 2027-01-01 migration): each practice not yet started shifts by the
  same number of days, both ends, so the plan keeps its shape, versions stay joined and moving
  there and back is a round trip. Without it, a draft moved earlier and started would leave the
  client nothing to do until the old date. It runs as the caller (policies and guards decide). A
  start moves on its own: moving it in the same write that starts or ends the programme is
  refused (23514), as either would leave practices on the wrong days. A move never takes a live
  start into the client's past (also for the service role), and a version not started can't move
  away from a started one it follows (23514; the move locks the programme's practices first, so a
  revision committing meanwhile is waited for and seen). The end date is the coach's to set:
  practices past it simply aren't due. The editor sends only the details that changed, so a
  title or end-date save doesn't touch the start. Known gap: a start change on a live programme
  takes the programme row, then the link (share), then the items, while ending a link (or the
  client deleting their account) takes the link first; the two could deadlock (one fails with
  40P01 and is tried again). It needs a start move at the same moment, so it's left for an RPC
  that locks the link first if it is ever seen.
  These rules bind the coach; the service role (server code, and the local tests' fixtures) can
  still write a programme directly, as before, including a live one with a past start (only a
  move is checked for it). No server code starts programmes today.
- **The switch day.** The old programme's last day is the day it is replaced, as when any
  programme ends: what was done that day stays, and what wasn't can no longer be ticked. The
  editor says so before the coach starts the new one. (Open with the coach: whether the old
  programme's unticked practices that day should count; see PROGRESS.)
- **New programmes and items carry an id made on the device**, as practices do, so a save resent
  after a lost answer lands once. The same accepted trade-off as practices: a coach at AAL2 who
  already knows another coach's programme or item id learns from a 23505 that it is taken, and
  nothing else; a client is refused before the key is checked (pgTAP 037). As with practices, a
  resend that arrives after the row was deleted (a draft, or an item not yet started, removed from
  another device) brings it back; the editor shows it and it can be removed again.

## 2026-12-21 · Usage panel

- **What it shows** (brief §10, §16): database size (`pg_database_size`) against Supabase Free's
  500 MB, file storage (the sum of `storage.objects` sizes) against 1 GB, both rounded up to whole
  MiB, invite emails sent today and this month against Resend Free's 100 a day (reset at 00:00 UTC) and 3,000 a month, and Edge Function
  calls this month against 500,000. From four fifths of a limit it says which limit is close
  ("Close to today's limit.", "Close to this month's limit.") in plain text (never red). Sizes are binary, as Supabase reports them.
- **Counting.** Each Edge Function wraps its handler in `counted()` and calls `note_usage` with the
  runtime's service key, after the answer (`EdgeRuntime.waitUntil`), so it never slows or fails a
  request; invite-client also counts each email Resend accepted (a repeated invite that Resend
  sends once, by its idempotency key, is counted twice: the figure errs high). The function and
  email names are a fixed list in the table's check, and `scripts/checks/functions-counted.test.ts`
  fails if a function doesn't count, or isn't on that list. One row per UTC day,
  kind and function name (`app.usage_counts`, not exposed, RLS on, no grant to the API roles), kept
  400 days. Counts only: no ids, addresses or request details. A count that can't be written is
  logged as a status and dropped, so it never fails the request. Preflights answered by the gateway
  never reach a function, so they aren't counted; the plan's own figure may be a little higher.
- **Months are calendar months (UTC).** Supabase counts calls per billing cycle, which may start on
  another day; the panel is a guide, and the Supabase and Resend dashboards hold the exact figures.
- **Sign-in codes** go through Supabase Auth's SMTP (the same Resend account) and aren't counted;
  the panel says so. Counting them would need an Auth "send email" hook (not worth it on Free yet).
- **Reading.** `usage_summary()` is SECURITY DEFINER and answers only a coach at AAL2 (42501
  otherwise); it is listed in the fuzz's pinned RPCs and tested in pgTAP 039.

## 2026-12-21 · Sessions

- **Not health data.** A session is the coach's diary entry (when, where to join, whether it
  happened), so withdrawn health-data consent doesn't hide it, unlike logs and reflections. What
  was said goes in the coach's private `session_notes`, never on the session row the client reads.
- **Who reads.** The client reads all their own sessions, with every coach they had. A coach reads
  theirs while they have the person (invited, active, paused or ended; not a withdrawn invite),
  like `coach_notes`. An ended link's sessions are read-only.
- **Who writes.** The coach adds sessions by hand (scheduled, manual) and moves them, changes the
  link, cancels or completes them while the link is open. A Calendly booking is moved or cancelled
  in Calendly (the sync brings the change); here the coach can only mark it completed. Completed
  only once it has started; a cancelled, completed or superseded session doesn't change. Only a
  reschedule supersedes (the sync, as the service role, which gets its grants with Phase 6.5).
  Nobody deletes a session. https joining links only.
- **Ending coaching** (or withdrawing an invite) cancels the coach's sessions still to come with the
  person, Calendly's included; pausing keeps them. The Calendly booking itself stays until the
  coach cancels it in Calendly (or the sync learns to, Phase 6.5).
- **A coach's write to a session or session note holds the open link** (share lock) until it
  commits, as a programme going live does: an ending waits for it and cancels a session still to
  come, a deletion waits and takes it out of sight; either one first makes the write refuse. A session under way when coaching ends, or a past one never marked completed, stays
  `scheduled` (nobody may change an ended link's sessions); the apps show a session as past once
  it has ended (one under way is still coming up).
- **Sessions on client detail (Phase 6.2).** Times are in the coach's device zone, with the
  client's time beside them when their zone differs; a time typed for a day the clocks skip moves
  forward by the gap, and one they repeat takes the first (a move that leaves the date and time as
  they were keeps the stored start exactly). Coming up holds what isn't over yet, a cancelled
  session included (marked, in its place) until its time has passed; Past holds the rest, latest
  first, without superseded bookings. Only manual sessions still to come can be moved or cancelled
  (a Calendly booking changes in Calendly); any session that has started and is still scheduled
  can be marked completed. A session may be added for a past date (one logged afterwards). One
  write id per add form: an answer lost, then the draft changed and saved again, changes the
  session it added. A note saves as one row per session: the last save wins, and saving it empty
  deletes it. A refusal from the database (an error, or nothing changed) says the change wasn't
  saved and why, and the list refetches; ending or withdrawing coaching on the page refreshes it too. The lists
  move on every minute, but hold still while a form or question is open in them (an item that
  moved list would lose what was typed).
- **A deleted link** (an invite deleted while open or after withdrawal, an ended link purged at
  retention) cancels its sessions still to come and stamps every session from it
  `link_deleted_at`: the coach never reads those again, even after inviting the person anew, so
  nothing about the person stays with that coach (as with their notes). The client keeps them.
- **Notes** (one per session): coach only, written while the link is open, only on sessions the
  coach still reads, deleted with the link
  (a deleted invite, the retention purge), as `coach_notes`. The sessions stay with the client.
- **Download my data** includes the client's sessions (without the coach's write id), not the notes.
- **The roster's next session** is each client's soonest scheduled session not yet over (one under
  way counts, marked "under way"), in the coach's own time, written as on the client's page ("Fri
  18 Dec 10:00", with the year when it isn't this year), read from `sessions` beside
  `coach_client_summary` in its own query, soonest first: a failed one says "Couldn't load" in the
  column (never a dash, which means nothing booked), and the roster itself still shows. The column
  moves on every minute. The roster's widest grows to 1280 px to fit it. A change to a
  session pulses its coach's roster topic (`app.sessions_pulse`, pgTAP `041`), once per statement,
  not for a deleted link's sessions; the pulse also refreshes an open client's sessions.

## 2026-12-21: The client's Sessions tab

Times are in the zone from the client's settings (the one their reminders use). When the device is
elsewhere, the next session's card names that zone in words ("Eastern Time", from
`Intl.DateTimeFormat` `longGeneric`, else the city), never its id. The countdown says minutes in
the last hour, hours until 12 hours away, then calendar days in that zone ("tomorrow"), through
`Intl.RelativeTimeFormat`, and "Happening now" until the session ends; a session minutes away just
after midnight never says "tomorrow".

"Add to calendar" is a `data:text/calendar` link with `download`. It is not yet checked on a real
iPhone home-screen app or on Android (Google Calendar can't open a downloaded file): a device check
is a follow-up in PROGRESS, and if it fails, the 6.6 `ics` function serves the same file per session
over https. The file carries a generic title, the joining link, and a UID from the first session of
its reschedule chain (`originalSessionId`, `sessionUid`, which the 6.6 feed will use too), so adding a
moved session again updates the same event. Calendly also emails its own invitation for a booking,
under its own UID, so a client who adds both gets two events; the button stays, since many clients
never open that email. It is hidden while a session is under way. Superseded sessions (moved) aren't
shown; cancelled ones still to come are, muted, with the status first. Booking and rescheduling
arrive with Calendly (6.5).

## 2026-12-21: Push subscriptions

- **Server-only tables.** Nobody reads a subscription through the API, not even its owner: the browser
  knows whether it is subscribed, and Me asks the browser. Saving and forgetting go through two
  caller-only RPCs (`save_push_subscription(endpoint, p256dh, auth_secret)`, `forget_push_subscription`).
  A browser saved by another account becomes the caller's only when the caller also has its keys
  (the browser re-subscribed for them), so an endpoint seen elsewhere can't be taken over. Ten
  devices per person, by when each was last saved; the oldest goes. The coach saves devices only at
  AAL2. No user agent or other browser details are kept.
- **Endpoints are limited to the push services** (FCM, Mozilla, Apple, Windows) by a check
  constraint, so send-reminders never posts to an address a client made up (no SSRF through push).
  A new push service means a migration.
- **Never inherited.** The device remembers who turned reminders on (`grw-push-owner`); opening
  the app as someone else drops that subscription instead of saving it for them (the previous person
  may have left without signing out). Push code runs one operation at a time and loads only after the
  first screen. An address the server refuses (a push service it doesn't know) reads as "this browser
  can't show reminders", not "try again".
- **The page clears the app badge**, whenever it is in front; the worker doesn't on a tap (clearing it
  and then focusing a window crashed the page in Chromium).
- **Signing out forgets the browser** (server first, then the browser's own subscription), so the
  next person on a shared device gets no reminders meant for someone else.
- **Not in Download my data.** A subscription is a browser-issued address with no personal content,
  and the reminder time and switch already are. The log holds only dates and kinds; send-reminders
  will keep it short (a later step).
- **Builds need `VITE_VAPID_PUBLIC_KEY`** (from `scripts/gen-vapid.ts`; the private half goes to the
  Edge Functions as `VAPID_KEYS_JWK`). Without it, Me says the browser can't show reminders. Test
  builds use a public key whose private half was thrown away.
- **A new push key re-subscribes.** On open, a subscription made with another key is dropped and
  made again with the current one, so rotating the VAPID key needs no action from anyone.
  `pushsubscriptionchange` isn't handled yet (the next open re-saves).
- **Headless Chromium never grants notifications**, so the e2e test of the service worker records
  what `showNotification` was asked to show, after a real push event delivered over CDP.

## 2026-12-21: Daily and weekly reminders (send-reminders)

- **When.** The daily reminder goes in the hour after the client's reminder time, in their own zone;
  runs every 15 minutes (at :04, :19, :34, :49), so it arrives up to 15 minutes after, and a late or
  missed run still sends inside the hour, but never past the client's midnight (it says "today"); a
  time after 23:45 counts as 23:45, so it still has a run before midnight. A
  time skipped by a clock change sends an hour later in clock terms, once; a time that comes twice
  sends the second time. Each push lives with the push service only while it is true (its time to
  live: two hours, or until the client's midnight if sooner; the reflection until Sunday ends), so a
  phone that was off never shows yesterday's "today". The weekly reflection reminder: Sunday from
  18:00 local, for a week with something due in it, unless that week's reflection is written.
- **Who.** Clients only (a coach's session reminders come with session-reminders), while coaching is
  **active** (not paused: a pause is a break, so no nudges), with health-data consent (ticks and
  reflections need it), Gentle reminders on (the only switch, as decided on 2026-12-16: the `reminders` consent row isn't read), and a device. The daily
  one only with practices left that day (a partial tick counts as done) and not on a rest day.
- **At most once, never twice.** Postgres claims each reminder by writing its log row first
  (`claim_reminders`, one statement, `on conflict do nothing`), so overlapping or repeated runs can't
  send one twice; a push that fails isn't retried. Daily and weekly rows are kept two weeks, session
  rows 30 days after sending; each run prunes, by when rows were sent (the server's clock, never the
  run's), so a run with a wrong clock can't clear the log and resend. A push gets 8 seconds; device
  updates go a hundred at a time. Reminders are claimed 50 at a time (each device costs a key
  agreement, and an Edge Function has little CPU time), claiming again until none are left or 20
  seconds have passed; the next run picks up the rest inside the hour.
- **Words.** "A gentle reminder: Your practice for today is waiting, whenever suits you." / "Un
  recordatorio amable: Tu práctica de hoy te espera, cuando te venga bien." (with a number: "Your 3
  practices for today are waiting…" / "Tus 3 prácticas de hoy te esperan…"). The reflection: "Your
  week: A few quiet minutes to look back on your week?" / "Tu semana: ¿Unos minutos tranquilos para
  repasar tu semana?" The badge shows what's left; the reflection leaves it alone. Copy lives in the
  function (server-side, en/es).
- **Devices.** A push service's 404/410 deletes the device; a success notes `last_success_at`.
  Logs carry counts only.

## 2026-12-21: Calendly bookings (calendly-webhook, sync-calendly)

- **The link.** The coach pastes their secret event type's link into the app (`set_booking_link`, at
  AAL2, kept in lower case, unique in any case); it is never in the repository. Clients read it while
  coaching is open (`my_booking_link`) to book with their name, email and client id (`utm_content`)
  pre-filled.
- **One token, one coach.** The Calendly token is the coach's own (`CALENDLY_TOKEN`), and
  `CALENDLY_COACH_ID` names that coach: the sync resolves only their link, and only to one of the
  token's **secret** event types whose `scheduling_url` matches. Another coach's account, or a public
  link pasted by mistake (the discovery call), can never be fed bookings. Only bookings of that event
  type are applied; anything else is dropped before anything of it is read or kept.
- **Applying a booking** is Postgres's (`calendly_apply`, service role only): keyed by the invitee URI,
  so a duplicate delivery changes nothing (Calendly's "deduplicate on `payload.uri` + event"), and
  order-free: a cancellation that arrives first is stored cancelled, a session no longer scheduled
  never changes again (a late "active" doesn't revive it), a session changes time or place only while
  coaching is open, a session from a deleted link is left as it was, and a reschedule links the new
  booking to the old one and supersedes the old one whichever event comes first. Locks follow an
  ending's and an account deletion's order (account, unmatched bookings, profile, link, sessions):
  every booking first locks the accounts it concerns (a stored one: its sessions' clients; a new one:
  the client id, the email's owner and the old booking's client), so a deletion either waits for it
  and then forgets it, or commits while it waits and it is forgotten too; a new one then locks the
  profile and the open link (an ending waits, then cancels it); last, the sessions involved, in one
  order (both halves of a reschedule arriving together wait, never deadlock). A booking first seen
  after a deletion has committed is like any other new booking. A booking already stored keeps
  changing even if the booking it rescheduled was forgotten. Checked by hand (TESTING).
- **Who it is.** The client id the app pre-filled, unless the email typed names a different client
  (then nobody: a client can't put a session in someone else's diary by typing their email); else the
  email's owner (any case); else, for a reschedule, the old booking's client. Always among the coach's
  clients while coaching is open. Anyone else goes to an unmatched list the coach sees, kept until a
  week after the booking ends (a daily job, whether or not Calendly can be reached), and is matched by
  the next sync once invited.
- **Matching by email alone, by design.** A booking with no client id (someone who booked from the
  coach's public link rather than the app) goes to the client whose account email it names. The
  brief asks for email matching, every client was invited by the coach, and the coach sees every
  session, so a booking under someone else's email is the coach's to cancel in Calendly; the app's
  own button always sends the client id, which wins.
- **A deleted account** forgets its bookings: every Calendly session deleted with it (a trigger on
  `sessions`, so a booking applied while the deletion waited is caught too) and every unmatched
  booking under its email (a trigger on `auth.users`, where the email still is) leaves its invitee
  URI, kept until a week after the booking ends (URIs only), so the sync never stores their name and
  email again, nor a reschedule of one of those bookings.
- **The webhook** checks `Calendly-Webhook-Signature` (HMAC-SHA256 of `"<t>." + raw body`, hex, 5-minute
  window, constant-time) on a body of at most 256 KB (refused by its length before it is read) and
  answers 2xx for anything signed, so Calendly never disables the subscription over a booking we
  ignore; 500 only when Postgres can't be reached (Calendly retries).
- **The signing key is ours.** Calendly lets the creator of a subscription supply its signing key and
  never shows it back, so the key is a Supabase secret (`CALENDLY_SIGNING_KEY`, 32+ characters) and the
  sync creates the subscription with it. Rotating the key: delete the subscription in Calendly (or let
  the sync re-create it once Calendly disables it). The token goes only to `api.calendly.com`.
- **The sync** runs every 30 minutes (:11 and :41): it resolves the link, re-creates the webhook
  subscription if it is missing or disabled (a failure there is logged and the bookings still sync:
  polling is the safety net), and lists the coach's events starting in the next 60 days, cancelled
  ones included. It asks for the invitees only of events that are new or changed (Postgres tells it
  what it has: status, times, join link), so a run normally costs a handful of requests; at most 45 a
  run (under the Free plan's 50 a minute) and 60 seconds, and one booking failing doesn't stop the
  others.
- **Not yet:** cancelling the Calendly booking when the account is deleted (it's forgotten; the coach
  cancels in Calendly). Done 2026-12-22 (below). The coach's screen and the client's Book button followed (6.5b), and
  cancelling when coaching ends (below).

## 2026-12-21: Cancelling in Calendly what the app cancels

- When coaching ends, or an invite is withdrawn or deleted, the app cancels the sessions still to come.
  A Calendly one is then cancelled in Calendly too, by the next sync that lists it (every 30 minutes; Calendly bookings within 60 days, up to
  10 a run), so the
  client's calendar and Calendly's emails agree with the app.
- `calendly_sync_start` names the events of the coach's Calendly sessions still to come whose every
  session the app has cancelled (a deleted invite's included). The sync cancels one
  (`POST /scheduled_events/{uuid}/cancellation`) only while Calendly lists it active as a one-person
  event (`invitees_counter.limit` 1) with its one invitee. A session the client cancelled (already
  cancelled there) and any event that can hold someone else (a group event) are never touched.
  Calendly's cancellation then arrives as a webhook and changes nothing.
- The reason Calendly shows the client is fixed, in both languages, with no client data: "Cancelled by
  your coach in the coaching app. / Cancelada por tu coach en la app."
- At most 10 cancellations a run, and the first failure (a token without the scope fails them all)
  stops the rest until the next run, so the bookings themselves always get their turn. Failures are
  counted and logged by status.
- The coach's token needs `scheduled_events:write` for this, if Calendly asks for scopes.
- The coach never cancels a Calendly session in the app (only marks it completed), so "cancelled in
  the app, active in Calendly" means the app ended it.

## 2026-12-22: The calendar feed (ics)

- A client turns a feed on in Me and gets a link, `/functions/v1/ics/{token}.ics`, to subscribe to in
  their calendar app. The token is 32 random bytes (pgcrypto's `gen_random_bytes`) in base64url,
  shown once; Postgres keeps only its SHA-256 (`calendar_feeds`, one per client), so a database
  leak gives no working link. A new link replaces the old one at once; turning it off deletes the
  row; deleting the account takes it with it. Nobody reads the table through the API.
- A calendar app sends no JWT, so `ics` runs with JWT verification off and the token is the key. It
  refuses anything not shaped like a token without asking Postgres, then asks `calendar_feed` as the
  service role: one call, which answers only for a token whose hash it holds. Unknown, turned-off and
  replaced links all get the same 404. The function logs a step and a status, never the token
  (Supabase's own request logs, which only the project's owners see, may keep the path, token included).
- What the feed holds is what the client reads in the app: their own sessions with any coach,
  scheduled or completed, ending within the last 90 days or later (at most 500: the latest, so those
  to come before past ones). Cancelled and superseded sessions are left out, so a subscribed calendar
  drops them; each event's UID is the first session of its reschedule chain, followed only through
  superseded sessions (the app's "Add to calendar" file uses the same chain), so a moved session
  moves, and a session still shown keeps its own id: no two events share a UID. (The app's file
  follows the chain whatever the earlier session's status; they differ only for a booking naming a
  session that was already completed, which Calendly isn't expected to send.) Titles are generic ("Coaching session · GR Wellness", or in Spanish), with the
  joining link when it is a plain https address. `Cache-Control: private, max-age=900`; the calendar
  asks for an hourly refresh.
- Only clients have a feed (a coach's diary names clients). Calls are counted for the usage panel.
- Not in the data export: the table holds only a hash and a date.

## 2026-12-22: Session reminders (session-reminders)

- A session's reminders go out 24 hours before (in the hour from then) and 1 hour before (until 10
  minutes before), from `session-reminders` every 15 minutes (pg_cron, at :07, :22, :37 and :52,
  between `send-reminders`' runs). Postgres claims each in `notification_log` before it is sent
  (`claim_session_reminders`, service role only): once per person, kind and session, whatever the
  run, with the database's clock. A missed window isn't made up; a session booked or moved after a
  window passed gets no reminder for it. A session moved in place (a manual one, or a Calendly time
  change to the same row) has its reminders re-armed by a trigger, so they go out again for the new
  time (with a new Resend idempotency key); a Calendly reschedule is a new session, so it gets its
  own, and the superseded one gets no more.
- Who: the client gets an email (to their sign-in address) and, with Gentle reminders on, a push;
  the coach a push on the devices they saved (no email: the coach has their own diary and
  Calendly's). Only for a session still scheduled, whose link is there and open (invited, active or
  paused). Sessions aren't health data, so consent doesn't stop them.
- The email is an appointment reminder, so Gentle reminders (which covers the nudges) doesn't turn
  it off. It goes through Resend with an idempotency key per session, kind and person, and counts
  towards the usage panel's emails. Volume: two emails a session, so about 260 a month at 30
  sessions a week, inside Resend Free's 3,000 a month and 100 a day alongside invites. If the coach
  also turns on Calendly's own reminder workflows, Calendly clients get both: leave those off.
- Times are written in the person's own zone and language ("tomorrow at 10:00 (GMT)", "mañana a las
  11:00 (CET)"), with the weekday and date when it isn't tomorrow or today. The hour's reminder says
  "in about an hour" from 45 minutes, otherwise the minutes left (a session booked late). Each push
  is tagged per session and kind, so the hour's alerts again rather than silently replacing the
  day's. The coach's push names the client
  (end-to-end encrypted to the coach's own device); no names, addresses or times are logged.
- Without VAPID keys the emails still go; each push then counts as failed in the run's log line.
- No send starts more than 60 seconds into a run (a slow push service or Resend can't hold it past
  the Edge Function's limit); what's left counts as failed, as a claimed reminder is never resent.

## 2026-12-22: The heavy lane (load test and mutation testing)

`heavy.yml` runs weekly (Monday 03:41 UTC) and on demand. It is callable (`workflow_call`), so the
release run can call it once the deploy jobs land; that wiring isn't in yet. Two jobs: Stryker on
`src/shared`, and k6 against local Supabase. The dependency audit and the full-history secret scan
stay in `security.yml`, which runs on the same day. The 90-day simulation (brief §19.2 layer 11) runs
in the full lane instead (below).

**Load test (`load/today.js`, `load/fixture.sql`; brief §19.2 layer 10).**

- **Clients per coach (the coach to confirm).** 500 clients split across ten coaches, 50 each. A
  one-person practice is unlikely to coach more than about 50 people at once. With all 500 under one
  coach, one roster read is 1.5 MB and grows with every client, which isn't a load the app will meet.
- **History.** Each client has four weeks of ticks and feelings, as a practice four weeks in would
  have. An empty history understated what the roster and Week read, and the empty table's planner
  statistics made the first minutes misleading.
- **Pacing (the coach to confirm).**
  - Clients arrive at a constant rate over the 10 minutes, and so do roster refreshes, as people do.
  - The spike is 200 ticks in ten bursts of 20, one burst a second. Each tick is sent twice at once
    (a double tap or a replay), so 40 requests land together every second, 24 times the clients'
    pace.
  - Firing all 400 requests in the same instant only measured the queue for the database pool
    (1.3 s median), which no real double tap produces.
- **What is checked.**
  - Thresholds come from `quality/thresholds.json`: p95 < 300 ms, errors < 0.5%, no duplicates and
    no RLS violations. They apply to all requests together and to the clients' and the spike's own
    requests.
  - The roster has its own guard of 1 s (see below). It still counts towards the overall p95.
  - A tick counts as a duplicate unless exactly one row is stored, it is that write
    (`client_generated_id`), and both of a double tap's answers name it.
  - Each client reads another client's practices, profile, ticks and feelings: one client under
    their own coach and one under another. Every read must answer, and empty. A roster row from
    another coach also counts as a violation.
  - The script also checks that every client and spike tick finished every step, that no iteration
    was dropped, and that every check passed. Nearly every app request carries a check, so in
    practice every request must succeed: stricter than the brief's 0.5% error budget, which still
    applies on its own. A failed request shows as a failed request, not as a duplicate.
  - k6 v1.4.2 is downloaded in the workflow and checked against the SHA-256 in the release's own
    `k6-v1.4.2-checksums.txt` on GitHub (checked 2026-12-22).
- **First runs.**
  - The runs found the programme item and practice policies reading every item in the database.
    #80 fixed that: `todays_items` went from ~140 ms to ~7 ms.
  - The runs also found the coach's health-data policies checking each row. #81 fixed that: the
    roster went from ~1.5 s to ~0.4 s for 50 clients with history.
  - What remains of the roster is each client's `due_items` call, about 6 ms per client. That is
    why the roster has a 1 s guard rather than 300 ms: a set-based roster query would remove it if
    a coach's practice grows past about 40 clients (PROGRESS).
  - Last local run (2 minutes, with history): clients p95 26 ms, spike p95 255 ms, roster p95
    450 ms. No errors, duplicates or leaks.

**Mutation testing (`stryker.config.mjs`; brief §19.2 layer 12).**

- Stryker 10 with the Vitest runner on `src/shared/**`. Per-test coverage, and a Node-only Vitest
  config (`vitest.stryker.config.ts`, shared tests only).
- The break threshold is `quality/thresholds.json` `mutation.minScore` (70).
- First run: 90.84% (3,437 mutants, ~5 minutes; 90.78% on a re-run). Lowest files: `time.ts` 84.7, `voice.ts` 84.2,
  `cadence.ts` 87.0.
- The HTML and JSON reports are a workflow artifact, and the job summary lists each file's score.

## 2026-12-22: Retention

Brief §15: "all of a client's data 12 months after their programme ends, with an export reminder sent
30 days before". The daily `retention` job (pg_cron at 02:43 UTC, then the Edge Function) carries it
out. Postgres decides who is due (`app.retention_plan`); the function only sends and deletes.

- **When the clock starts.** It starts from the end of coaching, the link's `ends_on`, not from a
  programme's end date. A client between programmes is still being coached. An ended link expires
  the day after 12 months from that date, in the client's own time zone (the link guard, which uses
  the server's date, never runs here: the job deletes as the owner).
- **What goes.**
  - A client with no open link goes on the day their last link expires. The whole account goes
    through the sign-in account's cascade, files first, as when the client deletes it themselves.
  - Withdrawn invites expire 12 months after the local day they were sent. This closes "withdrawn
    rows never expire" (2026-12-15).
  - An account with no link at all (an invite the coach deleted) goes a week after it was made, as
    does a sign-in account with no profile (an invite that failed half-way).
  - A client with an open link (invited, active or paused), or a later link still inside its 12
    months, keeps their account and every link. With one coach that can't happen: an ended client
    can't be invited again (`invite_client` answers `ended`). Deleting just the expired link waits for
    a second coach (see "Before a second coach account").
  - The coach's account is never touched once it has its profile. The coach's sign-in account is made
    in the dashboard, then `make-coach.sql` gives it the profile: SETUP says to do both the same day.
    A smoke-test account needs a profile and an open link, or the job deletes it after a week.
- **The reminder.**
  - Only people who ever signed in get one. Someone who never did has no data of their own to
    export.
  - It is claimed first (`app.retention_reminders`), then confirmed once Resend accepted it. Only a
    confirmed reminder starts the 30 days, so a lost answer, a run that dies, or a failed send never
    lets an account go unwarned. A failed send gives the claim back; a claim never confirmed is taken
    again 6 hours on, so the next day's run sends it again. That email names a later day (its own
    idempotency key), and the later day is the one applied, so a client who got both is never
    deleted earlier than either says.
  - The account goes on the 30th of the client's own days after the confirmed reminder, the day the
    email names. If the job finds an account already past its due day (for example on its first
    run), the reminder goes now and the deletion 30 days later.
  - At most 20 a day. Resend's free plan sends 100 emails a day, shared with sign-in codes, which a
    reminded client needs to download their data; a backlog takes a few days.
  - The email names the day and points to Me, then Download my data, and invites a reply
    (`EMAIL_REPLY_TO`, set by the coach). **The coach to review the wording** with the privacy notice.
  - An address Resend refuses for good keeps failing daily and the account stays. Nothing alerts the
    coach yet (PROGRESS).
- **Safety.**
  - Before an account's files go, Postgres is asked whether it may still go, so an invite since the
    claim keeps its voice notes. `retention_delete` then locks the sign-in account, then the profile
    (the cascade's order), and checks again under the locks.
  - The public functions read the database's clock only. The versions that take a time are in `app`,
    for pgTAP, and no API role can call them, so a wrong runtime clock or a backdated call can't bring
    a deletion forward.
  - A deletion is refused while voice-note files remain (`profiles_keep_files`). The function removes
    them through the Storage API, at most 20 pages per account a day.
  - Logs carry counts only.
- **Not covered.**
  - An invite still open is never due. The coach withdraws it.
  - Resend's log of sent emails and Auth's audit log follow their own retention (2026-12-15). Deleting
    the sign-in account in SQL leaves no Auth audit entry.

## 2026-12-22: The time-zone check

The first heavy run on GitHub put the spike's p95 at 299 ms against its 300 ms limit. A tick took
~25–35 ms on the load data and 3.7 ms with triggers off; the roster pulse (`realtime.send`) was ~1 ms.
Most of it was `app.is_valid_timezone`, which the completions guard calls: it asked
`pg_timezone_names`, which reads the server's whole tz database from disk, ~24 ms a call.

- The accepted names now live in `app.known_timezones`, filled by the migration from the same list
  by the same rules, and looked up by key. A name the table holds is still checked against the
  server (`now() at time zone`, one zone file, cached per connection), because tzdata does drop names
  now and then (`US/Pacific-New` in 2020b; distributions move old links out). A name the table doesn't
  hold gets the old check, so a zone a later tzdata update adds is accepted, only slower, as is a
  wrong name that looks like one (`Europe/Nowhere`, as before). After a Postgres image upgrade, a
  migration can refill the table so new zones are fast too.
- The function runs with definer rights so the guards (running as the caller) read the table with no
  grant on it; the API roles can't read it directly.
- The threshold stays at 300 ms (thresholds only get stricter).

## 2026-12-22: The 90-day simulation

Brief §19.2 layer 11: one client through a full programme, with gaps, rest days, a summer-time change,
a mid-programme edit and a time-zone change, checking consistency, flags, reminder counts and
retention. Two halves, one scenario. Both run in a few seconds, so they sit with the other pgTAP files
and unit tests (every full lane, and test-integrity watches them) rather than in the heavy lane the
brief names.

- **Database (`supabase/tests/053_simulation_90d.sql`).** The 2026-12-14 note planned an `app.now()`
  override behind every `now()`. It isn't needed: the guards only refuse days that haven't started,
  so the 90 days are a past window (a UK clock change on day 31: spring or autumn, by the time of year
  it runs), ticks go through `record_completion` with the client's JWT at their simulated times, the
  move is saved as the client, and the functions that run on a schedule already take a time
  (`claim_reminders`, and retention's `app.*` functions). Writes whose RPCs read the clock (the coach's
  revision, rest days, reflections, the ending) are made as postgres in the shape those RPCs leave:
  the revision made on day 45 starts on day 47, the day after the latest date on earth, and names the
  version it replaces. `claim_reminders` runs every 15 minutes of the 90 days. Checked against the
  scenario: one daily reminder on each day with something left at 19:00 local, at 19:04 local across
  the clock change (its UTC hour moving the right way) and the move, never on a rest day, with the
  count left; one on the move's day, not one per zone; Sunday reflection reminders for the unwritten
  weeks; `progress_days` and `consistency`; after the ending, no reminders and no ticks (a refusal
  only the client's own path gives, so the ticks above are known to run as the client); then the
  export reminder 30 days before 12 months on (none the evening before in New York, already the next
  day in UTC), confirmed, the account not due the evening before the day and deleted on it, with every
  row about the person. Five planted mistakes (rest days ignored, reminders in UTC, specific days read
  as daily, written reflections ignored, retention's dates in UTC) each fail it. It runs only against
  the local seed (it refuses otherwise).
- **Shared rules (`src/shared/simulation.test.ts`).** The same scenario, over a spring and an autumn
  window, through `dueItems`, `consistency`, `localDateIn` and `attentionFlags` at noon each day: the
  inactive and thin-week flags exactly when the scenario's day numbers say (given a last-active time that
  counts rest days and reflections, which is the roster query's choice and not simulated; a second gap,
  a Monday and Tuesday, makes a thin week), with expected values never
  worked out from instants and zones. A thin-week flag switched off, its boundary moved, a changed
  inactivity threshold, dates read in UTC and specific days read as daily each fail it.
- **Not simulated:** the reminder log's pruning (by the real clock), which local day a tick falls on in
  the database (ticks name their day; the shared half checks the conversion), the roster's figures
  (`coach_client_summary` reads the clock; the flags' rules are the shared half, and 030 covers who may
  read what), the client's own write path for rest days and reflections (030, 040), session reminders
  and Calendly (their own claim tests), and the Edge Functions' sending (their integration tests).

## 2026-12-22: Backups and the restore drill

Brief §16. `.github/workflows/backup.yml`, scripts in `scripts/backup/`, runbook in `docs/RESTORE.md`.

- **Nightly, the database** (01:37 UTC).
  - `dump.sh` runs the Supabase CLI's `db dump` three times: roles, schema, data.
  - The data dump leaves out Storage's own bookkeeping tables. The app doesn't use them, and postgres
    can't write some of them on a restore.
  - It adds a manifest: the migrations applied (read before and after the dump, which fails if they
    changed), each table's row count counted in the dump itself, and checksums.
  - It fails, naming the table, if any table outside Supabase's managed schemas (scheduled jobs,
    outgoing HTTP, Realtime, Vault, migration history) isn't in the dump and isn't one of the named
    exclusions. So a table the CLI stopped dumping can't go unnoticed.
  - The result is tarred, gzipped, encrypted with age to the coach's public key
    (`backup/age-recipients.txt`; the private key stays with the coach) and kept as a 14-day
    artifact. This run also keeps production awake.
- **Weekly, the voice notes** (Sundays).
  - `voice-notes.ts` downloads every file in the bucket and writes a manifest (path, size, SHA-256).
    It's encrypted the same way.
  - Its restore runs after the database restore, which brings back Storage's row for each file but
    not its bytes. A listed file that won't download is uploaded over its row; one whose bytes differ
    is refused. This was tried against local Storage with the bytes removed.
- **Restoring rebuilds the schema from the migrations, not from `schema.sql`.**
  - pg_dump leaves out Supabase's managed schemas, and with them the Storage and Realtime policies and
    the scheduled jobs. Tried 2026-12-22: three policies and six jobs went missing.
  - So the target is a fresh project at the backup's exact migrations. `restore.sh` loads the data in
    one transaction with triggers off.
  - It first empties the two tables the migrations fill (the time-zone list, the bucket row), refuses
    a target holding any other rows, and checks every table's row count.
  - A failed load prints only the SQLSTATE and the table. psql's default would quote the failing row
    (an email, a TOTP secret) into a public log.
  - `schema.sql` stays in the backup as a record.
- **The restore drill.** The brief says monthly into staging. Staging holds fake data only (its
  preview URLs are public), so production data never goes there. Instead:
  - Every full lane runs `drill.sh` in the db job, after the tests have written data. It counts every
    table before and after the dump (equal, or it stops), encrypts to a throwaway key, and wipes back
    to the migrations. It checks that a copy with a duplicated row is refused, restores nothing and
    quotes nothing. Then it decrypts, restores, and compares every table (about 40 s in CI).
  - On the 1st of each month, `backup.yml` restores a fresh production dump into a throwaway local
    Supabase on the runner, at production's migrations (main may be ahead). It checks every table,
    then deletes the plaintext.
  - Only the coach can decrypt the real artifacts, so SETUP step 9 has them list one once.
- **Secrets and their reach.**
  - The jobs run in a `backups` environment the coach limits to `main`. In a public repository, a
    workflow pushed on any other branch can't read them, and the release's `production` environment
    can take required reviewers without holding the nightly run.
  - The secrets are given only to the steps that use them, not to `pnpm install`.
  - The service key runs outside an Edge Function here (rule 8 is about the app's runtime). It adds
    little: `PROD_DB_URL` already carries the postgres password, which reaches more than the service
    key does. Storage's S3 keys would narrow the voice-note job alone, at the cost of a SigV4 client;
    it can move to them if the coach prefers.
- **The repository is public, so any signed-in GitHub user can download the artifacts.**
  - They are only the age-encrypted files (X25519 and ChaCha20-Poly1305); their sizes are visible.
  - Logs print table names and counts of files, never data or paths. The database password is
    masked in any pg_dump error.
  - The coach should know this; the alternative (storage elsewhere) needs another account.
- **Size ceilings.**
  - The 400 MB guard (`storage-guard.sh`, the brief's limit, set for a private repository's 500 MB)
    sums the unexpired artifacts before each upload.
  - With 14 nightly database artifacts (small: a few MB each at this scale) and 2 weekly voice-note
    ones, the voice-note job fails once the bucket passes roughly 160 MB (two copies of it plus the database ones under 400 MB). The failure is a plain
    message; nightly database backups carry on.
  - The fix then is fewer voice-note copies (one week's retention) or storage elsewhere; Claude
    changes it when the usage panel's file storage nears 120 MB.
  - Egress: each nightly dump reads the database once (30 × its size a month) and each weekly backup
    the bucket once, against the 5 GB monthly egress (on the Supabase dashboard's usage page; the panel doesn't show it).
- **A restore can't know what changed after the backup.** A consent withdrawn or an account deleted
  since then comes back. Nothing outside the database records them (that would be a copy of the
  same data), so `scripts/backup/after-restore.sql` withdraws every client's health-data consent before
  the app reopens: nothing health-related is shown until each client confirms in Me, and the coach
  emails everyone to repeat any deletion or withdrawal. Voice-note consent is left alone, as
  withdrawing it purges the notes; without health-data consent the coach can't hear them. Tried on a
  restored copy of the seed: five consents withdrawn, voice notes kept.
- **The coach restores on their own computer** (`docs/RESTORE.md`): a decrypted backup goes nowhere
  else, not to another person or a Claude session.
- **Deleted data lives on in backups for 14 days.** A client who deletes their account, or whose voice
  notes are purged, is still in the encrypted backups until they expire, and a restore brings them
  back. The privacy notice says so (`docs/PRIVACY.md`).
- **Unattended.** GitHub emails failures to whoever last changed the workflow's schedule, and pauses
  scheduled workflows in a public repository after 60 days without a commit (with a warning email).
  SETUP step 9 tells the coach both.
- **Until the coach adds the key, the environment and the two secrets (SETUP step 9), every job skips
  with a notice.**

## 2026-12-22: Pages headers and the Content Security Policy

Brief §12. `public/_headers` never existed. The build now writes `dist/_headers` (`scripts/headers.ts`,
via a Vite plugin), because the policy names the build's own Supabase origin: staging and production
differ, and a `*.supabase.co` wildcard would let injected code send data to any Supabase project.

- **Policy.**
  - `default-src`, `script-src`, fonts, workers and the manifest: `'self'`.
  - Network: `'self'` plus the project's HTTPS and WSS origins. Voice notes play from its signed URLs.
  - Images may also be `data:` (the coach's sign-in QR code). Nothing needs `blob:`: the export ZIP's
    blob URL is a download, which the policy doesn't govern. A recording preview would add it.
  - No frames either way (`frame-src`/`frame-ancestors 'none'`, plus `X-Frame-Options: DENY`).
  - `object-src`/`base-uri 'none'`, `form-action 'self'`.
  - `upgrade-insecure-requests` whenever Supabase is HTTPS.
  - A build pointing at plain-HTTP Supabase anywhere but `localhost`/`127.0.0.1` fails, so a LAN build
    for phone testing needs HTTPS or localhost forwarding.
- **Each environment builds its own `dist`.** The policy names that environment's Supabase project, so
  a staging build deployed to production would refuse every API call. The release builds once per
  environment, and its smoke test checks the deployed CSP names the right project (PROGRESS).
- **Calendly needs no entry.** The brief says to allow Calendly, but the app reaches it only by links
  that open a new tab, and the server does the rest. If Calendly is ever embedded, `frame-src` gets
  its origin then.
- **Inline `<style>` elements are allowed (`style-src-elem 'self' 'unsafe-inline'`); style attributes
  (`style-src-attr 'none'`) and inline scripts are not.** (Superseded 2026-12-28 for one script: the
  saved theme, allowed by its hash; see "The saved theme is set inline".)
  - The e2e test found two libraries that add a `<style>` element at run time:
    - vaul, the sheets' slide (a fixed stylesheet);
    - react-remove-scroll-bar, the dialogs' scroll lock, whose padding is measured, so no hash can
      name it.
  - Refusing them would leave sheets unanimated and the page scrolling behind modals.
  - CSS injection needs an HTML-injection bug first; React escapes output and the app sets no raw
    HTML. Scripts stay strictly `'self'`.
  - Browsers without `style-src-elem` (Safari before 15.4) fall back to `style-src 'self'` and lose
    only those two stylesheets.
- **Other headers.**
  - `Referrer-Policy: no-referrer`.
  - `X-Content-Type-Options: nosniff`.
  - `Permissions-Policy`: microphone for the app itself; camera, geolocation, payment, USB, screen
    capture and topics off.
  - `Cross-Origin-Opener-Policy: same-origin`.
  - `Strict-Transport-Security` for a year (no preload: that is hard to undo).
- **Caching.** Hashed `/assets/*` for a year, immutable. `/`, `/sw.js` and the manifest are
  `no-cache` (Pages redirects `/index.html` to `/`). Pages joins values when two rules match, so `/*`
  carries no `Cache-Control`. Fonts and icons keep Pages' default, as their names aren't hashed.
- **Installed apps get new headers through the shell's hash.** The service worker serves the shell
  from its precache with the headers it had when cached, and updates only when `index.html` or
  `sw.js` changes. So `index.html` carries `<meta name="gr-headers">`, a hash of `_headers`: a change
  to the headers alone still updates installed apps.
- **No violation reports.** Without `report-to`, a violation in production is invisible; no free
  collector fits the £0 and no-third-party rules. The e2e test is the guard.
- **Tests.**
  - `scripts/headers.test.ts` covers the generator.
  - `e2e/headers.spec.ts` (`@core`, all projects) applies the built file's `/*` headers to every
    response from the app's origin, as Pages does (`vite preview` doesn't read `_headers`). It fails on
    any violation on:
    - the styleguide;
    - Today, its practice sheet and a toast;
    - Week, Sessions and Me;
    - the coach area;
    - the shell served from the service worker's precache, with an inline script then refused, so a
      page served without the headers would fail it (`@chromium-only`).
  - A control shows the check catches an inline script and a style attribute.
  - The release's smoke test is to check the deployed headers (PROGRESS: not built yet).

## 2026-12-22: Privacy document and processor facts

`docs/PRIVACY.md` (brief §15). Facts checked on 2026-12-22:

- Resend keeps account data, email metadata and logs in the USA whichever sending region is chosen.
  Its DPA is pre-signed for every account; transfers rest on the Data Privacy Framework (UK Extension)
  and SCCs. So the app's emails carry no health data (they never have), and the notice names the USA.
- Calendly's DPA (effective 2026-06-01) relies on the Data Privacy Framework, then SCCs with the UK
  Addendum. A signed copy is on request.
- Supabase offers a signed DPA through a PandaDoc request; whether the free plan qualifies is for the
  coach to ask.
- ICO fee tier 1: £52 a year (£5 off by Direct Debit).
- An EU representative (Article 27) depends on whether the coach offers coaching to people in the
  EU; the checklist asks the coach to take advice, as a representative service costs money (rule 7).

## 2026-12-22: CodeQL

Code scanning is free for public repositories, and Actions minutes for them too, so `codeql.yml`
scans the app, functions and scripts (JavaScript/TypeScript, `security-extended`) and the workflows
(the Actions language: script injection, untrusted checkouts, over-broad tokens) on pull requests,
pushes to `main` and weekly. It reports to Security → Code scanning and isn't in `ci-gate`: findings
are triaged (fixed, or dismissed with a reason), not allowed to block unrelated work. If the
repository goes private again, the workflow stops being free and is removed (rule 7).

- **First scan (2026-12-22, also run locally, as the Claude app can't read code-scanning alerts):**
  three third-party actions on moving tags (now pinned to commits: `pnpm/action-setup` v6.1.1,
  `denoland/setup-deno` v2.0.5; GitHub's own `actions/*` and `github/*` stay on major tags) and the
  service worker's message handler without an origin check (added). Two warnings stay open as false
  positives: `scripts/ci/minutes.ts` writes a rounded number from GitHub's billing API to the step
  output, and `scripts/gen-vapid.test.ts` checks then reads a file in its own temporary folder.
- **Dependabot keeps the pins current:** monthly, one grouped PR for the three third-party actions
  (`pnpm/action-setup`, `denoland/setup-deno`, `googleapis/release-please-action`), none of which is
  in a protected workflow. GitHub's own actions stay on major tags, bumped by hand.

## 2026-12-22: Release deploys

Brief §20.2. `deploy.yml` (one environment, called by `release.yml` for staging and then production,
or run by hand), with `docs/RELEASE.md` as the runbook.

- **One reusable workflow, run per environment**, each in its own GitHub environment limited to
  `main`. So the same steps run in staging before production, and production's secrets reach only
  production's job. Production can take required reviewers without affecting staging or backups.
- **Each environment builds its own `dist`** (headers DECISIONS 2026-12-22): the policy and the app
  name that environment's project, and the smoke test fails a deploy whose served shell isn't the one
  just built.
- **Order:** backup (production), migrations, secrets, Auth, functions, Pages, smoke. The back end
  goes first, so the new app never meets an old schema; migrations stay compatible with the release
  before (clients' installed apps update a little later).
- **Rollback covers Pages only.** Cloudflare keeps every deployment and rolls back through its API,
  to the deployment live before this one (`canonical_deployment`, not the newest, which may be one
  already rolled back), also when the job is cancelled or times out.
  Migrations and functions are fixed forward; a migration that damaged data is undone from the
  pre-deploy backup. Supabase has no function rollback, and down-migrations would be code nothing
  tests.
- **Functions by name** (`scripts/deploy/functions.ts`, tested against `supabase/functions` and
  `config.jsonc`): a new function is a test failure until it's listed, and `push-selftest` never
  ships. Bundled with `--use-api` (no Docker on the runner).
- **`CRON_SECRET` is made once, in Vault,** at the first deploy, and copied to the functions' secrets
  on every deploy, so the two never drift. Never printed.
- **No retries in the smoke test.** It waits (up to five minutes) only for Pages to serve the shell
  just built; every check then runs once. The API check accepts only a refusal for want of a grant or
  an empty answer, and a control probe of a missing function must get 404, so a gateway error or a
  missing table can't pass as "refused".
- **Production only through a release.** A manual run deploys staging only. Each environment has its
  own Supabase token (scoped to its project where Supabase allows); Cloudflare's token can't be scoped
  to one Pages project, so both environments accept only `main`. The cron secret is masked in the log
  and psql runs with terse errors, which don't echo statements.
- **The browser's preflight is checked** for the three functions the app calls with the user's
  token (invite-client, delete-account, voice-note-url): from the app's origin, with exactly the
  headers supabase-js sends, it must succeed, allow that origin, name each header (`*` never covers
  Authorization) and allow POST. `*` for the origin passes only against a local gateway, which
  answers preflights itself; hosted, it would mean our function didn't answer. Their token-less 401 comes from
  the gateway, so whether they start shows only on a real call: the first staging deploy includes one
  by hand (RELEASE.md).
- **The smoke test uses no one's account**: the publishable key and unauthenticated requests only. It
  checks every function answers as a deployed function refusing a stranger (401, or 405 for the
  feed; 503 for Calendly until its secrets are set), not Supabase's 404.
- **Wrangler is run pinned with `pnpm dlx`** (4.176.2) rather than added to the lockfile: only the
  deploy job needs it, and it is a large download for every other job.
- **Not automated:** turning off Realtime's public access and Auth's database audit log (dashboard
  settings without a stable API; PROGRESS), and creating the Pages projects and tokens (SETUP step 10).
- **Until the coach completes SETUP step 10, a deploy fails at its first step, naming what's
  missing.** The release itself stays off until step 8 (`RELEASE_ENABLED`).

## 2026-12-22: A deleted account's Calendly bookings are cancelled in Calendly

- A client who deletes their account (or whose account retention deletes) had their bookings still to
  come forgotten, not cancelled: Calendly kept them, and so did the coach's calendar and Calendly's
  reminder emails, until the coach cancelled them by hand. Ending coaching already cancels them
  (2026-12-21); a deletion now does the same.
- The trigger that forgets a deleted Calendly session (`forget_calendly_session`) also keeps, for a
  session still to come that wasn't moved (superseded) or completed, its coach and its event URI in
  `calendly_forgotten`. `calendly_sync_start` names that event among those to cancel while the
  booking hasn't ended and nobody else is still booked on it; the sync cancels it under the same rules
  as before (active, one-person, its one invitee), and only an event that is the invitee's own (the
  invitee URI's prefix). Calendly ids only (pseudonymous: the coach can look them up in Calendly),
  pruned a week after the booking ends, like the invitee URI. Calendly's cancellation message is
  now neutral ("Cancelled in the coaching app. / Cancelada en la app."), as it also reaches someone who deleted their account. The coach's id cascades with them; a coach's own deletion runs the same trigger
  and records no coach (their profile is already gone) (`20270117000000_calendly_forgotten_cancel.sql`, pgTAP 055).
- **Not cancelled:** bookings that never matched an account (`calendly_unmatched`) under a deleted
  account's email. Those are forgotten as before, so a former client who books again under the same
  email doesn't lose that booking when retention deletes their old account. A booking that arrives
  while the deletion is under way, or a reschedule of a forgotten booking that arrives after it (a late
  webhook), is forgotten by `calendly_apply` and not cancelled either; both are rare, and the booking
  stays in the coach's Calendly. Sessions more than 60 days ahead are cancelled once they come into the
  sync's window; the 10-a-run cap applies as before.
- The notice's wording: bookings stay in the coach's Calendly (cancelled ones included) until the
  coach removes them; Calendly emails the person about each cancellation.

- 2026-12-22 · **Realtime is private-only, set by the deploy.** `scripts/deploy/realtime.ts` sets
  `private_only: true` through the Management API (`PATCH /v1/projects/{ref}/config/realtime`, which needs
  the token's `realtime_config_write`; checked in the API's OpenAPI spec today). A token without that
  permission gets a warning naming the dashboard switch, so the deploy still goes on; any other error
  fails it. Auth's database audit log has no Management API setting (the auth config body has no such
  field), so turning it off in production stays a dashboard step (SETUP step 2).

## 2026-12-23: Bounding the token refresh (offline replay)

Checked today in `@supabase/auth-js` 2.120.0 (`lib/fetch.js`, `GoTrueClient.js`):

- A fetch that rejects, an abort included, becomes `AuthRetryableFetchError` (status 0).
  `_callRefreshToken` removes the session (and says `SIGNED_OUT`) only for errors that are not
  retryable, so cutting a refresh off keeps the session, as being offline does.
- A refresh retries within its 30 s tick and then gives up; a failure is cached for 60 s
  (`REFRESH_FAILURE_COOLDOWN_MS`). In that window an expired session reads as none, so PostgREST
  calls carry the anon key; every table and RPC the queue writes to is revoked from anon, so the
  answer is a 401 and the queue keeps the write.
- So the client's fetch (`boundedFetch`) cuts off only `/auth/v1/token` and `/auth/v1/user` after
  15 s. Sign-in (`/verify`, `/otp`) and the coach's authenticator (`/factors`) are left to the browser:
  a code the server used before its slow reply was cut would then be refused as wrong.
- A refresh the server processed but whose reply was cut leaves the device with the old refresh token.
  Its retry is accepted if it comes within `refresh_token_reuse_interval` (10 s, `supabase/config.jsonc`)
  or, per Supabase Auth's reuse rule, while the old token is the active one's direct parent. To confirm
  on staging: cut a refresh after it reaches the server, then let the app refresh again.

## 2026-12-23: Depth & glow (the coach's change to the design direction)

The coach looked at the screens on 2026-12-22 and asked for more: "the interface looks a bit basic
… I would really like the wow factor integrated: animations, smooth interface, drop shadows,
transparency … it should look stunning from the off". So the direction gains a layer, **Depth &
glow**, over "Lab notebook × meditation room" (`docs/design-direction.md`). It lifts these earlier
rules: the ban on glassmorphism, "cards are flat surfaces on hairlines", "one elevation token",
"no fills except the orbit's lit points" where depth needs a fill, and the very restrained motion.
Every other ban stays (no Inter, no purple or blue gradients, no emoji, no confetti, no badges,
streak flames or leaderboards, no red for a missed practice, no stock imagery, one accent per
screen).

- **CSS only, no new dependency.** Ambient light, glass, elevation and every animation are CSS
  (stroke drawing for the orbit, `linear()` springs, `backdrop-filter`); the only script is a small
  hook (`useJustLit`) that marks a fresh tick so its bloom never replays on a remount. The sign-in hero is a
  small SVG component (`src/ui/HeroOrbit.tsx`) in the lazy sign-in and onboarding chunks, so the
  initial client bundle hardly moves.
- **Contrast stays tested.** Glass is mostly opaque where text sits (86% for bars, 92% for sheets and
  the sign-in card); the ambient glows are faint (7–10%). `tokens-contrast.test.ts` composites each
  translucent token over every backdrop it can cover (page, bands, cards, tints, the accent fill, the
  page under both glows) and checks text at 4.5:1 and the focus ring at 3:1, in both themes.
- **Text never fades.** An entrance rises into place (`translate` only; an animated blur crashed WebKit);
  only graphics (the orbit, sparklines, glows) change opacity, so an accessibility scan mid-entrance
  reads text at full contrast.
- **Idle costs nothing: no loops.** Every animation ends. The first version looped on the compositor
  (an ambient drift, Today's light breathing, the next point breathing). Cheap on a phone, but
  Playwright's WebKit renders in software and redraws the page (and every glass blur over it) on
  each frame while anything runs: idle Today used a whole core (10 s on one core: 1004 ticks of
  1000, any single loop alone ≥ 950, even stepped; main 65), the iPhone 15 job passed its 15-minute
  limit, and a mood button in the feeling sheet never held still long enough for a tap before the
  sheet's idle close took it away (e2e `headers.spec.ts`). Now the ambient light is still, Today's
  light arrives once and swells as a practice lights, the sign-in planets glide into place once,
  entrances take 340 ms (less than a sheet's rise), the snackbar rises without overshoot, and sheets
  are solid. Idle Today: 198 ticks over the same 10 s, entrances included.
- **Nothing that can be tapped moves, and nothing covers it.** Only words and graphics rise in;
  cards and controls are there, still, from their first frame, so a tap never waits for one to
  settle (an actionability wait of up to 2 s each in the e2e suite); the page scrolls what it
  focuses above the floating tab bar (`scroll-padding`). A press sinks a card by scale alone, the
  point's ripple spreads by scale and opacity, and the ring draws in 900 ms: nothing animates a
  shadow.
- **Only what is touched casts a shadow.** In Playwright's software-rendered WebKit at the
  iPhone's 3× scale, large blurred shadows and two-colour borders round rounded corners are
  repainted slowly on every change: `me.spec.ts` on one core took 88 s against main's 57 with
  shadowed sections. So Me's sections, the lists and the coach's panels are flat with one
  hairline, secondary buttons and the chosen segment have an inset top light instead of a shadow,
  and the ambient light is painted into the page's background (a fixed layer was repainted on
  every frame of a scroll): 68 s. The sign-in card is frosted surface with no blur or shadow, and
  the coach bar a solid surface with a hairline. Cards, the primary button, the tab bar and sheets keep their
  shadows. Giving each surface its own layer (`will-change`) was tried and cost more than it saved
  there. Nothing loops on the SVG
  either: a breathing halo cost a style and layout pass on every frame (181 in 3 s, measured with
  `Performance.getMetrics`), so halos bloom once on a fresh tick and then rest.
- **Reduced motion:** no movement and no delays; glass and shadows stay
  (e2e `depth.spec.ts`).
- **Fallback:** without `backdrop-filter`, with `prefers-reduced-transparency: reduce`, or under
  forced colours, glass is solid and nothing is blurred behind it (e2e, Chromium only, as only its
  DevTools protocol can emulate these).

## 2026-12-23: Grant's logo everywhere, prominent

The coach asked why the app still showed "that old symbol, the one with the circle and the line
through it" (the snake-and-orbit mark): "we have our own symbol nowadays, which should be there and
prominent". The website retired that mark on 17 Dec 2026 (its `assets/brand/README.md`).

- **One file, drawn as a mask.** `public/brand/logo.svg` is the website's
  `logo-currentcolor.svg` through svgo (visually identical; 50 KB, 9 KB compressed). It is not
  inlined in JavaScript (the client's initial bundle stays at 163 of 170 KB): `.logo` draws it with
  `mask` and `-webkit-mask`, as the website's header does, so its colour is a token. Images are
  same-origin, so the CSP (`img-src 'self'`) already allows it, and the service worker precaches it
  (`**/*.svg`), so it shows offline and with no flash after the first visit.
- **`--color-logo`** is the accent for now (forest in light, honey in dark), set in one rule for
  every theme context. If the coach prefers near-black and cream, that one line becomes
  `var(--color-ink)`.
- **Where:** the large centrepiece of the sign-in and onboarding hero (144 wide in the orbit rings'
  light), the coach's photo slot until the photo arrives, beside Today's greeting (32), and beside
  "Grant Rogers Wellness" in the coach bar. The wordmark follows the website: the full name, and on
  narrow screens (and under the hero) "Grant Rogers" over a small, wide-set "WELLNESS".
- **Icons** are made from it by `scripts/icons.mjs` (Playwright's Chromium rasterises it; sharp is
  not a dependency here): forest on the page colour, 192 and 512 with rounded corners, a new
  full-bleed `icon-maskable-512.png` (the logo inside the maskable safe zone; the manifest's maskable
  entry used to reuse the rounded 512), and a full-bleed 180 apple-touch icon. The favicon is the
  logo itself with each scheme's accent (50 KB, fetched once and precached); push notifications use
  the new 192 icon. No startup images existed, so none were added.

## 2026-12-23: Touch: answers in a frame, motion follows the finger

The coach approved the depth work and asked for more: "if you load an app on the iPhone … it has
such a great tactile feel. It's not like you push a button and wait, it's not like some shitty web
page." What changed (`docs/design-direction.md`, "Touch"):

- **Press feedback that iOS actually shows.** iOS Safari applies `:active` to a touch late or not at
  all, so a tap there showed nothing until the next screen. `src/ui/press.ts` (installed once in
  `main.tsx`, a few hundred bytes) marks what the finger first touches with `data-pressed`; the
  stylesheet sinks it to `--press-scale` in `--dur-instant` and lets it spring back on
  `--ease-release` (stiffness 700, damping 46, sampled as a `linear()` curve over 260 ms: sprung, no
  visible bounce). A softer 420 ms spring felt nicer but kept a shadowed card repainting for longer
  in Playwright's software-rendered WebKit, enough to lose a tight race in `refused-writes.spec.ts`
  under load (1 run in 2 on two cores; 0 in 3 at 260 ms, main 0 in 2). Every press rule now uses the `scale` property (it
  was `transform` on some), so the mark and `:active` never stack. A press that travels more than 10
  px, or that the browser takes over to pan (`pointercancel`), lets go. A passive `touchstart`
  listener makes iOS honour `:active` too.
- **Haptics:** the adapter gains `select`, `snap` and `long` beside `tick`. Android vibrates (6–14
  ms). iOS has no vibration API; since iOS 18 toggling a `<input type="checkbox" switch>` from a tap
  plays the system's selection tick, also through a click on its label in the same gesture. Where
  `switch` is supported and `vibrate` is not, the adapter adds a hidden label and switch, clicks the
  label and removes both at once: nothing is shown, focused, announced or left in the page, and
  outside a tap iOS simply plays nothing. There is no haptics setting to respect (the app has none).
- **Tab changes slide** (left or right by tab order, 280 ms, opacity + translate on the
  compositor) as a view transition. React Router 8 deprecates its own `viewTransition` prop for
  React's `<ViewTransition>`. A plain boundary round the outlet animated more than intended: on a
  tab's first visit the router commits twice (the lazy route loading), so the screen slid twice, and
  any other transition inside it would slide too. So a tap on a tab starts one async React transition
  that names its direction with `addTransitionType` and awaits the navigation (one commit, one view
  transition), and the boundary is keyed by the path with a shared name, animating only the swap of
  one screen for the next by that type (`default="none"`). Measured in both engines: exactly one view
  transition per tab change, with the right direction, and none for a tick or a tap on the current
  tab (e2e `touch.spec.ts`). Reduced motion: a 180 ms cross-fade.
- **Sheets** already followed a drag with Vaul (velocity, a quarter of the height, the overlay
  fading with the drag, the snap-back spring); they now give a small haptic when dragged away.
- **Today:** the next practice to do has a faint accent edge (a box-shadow that changes only when a
  practice is ticked, never animated or looping). Points do not count up: the line's text is read
  by tests and screen readers as it changes, and a counting total under a stopped test clock never
  reaches its value (`points.spec.ts`); the "+20" already rises beside it.
- **Not done:** pull-to-refresh (risky with Vaul and the page's overscroll rules, and the data
  refreshes on focus already).

## 2026-12-23: Logo and touch, after the design and code reviews

- **Short phones:** the hero is `min(280px, 36svh)` (30svh under 576 px tall) with the logo at 0.51
  of it, and under 720 px tall the screen's top padding, the sign-in gaps and the card's padding
  drop to 16; the sign-in button is in view without a scroll at 375 × 667 and 320 × 568 (e2e
  `brand.spec.ts`). The inner dashed ring is gone: the logo has its own orbits. "WELLNESS" is at
  the secondary size (15), so Join and the phone coach bar keep three sizes.
- **Tabs:** the slide double-exposed both screens mid-way. Now the old screen fades out in 100 ms
  without moving and the new one starts 60 ms later, 220 ms with a 10 px travel. A first visit
  showed a skeleton sliding in: a press on the Week or Sessions tab now starts that screen's query
  (its own key and reads, nothing with nobody signed in), and the tap waits at most 150 ms for it
  inside the transition. Not while idle: that added reads to every Today visit (and to the request
  counts of existing tests) for tabs that may never be opened. Me's data is the shell's own.
- **Press:** a finger rests 70 ms before the mark (`TOUCH_DELAY`), so a scroll starting on a card
  doesn't dip it; a quicker tap still shows the press for 90 ms. Checkbox labels press.
- **Next practice:** the accent edge is an outline, so the hover and press shadows no longer hide
  it and it moves without the 320 ms shadow fade.
- **Favicon:** 16, 32 and 48 px PNG tiles (forest on the page colour) as the website does; the SVG
  favicon was unreadable at 16 px and nearly invisible in dark. It stays in the manifest (large
  sizes) and is no longer linked as the tab icon (`brand-consistency.test.ts` still checks its
  colours). The logo is preloaded with `crossorigin`: a CSS mask is fetched in CORS mode, and
  without it both engines fetched the file twice.
- **Dark:** a practice not yet done had a 35% sheen fill that read as a grey disc; dark themes use
  6%, so the point reads hollow.
- **Kept:** Week's "82% this month" is the brief's own example ("Show consistency in words ('5 of
  the last 7 days', '82% this month')"); the "no percentages" rule is the orbit's.

## 2026-12-23: Supplements

The coach asked for supplements they recommend "for sleep or to do in the morning".

- **A practice of its own type, not a new table.** A supplement is a `practices` row of type
  `supplement` with an amount and no length; in a programme it is a `programme_items` row with the
  client's own amount and a time of day; taking it is a `completions` row (only `done`). Reusing the
  tables gives supplements the programme versioning (`revise_programme_item`, which gained the
  amounts; `end_programme_item`; starting and moving programmes), the offline tick queue, RLS,
  consent, the link lifecycle, export, account deletion, retention, the roster's pulse and the fuzz,
  with no new policy to get wrong. The alternative, a `supplements` table and its own ticks, would
  have repeated all of it. A practice can't become a supplement or back (`practices_kind_fixed`).
- **Never counted.** `app.due_items_core` leaves supplements out, so they are not in Today's orbit,
  Week's rings, consistency, progress days, points, streaks, levels, the roster's figures, flags or the
  daily reminder's count. Consistency's practised days, the roster's last active time and Week's last
  day practised skip supplement ticks. A supplement has no feeling sheet or note (feedback is refused).
- **Amounts in both languages:** `amount_en` / `amount_es` on practices (the library's usual amount)
  and on items, both required for a supplement, as its names are: an amount is mostly numbers and
  units, but not always ("1000 IU" / "1000 UI", "1 capsule" / "1 cápsula"). Revising an item keeps its
  amounts only while the supplement stays the same; swapping it for another starts from the new one's
  library amounts, never the old dose (rls-auditor).
- **Reading them:** `supplement_days(client, from, to)`, at most 31 days, security invoker, so RLS
  decides what comes back; `taken` is null for a reader who may not see the client's logs, and for a
  day logging was closed all day (consent withdrawn: progress_days' per-day test), which is never
  "not taken" since the client couldn't tick it.
- **What counts as due in a count** (Week's "3 of 3", the coach's "taken 3 of 3 days this week"): the
  days before today, and today once it is taken. Today still to take is not a day missed. A day whose
  `taken` is null counts neither way.
- **Rest days:** a supplement due on a rest day stays due. Rest is from practice; magnesium before bed
  doesn't stop for it, and nothing counts a supplement anyway.
- **The coach's timeline:** a change to a supplement adds no "programme changed" mark on the client's
  page. The marks explain changes in the practice figures shown beside them, and a supplement changes
  none; labelling them apart would add a second kind of mark for something the page doesn't chart.
  The client page reads each item's type and leaves supplements out.
- **Starting a draft:** supplements count as content, so a draft holding only supplements can start.
- **Times:** on waking, morning, with food, afternoon, evening, before bed, any time (practices keep
  their four). **How often:** every day, weekdays or chosen days; "n times a week" is refused for a
  supplement, and there is no "every n days" in the cadence model, so that waits for the coach.
- **Client:** Today, under the practices and "Take a rest day", each on its own untinted card (the
  practice card's surface, lift and radius; the square check on the practice point's column; the whole
  card sinks on a press; taken glows as a lit point does, and a fresh tick blooms once): name, amount
  and when; a tap marks it taken and a second takes it back (no undo snackbar: nothing is lost); the
  details sheet has the coach's note and "Mark as not taken". One line under the list: "If you take
  medication or are pregnant, check with your GP or pharmacist first." Week: a row per supplement under
  the rings, square marks, "3 of 3" as a supporting line.
- **Coach:** the library's header has a "Supplements" button beside "New practice"
  (`/coach/library/supplements`: both names, the usual amount in each language, an optional note in
  each, archive and restore; supplements sit on a plain neutral tile, here and in programmes) and each form says it is guidance, not a
  prescription. Each programme lists its supplements under its practices; adding one is choosing it
  (its usual amount fills in) and pressing Add; the live programme shows "taken 3 of 3 days this week"
  on each. Not on the roster or the client's page.
- **Daily reminder:** unchanged. Naming supplements would put health details in a notification, and
  the reminder's count already leaves them out.
- **Seed:** Ana takes magnesium glycinate 200 mg before bed and vitamin D3 1000 IU (1000 UI in
  Spanish) with food, daily, with three weeks of history.

## 2026-12-23: Supplement amounts in both languages

An RLS re-audit of the supplements migration (`20270118000000_supplements.sql`) found that
`revise_programme_item` took an amount in one language and filled the other from the item or the
library: a swap to vitamin D with only `400 mg` stored `400 mg` / `1000 UI`, so a Spanish-speaking
client read another dose.

- **One amount alone is refused** (22023, "give the amount in English and Spanish, or neither"), in
  `20270119000000_supplement_amounts.sql`. Neither amount keeps the old rule (the item's own while the
  supplement stays the same, the library's for a different one). The check comes straight after the
  item's row lock, so a caller who may not change the item still gets 42501 and the lock order is
  unchanged. The coach's editor always sends both, so nothing in the app changes.
- **Leaving supplements out no longer depends on what the reader sees.** Consistency's practised days
  and the roster's last active time asked whether a tick's item was a supplement through the reader's
  RLS on items and practices. They now ask `app.is_supplement_item(item)`: SECURITY DEFINER, stable,
  `search_path = ''`, authenticated only (not anon, service_role or PUBLIC), in `app` (not exposed
  through the API, so outside the fuzz's RPC list), and it answers a boolean about an item id (false
  for an id that names nothing). Consistency and the view still run as the caller.
- **Pinned:** a started supplement keeps its Spanish amount (23514) as well as its English one; a
  client, the coach of an ended link and the coach at AAL1 change no amount (0 rows); the API roles'
  column privileges on `practices` and `programme_items`. pgTAP `057_supplement_amounts.sql`.

## 2026-12-23: Backups to a post-quantum key, age pinned to a checked release

The coach made their backup key on Windows with age 1.4.0, which makes post-quantum keys by default
(`age1pq1…`, hybrid ML-KEM-768 + X25519, one line of 1959 characters). age added these recipients in
1.3.0 ("age now has native post-quantum recipients based on HPKE with a hybrid ML-KEM-768 KEM", the
v1.3.0 release notes). Ubuntu's `age` package on the runners is 1.1.1, which refuses the key (it
looks for an `age-plugin-pq` that isn't there), so every backup would have failed.

- **age is installed from the official release, pinned:** `scripts/backup/install-age.sh` downloads
  v1.4.0's `linux-amd64` tarball and checks it against a pinned SHA-256
  (`63d2f666…650867cd`, the digest on the release page, matched by our own download on 2026-12-23)
  before installing, then checks `age --version`. Used by `backup.yml`, `deploy.yml` (the pre-deploy
  backup) and CI's restore drill, so CI exercises the same version.
- **One script encrypts, and it fails loudly:** `scripts/backup/encrypt.sh` refuses a recipients file
  holding a private key, any key that isn't one whole `age1pq1…` line, or age older than 1.3.0. It
  packs with `pipefail`, has age write to a `.part` file, and gives the file its name only once its
  header is an age header with one `mlkem768x25519` stanza per key and nothing else; on any failure it
  deletes the output and stops the job, so the upload step (which runs only after success) never runs.
  The upload names that one file. `encrypt-selftest.sh` runs in CI's db job: every refusal leaves no
  file, a throwaway key's backup opens again, and the coach's key encrypts.
- **The key was checked on arrival:** 1959 characters, encrypts with age 1.4.0, and the same key with
  one character changed, removed or cut short is refused (the key carries a checksum).
- The coach decrypts on their own PC (age 1.4.0 on Windows); `docs/RESTORE.md` has Command Prompt
  steps. The private key never leaves them.

## 2026-12-23: A never-migrated production is skipped, not backed up

The first production backup (run 51461570647) failed before encrypting anything: `grw-prod` is new
and empty, and `dump.sh` found no migration history. The pre-deploy backup would have stopped the
first release the same way. `scripts/backup/never-migrated.sh` now says whether a database has no
migration history and no table in `public`; only then do the nightly backup, the restore drill and the
pre-deploy backup skip, with a notice. A database with any table, or one that can't be asked, is
backed up as before (and fails loudly if it can't be).

## 2026-12-24: The release passes secrets to its deploys

The first release (1.0.0, run 51472216185) passed the full and heavy lanes, then stopped at the
staging deploy: "The staging environment is missing" every secret, though its variables arrived and
the same secrets had worked in the hand-run staging deploy. A workflow called with `uses:` gets no
secrets unless the caller passes them, its environment's own included. `release.yml` now calls
`deploy.yml` with `secrets: inherit` for staging and production. Each secret still reaches only the
steps that name it, and each environment's branch rule and the coach's approval for production still
apply. Nothing was deployed by 1.0.0; the next release (1.0.1) carries this fix.

## 2026-12-24: The release's Chromium e2e runs in two halves

Releases run every e2e test on Chromium (826, Pixel 7 and desktop). In 1.0.0 that took 12 of the
job's 15 minutes; in 1.0.1 it ran out (run 51478925194, with one test that waited out its timeout),
so the release stopped before staging. The job is now a matrix like WebKit's: pull requests keep one
`@core` job (`1/1`), releases and manual runs split everything with `--shard` into `1/2` and `2/2`.
Same tests, same 15-minute limit per job, each half with room to spare; `ci-gate` still needs the job,
which fails if either half does.

The test that failed (`touch.spec.ts`, tabs slide in from their side) had found a real fault: on a
tab's first visit the screen sometimes came in without sliding (about one run in five under load
here). The tap names the slide with a transition type, but the router's `lazy` route opened a first
visit after an await, outside the tap's transition, so its change carried no type (and committed in
a later step than the one the browser animated). Two changes:

- **Each tab screen is loaded once and rendered straight from its module** (`tabScreen` in
  `src/client/tabs.ts`), and a tap waits for that code (`tabCodeReady`, at once after the idle
  preload) along with the tab's data, so the new screen renders in the same commit as the tap's
  transition. React's own `lazy` was tried first: it suspends at least once even with the code here,
  and with the Suspense inside the keyed screen a tap before the code arrived showed "Just a moment…"
  instead of keeping the last screen (the reviewer's catch). The Suspense now sits outside the keyed
  `ViewTransition`, so it stays mounted: only opening a tab's address directly shows Loading. Code
  that fails to load throws to `RouteError`, whose Try again reloads the page. New e2e:
  `route-error.spec.ts`, a tab tapped before its code has arrived keeps the last screen until it has.
- **The navigation after that wait is its own transition**, with the type named again
  (`ClientShell.tsx`): after an await, React no longer counts updates as part of the action.

Under load here (four workers, both Chromium projects) the slide test then failed once in 180 runs
(before: 8 to 10 in 40). The test also now waits for its recorder (TEST_CHANGES 2026-12-24).

## 2026-12-24: Production deploys without an approval click

At the coach's request, the `production` environment no longer has required reviewers: a release that
passes goes live on its own, and Claude merges release-please's PR once `ci-gate` is green (as with
any other PR). The coach turned the setting off; GitHub refuses this session's token for environment
settings, so it can't be turned back on or off from here. Each environment still deploys from `main`
only. What still stands between a merge and production: the full and heavy lanes on the release
commit, the staging deploy and its 27 smoke checks, an encrypted backup of the production database
taken before the migrations, production's own smoke checks, and a Pages rollback if they fail
(migrations and functions are not rolled back; RELEASE.md). To bring the click back: Settings →
Environments → production → tick **Required reviewers** and add yourself.

## 2026-12-24: Pages can serve either deployment just after an upload

Release 1.0.4's staging deploy: the smoke test's wait saw the new shell on `grw-staging.pages.dev`,
then the shell check's next request got the previous deployment's (every other check passed; Pages
was rolled back, and a re-run passed). So for a moment after `wrangler pages deploy`, the
project's address answers with either deployment. The wait now needs the new shell three times in a
row, 5 s apart (`waitForShell`, about 10 s more per deploy), and its failure says whether the shell
was never served or never settled. If it happens again, raise the count rather than retry the checks:
each check runs once.

## 2026-12-24: A client whose coaching has ended no longer uses the app

The coach's decision: a client who stops loses access. Once none of a client's links is open
(invited, active or paused) and one has ended, or the only one is a withdrawn invite, the client app
shows a farewell instead of Today, Week, Sessions and Me, whatever address is opened. It keeps
**Download my data** and **Delete my account** (UK GDPR: access and erasure stay self-serve) and
**Sign out**. Coaching that is still open with another coach keeps the app. The state is read from
the client's own `coach_clients` rows (`src/shared/coaching.ts`) and cached with the rest of the
client's data, so the farewell shows offline too, and coaching that opens again (a re-sent invite)
shows the app at the next refetch. While the saved answer is read back from the device, or the
first request is out, the shell and onboarding wait for it, at most 2 seconds (the request itself is
cut off at 2 seconds and not retried at once), so for an answer within that time the app or the
welcome steps don't show first. With no link, an error, a slow answer or offline with nothing saved,
the app is shown as before (a slow answer that says ended then swaps it for the farewell): the
database already refuses anything new. The farewell opens on the logo in its light, Download my data
is its one primary button, and it says the history is kept 12 months after coaching ends, with an
email before it goes. Nothing changes in the database: RLS still lets the client
read their own rows, which the export needs.

## 2026-12-24: App members keep the app after coaching

The coach's idea: a client who finds the app useful can keep it after coaching, paying a monthly fee.
For now the coach marks them **App member** on the client's page (Coaching → Make app member) and
takes payment outside the app; card payments in the app (Stripe: no monthly charge, a fee on each
payment) wait for the coach to ask, as anything that handles money does.

A member's link stays open (active or paused, `coach_clients.member_since` set), so nothing about
what the client or the coach may read or write changes: the client keeps ticking, logging, points and
reminders; the coach keeps the programme and reads with consent (the privacy notice says so, PRIVACY §1 and
§5). Only the coach's view changes: the
roster lists members under App members, out of Needs attention, with no flag but a voice note waiting
to be heard. The client page offers it from active coaching (the coach resumes a paused link first; the RPC also
accepts a paused one, which then shows as a member). Back to coaching clears it; ending the link ends membership (the client then sees the
farewell, and retention runs from the end). A column rather than a new status, so every rule and
test about open links holds as it is; `set_app_member` takes the link's lock first, as
`set_client_status` does, and is fuzzed in 030 with the other write RPCs.

## 2026-12-24: Polish round after 1.1.0

A design-critic sweep of every screen (both themes, both languages, 320 to 1440 wide) found no ban
broken; this round takes its most visible fixes. Client: Today's day line reads "DAY 3 OF 90"; an
empty day shows its own ring only (no second drawing under it); a session's status follows its time;
Sessions' headings match Me's; on a wide screen the ambient light sits on the centred column's
corners; the farewell's heading shows no focus box and its Sign out lines up with the column; on the
tightest phones the Week grid's day columns narrow (`--week-col-narrow`) and practice cards give
their detail line room. Coach: a client's page puts what the client sent under their charts, so the
two columns end near each other, with even gaps; the Coaching choices stack in a column; segmented
controls keep their well on dark panels; a roster wider than a phone shows a soft shade at its right
edge until scrolled to the end; figures use the table's face with even digits (Plex Mono stays for
the 12 px labels); back links, roster names and the nav's links reach 44 px; the
programme's status line sits beside its title on a wide screen; the roster's practice column reads
"Practice". The library keeps its reserved notice line, so a notice arriving moves nothing.

## 2026-12-24: The full lane's WebKit e2e job gets 20 minutes

The WebKit e2e job ran all 419 tests in 14 of its 15 minutes and was cut off while finishing (all
passed). Two shards were tried first: each half took 7 to 9 minutes, but the second half failed the
same points test twice on CI ("leaving Today before a card shows", the Week tab not opening under a
paused clock) while it passed locally as a shard and 24 of 24 times repeated. Until that is
understood the job stays whole, with a 20-minute limit; the full lane's wall clock is then about 15
minutes rather than under it.

## 2026-12-25: Guide films, rendered from the real app

The coach asked for instructional films for clients and for themself, with a voice, soft music and
animation, and a voice they can later replace with their own. `scripts/video/` renders them from
the app built for tests (`pnpm build:e2e`): Playwright drives it on a 1920 × 1080 stage (a phone for
the client, a browser window for the coach) with every back-end call answered by demo data
(fictional people; nothing from staging or production), records it with Chromium's screencast at
twice the pixel density, and ffmpeg composes it. Each scene lasts as long as its narration, so a
recording in the coach's voice, dropped in `artifacts/video/voice/<film>-<lang>/<scene>.m4a`, replaces
the computer voice with no editing.

All free: the voice is Piper (piper-tts, GPL-3.0, used as a tool only: none of it ships in the app or the films; the "Cori" voice, trained on a public-domain LibriVox reading),
run offline; the music is composed by `music.py` each time (numpy), so no licence is needed. Motion
artifacts were considered and not used: they can't carry a narration track the coach can swap.
The rendered films stay out of git (`artifacts/`); a release that changes a screen they show means
re-rendering them.

## 2026-12-25: AI voice-overs from Gemini text-to-speech, on the free tier

The coach chose Google's Gemini text-to-speech for the films' narration: `scripts/voice/`
and the hand-started `voice` workflow (GitHub-hosted), which speaks one script from
`scripts/voice/scripts.json` per run through the Interactions API
(`v1beta/interactions`, `gemini-3.8-flash-tts`, voice Sulafat) and keeps the WAV as an artifact
labelled "Voice: AI" (in a `VOICE-AI.txt` beside it and in the WAV's comment field).

Checked on 2026-12-25 against Google's docs (now under aistudio.google.com/docs):

- **Cost.** Both TTS models are "free of charge" on the free tier. The API is a paid service only
  through a project with an active billing account, so the key comes from an AI Studio project with
  none; the coach adds it as the `GEMINI_VOICE_KEY` secret. Keys carry their project's tier; limits
  are per project.
- **Limits.** The docs' table doesn't list the TTS models; the coach saw 10 requests a day, and
  forum reports agree. Daily limits reset at midnight Pacific time. On a 429 the run waits a minute
  (or the delay Google names) and retries at most twice; once the main model's daily limit is used
  up it moves to `gemini-3.8-flash-lite-tts` (its own limit), then stops. Google's 429 bodies aren't
  documented in detail, so "daily" is read from the quota id or message, and a rate limit that
  outlasts its retries is treated as the day's limit.
- **Terms.** 18 and over, professional use; Google claims no ownership of the output. On unpaid
  services Google may use what is sent to improve its products, with human review, and asks for
  nothing sensitive, confidential or personal (for users in the UK, its paid-service data terms
  apply to unpaid quota too). So only public text is sent: scripts live in this public repository
  and the parser refuses email addresses, web addresses and long numbers. The UK rule limiting the
  EEA, Switzerland and the UK to paid services covers making API clients available to users; here
  only the coach's workflow calls the API, never the app.
- **Request.** A whole script in one request, `<short pause>` / `<long pause>` between lines (the
  documented tags), the style in a `speech_metadata` annotation. By default the whole script is one text item, as in Google's example, with the
  notes listed in order after the style; one text item per line, each with its own style, is an
  option (`turns`, or `auto` to fall back), not in Google's docs, so it is tried by ear first. The reply's audio is a WAV (24 kHz, 16-bit, mono) in
  `steps[].content[]`; the WAV is rebuilt with the label, so a header is never doubled, and raw PCM
  is wrapped. The model has been reported adding speech of its own after the text, so a run warns
  when the audio is much longer than its words need.

The client guide's script was rewritten with the coach's feedback the same day: the client is the
hero, the coach is named once at the start, and it speaks to what the app helps with (keeping the
habit, checking in on feelings, accountability through ticks, streaks and reminders, sessions), and
shows a practice's guide and voice notes. The coach guide keeps the lines of the current film.

## 2026-12-25: The client guide film, portrait, in the AI voice, with subtitles and glows

The coach's feedback on the first client film: as it looks on the client's own phone, full screen;
more of the app (a practice's guide, voice notes); attractive subtitles over the voice; a light glow
on each part as it's named; the coach named once, the client the hero. So:

- **Portrait.** The client film is 1080 × 1920 (`device: 'portrait'`): the app at a phone's
  390 points wide, scaled to fill the frame, with no device frame or copy beside it. The coach's
  film stays desktop, 1920 × 1080.
- **One script.** The film's scenes are the `client-guide` lines of `scripts/voice/scripts.json`,
  ids and words, so the voice and the film can't drift apart.
- **Splitting the voice.** Gemini returns the whole script as one recording, and once added a
  sentence of its own mid-script ("Now you're all set…", between the Week and Me lines). `pnpm
video:narrate` listens to it on the machine with faster-whisper (`small.en`, MIT, nothing sent
  anywhere), matches the heard words to the script's (a longest common subsequence, then each
  repeated word moved to the copy beside its own line), and cuts one clip per line. Speech between
  lines is left out of every clip; speech inside a line stays in its clip. Runs of three or more
  heard words not in the script are named either way ("left out" or "kept inside"). It refuses a
  recording where under 60% of the script's words are heard, or any line under half. The word
  times it keeps drive the subtitles and the glows (`d.when('<phrase>')`).
- **Whose voice wins.** The AI clips go in `artifacts/video/voice/client-en-ai/`, apart from the
  coach's own recordings (`voice/client-en/`), which always win and which `video:narrate` never
  touches. An AI clip and its word times are used only while its words still match the line in
  `scripts.json`; otherwise Piper reads the line and the render says so. The closing card says
  "Voice: AI" only when an AI clip was used, as the coach asked for the AI voice.
- **Subtitles** are drawn on the stage, a few words at a time on a night pill, the word being said
  in saffron; they move to the top while a glow is in the lower half. A WebVTT file is written too.
- **Glow**: a warm ring and soft spotlight round the part being named, drawn over the app (the app
  is unchanged).
- **The demo** moves to a Friday so Week's reflection is open, answers rest days, voice notes and
  their upload, and records the voice note with Chromium's own fake microphone
  (`--use-fake-device-for-media-stream`), so no stand-in code is injected into the app. The feel
  sheet closes itself after 5 s untouched; while the voice explains it, the film sends it a focus
  event every 2 s (no tap, nothing on screen).
- **Raw sizes on the stage.** The film's stage (`scripts/video/stage.ts`) sets pixel sizes for a
  fixed 1080 × 1920 or 1920 × 1080 frame. That is outside the app, and outside `pnpm check:tokens`
  (it scans `src/`), as the first films' stage already was. Its colours still come only from the
  app's tokens (`var()`, `color-mix()`), so the film follows the design system. Rule 1's "tokens
  only" is about the app.

## 2026-12-25: The app doesn't name the coach

The coach: "I don't need my name plastered everywhere… it's not about me, it's about them." The
client app and the invite email no longer say "Grant" in their copy: a button says "Send", not
"Send to Grant"; questions ask what "we" should know. Where the client must know who sees their data
(privacy, who hears a voice note, what deleting the account removes), the copy says "your coach" /
"tu coach"; the health-data consent itself names Grant Rogers Wellness, the controller, as UK GDPR
expects of explicit consent. A unit test fails on any "Grant" in the client copy outside the brand. The business name, Grant Rogers Wellness, stays
as the brand (logo, title, emails' sender and sign-off). The coach's own screens are unchanged.

## 2026-12-26: Guided practices: the exercise itself, not only its description

The coach (2026-12-25): "the whole point of the app is to actually contain the exercise themselves.
They're not just explained, there's audio, there's timers." Each practice in the coach's library
can now carry:

- **An illustration**: one of the app's own line drawings (in the glyph style), by name. Drawings
  ship with the app, so they cost nothing to store, work offline and match the design; an unknown
  name draws nothing, so an older app never breaks on a newer drawing.
- **A timer**: a countdown over the practice's minutes, or a breath pacer with four counts (in,
  hold, out, hold; box breathing is 4-4-4-4, 4-7-8 is 4-7-8-0), each up to 20 seconds.
- **Why it helps**, in English and Spanish, and up to eight **studies** (title and https link).
  The coach chose (2026-12-26) that I draft these from real, checked sources and they approve each
  before a client sees it.
- **A recording**, such as a guided Yoga Nidra, in the private `practice-audio` bucket. A client
  plays it through a URL `practice-audio-url` signs for at most 600 s, after `practice_audio_to_play`
  says, with their own JWT, that they may read the practice; the app downloads the file within that
  time and plays it from the device. A client has no direct read: Storage signs for any lifetime with
  the caller's own session, so a link could outlive their access, and a direct read would let the
  Storage API's copy turn a recording into a voice note (rls-auditor, 2026-12-26). The voice-note
  upload rule now also checks the size and type a copy carries (at most 2 MiB, audio/mp4 or webm).
- **Day or night** (the coach, 2026-12-26): a practice suits the daytime (energising) or the
  night-time (calming), or any time. The client's card shows it with a sun or moon and the word.

They are columns of `practices`, so the practices' rules decide who reads them, and the export and
the RLS fuzz carry them. Recordings are MP3 or M4A only: both play in every browser the app supports,
older iPhones included, where Ogg and WebM may not (reviewer, 2026-12-26).

Free plan (the £0 rule): storage is 1 GB and egress 5 GB a month in all. A 25-minute recording in mono
at 48 kbps (what we recommend) is about 9 MB, so a hundred recordings fit, and the usage panel already
counts every bucket's size. Egress is the tighter limit: every play downloads the whole file, so 15
clients each playing a nightly 9 MB track would use about 4 GB a month, with the backups on top. So
the app keeps each recording on the device once downloaded (up to 80 MB, about ten such tracks, under
its storage path, which never changes since a file is never rewritten; the oldest kept go first, and a
play never rewrites one): a client downloads a recording again only after more than that has been
kept since, after signing out (which clears the device), or in a browser with no Cache Storage (some
private windows keep them only until the app closes). A new recording is a new file. When the coach replaces or removes one,
the editor deletes the old file, so nothing unreferenced stays in storage. The practice-audio files are the coach's own content, kept by the coach, so the
weekly voice-note backup doesn't copy them.

## 2026-12-26: The practice card opens the practice; a round tick logs it

The coach's feedback on film v2: the "…" button beside each card wasn't clear. From the options shown
(artifact "Practice card options"), the coach chose **B: tap to open**.

- **The card opens the practice** (its sheet): drawing, recording or timer, how to do it, why it helps
  and the research, and the ways to log it (done, partly done, not done yet).
- **A round tick on the card's right logs it** without opening, under a name that never changes
  ("Done: Box breathing", `aria-pressed` for the state). A long press on it still marks partly done; a
  double tap still ticks once. The "…" button is gone.
- **Start** shows under a guided practice's title (a recording, a breath pacer, or a countdown with a
  length) and opens the sheet with it already running. A recording is preferred to a timer when a
  practice has both.
- **Day or night** leads the card's detail line, a sun or a moon beside the word ("☾ Night-time · 20
  minutes"), never as colour alone. The time the coach planned it for is left out when it only says the
  same again (a night practice in the evening, a day practice in the morning or afternoon, or
  anytime), and kept when it differs.
- **Supplements follow suit**: the card opens the coach's note, and the square beside it marks it
  taken ("Taken: Magnesium").

Guides load beside Today, never in its way: the list shows at once, and the drawings, timers and Start
buttons fill in when the guides arrive (or stay words alone if they can't be read). Timers keep the
screen awake while they run (Screen Wake Lock, where offered), end with a soft two-tone chime made with
Web Audio (no file) and a haptic, and never log the practice by themselves. Under reduced motion the
pacer's circle stays still; the phase word and the count carry the breath. A breath pacer is the
practice's picture, so its sheet shows no drawing above it (the ways to log it stay in view on a
phone). The countdown's clock is what's seen; a screen reader hears the time a minute at a time.

**The recording plays under the app's own controls** (design review): Listen / Pause / Carry on, a
track in the palette (a hairline groove, the part played in the accent fill, a lit point) and the time
in the mono label style, on one audio element never in the page (`src/adapters/player.ts`), not the
browser's player, which drew a grey system slab in dark. Everything is there from the first frame
(the track, disabled, shows the practice's length until the file says its own; the status line keeps
its line), so nothing moves under a finger as the file arrives, and the button keeps one width in
either language and never leaves, so focus stays put. A file that won't play says so, offers Try
again, lets go of the screen and of the kept copy. iOS lets an element play only once a tap has
touched it, and the recording arrives seconds after the tap (the link, then the download), so the
card's Start and the sheet's Listen load that element within the tap: the standard WebKit unlock,
but Playwright's WebKit doesn't enforce the gesture rule, so it is to be confirmed on an iPhone.

## 2026-12-26: The coach sets the guide in the practice editor

The editor gains a Guide section under the two languages, and "Why it helps" beside each language's
instructions. Every drawing is shown as a tile in one radio group (with None); the best time of day
and the timer are segmented choices; the breathing guide asks for its four counts (starting from box
breathing, 4-4-4-4, kept while another timer is tried); studies are rows of a title and an https
link, at most eight, a row left blank dropped. The draft is checked as the table checks it
(`src/shared/library.ts`), so a save that passes here never fails a check there.

The recording: MP3 or M4A up to 50 MiB (the bucket's limits). It goes up when the practice is saved,
to a path made once in the form (`{coach}/{uuid}.ext`), so a retry lands on the same file; then the
practice names it; only once that is kept is the old file removed (replaced or taken away: the one
the form opened with, and the one the library reads now). A refused save removes the new file; after
a save whose answer never came the file is kept (the write may have committed, or still be on its
way), and the form hands it to the next save, which removes it unless that save names it (a retry
lands on it). Deleting a practice removes its recording. So the bucket holds what practices name and nothing a
save left behind (removal is best effort: a file left over costs storage, never access, as only a
practice's own path is ever signed). A copy from a template starts without the template's recording,
so two practices never share a file that removing one would take from the other. The hint asks for
48 kbps mono (as the budget above), so a 25-minute recording is about 9 MB to download once per client device. The coach
hears a stored recording by a 10-minute link signed with their own session (the bucket lets them read
their own folder), a new one from the device.

## 2026-12-26: A starter set of techniques, for the coach to approve

The coach chose "Draft a starter set" and "You draft, I approve" (2026-12-25). So the set lives in the
coach's code (`src/coach/library/starter.ts`), not in the database: the Library's "Starter
techniques" page lists 14 techniques by type, each with why it helps and its studies, and each opens
as a new practice already filled in (drawing, time of day, timer and counts, both languages, studies).
The coach checks and changes anything, and only saving adds it to their library; nothing reaches a
client before that. A technique named like one already in the library says so, and is still offered.

Every study is a PubMed record. Each was checked against PubMed's own summary (title) and abstract
(that it supports the claim) on 2026-12-26, through NCBI's E-utilities; a unit test keeps every link a
PubMed record and every technique a draft that saves as it stands. The claims are modest where the
evidence is: box breathing's trials are few and mixed (a 2026 systematic review), so it claims
short-term easing only; the body scan's words rest on the Yoga Nidra studies (a 2022 meta-analysis
found a body scan alone had small effects); yoga for the back claims "a little", as the Cochrane review
does, with a caution. Left out for want of trials: the 4-7-8 breath, legs up the wall, child's pose or
cat-cow alone, and the glute bridge. A brisk walk is typed mobility, as no type fits it better; the
coach may change that.

## 2026-12-28: Video notes: a voice note with pictures, kept 30 days

The coach asked that a client can send a short video, to show a doubt or where something hurts, as
they send a voice note. A video note is a row of `voice_notes` with a video type (`video/mp4` or
`video/webm`, an `.mp4` or `.webm` file), so "heard", the roster's unheard count and the coach's
list of notes cover it as they stand. Download my data and the coach's player read the video's own
bucket (the client UI change that follows this one). What differs is below.

- **Its own bucket.** The file goes in a private `video-notes` bucket (3 MiB a file, `video/mp4` and
  `video/webm` only), in the client's own folder; `voice-notes` stays 2 MiB and audio only. Storage
  enforces a bucket's size and declared type on every way in (a plain upload, a signed upload URL,
  resumable uploads), where a policy can only check what the client says about the file; so neither
  bucket takes more than its size, or a type it doesn't list. Storage checks the type the upload
  declares, not the bytes: a client could label their own video as audio and send it as a voice note
  (then kept and backed up as one), which harms nobody but themselves. A video file goes only under the client's own video
  row, unheard, within an hour of the row. voice-note-url asks `note_file_to_play` (bucket and file,
  under the same rules as `voice_note_to_play`, which stays for the deploy) and signs in that bucket.
  Deleting an account (the app and the retention job) empties both folders before the account goes.
- **Signed upload URLs are fenced in** (rls-auditor 2026-12-28; all of it was already true of voice
  notes). Storage checks a policy when a signed upload URL is made; the upload, up to two hours
  later, goes in as Storage's own superuser, past RLS.
  - _Files no note names are swept._ A client could make the URL, delete the row (allowed while
    there is no file) and upload after, or upload into an account deleted meanwhile, leaving a file
    no cap counts and no rule starting from rows would purge. Every rightful file has its row first,
    and a row can't go while its file is there, so the hourly purge removes any file in either note
    bucket that no row of its kind names, once it is 15 minutes old (`note_files_orphaned`).
  - _Few such URLs._ A client may delete at most 10 rows under three hours old (the longest a URL
    made against one can live) in a day (`app.note_unsent`, who and when only, gone with the
    account). The app deletes one only to renew a row too old for its file, or after a refusal, so
    nobody meets the limit; past it the delete answers 429, and the app keeps the note and tries
    again later (the limit clears within a day, the outbox gives up only after three). A loop of
    row, URL, delete can't hand out more than ten extra files a day. The purge, retention and
    account deletion go as other roles and never count. The ledger's foreign key share-locks the
    profile from inside the client's delete, so that delete and the same person's account deletion
    at the same instant can deadlock: one fails with 40P01 and a retry goes through.
  - _Nobody rewrites a file._ A URL made with upsert before its file exists was checked against the
    insert policy alone, then let its holder write the file again for two hours: after the coach
    heard it, or a practice recording after clients cached it. A trigger on `storage.objects` now
    refuses a new version of any object in the two note buckets and `practice-audio`, whoever writes
    it; Storage's other updates (last read) keep the version and pass. It is the first trigger of
    ours on Storage's table: locally `postgres` holds `TRIGGER` on it, as on the hosted image; if a
    release's migration were refused there, it rolls back whole and the release stops before any
    function or page changes.
  - Object versioning is off for every bucket. Turned on, archived versions would show as orphans
    and the name-based delete would miss them; the sweep, `profiles_keep_files` and
    `retention_delete` would need to look at `is_delete_marker` / `archived_at` first.
- **Its own consent** (`video_notes`, a new consent kind). A face, a room or a body is more than a
  voice, so agreeing to voice notes doesn't cover video, and withdrawing one leaves the other. The
  coach sees a video only with health-data and video-note consent, within the link's window, at
  AAL2, and none recorded before the latest withdrawal of video consent; an ended link's coach reads
  the video-note consent events as they read the other two. The consent version stays 2026-12:
  nothing anyone agreed to changes, and video consent is asked for on its own before the first video.
- **On its own.** A video is never tied to a feeling (a constraint), so its purge can't take a
  feeling's note, or its points, with it.
- **Short and few.** At most 30 seconds (the recorder asks for about 600 kbps at 480p, so 30 seconds
  is about 2.3 MB). Three kept from a day and ten from any 30 days per client, counted on the rows
  still there (a client who deletes one may send another); voice notes keep 20 a day, counted apart.
  With the purge below, the most one client can hold is about 30 MB.
- **Kept 30 days.** 30 days after it was sent a video leaves the coach's sight and can't be played
  (`app.note_expired`), and the hourly purge (`voice_notes_to_purge`) removes it: it is for a
  question now, not a record. The coach watches it, answers, and the answer lives in the session or
  a note.
- **Not backed up.** The weekly backup copies the `voice-notes` bucket only, so videos stay out with
  no change to it: they are short-lived, and copying them each week would cost about 230 to 300 MB of
  egress a week (1 to 1.3 GB a month) with ten clients at the cap. After a restore their rows stay,
  with no file, until the purge (RESTORE.md).

**Free plan.** Supabase Free gives 1 GB of storage and 5 GB of egress a month, shared by every bucket.
Ten clients each at the cap (ten videos in 30 days, 2.3 MB each) hold 230 MB and, watched once by the
coach, cost 230 MB of egress a month; Download my data adds each client's own. That fits beside the
voice notes and the practice recordings (DECISIONS 2026-12-26). If storage across the buckets nears
800 MB, shorten the 30 days or lower the caps first; the 120 MB trigger of 2026-12-22 is about the
voice-notes bucket and its backup. The usage panel shows storage; egress isn't in it, only on the
Supabase dashboard's usage page.

**Deploy order.** A release applies migrations before it deploys functions. In the minutes between,
the old purge would remove a withdrawn or expired video's row after looking for its file in
voice-notes only; the orphan sweep removes that file at the next hourly run once the new function is
live. The old delete-account refuses (the profile keeps its files) rather than lose one.

## 2026-12-28: A launch screen, and a quote of the day in the installed app

The coach asked for an inspiring line when the app opens, beautifully animated, and a loading screen
with the logo turning.

- **The launch screen is in `index.html`**, so it shows with the first frame, before any script.
  - It shows the sign-in hero's rings and planets, with the logo turning into place inside them, on
    the page's own light.
  - It never adds a wait. Nothing draws in for the first 450 ms (`--launch-wait`), so a quick start
    shows only the page colour, and it is removed as soon as the first real screen has painted (on
    the client's side, not the "Just a moment…" placeholder, so it hands over to Today itself; on
    the coach's pages, whatever comes first).
  - Once its logo has started to draw in (read from the logo itself, not the clock, as a cold start
    spends its first moments fetching the page), it fades; after 8 s it goes whatever happens.
  - A screen with its own hero (sign-in, onboarding) takes over at once, so two heroes never show.
  - `public/theme.js` applies the theme saved on the device before the first paint (an external
    script, as the CSP refuses inline ones), so the logo isn't drawn in the device's scheme first.
    (Superseded 2026-12-28: inlined, allowed by its hash; see "The saved theme is set inline".)
- **The quote of the day** is shown on the first open of each day, in the installed app only (Home
  Screen or an installed PWA). It is shown to a client who is through onboarding, opening on one of
  the tabs (`quoteDue` in `src/app/launch.ts`).
  - An open is a cold start of the app's window: a reload, an update's full load or Try again in the
    same window is not one (a `sessionStorage` mark), so the line never covers a tab just tapped,
    even past midnight. An app brought back from the background on a new day shows none either.
  - The screen holds the line under the logo for one breath (5.5 s), or until a tap or a key.
  - Neither reaches the page: the click Android sends after the tap is held back (700 ms at most, and
    only until the next press), Enter, Space and Escape do nothing else, and the screen keeps
    catching taps while it fades.
  - In a browser tab the app opens straight onto the screen: a launch screen is part of opening an
    app, and in a tab it would only stand between the client and the page. It is the same in the
    e2e suite, where every test runs in a tab.
- **The words** are 30 short lines in the coach's voice, in English and Spanish (`src/shared/quotes.ts`).
  - They were written fresh and checked against well-known sayings, so none needs a source and
    none can be misattributed.
  - A day's line is the same all day and different the next. Each line comes round once in 30 days.
  - The coach approves the set before a release carries it.
  - The words and the quote's handling load only when a quote is due. To make room for the few
    hundred bytes of launch code in the first load, the voice-note outbox now loads just after it
    (nothing on the first screen needs it), which leaves about 1.2 KB under the 170 KB budget. The
    release build is about 0.2 KB larger than CI's tested one (the real project URL and key), so CI
    also checks the budget on a build of the release's shape, with placeholders of the same length
    (a made-up token for a made-up project, listed in `.gitleaks.toml`), and can't pass what a release
    would refuse.
- **Motion follows the rules:**
  - The words (Newsreader at the title size) rise up through a still frame (`overflow: clip`),
    never fading in. Leaving, they sink back through it before the screen fades.
  - Under reduced motion nothing moves and the quote simply shows.
  - The hero holds the centre with the quote beneath it, so nothing shifts. Lines break between
    sentences, never inside one.
  - The screen is `aria-hidden` art plus a status line, so a screen reader hears the quote.

## 2026-12-28: Every part of the coach's area has an address

The coach asked for a link to each part, so a message can say "open this and do that" and they land
there directly. The client app stays one app with a tab each; the coach's pages already had
addresses (library, bookings, usage, a client, their brief and programme), but a client's page was
one long page.

- `/coach/clients/<client>/<part>` opens the client's page at one part (practice, feelings,
  completion, points, sent, health, sessions, notes, manage). It is the same page, scrolled there,
  with focus on that part's heading, so the coach still sees everything else and the back link works
  as before. `/coach/invite`, `/coach/members` and `/coach/past` do the same on the home page.
- The part is kept in place while the parts above it load (they fetch on their own), for 2.5 s, so it
  doesn't open in view and then slide away. Its own position is watched, not the page's size, as the
  side column can grow above it while the page doesn't. It lands just below the coach bar, however many
  rows the bar wraps to on a phone, so the focused heading is never hidden under it.
- From the coach's first scroll, tap or key, whether before the part has arrived or after, nothing
  moves and nothing takes focus: a field they are typing in keeps every letter.
- A part the coach can't see opens the page from the top, and an unknown part is the not-found page,
  asking nothing about the client.
- `docs/COACH_ADDRESSES.md` lists every address; messages to the coach link to the exact one.

## 2026-12-28: The quote of the day becomes a fact of the day

The coach read the 30 starter lines and asked for something grounded in research instead ("did you
know that two minutes of breathing is shown to…"), nothing flowery.

- Each line is one finding from a published study, review or meta-analysis, with the study's own
  numbers and population. Observational findings say "linked with"; nothing claims to treat or cure.
  Each was checked against its paper, and the paper's DOI is kept with the line (`src/shared/quotes.ts`).
- Encouraging findings only: what a practice was found to help. Findings about risk of death or about
  what goes wrong without a habit were left out (a daily line shouldn't weigh on anyone), as were
  findings since contradicted, supplements and medical treatments. A single small study is in only
  where its result is striking and well cited; the approval list says which lines rest on one, and how
  large it was.
- The source (first author and year) sits beneath the line at the caption size, rising once the finding
  is nearly in place, read out with it; the paper's DOI is in the code, and the journal is in the
  approval list. The line
  moves to the prompt size, one sentence set whole, numbers kept with what they count, and stays 8 s
  rather than 5.5 s, so a finding and its source can be read unhurried; a tap or key still ends it.
- The hero sits a little above the middle (rows of 2 : 3 around it), so the room beneath is already
  the words' own: a four-line finding that arrives late on a small phone doesn't move the hero. The
  hero's light stops short of the words (`--launch-glow-inset`).
- The coach approves the set before a release carries it, as before.

## 2026-12-28: The saved theme is set inline, by its hash in the CSP

Lighthouse's performance score on `/join` and `/styleguide` fell to the edge of 0.9 after the launch
screen: its `theme.js`, a render-blocking request in `<head>`, delayed the first paint by about 0.1 s
(first contentful paint 905 ms without it, about 1020 ms with it, local runs).

- The script (`src/app/theme-boot.js`) is inlined into `<head>` at build (`vite.config.ts`), so the
  first paint waits for no request, and the CSP's `script-src` allows exactly that text by its SHA-256
  (`scripts/headers.ts`), computed from the same file, so the two can't drift. No other inline script
  runs (`e2e/headers.spec.ts`); the deploy smoke test checks the same directive. Its line endings are
  kept LF (`.gitattributes`), as a browser hashes the script after turning CRLF into LF.
- Under reduced motion the launch words have no rise at all (`animation: none`): a rise cut to
  0.01 ms still began from below for a frame on WebKit, which made the reduced-motion test flaky.

## 2026-12-28: The facts of the day in plain words

The coach found the first wording too dense ("lots of numbers"), and asked for lines that say what to
do and how it helps, as research shows, without it needing full curation today.

- Each of the 30 findings is now one short, plain line: the practice and what it helps, with a number
  only where it is the point ("five minutes", "two hours a week"), written as words.
- The rules stay: no more than the study found, "linked with" where it only observed, encouraging
  findings only, and the source (first author and year) beneath with the paper's DOI in the code.
- The coach can change or drop any line later; it is one entry in `src/shared/quotes.ts`.

## 2026-12-28: Points from the client deep test: recorded notes, rest after a full day, partly done

From the client daily deep test (2026-12-28), with the reviewer's, rls-auditor's and design-critic's
follow-ups on PR #170. Points still come only from what the client records; nothing is ever taken
away.

- **A voice or video note earns a note's points.** `progress_days` counted a recording as a tick's
  note only when its row named that feeling (`voice_notes.feedback_id`), which the app never sets: a
  recording is sent from the feeling's sheet before the feeling is picked (the feeling is saved as the
  sheet closes), and offline the feeling's id isn't known. Two other fixes were weighed and turned
  down: naming the feeling on the recording, which mostly can't be done in time and needs a new write
  on `voice_notes`; and counting the day's `voice_notes` rows, which a purge (consent withdrawn, a
  video's 30 days) or the client removing a recording would take back, and which would count a
  recording sent with no feeling. Instead the feeling says it: `feedback.spoken` (migration
  `20270123140000_spoken_notes.sql`), and `progress_days` counts a tick's feeling as noted when it has
  words, `spoken`, or (as before) a voice note naming it. It belongs to the feeling, so the
  recording's fate never changes it, and the app only ever sends `true`. Like a written note, it needs
  a feeling: a recording sent with no feeling picked still goes to the coach, without points.
- **`spoken` is set as soon as the recording is kept.** The app sets it when a voice or video note
  sent from the sheet is saved on the device to go up, so nothing waits on the network (an earlier
  version held the sheet up to 10 s for the upload, against "nothing waits on the network to react",
  and lost a recording that landed later). The database keeps it only from a client who could send
  one: from anyone else, without consent to voice or video notes or with logging closed,
  `feedback_guard` (migration `20270123150000_spoken_guard.sql`) saves the feeling with spoken false,
  or leaves it as it was on an update, and never refuses the feeling for it, so its mood and words
  survive, a replay still meets the unique index (and the device then updates), and logging closed is
  still refused as logging closed. A feeling that already says so keeps it. Accepted edge: a
  recording the server later refuses for its daily cap (20 voice notes, or 3 videos a day and 10 in
  30 days) leaves a feeling marked spoken with no recording behind it, and its note's points.
- **The coach keeps seeing it** (decided): a feeling the coach may read still says a recording went
  with it after the client withdraws consent to voice or video notes and the recording is purged. The
  coach knew a recording was sent when it was sent, and the flag reveals nothing of the recording.
- **Points for a feeling or note land once it is sent; ticks count at once.** Counting feelings
  waiting on the device as well, as ticks are, was tried and dropped (reviewer): a feeling sent but
  still queued, or whose answer was lost, would count twice, for a cosmetic gap of a few seconds.
- **A rest day never lowers a day.** The day's bonus is the full day's 10 or the rest day's 5,
  whichever is more (`dayPoints`), so a client who finishes everything and then takes a rest day keeps
  930, where they fell to 925. Nothing counts twice: a full rest day earns 10, not 15. The database
  only counts (`progress_days`); the scoring is the app's alone (`src/shared/points.ts`), on the
  client's screens and the coach's alike, so there is nothing to keep in step in SQL.
- **Partly done is half lit, everywhere.** A practice partly done lit its orbit point in full and the
  orbit's name counted it as done ("4 of 4 practices done today"). Now one shape marks it on the
  orbit, Today's card and Week's grid: half filled (the lower half) inside an accent outline, no check
  and no new colour, and on the orbit half its arc, the half that ends at its own point. The name
  says it: "1 of 3 practices done today and 1 partly done" / "1 de 3 prácticas hechas hoy y 1 hecha en
  parte", Week's the same way. Raised to done, it lights in full and blooms again
  (`docs/design-direction.md`, The orbit).

## 2026-12-28: Client fixes after the deep test

- **Time zones are compared by meaning.** Browsers spell a renamed zone differently (Chrome: Asia/Calcutta,
  Safari and Firefox: Asia/Kolkata). `src/shared/zones.ts` maps the old IANA names to today's (a
  table, checked against `app.known_timezones`; the engine's own spelling is used only when it leads
  into the table, so older engine data never turns a new name into an old one, and a new name the
  engine doesn't know yet, such as Europe/Kyiv, is never handed to it). Me and Sessions
  compare with it, Me lists each zone once by today's name, and saves the device's zone that way.
- **Greetings follow each language's hours.** English says "Good evening" from 18:00 as before;
  Spanish says "Buenas tardes" until 21:00 and "Buenas noches" from then, as Spanish speakers do.
  Mornings start at 05:00 and end at noon in both (neutral Spanish, not Spain's lunch-time boundary).
- **Spanish feelings don't depend on gender:** "Con pesadez", "Sin chispa", "Estable", "Con
  soltura", "Radiante" (they answer "¿Cómo te sientes?" whoever answers; "Con ligereza" was
  dropped, as it also reads "carelessly"). English is unchanged. These supersede the brief's Spanish
  labels (`COACH_APP_BUILD_PROMPT.md`, Today: "Pesado · Apagado · Estable · Ligero · Radiante") and
  are open for the coach to confirm. The coach's feed now reads "{{title}} · se sintió {{mood}}"
  (it read "ánimo {{mood}}", which put the new words after a masculine noun).
- **Sign-out and deletion keep this device's language and theme** (`grw-prefs`, only its `locale`
  and `theme`, never when they were set, so the next account's own settings still apply once
  loaded). They are a setting of the device, not anyone's data: no name, no account id, nothing
  health-related, and the same for anyone who picks up the device. So sign-in after a sign-out or a
  deletion opens as the device was, not in the browser's language. `docs/PRIVACY.md` says so.
- **Never loaded and offline:** Sessions, Week and Me say they'll show once back online (no retry
  button: the read resumes by itself when the connection returns), as Today and the calendar
  section already did. Offline, Delete my account waits for a connection and says so, as the
  deletion can't reach the server.

## 2026-12-28: Coach area fixes from the deep test

- **A practice recording must be audio.** Besides its name or type (MP3 or M4A), a chosen file's
  first bytes must be an MP3 (ID3 tag or frame sync) or an M4A (`ftyp` at byte 4), and the browser
  must read its length; otherwise it is turned away before anything is uploaded. A browser that doesn't
  answer within 8 s takes the file unread (its bytes already looked like audio), so a slow device isn't
  blocked. Saving waits while a file is checked.
- **Today isn't missed until it is over.** "Each practice, last 28 days" counts a practice due today
  only once it is done or partly done, as the supplements' "taken" count does; an ended link's last day
  is over, so it counts there.
- **The next programme follows the live one.** A new draft starts the day after the live programme
  ends (today with none, or when that day has passed), so it no longer overlaps it by default.
- **Private notes stay current in every tab**: a note written or deleted in one tab is read again in
  the others at once (a `BroadcastChannel`), coming back to a tab reads them again, and they sit under
  the coach's key, so the roster's pulses refresh them too. A note over 4,000 characters is no longer
  cut: from 3,600 the room left shows, and past the limit it says by how much and can't be saved.
- **Rest days a week** (brief §10): the coach sets how many days a week a client may mark as rest, 0 to
  7, through `set_rest_allowance` (the coach at AAL2, active or paused links; RLS and pgTAP as before),
  in a "Rest days" section straight under "Points and streak" on the client's page (the eight numbers
  in one row, or four by two where a row doesn't fit). "Each practice, last 28 days" rounds each
  percent to the nearest (1 of 6 is 17%).
- **One shape for a session's date**: "Wed 30 Dec 16:00", and "Sun 3 Jan 2027 16:00" when it isn't
  this year (the year added after the same words, never Intl's own comma), on the roster and the
  client's sessions.
- Copy: the attention flag counts video notes too, and a video isn't heard, so it reads "Voice or
  video note waiting" and its roster column "Waiting" ("Pendientes"); file storage covers
  voice and video notes and practice recordings; a supplement with nothing to count yet says so, never
  "0 of 0"; all seven days chosen read "Every day"; an empty Calendly field asks for the link. The
  pre-session brief prints without the coach's links (the logo and name stay, as wide as the text, a
  light rule and a gap under them), and an unknown address
  in the coach area leads back to the clients, its heading focused.

## 2026-12-28: Today's sheets take the focus as they open, and give it back

The deep test found that the feeling, practice and supplement sheets opened with focus still on the
card behind them: vaul (1.1) cancels the dialog's own autofocus, so the focus trap never started,
Tab reached the page the sheet hides (`aria-modal`), and Enter there could open a second sheet.

- **Opening:** the sheet itself takes the focus (`src/client/today/sheetFocus.ts`), so the trap
  holds and a screen reader names it. Not its first control: on a practice already done that is
  "Not done yet", one stray Enter away from unticking it (the dialog pattern starts on the least
  destructive place). Tab reaches the first control; the sheet shows no ring of its own.
- **Closing:** focus goes back to what opened it (the tick, the practice's details button or the
  supplement's). The sheets open from state, not from a Radix trigger, so Radix had nowhere to put
  it and it fell to the page's body, after every first tick. It goes back only when nothing else
  took it first: Undo puts it on its tick itself, and after the details' Mark as done the feeling
  sheet is already open.

`e2e/today.spec.ts` and `e2e/supplements.spec.ts` check all three from the keyboard: the sheet
focused, Tab and Shift+Tab kept inside, Enter on arrival changing nothing, and the focus back on the
opener after Escape and after the feeling sheet closes itself.

## 2026-12-28: The app's domain goes through the website's Cloudflare zone

The website moved to Cloudflare Pages in its own account, and the domain's DNS with it, so
`app.grantrogerswellness.com` is now proxied by that zone before it reaches the app's Pages project.
Release 1.2.0's production deploy found two effects, and Pages was rolled back both times:

- The zone's Browser Cache TTL (4 hours) replaced the shorter rules of `/sw.js` (`no-cache`) and
  the images (`max-age=0`); the hashed scripts' year-long rule was untouched. The coach set it to **Respect Existing Headers** (SETUP step 6 lists it with the
  other zone settings the app needs).
- Just after an upload, a plain request for `/today` could still get the previous shell while a
  request with `Cache-Control: no-cache` got the new one. The smoke test's wait asked with `no-store`
  (which sends that header) and its check without, so the wait saw the new shell three times and the
  check the old one. Both now ask the same way, as a visitor's browser does (`SHELL_REQUEST` in
  `scripts/deploy/smoke.ts`), so the deploy waits until visitors get the new app.

## 2026-12-28: The Spanish strings load only on a device that uses them

The sign-in page's Lighthouse performance sat at the 0.9 gate (0.88–0.90), and each fix added a
little to the first download. Both languages' strings were in it; each device needs one.

- English ships with the app as before. Spanish is its own chunk (about 6 KB compressed), fetched
  only when the device's language is Spanish or the client switches to it. The service worker
  precaches it, so it is there offline. The bundle check fails if it slips into the first
  download, and an e2e test checks an English device never fetches it.
- i18next always starts in English, so react-i18next never holds the screen for a chunk. A Spanish
  device then loads its strings and switches; the app renders once that is done (`readyWithin`), or
  after 3 s at most, well under the launch screen's 8 s, in English for now, turning Spanish as the
  strings land. `<html lang>` says Spanish from the first frame, and follows the screen from then on.
- If the strings can't load (offline on a first visit), the app stays in English and says so, and
  tries again when the device is back online, or in 30 s if it already says it is (one wait per
  language). The app runs that load itself: i18next never reads a language twice. Whether that
  works within the page depends on the browser: the local Chromium and WebKit fetched a failed
  chunk again, CI's Chromium kept the failure for the life of the page (2026-12-28). The next
  open always gets Spanish (e2e: fail once, reload); the retry itself is unit-tested.
- A switch in Me or the style guide (`switchLanguage`) changes language only once its strings are
  in, so nothing shows half translated, and only if it is still the one last chosen: Español then
  English before Spanish lands ends in English.
- The coach's and the calendar section's strings still load with their chunks, through
  `addStrings`, which holds the Spanish ones until Spanish loads and then merges them deep:
  i18next takes any bundle as the whole language, so a few keys added first would stop Spanish
  from loading at all. Nothing else calls `addResourceBundle`.
- The launch screen's fact of the day, shown before Spanish lands, follows the chosen language
  (`chosenLanguage`) and carries its own `lang`, so a screen reader reads it in the right voice.

Initial client JS: 168.8 → 163.4 KB gzipped.

## 2026-12-29 · Onboarding's install step offers the browser's install dialog

The coach found the install step a dead end on a desktop browser: instructions and only "Not now".
Where the browser makes an install offer (`beforeinstallprompt`: Chrome, Edge, Samsung Internet),
it is kept from the app's first moment (`src/client/installPrompt.ts`, imported by `main.tsx`,
since the offer often arrives before the step) and the step shows "Install the app", which opens
the browser's own dialog. Once installed, from that button or from the browser's menu or address
bar (`appinstalled`), the step says so (its heading takes the focus) and carries on by itself after
6 s, to the reminders question if the tab is now the app's own window. The app holds the browser's
own install bar only until onboarding is done on the device; after that the browser offers it as it
always did. Without an offer
(Safari, Firefox, an iPhone, or an app already installed) the step says how and its one button is
"Continue". An iPhone still needs Safari's Share steps: it can't be installed from a page.

## 2026-12-29: Profile photos

The coach asked that a client can add a photo of themselves in Me, and otherwise get a default.

- **Where it lives.** A private `profile-photos` bucket, `{user id}/{uuid}.jpg`, 512 KiB a file,
  JPEG only. The photo in use is `profiles.avatar_path` (the column was already in the schema, now
  constrained to the person's own folder in the app's naming, `app.photo_owner`). The API roles
  can't write the column: `set_my_photo(path)` (security definer, `search_path = ''`) locks the
  caller's profile (a client's only), checks the file is in their own folder and landed in the
  last 10 minutes (so never one the purge, at 15 minutes, may be removing; keeping the current photo
  is always allowed), sets it (or clears it with null) and returns the one it replaced.
- **Who adds one.** Only a client, and only while their coaching is open (`app.i_am_linked()`:
  invited, active or paused), in the upload policy and in `set_my_photo` alike. A coach, who reads
  clients' photos, can't keep a copy of one in a folder of their own (it would outlive the client's
  account), and a token whose account is gone adds nothing. An ended client keeps their photo and
  can remove it, but adds no new one their coach would see.
- **Made on the device.** The picture chosen (`<input type="file" accept="image/*">`: camera or
  library) is opened the right way up (`createImageBitmap` with `imageOrientation: 'from-image'`,
  or an `<img>` where that can't, as Safari's HEIC; a file over 8 MiB is opened at most 1536 wide, or
  512 high for a panorama, so a 48-megapixel photo never sits whole in a phone's memory; an e2e test
  checks an EXIF Orientation 6 photo comes out upright on WebKit and Chromium), its centred square drawn onto a canvas at most
  512 × 512 (never scaled up), on white, and saved as a JPEG at 0.85 (0.7 if that is over the limit).
  Drawing keeps only the pixels, so the camera's EXIF, location included, never leaves the phone,
  and the upload is a few tens of KB. That code loads only when the client presses the button
  (`src/client/me/photo.ts`), so the first download is 164.4 KB, as before.
- **Who sees it.** The client; and their coach (AAL2) once the person has accepted the link: an
  active, paused or ended link (`app.coach_sees_photo`, which lets the coach read only the _current_
  photo, never an older file still in the folder). Not an invite: anyone may invite an email
  address, so an invite alone shows nothing of the person's photo (an rls-auditor finding: a coach
  could invite the email of someone whose coaching elsewhere had ended and see their photo). Nor a
  withdrawn invite's coach, nor a deleted link's. Not health data: no consent hides it. The privacy
  notice already covers the profile; the data map lists the photo.
- **The path is not the photo.** `profiles.avatar_path` stays readable wherever the profile is
  (an invite's or withdrawn invite's coach reads the profile, as before): a random file name that
  opens nothing for them, since the storage policy is what decides. The roster's view names it only
  for an active, paused or ended link. Hiding the column per row would mean a view in front of
  `profiles` for every reader; not worth it for a name that opens nothing.
- **Read with the reader's own session** (the brief suggested an Edge Function signing short
  links). Each reader downloads the file through the storage policies (as Download my data does), so
  the app makes no link to a photo and the coach needs no Edge Function. Storage itself would still
  sign a link for anyone the policies let read the file, as for every bucket (the reader's choice,
  like saving the picture; signing one doesn't widen who may read it). The bytes are shown from an
  object URL, so the CSP's `img-src` gains `blob:` (never the Supabase origin). The photo is
  fetched once per page and path (a path is never rewritten: a new photo is a new file), and the
  client's own is kept on their device in Cache Storage (`profile-photo-v1`), so Me shows it
  offline without a flash. Anyone else's (a client's photo on the coach's screens) is downloaded
  with `cache: 'no-store'`, so it never lands in the browser's HTTP cache or on the disk, and each
  upload is stored with `max-age=0` (not a year) for any other way it is fetched. Signing out
  empties both.
- **Old files.** No file is rewritten (`note_files_never_rewritten` covers the bucket), and there is
  no update policy. A folder holds four files at most (a trigger, so a signed upload can't pass it
  either). After a change or removal the app removes the replaced file. The client may delete any
  file of their own, the current photo included: `delete-account` removes them with the client's
  own session before the account goes (an earlier draft kept the current file from that delete and
  so blocked deleting an account with a photo, a re-audit finding). Whenever a photo's file goes,
  however it goes, a trigger (`profile_photos_forgotten`, security definer) clears the
  `avatar_path` that named it, so a profile never names a file that's gone. When `set_my_photo` gets no answer, the app leaves
  the new file (it may have become their photo) and asks again which photo is theirs; a refusal
  removes it. `note_files_orphaned` now also lists a photo no profile names 15 minutes after it landed, and
  the hourly `purge-voice-notes` removes it. `delete-account` and `retention` empty the client's
  photo folder before the account goes (`PERSON_BUCKETS`), and `app.profiles_keep_files` keeps the
  profile while a photo remains. Download my data adds `profile-photo.jpg`.
- **Default.** The first letter of the name (a whole character, as `Intl.Segmenter` splits it), in
  Newsreader on the alternate surface with the hairline of a flat surface. It is drawn by CSS from
  `data-initial`, so it adds no word or type size to a screen, and the avatar is hidden from
  assistive technology (the name beside it says who it is). While a photo is on its way, the disc
  stays empty: never the initial, then the photo.
- **Where it shows.** The top of Me (72 px, with the client's name, "Only you and your coach see
  your photo.", Add a photo / Change photo / Remove photo; removing asks first; offline the buttons
  wait and say so); the coach's roster rows (32 px, inside the name's link, fetched once near the
  screen) and the client's page beside their name (48 px).
- **Copy protection.** Since a coach can read client photos, the practice-audio insert policy now
  also checks the file's type and size. That stops an upload of a photo, not a copy: Storage's copy
  takes the content type from the request (`copyMetadata: false` with any `mimetype`) and doesn't
  check the bucket's `allowed_mime_types` (corrected on 2026-12-29 with the demo videos, and pinned by
  `supabase/functions/tests/storage_copy_test.ts`). What keeps a photo out is the folder: a coach can
  write only into their own folder, and a client's photo can only be copied there by a coach who may
  read it, and played only to that coach's own clients, as a recording that won't play.

The style guide doesn't show the avatar yet: adding a section changes its visual baselines, which
needs its own PR and the coach's label (follow-up).

## 2026-12-29: The coach's email updates

The coach asked to hear by email when clients sign in and start, and for a daily check-in on what
each client has and hasn't done, sent to an address of their choosing (their Gmail), each kind
switched on or off in the coach area. Built as **Notifications** at `/coach/notifications`.

- **Off until the coach turns it on.** One row per coach (`app.coach_email_settings`): the confirmed
  address, a daily summary (default 07:30, in the coach's profile time zone), a client's first sign-in
  and a client's finished setup. No API role reaches the table; the coach at AAL2 reads and changes it
  through `coach_email_settings`, `set_coach_email_settings`, `request_coach_email_code` and
  `confirm_coach_email`. Turned on (or its time changed, or its first
  address confirmed) after today's time has passed, the first summary comes at the next time, not at
  the next run.
- **The address is proved.** Every address, the sign-in address too, needs a code (changed by the
  follow-ups below: at first the sign-in address needed none once Auth had confirmed it). Only
  re-saving the address already confirmed needs none. Each gets a 6-digit code by email (32
  bits from pgcrypto's `gen_random_bytes`), good for 15 minutes and 5 tries, at most 5 codes an hour
  and 10 a day (so at most 50 guesses a day of a million, and Resend's 100 a day stays free for the
  clients' sign-in codes); only its SHA-256 (salted with the coach's id) is stored, and the code is
  minted by the service key only after the coach's own request, within 2 minutes of it, once. A code
  belongs to its address: asking for another ends it. Until the new address is confirmed, the old
  one keeps the emails. Addresses are a plain-ASCII allow-list (`app.plain_email`).
- **What a summary says**, per client with coaching open: first name; yesterday's practices done as
  "x of y" or a rest day; last active; the roster's practice and activity flags only ("No activity",
  "Low week", by the roster's own rules: `src/shared/flags.ts` and `time.ts`, copied into the
  functions by `scripts/sync-function-copies.ts`, a unit test failing when a copy is stale); voice
  notes waiting; today's sessions; who hasn't signed in yet (and since when) or hasn't finished
  setting up; and first sign-ins and finished setups since the last summary. **Never** how a client
  feels (the roster's "Mood dropping"), their health answers ("Health info updated"), their consents
  ("No health-data consent", and no "not shared" either: a client without consent is their name
  alone), notes, reflections or any free text; those flags are dropped before anything is named,
  sorted or counted, and a line says the rest is in the app. No summary on a day with no clients. In
  the coach's language, with the look of the other emails, linking to `/coach`.
- **Consent is the app's, not a copy of it.** The summary's facts are read **as the coach, through
  RLS** (`app.coach_digest_facts`): run by pg_cron as postgres, it sets the coach's claims at AAL2 and
  `set local role authenticated`, reads `coach_client_summary`, consents, screenings and sessions, and
  resets both (on failure too). A `SECURITY DEFINER` read would run as postgres, which bypasses RLS,
  and `SET ROLE` isn't allowed inside one. So a client whose health-data consent is withdrawn shows in
  the email exactly as in the app: no figures. pgTAP compares the facts with the coach's own view rows.
- **Queued in Postgres, sent once, as things stand when sent.** Every 15 minutes (`1,16,31,46`),
  pg_cron's `app.queue_coach_emails` queues each coach's summary when their local time has passed
  their summary time (once per local date; a time after 23:45 counts as 23:45, the last run before
  midnight; the spring gap and autumn's repeated hour give one summary) and gathers the alerts not yet
  sent into one email per coach; `app.call_coach_notify` calls the function only if something is
  queued. The function claims through `claim_coach_emails` (service role), which deletes each row as
  it returns it: an email goes at most once, and a failed send is not retried (the next summary
  carries the news anyway). A claimed email is filtered as things stand then
  (`app.coach_payload_now`): a row queued more than 30 minutes ago is dropped; each client's line goes
  only if their link with the coach is still open (an ended link or a deleted account leaves no name);
  a client whose health-data consent was withdrawn since keeps no figures; an alert keeps only the
  kinds still turned on. Resend's idempotency key covers a retried request.
- **Alerts are capped**: at most one an hour and eight a (local) day per coach. What waits goes at the
  next run allowed or, if the summary comes first, in its "New since your last summary", and is then
  marked so no alert repeats it.
- **Only for a coach who can sign in.** No summary or alert is queued for a coach without a verified
  authenticator (`auth.mfa_factors`): the coach area needs one, and the emails describe it.
- **One function, `coach-notify`, two ways in** (a deviation from a function per path): the cron
  secret for queued emails; the coach's own JWT, passed to PostgREST with the anon key, for a code or
  a test email, so Postgres decides. `verify_jwt` is off at the gateway, as for the other cron
  functions; the function itself refuses anything without the cron secret or a bearer token. At most
  5 test emails a day. The browser waits 45 s, longer than the function's worst case (36 s).
- **Free.** Resend Free sends 100 emails a day and 3,000 a month, shared with sign-in codes, invites
  and reminders. A coach with every switch on adds about one summary a day plus a handful of alerts
  (eight a day at most): ~40–60 a month in practice. Each send is counted (`note_usage`: email `coach`,
  function `coach-notify`), so the Usage panel shows it. No new secret: the function uses the existing
  `CRON_SECRET`, `APP_URL` and `RESEND_API_KEY`, and the Vault's `project_url` and `cron_secret`.
- **Privacy.** The summary carries practice counts, which derive from health data. It goes only to
  an address the coach proved, only with the client's consent, and only once the coach turns it on;
  `docs/PRIVACY.md` (record of processing, Resend's row, the DPIA, the privacy notice in both
  languages) now says so. The coach should re-read the notice before turning it on.

## 2026-12-29: Coach email updates: follow-ups

A re-audit of the coach's email updates (above) found three gaps, closed in
`20270125000000_coach_email_followups.sql`:

- **Every address needs a code, the sign-in address too.** `auth.users.email_confirmed_at` was taken
  as proof that the coach reads their sign-in mailbox. With Auth's autoconfirm on, an email change can
  be confirmed without any message reaching the new address, so it proves nothing. The shortcut
  `use_sign_in_email_for_updates` is gone; `request_coach_email_code` skips the code only when the
  coach saves again the address already confirmed (which also ends a code waiting for another). The
  coach area keeps its "Use my sign-in address" button: it fills the address in and sends it a code,
  like any other address. Costs one more email (a code) once, within the caps.
- **No news lost.** A queued email that waits more than 30 minutes is dropped unsent (at the claim, or
  by the next queue run), but it had already marked its first sign-ins and finished setups as alerted,
  and a summary had moved the coach's "since" forward, so that news was never told. Each queued email
  now notes what it changed (`event_ids`, `marked_at`, `prior_digest_at` on `app.coach_outbox`), and
  one dropped for its age gives it back (`app.coach_news_back`): its events are no longer marked as
  alerted (unless something marked them since), so the next alert allowed carries them if their kind
  is on; and a summary's "since" goes back to where it was (unless a later summary moved it), so the
  next summary carries them too. The day's summary itself isn't queued again late: the next one says
  what's new. An email dropped because its switch was turned off, or its address went, gives nothing
  back (the coach chose that). The alert caps still count a dropped alert.
- **Unheard notes as they stand when sent.** A summary's "notes waiting" was counted when it was
  queued. When it is claimed, the count is now taken again by each note's own consent (voice or video,
  given and not withdrawn since it was recorded, a video note within its 30 days), never above the
  count queued, and none for a client whose health-data consent was withdrawn since
  (`app.coach_payload_now`).

## 2026-12-29 · More e2e shards (the 1.3.0 release run ran out of time)

The release run's WebKit job passed all 549 tests in 19.2 of its 20 minutes and was cut off, and a
Chromium half ran out at 15. Nothing failed; the suite grew with the email updates and profile
photos. WebKit now runs in two halves (pull requests too, since it runs everything there) and
Chromium's full run in three thirds; pull requests' Chromium @core stays one job. Time limits are
unchanged, so a slow test still shows. Free: public repositories' Actions minutes cost nothing.

## 2026-12-29: Practice demo videos

The coach asked to upload, for each practice in the library, a video the client can play that shows
the practice, clearly seen and heard, without high resolution and without filling up storage.

- **Where it lives: Supabase Storage, not YouTube, Vimeo or Cloudflare Stream.** A private
  `practice-video` bucket, `{coach id}/{uuid}.mp4`, 30 MiB a file, `video/mp4` only, named by
  `practices.video_path` (the coach's own folder, the app's naming, never on a supplement). No third
  party sees the coach's videos or the clients who watch them, there is no new account or contract,
  and it costs nothing (the £0 rule): Stream bills per minute stored and delivered, and an unlisted
  YouTube video is public to anyone with its link, with tracking and adverts around it.
- **Made small on the coach's computer.** Choosing a clip (`accept="video/*"`: a phone's MOV or MP4,
  portrait or landscape) makes an H.264 + AAC MP4 at once, in the browser, with WebCodecs through
  [Mediabunny](https://mediabunny.dev) 1.66.8 (MPL-2.0, no dependencies; its Conversion API reads the
  container, decodes, scales, encodes and writes the MP4 with its index at the front, so a video starts
  before it has all arrived). Settings (`src/shared/demoVideo.ts`): the short side at most 720 px
  (never scaled up; both sides even), 1 Mbps video at 720p and proportionally less for a smaller
  picture (at least 300 kbps), 30 frames a second at most (a 60 fps phone clip is halved), a key frame
  every 2 seconds, AAC 96 kbps (mono or stereo as the clip, 48 kHz), and no metadata (a phone clip's
  location stays on the phone). A minute is about 8 MB (1.1 Mbps × 60 s); three minutes, the longest
  taken, about 24 MB. Measured on 2026-12-29 with a 6-second 1080 × 1920 60 fps clip: Playwright's
  Chromium made 720 × 1280 at 30 fps, H.264 High, 1.0 Mbps (847 KB); its WebKit 720 × 1280 at 30 fps,
  H.264 Constrained Baseline, 0.56 Mbps (498 KB); both play in both.
- **Sound.** Where the browser can encode AAC (Chrome and Edge on a Mac or Windows, Safari), the sound
  is re-encoded at 96 kbps. Chromium on Linux has no AAC encoder, so there a clip whose sound is
  already AAC (every phone's) keeps its sound as it is (a little bigger: a phone records 128 to 256
  kbps); a clip with other sound is turned away with a plain message (Chrome or Edge on a computer, or
  Safari), because a demo must be heard. The original is never uploaded.
- **Turned away before any work.** A clip over 3 minutes, one estimated over 30 MB once made smaller,
  or bigger than the room left is refused before it is encoded; the result is checked again before
  it goes up. The editor shows the progress (a bar and a percentage) with Stop, and the file's length
  and size once made; saving waits for it, and leaving the page stops it. A browser without WebCodecs
  (or H.264 encoding) says so plainly. The encoder is about 200 KB compressed, loaded only when the
  coach chooses a clip, in its own chunk (`mediabunny-*.js`), which the service worker leaves out of
  every device's precache; the clients' first download is unchanged (164.9 KB).
- **The room: 500 MiB per coach, and 850 MiB across every bucket** (lowered from 600 MiB after
  review). A trigger on Storage (`practice_video_capped`, under one advisory lock for every video
  upload, so two at once can't both pass, signed uploads included) refuses a file that would take
  the coach's folder over 500 MiB (about an hour of video), or all the app's files, in every bucket,
  over 850 MiB. The coach's recordings (up to 50 MiB each, with no total of their own) count against
  the same 850 MiB under the same lock (`practice_audio_capped`), so neither of the coach's large
  kinds of file can take the project past the Free plan's 1 GB; a refused recording says "the app's
  storage is nearly full". Clients' own files (voice and video notes, photos) are never refused by
  it: each is small and capped per client (2 or 3 MiB a note, ten in 30 days, one photo), so they fit
  in the 150 MiB left, and a client must never be turned away because of how the coach uses the room.
  A re-upload under a name already there fails on
  the name (23505), not on the room. It counts on INSERT only, as no file is ever rewritten (below).
  An unfinished resumable (TUS) upload holds no row, so it counts once it lands, against the room as
  it is then. `practice_video_space()` (the coach at AAL2) gives both; every bucket's figure comes
  rounded up to whole MiB (`app.whole_mib`, as `usage_summary`), so with a second coach neither sees
  the other's client's single upload to the byte (the editor may then turn away a clip up to 1 MiB
  early near the edge, which is the safe side). The editor shows "Demo videos:
  x of 500 MB used.", it turns away a clip bigger than the smaller room left, and Usage shows both
  as lines under File storage. Each figure is one SQL function to change.
- **Named only while fresh.** A practice may name a new video (`practices_video_arrived`, before
  insert or a change of `video_path`) only when its file is in the coach's folder and landed in the
  last 10 minutes: the hourly purge removes a file no practice names 15 minutes after it landed, so a
  save that waited longer could otherwise name a file just purged. Such a save says "the new demo
  video waited too long" and the next save sends it afresh under a new name. Recordings need no such
  rule: no purge removes a practice-audio file (a follow-up if one ever does).
- **Old files.** No file is rewritten (`note_files_never_rewritten` covers the bucket) and there is no
  update policy. A replaced or removed video's file is removed once the save is kept, a deleted
  practice's with it, and a file left by a lost answer by the next save; `practice_video_files_orphaned`
  lists any file no practice names 15 minutes after it landed (a deleted practice's or a deleted coach
  account's), and the hourly `purge-voice-notes` removes it. Like practice recordings, the videos are
  the coach's own content and are not in the backups (RESTORE.md).
- **Watching.** The practice's sheet shows "Watch how" (a quiet row with a play mark, after a design
  review: the night frame appears only once the video is ready) only where the coach added a video.
  A browser that says it can't play H.264 and AAC in MP4 (`canPlayType`) is told so before anything
  downloads. Nothing is downloaded until it is tapped: then
  `practice-audio-url` with `kind: 'video'` asks `practice_video_to_play` with the client's JWT (a
  practice they may read, the same rule as recordings), signs the file for 10 minutes and counts the
  call; the app downloads the whole file, the row saying "Getting the video…" with a ring that fills
  as it comes, and keeps it on the device in Cache Storage (`practice-video-v1`, 120 MB, the one
  played longest ago going first, under its storage path), so it plays offline from then on, and
  seeking needs no network. When the browser's own room runs out, only as many of the ones played
  longest ago go as the new one needs (by its storage estimate), or none if even all of them wouldn't
  do. A kept copy that won't decode is let go of once, so Try again downloads it afresh. Offline and not kept, it says "The video needs a
  connection the first time." It plays in the sheet, as wide as the screen and at most 70% of its
  height (a portrait clip whole), with the browser's own controls and the sound on (the tap asked for
  it); under reduced motion it waits on its first frame for Play. A recording playing pauses, and
  starting a recording pauses the video. Signing out clears the kept videos with every other cache.
- **No poster file.** The frame before the tap is drawn by the app, and the video's first frame shows
  once it arrives: a stored image would be one more file per video, and a coach could otherwise copy
  any picture they can read (a client's photo) into the bucket as a "poster". The bucket's insert
  policy takes only `video/mp4` uploads, but a Storage copy can give a file any type (checked against
  the real API, `storage_copy_test.ts`), so the type is only a label: what keeps others' files out is
  the folder (only the coach's own) and the naming rule above.
- **Egress.** Supabase Free gives 5 GB a month in all (the 1 GB of storage is a separate limit). A
  3-minute video is about 24 MB. The cache usually makes it one download per device, but not
  always: the browser may clear Cache Storage under pressure, the 120 MB keeps about five videos, and
  signing out clears it. 100 downloads of 3-minute videos are about 2.4 GB. The usage panel doesn't
  show egress (the Supabase dashboard does); worth a look once the coach has added videos.
- **No captions yet.** The video shows the practice; its words are the instructions beneath it, in
  the client's language. Captions would be a follow-up (WebVTT tracks the coach writes).

## 2026-12-29 · The deploy waits for eight sightings of the new shell, not three

1.3.1's production deploy saw the new shell three times in a row, 5 s apart, then the old one on
the smoke check's next request, so the check failed and Pages was rolled back; the re-run went
through. Pages (behind the domain's own Cloudflare zone since 2026-12-28) can keep answering with
the old deployment for longer than 15 s. The wait now needs eight in a row (35 s of agreement) and
gives up after 7 minutes, not 5. The checks still run once each: nothing is retried.

## 2026-12-29: Sign-in arrives drawn

CI's Lighthouse scored `/join` 0.87–0.91 against the 0.90 gate, so every small addition to the first
download risked a red run.

- **What held it back.** The largest paint was the email field's hint ("We’ll email you a 6-digit
  code."), text with no load of its own, which existed only once the whole app had arrived and
  React had drawn the page: the entry script (532 KB, 164 KB compressed), the styles, the sign-in
  chunks, and the fonts preloaded with them. Lighthouse's simulation counts every request that
  finished before that paint, so the score measured the size of the app, not the page: LCP 3.6 s on
  a first paint at 0.9 s. Trimming the script couldn't close that gap; drawing the page without it
  could. With the scripts blocked, the same page scored 1.0.
- **join.html.** After the build, `scripts/prerender.ts` renders the app's own first render at
  `/join` (`src/app/prerender.tsx`: the same routes and providers, `renderToString`, nothing of the
  app's state in it) into the built shell, and writes `dist/join.html`. Pages and `vite preview`
  serve it at `/join`; every other path keeps `index.html`. When the app's script arrives, React
  adopts the page in place (`hydrateRoot`, after the router has loaded the sign-in chunk, in a
  transition so the work is spread out): the same elements, so nothing is redrawn and the sign-in
  hero's entrance runs once. What was typed before then is handed to the app as it takes over
  (`src/app/drawn.ts`). A submit (Send or Enter) pressed before then is held, not dropped: the
  inline script stops the browser's own submit, marks the form and shows its button busy, and the
  app sends it once it has taken over, once, with no second tap. The page is drawn as an English
  device sees it (the build's renderer is given an English, non-iOS device whatever the build
  machine's own language, and fails the build if the page comes out in any other).
- **Only where it is the page the app would draw.** The drawing is the English email step. The
  saved-theme script (inline, by its hash) decides before the first paint whether to show it: not
  on an iPhone or iPad (the install guide comes first), not in Spanish (by the link, Me or the
  device), not when someone is signed in, and not with a deleted-account or signed-out-elsewhere
  note to show. There, it stays hidden under the launch screen and the app draws its own page as
  before. Its rules mirror the app's, and a unit test holds them together (`theme-boot.test.ts`,
  property-tested against `pickLocale`, `isIOS` and `emailFromHash`); an invite's address is put in
  the field as the page is read. Another test renders and adopts the page and fails on any mismatch
  (`prerender.test.tsx`); e2e `join-drawn.spec.ts` covers it on the three projects.
- **Launch screen.** Where the drawing shows, the launch screen doesn't: the sign-in hero is the
  first frame, as the launch screen already handed over to it at once. Which of the two shows is set
  by a `<style>` in join.html itself, not app.css, so it holds even if the styles don't load (the
  CSP allows inline `<style>` elements, never inline scripts).
- **If the app's code never comes.** The drawn form can't send a code without it. If the app's
  script fails to load, or the app hasn't started 15 s on, a line under the form says "Sign-in
  didn’t finish loading. Check your connection and try again." with a Try again button that
  reloads, and Send is disabled (the line and button are drawn with the page, in a `<template>`,
  from the copy in both languages). If the app does arrive after that, it draws sign-in afresh.
- **Update prompt.** It now reads a waiting version once mounted, not while rendering, so the
  browser's first render always matches the page drawn at build.
- **Service worker.** join.html is left out of the precache (`globIgnores`), so a controlled page
  still gets the app shell from the navigation route (Workbox would otherwise serve it for
  `/join`, drawn for whichever device built it). An installed app opens on its own shell as before.
- **Deploy and caching.** `/join` is revalidated on every load (`Cache-Control: no-cache`, as `/`):
  join.html names the build's hashed assets. The deploy's wait now needs both the new shell at
  `/today` and the new join.html at `/join`, eight times in a row, before the smoke checks, which
  then check `/join` is that page (or say it's "a different page") and its caching.
- **WebKit.** Playwright's WebKit paints nothing until a page's module script has run, on this page
  or any other (so the launch screen too), so Safari on a Mac may not see sign-in sooner; it loses
  nothing either. The e2e test that taps Send before the app arrives is Chromium only for that
  reason (docs/TESTING.md); the same hold by Enter runs on WebKit.
- **Startup.** A profile of the first load found 10 ms spent formatting today's date for the fact
  of the day's check in a browser tab, where no fact is ever shown; the check now stops at the tab
  first. The launch screen's hand-over looks for the hero before reading the logo's style.

Measured locally (Lighthouse 13.8, CI's settings, on a shared machine with 4 cores under load, so
absolute numbers vary), base main then this change, same runs interleaved:

| Page        | Before (perf, LCP)                          | After (perf, LCP)                                     |
| ----------- | ------------------------------------------- | ----------------------------------------------------- |
| /join       | 0.84 / 3.76 s, 0.89 / 3.61 s, 0.90 / 3.53 s | 0.98 / 0.91 s, 1.00 / 0.91 s, 0.99 / 0.91 s           |
| /join (5)   | 0.86–0.89, LCP 3.63 s (earlier, quiet)      | 1.00, 0.96, 0.98, 0.97, 0.83 (TBT 670 ms: load spike) |
| /styleguide | 0.74, 0.65, 0.67, 0.89                      | 0.70, 0.72, 0.66, 0.90 (no change: same code path)    |

LCP is now the first paint on every run; what varies is total blocking time, from the app's script
being evaluated. A throttled browser (4× CPU, 1.6 Mbps, 150 ms) showed sign-in's heading at 0.86 s
instead of 2.65 s, and a signed-in client's Today no slower (its heading at 4.43 s against 4.49 s,
seven runs each). Initial client JS: 164.4 → 165.1 KB compressed (the shared provider tree and the
adoption code).

## 2026-12-29 · Pull requests' Chromium @core run in two halves

The pull-request Chromium job (@core on two projects) took 13-14 of its 15 minutes on every branch
and one run was cut off. It now runs in two halves, as releases already run in thirds. The time limit
is unchanged. Free: public repositories' Actions minutes cost nothing.

## 2026-12-30: Weekly check-in questions

The coach asked to choose, per client, a few questions asked every week (sleep, stress, energy, or
anything), answered in the weekly reflection, so they have better information before sessions.

- **Up to three a client, each a 1–5 scale or a short answer.** A scale has a word for each end
  (at most 30 characters each, "Poorly" / "Very well"); a short answer at most 500 characters; a
  question at most 140. Three keeps the reflection short enough to stay a habit (the reflection's
  own words and feeling come first, the questions under them), and two kinds cover what the coach
  listed: a number to follow over weeks, or a few words. The database holds the limit (a trigger,
  under a lock per coach and client, so two saves at once can't make four). A coach's write to a
  question share-locks the open link (`app.lock_open_link`, as sessions and notes do), so it can't
  race the link ending.
- **Written in the client's language.** The coach writes each question as the client will read
  it; the editor says which language the client uses the app in (their profile's `locale`) and its
  five suggestions (sleep, stress, energy, a win, what got in the way) fill in, in that language.
  Nothing is translated: a question has one wording.
- **Questions are the coach's, answers are health data.** `checkin_questions` (coach, client, kind,
  words) is like `coach_notes`: the coach at AAL2 writes them while coaching is open (invited,
  active or paused) and reads them while they have the person, an ended link's read-only; they go
  with the link when an invite is deleted (`app.checkin_questions_follow_link`) and with the client's
  account. The client reads their questions only while that coaching is open. `checkin_answers`
  is a reflection's: one per question and week (a Monday, this week or last), written by the client
  only while coaching is open and with health-data consent (`app.i_can_log()`), read by the coach
  as reflections are (consent, an ended link's window by `updated_at`), in export and deletion, and
  gone with the account and retention. A change pulses the coach's roster channel. As with
  reflections, a client's new coach reads their earlier answers too, the earlier coach's question
  words included (never that coach's questions themselves). Server code only reads and deletes
  answers (the guard reads a question through the caller's RLS).
- **An answer keeps the words it answered.** The database copies the question's kind and words
  into the answer when it is given or changed (the client can't send their own); the same answer
  sent again keeps its words and time, and an answer from before last week isn't changed. Rewording
  a question later, or removing it, never changes an answer already given; the client's form shows a
  stored answer only while its question still reads as it did, so a save never sends it back. A removed question's answers stay with the
  client (`question_id` set null by the foreign key, which only the key's own action may do) and
  show on the coach's page under the words they answered, "no longer asked".
- **On the client's side, the reflection is as it was without questions.** With questions, they sit
  under the reflection's words as rows of five like the week's feeling (end words beneath) or a text
  box (one choice of five: native radios, a separate Clear), and one Save keeps it all: the queued
  reflection write carries the answers that changed (`answers`), the same write queued offline and
  replayed. With only answers changed it says so (`answersOnly`) and leaves the reflection alone, a
  reflection written on another device included; it removes the reflection only when the client
  emptied the feeling and words they had. Each answer is sent on its own: one refused because the
  coach removed or changed its question meanwhile is skipped, the rest land, and Week says so
  calmly. Answers alone can be saved, and cleared. The Sunday reflection reminder counts the week
  done when it has answers.
- **On the coach's side:** a "Weekly questions" part on the client's page
  (`/coach/clients/<id>/checkin`), under Sessions: the questions with Change and Remove, Add (up to
  three), and each question's answers over the page's twelve weeks, a scale as a quiet line with each
  answer at its week (a week not answered is a gap) and the latest and the average in words, short
  answers as a list, latest first; without health-data consent, a line saying answers show once it is
  given. The pre-session brief (and its print) carries the latest week answered in the last four,
  right after the fortnight, one line an answer, each scale beside the week before's.
- No new service, no cost.

## 2026-12-30 · Why points.spec's "leaving Today" failed on CI WebKit, and the other WebKit flakes

`e2e/points.spec.ts` "leaving Today before a card shows keeps it for next time" failed on CI's WebKit
shard 2/2 eight times from 2026-12-29 21:16 (all at "Your week" never appearing within 5 s), never
locally. Its trace shows the page frozen mid view transition: `.client-screen` already carried
`view-transition-name: tab-screen` and the forward class, the DOM was still Today, no timer, frame or
request ran for 5 s, and the page woke only when Playwright took its failure screenshot.

- **Cause.** Playwright's WebKit on Linux draws in software through Mesa (llvmpipe). The first view
  transition any browser on the machine draws compiles Mesa's shaders for it, and they are kept in
  Mesa's disk cache (`~/.cache/mesa_shader_cache`). WebKit holds the page's main thread from
  `startViewTransition` until it has captured the old screen. Measured on CI runners, two browsers at
  once as in the e2e job: the first Today → Week tap in a fresh browser held the page 2.0–3.7 s and
  showed Week 2.7–7.7 s after the tap with a cold cache; after one tab change in another browser on
  the same machine, 0.7–1.3 s and 0.8–1.6 s. Locally (warm cache) 0.1–0.2 s; with an empty cache
  directory about 0.6 s. Inside the shard the test was the first to tap a tab in its job, after the
  WebKit run was split in two (PR #178), so it paid the compile; before that, earlier tests had.
  Neither glass nor shadows cause the one-off cost (the variant drawn first always paid it), though
  shadows add about 0.6 s to every transition on CI's runners. A phone draws with its GPU and its
  shaders built in, so this is a CI cost, not an app bug: the app's state and bookkeeping were right
  in every failed run.
- **Fix.** A Playwright setup project, `webkit-warm-up`, makes one tab change in a browser of its own
  before the WebKit tests, in every shard, so no test pays the compile. No test's waits change.
- **Same test, two smaller races.** It paused the fake clock 50 ms ahead of the page's time, which a
  busy machine could overrun ("Cannot fast-forward to the past"; now 1 s, as elsewhere), and it
  resumed the clock before Today had gone, so the card's 700 ms wait could run during the
  transition's hold (it now resumes after Week's heading, as its comment always said; until then
  the clock moves on in 10 ms steps, so the tap's own timers still run).
- **`points.spec.ts` "when the points can't load…"** (3 of 165 locally at six workers): its tick
  check ran after the feeling sheet had risen; the sheet is modal, so the card was out of the
  accessibility tree. The check now includes hidden elements.
- **`today.spec.ts` "a practice partly done…"** (once on CI WebKit): Escape was pressed in the
  sheet's first frames, before Radix had registered it as the topmost layer, so it went to the
  details sheet that was closing. A person can't press a key that fast (16 ms later it works); the
  test now waits for the sheet to have risen into view.

Measured after the fix, locally on iPhone 15 WebKit with three cores kept busy: each of the three
tests 30 of 30 at six workers; week, today and points three times over at six workers 166 of 166.

Known cost: `e2e/webkit-warm-up.setup.ts` is a non-spec file under `e2e/`, so once on `main` an edit
to it needs the coach's `integrity-change` label, and test-integrity doesn't count it as a test. It
leans on the copy "Main", "Week" and "Your week": if that copy changes, the setup fails and every
WebKit test shows as not run (the job goes red, nothing is hidden), and fixing it needs the label.

## 2026-12-30: Downloads this month, estimated

The coach asked for storage and download monitoring (2026-12-30). The Free plan includes 1 GB of
file storage, which Usage already shows, and 5 GB of egress a month (plus 5 GB of cached egress;
Supabase's egress guide, checked 2026-12-30), which it didn't. Demo videos and long recordings are
what would use it.

**Supabase's own figure isn't readable for free without a stored token.** The Management API has an
organisation usage meter that includes `egress` (`GET /v2/organizations/{slug}/usage/meters/egress`,
marked experimental and alpha on 2026-12-30). It needs a personal or scoped access token with
billing or usage read rights over the whole organisation. Storing one would be a new secret with far
more reach than this needs, so the app doesn't. If the coach wants the real figure later, that's the
way, and it needs their go-ahead.

**So the app estimates, and says so.** Each time `practice-audio-url` (recordings and demo videos)
or `voice-note-url` (voice and video notes) signs a file, it calls `note_download(bucket, path)` after
the answer (service role only). Postgres looks up the file's size in `storage.objects` and adds it to
today's row for that bucket in `app.usage_counts`, as kind `download`, with a new `bytes` column (only
download rows carry bytes, and each carries some). It keeps no path, practice or person. Usage shows
"About 1.2 GB of 5 GB" under "Downloads this month" (`download_summary`: a coach at AAL2, whole MiB,
as the other figures), with what it counts and where Supabase's real meter is. From 80% it says it is
getting close. The coach's daily summary carries the same figure (`app.coach_payload_now`, at claim)
and adds one line and a link to Usage from about 80%.

What the estimate leaves out, said in its note or here:

- the app's other traffic (database answers, sign-in, the coach's own previews in the library,
  profile photos downloaded with the reader's session);
- that a link signed may go unused, or a player may fetch a file twice;
- the plan's billing cycle: the estimate counts the calendar month in UTC.

Clients keep recordings and videos on the device after the first download, so a signed file is close
to a download.

More caveats, accepted:

- **It can be inflated.** Anyone signed in who may play a file can ask for its link again and again,
  and each ask counts the whole file. That would only make the figure look worse (a nuisance, not
  a leak); Supabase's own meter is the one that matters for the plan.
- **No clients, no email line.** The daily summary goes only when the coach has clients to report
  on, so with none open the email says nothing about downloads; Usage still shows the figure.
- **"The first download was counted on…"** is the first day a download was counted, not the day
  counting began: a deploy in the middle of a month that nobody played anything from for days shows
  the later day.
- **GB.** The limit is taken as 5 GiB (5 × 1024³ bytes) and figures are shown in the app's usual
  units (1 GB = 1024 MB). If Supabase means 5 × 10⁹ bytes, its limit is about 7% lower than shown, so
  the 80% line comes at about 86% of the real one; the note sends the coach to Supabase's own meter.

With one coach the monthly figure shows nothing about a client (whole MiB, no per-client split, as
`usage_summary`, accepted with one coach; a second coach at AAL2 reads the same project-wide figure,
pinned by 067 so that limiting it to an owner is a deliberate change, and listed under "Before a
second coach account"). Nothing personal is stored, so PRIVACY.md is unchanged. The migration
(`20270129200000_download_estimate.sql`) runs after the messages one and redefines
`app.coach_payload_now` on top of it: the messages version (message alerts, unread figures) with only
`downloads_month` added to a summary, which 067 pins. pgTAP
`067_download_estimate.sql` (42) covers it; the fuzz lists
`download_summary`. Deno tests cover the counter, the hook in both signers and the email line, and
`tests/usage_test.ts` covers a real signed recording being counted by its size. `e2e/usage.spec.ts`
covers the page.

## 2026-12-30: Record a practice in the browser, and the player's last minors

The coach asked to record a practice's audio in the practice editor rather than in another app
(2026-12-30). **Record here** sits beside **Choose a recording**.

**The file.** A practice's recording must play on every client's phone, iPhones included, so it is
AAC in an M4A, made on the coach's computer as the coach records: the microphone's track goes to
Mediabunny's `MediaStreamAudioTrackSource` (already in the app for demo videos, loaded only by the
coach area, in its own chunk outside the precache), mono at 48 kHz, 64 kbps (96 where the browser's
encoder takes nothing lower, as Windows' does), into an M4A held in memory. MediaRecorder was not used:
Chrome records only WebM/Opus with it, which older iPhones don't play, and re-encoding afterwards would
hold the whole recording twice. An hour is about 29 MB at 64 kbps (43 at 96), under the bucket's
50 MiB; a take stops by itself at an hour. A take passing 50 MiB, or the room left across every
bucket (`practice_audio_capped`, 850 MiB), can't be kept, and the panel says so before the upload.

**Which browsers.** AAC encoding is the browser's own (WebCodecs' AudioEncoder). Chrome and Edge on a
Mac or Windows and Safari 26 on a Mac have it; Chrome on Linux and Firefox don't. The panel checks
(`canEncodeAudio`) before it asks for the microphone, and where it can't, says plainly which browsers
can and that a file recorded elsewhere can still be chosen. Checked 2026-12-30 with Playwright's
browsers: WebKit 26.6 encodes AAC at 64 and 96 kbps; Chromium 158 on Linux has an AudioEncoder but no
AAC. Not checked on a real Mac or Windows computer in CI.

**The microphone.** Asked for only when the coach presses **Use the microphone**, after a line on why
and that the sound stays on the computer until the take is kept and the practice saved. Echo
cancelling, noise suppression and automatic gain are off (they colour a voice recorded in a quiet
room). A meter shows the level about 20 times a second (by `transform` only), dimmed and still while
paused. Nothing reaching it is said on a line of its own under the state: after three seconds while
getting ready, ten while recording (a guided practice is mostly silence) and fifteen once a voice has
been heard; never while paused. Blocked, missing or busy microphones each get a plain line and Try
again. The microphone is let go (its light goes out) once a take is stopped, a recorder fails to
start or part-way, the panel closes or the coach leaves; Try again lets go of whatever was open
before it asks again. A microphone unplugged (or taken by the system) mid-take stops the take and
keeps what was recorded, with a line saying so.

**Takes.** Record, Pause / Carry on, Stop; then Listen (the same player as a chosen file), Keep this
take, Record again or Close. One main button holds its place and the focus through every step (Use
the microphone, Record, Pause, Carry on, Keep), and Record waits while a recorder starts, so a double
press starts one. The state ("Recording", "Paused") is announced as it changes; the running time sits
beside it, with a still warm point while recording, and is never read aloud. Close or Record again
with a take under way or waiting asks first, inline ("Stop and throw away this take? It isn’t saved
anywhere." with Go back, focused, and Throw it away); a silent take is nothing to lose and isn't
asked about. Sizes are in MB, as the field shows the kept take. While a take is under way or waiting, Save waits, as it does for a
clip being made smaller. A kept take is the practice's new recording exactly as a chosen M4A is
(`{coach}/{uuid}.m4a`, `audio/mp4`, its length set), uploaded when the practice is saved, so the
bucket's rules, the cap, the purge of files no practice names and the client's player are unchanged.
Nothing new is stored, so PRIVACY.md is unchanged.

**Trim.** Optional, a checkbox after Stop. Levels are measured on the samples as they are encoded
(RMS per 50 ms); sound is 12 dB over the room's hum (its 10th percentile), between −55 and −30 dB,
lasting at least 0.2 s (so a key's click doesn't count); half a second is kept before the first sound
and a second after the last, and less than 0.3 s of quiet at an end isn't cut. The cut copies the AAC
packets between the bounds (Mediabunny's `Conversion` with `copy: { mode: 'forced' }`, so it can
never encode again: a track that can't be copied makes the conversion fail and the whole take
stays). The line after it names only the side trimmed, in whole words ("Trimmed 0.6 seconds from the
start."). A silent take can't be
kept. `src/coach/library/silence.ts` is pure and unit-tested, with a property test.

**Tips.** A short panel under the recorder: a quiet, soft room; the microphone 15–30 cm away and a
little to one side; the meter well into the bar, never at its end; slower than feels natural, with
pauses; a few seconds' test with headphones first.

**The player's minors** (design check of PR #151): the recording's failure line is one line ("The
recording didn’t load." / "La grabación no se ha cargado."; Try again is on the button), so the sheet
doesn't grow as it fails; the track's fill and the time beside it go by the whole second the range
holds, the fill ending under the point's centre (inset by half the point at either end); Listen's
glyph waits in the muted colour while the file arrives; the status line sits closer under the time;
Try again shows the retry glyph; the breathing guide's count line is always there, so Start doesn't
move the buttons; a sheet dragged up past its top shows its own colour beneath it, not a gap (a hard
shadow 64 below it, outside its scroller, in place of Vaul's `::after`); and the drawings lying along
the ground (lying rest, belly breathing, breath wave, cat–cow, child's pose, plank, glute bridge) are
framed in a 96 × 48 band in the sheet, 1.375 times the square's width (still 2:1), without an empty
square round them (their frames tested against the curves traced, not their control points). None of
these is on `/today` or `/styleguide` as the visual baselines draw them. The guide film's "Tap the
three" cue is the film's, not the app's, and is left to the films.

## 2026-12-30 · The client guide film at /guide, served from the app's own Pages site

The coach approved that every new client can watch the client guide film (how the app works) from
the invite email and from inside the app.

- **Where it lives.** `public/films/client-guide-en.mp4` (with its poster `.jpg` and captions
  `.vtt`), deployed with the app to Cloudflare Pages. Static files there cost nothing and carry no
  bandwidth charge; the free plan's limits are 25 MiB a file and 20,000 files (checked on
  2026-12-30 at developers.cloudflare.com/pages/platform/limits). No Supabase Storage (its free plan
  meters egress), no third-party video host (no tracking, no new origin in the CSP: `media-src 'self'`
  already allows it).
- **Size.** The render is 1080 × 1920, 25 MB: right at the per-file limit. Re-encoded to 720 × 1280,
  H.264 High (CRF 24, `-preset slow`), AAC 112 kbps, `+faststart` so it starts playing before it has
  all arrived: 9.0 MB for 2 min 50 s. The subtitles are burned in and stay sharp at that size. The
  poster is a frame from inside the film (132.2 s: Week's seven rings, points lit, no subtitle), 51
  KB: the title card repeated the page's logo and wordmark, and its headline outsized the page's own
  heading. Like every image it is dimmed 8% in dark (`--image-dim`, a static filter on the video).
- **The page.** `/guide` is a lazy route of the SPA (`src/client/AppGuide.tsx`), so it has the app's
  tokens, fonts and both languages, and costs the first load only its route entry (initial JS 166.0
  KB). It needs no sign-in. With the words, before the film, a Spanish reader is told the film and its
  subtitles are in English, and everyone that it is narrated by an AI voice (the film's closing card
  says "Voice: AI"). The page is one screen: the film takes the height the words and the way on leave
  (its stage is a size container, so it adds nothing to the page's height), down to 160 px on the
  shortest phones, so its controls are never below the screen. The way on is "Open the app" for a
  visitor from the email and "Back" for one from inside the app. A film that can't load (WebKit can
  fail it before React listens, so the element's own `error` is read on mount too) is replaced by a
  short panel on night with the reason (offline, or not loaded) and Try again, which loads it again.
  The `.vtt` is a captions track, off by default, as the film already shows its words; its timings
  follow the voice (checked against a local transcription, every cue within half a second).
- **The player's bar** is the browser's own: its dark gradient can't be styled. The video's
  background is night, so the letterbox and the panel share one colour.
- **Never precached.** The service worker's precache lists none of `films/**` (vite.config.ts
  `globIgnores`, besides its patterns naming no .mp4, .jpg or .vtt), its cache-first image route
  leaves `/films/` out (so the poster keeps to the day below, not that cache's 60 days), and its
  navigation fallback leaves `/films/` to the network, so the file opened in a tab of its own is the
  file, not the app.
- **Caching.** `/films/*` is `public, max-age=86400` (`scripts/headers.ts`): the names are fixed, so a
  re-rendered film reaches every browser within a day, and Pages clears its own edge cache on each
  deploy.
- **The invite email** (`supabase/functions/_shared/invite_email.ts`) adds one line after the sign-in
  step, in both languages, linking to `<APP_URL>/guide` (`?lang=es` in Spanish, so the page opens in
  Spanish on a device that hasn't chosen yet), built from the same `APP_URL` as the join link
  (`guideUrl`). The Spanish line says the video and its subtitles are in English.
- **In the app:** Me has a Help section, one line and a "Watch how the app works" button. Not on onboarding's last
  step: that step is the install guide or the reminders question, each with its own buttons, and a
  link away from it would leave onboarding unfinished.
- **Updating the film** after a re-render: `scripts/video/README.md` ("The film on /guide").

## 2026-12-30 · Progress, a fifth tab, and a monthly summary

The coach approved a Progress tab and a monthly summary for clients.

- **Order: Today · Week · Progress · Sessions · Me.** The client's own time zooms out from the
  left: the day, its week, then the months behind it. Sessions (time with the coach) and Me (the
  account) stay on the right, Me last as on iOS. Progress sits in the middle, the thumb's easiest
  reach, and the light slides one step from Week to it. Five tabs fit a 320 px phone in Spanish
  ("Progreso", "Sesiones") with no word cut: each tab is a fifth of the bar, the light never wider
  than its tab. Under about 340 px the floating bar comes nearer the screen's edges (`--space-2`)
  and loses its inner padding, so neighbouring labels stay at least 8 px apart and never read as
  one phrase (e2e at 320 px, Spanish and English: every label inside its tab, none overlapping, 8 px
  between neighbours).
- **Nothing shown twice.** Level, points and best streak move from Me to Progress (Me's section
  goes, and its strings with it). Today keeps its points line (what a tick just earned) and Week its
  streak line (the run this week), each where it is felt in the moment; Progress has the whole
  picture. The best streak is shown only when it is longer than the streak standing now
  (`bestToShow`). While the month just ended leads the tab (1st to 7th), its card carries the level
  reached and the longest streak, so the level-and-points card steps aside for that week. Today's
  milestone card names the mark reached ("8 weeks reached"), not the streak standing now, which can
  be longer.
- **Content, calm by rule:** the month just ended, from the 1st to the 7th, with a warm line ("November,
  done. Well practised."); twelve weeks as twelve small orbits (each week a ring, each day a point; see
  design-direction, "The orbit"), starting at the week coaching began when that is nearer ("Your
  weeks so far", "since you began"), so a new client never sees empty weeks; level, points and streak; feelings week by week as a quiet line, the feeling given most often
  and whether the last four weeks were lighter, much the same or heavier than the eight before (a
  change of 0.3 or more in the average, said gently); past weekly reflections, newest first (this
  week's stays on Week); past months. No red, no "missed", no percentages; a quiet month says "A
  quiet month. Rest is part of practice too." and shows only the level reached.
- **Monthly summary:** days practised, practices done (done or partly done, never more than were
  due), rest days, the feeling given most often and the trend against the month before, the level
  reached by the month's end, and the longest the streak stood during the month (as the client saw it
  each day, counting only a run that holds a day the client showed up in that month: a run carried
  in counts once they show up, and a quiet month has no streak). Every day's streak comes from one
  pass over the history (`streakByDay`, `src/shared/points.ts`, which matches `streakOf` day by day
  in a property test), and the months are worked out once per month change, not on each render: a
  two-year history's twelve months take about 20 ms on a desktop (the first cut replayed the history
  for every day, about a second). It leads the tab from the 1st to the 7th,
  then joins the list of past months (twelve at most; three shown, then "Show earlier months").
  Pure rules in `src/shared/progressView.ts` (100% line coverage, property tests).
- **No card on Today** for the new month: it would add to Today in the first days of every month,
  and Progress is one tap away. Revisit if clients miss it.
- **No new table or function.** Progress reads only what the client already reads under RLS: the
  points' history (`progress_days`, already loaded for points), their own `feedback` rows (mood, with
  their tick's `scheduled_for`, from 13 months back, page by page past PostgREST's 1,000 rows) and
  their `reflections`. Both queries are saved for offline use like every client query; the level,
  weeks and months show from the points' history alone, and feelings and reflections fill in (or
  say calmly, in their own section, that they didn't load, with Try again). The feelings' first day
  comes from the points' time zone (no second profile read), and their read stays fresh for 30
  minutes: the sync reads every client query again once a write lands.
- **Today scores the same on every screen.** A screen reached from Today scores today from the
  device's list (ticks waiting included); one opened straight away, before Today has loaded, from
  the server's row. They agree on a real back end (both read the same rows) except while a tick
  waits to send, when the device is rightly ahead, and in one case fixed here: a rest day on a day
  with nothing listed. A rest day rides on the day's items, so with none the device can't see it;
  `todayRow` now keeps the server's rest day when nothing is listed.
- **Bundle:** the screen and its strings are a lazy chunk (`Progress-*.js`; strings in
  `src/client/progress/locales`, added by `src/client/progress/i18n.ts` like the calendar's), fetched
  while idle with the other tabs. The initial client JS stays at 166.0 KB of 170.
- **Visual baselines:** none exist on `main` yet (no `e2e/visual.spec.ts`, no `e2e/__baselines__/`, no
  baselines workflow), so the tab bar's change needs no declared redesign; when the first baselines
  land they will show five tabs.

## 2026-12-30: Messages between the coach and each client

The coach agreed to written messages, so the loop closes in the app: a reply to a voice note or a
reflection, a word of encouragement, a question back.

- **One thread per coaching link,** `public.messages` (`supabase/migrations/20270129100000_messages.sql`).
  The client and their coach (AAL2) write while the link is open (invited, active or paused); once it
  ends the thread is read-only, the client reading all of it, the coach what was written before it
  ended. A withdrawn invite's thread is nobody's to read, but the client's own messages in it are in
  their Download my data (the right of access: they wrote them; `app.my_withdrawn_messages`). An
  invite sent again after a withdrawal is the same link, so its thread opens again for both. Gone with
  the link (a deleted invite, retention) or either account. Plain text, 1 to 2,000 characters
  (counted in code points after trimming; the box counts down from 1,800 left), never edited or
  deleted by anyone. "Read" changes only through `mark_messages_read(other, up_to)`: the reader marks
  the other side's messages up to what their screen showed, so a message that arrives meanwhile stays
  unread.
- **No message lands after the end.** The guard holds the open link before it stamps the time, on
  the clock (`clock_timestamp()`, not the transaction's start), and an ending moves `ended_at` just
  past the thread's latest message (a microsecond; `coach_clients_ended_messages`), because the end is
  stamped with the ending transaction's start, which can come before a message that held the link
  while the ending waited. So the coach reads every message written while coaching was open. Read
  times are on the clock too, so a message is never read before it was written.
- **Correspondence, not health data.** Withdrawn health-data consent doesn't hide messages, as it
  doesn't hide sessions or programmes; `docs/PRIVACY.md` lists them (contract; health details a
  client volunteers are a bracket for the coach to confirm with advice, as for notes). A coach's
  message may name the voice note or reflection it answers, but only one that coach can read through
  RLS when writing (consent, an ended link's window), so a reply never reveals what consent hides.
- **Unread, with no new request on the client's start.** The client's links read (the coaching query
  every screen already makes) embeds the count of the coach's unread messages
  (`unread:messages(count)` filtered by sender and `read_at`, checked against the local stack), so
  the Sessions tab's dot costs nothing on Today; the dot shows only while something is unread, so
  `/today`'s baseline is unchanged; the dot carries a ring in the bar's glass and hides while Sessions
  is the current tab (its screen says it). The coach's roster and summary gain `unread_messages` and a
  "Message waiting" / "2 messages waiting" flag, after voice notes; the roster's Waiting column keeps
  its meaning (voice and video notes to hear) and is now called "Notes waiting". Unread counts only while coaching is open (the view, the
  flag, the dot): an ended thread is read-only, so a message left unread there could never be cleared.
- **Client screen** at `/sessions/messages`, reached from the top of Sessions, lazy-loaded with its
  own strings (`src/client/messages/`, `addStrings`, as the calendar's): the client's first download
  stays 166.2 KB of 170. A message is written into the offline queue (kind `message`, its id the
  `client_generated_id`, unique per thread, so a replay or a lost answer lands once) and shows at once
  as "Sending…" while online, and "Saved on this device. It'll send when you're online." only offline
  or once a try didn't go through, with a polite status for a screen reader ("Sent", or "Saved on this
  device" offline). Opening the screen, and each new message, scrolls the box itself into view, so
  the page's scroll padding keeps Send clear of the floating tab bar, and it holds there whatever
  moves the page under it (fonts, a row landing or changing, an entrance ending, WebKit pulling the
  scroll back) until the client moves the page themselves: a wheel, a finger moving, a scrolling key
  outside the box, the page's scrollbar, focus leaving the box, selecting text on the page, or any
  scroll the page didn't cause. A scroll counts as the page's when the page's height or the box's
  drawn place changed since the box was last put there, while an animation runs or within 300 ms of
  one ending or a resize, or when it moves less than 24 px (WebKit pulls the scroll back by an
  entrance's 14 px rise, sometimes 400 ms after it ends); anything else, such as a screen reader's
  swipe, browse mode or find in page, is the client's and lets go. Tapping Send or the box never lets
  go (amended 2026-12-30: a one-second hold that any press ended lost the race after a send on a
  loaded WebKit runner, Send left under the bar; and a hold that put the box back on every scroll
  would have kept a screen-reader user at the end). A refusal (coaching closed meanwhile) says why ("Coaching isn't
  open, so this wasn't sent.") and puts the words back in the box, every refused message after
  whatever is there, a blank line apart. Refused messages wait past the two minutes other refusals
  wait, for the page load, until the screen can put them back; their words are taken only where there
  is a box, so the screen never says "back in the box" when they aren't (the simpler of the two
  options; showing them on the farewell was the other). The thread is a live log (`role="log"`, each
  message keyed by its write id, so one that lands isn't read out again). A coach's reply names what it
  answers: "About your video note from Tue 15 Dec" (the note's kind and day, embedded with the row,
  only where the client can read the note). The screen asks again every
  20 s while open and shows the latest 300 messages. The copy never names the coach.
- **Only the open coaching's thread in the app.** Once coaching has ended, the farewell takes the
  tabs' place (DECISIONS 2026-12-24), so an ended thread is read in Download my data, not on screen.
- **Coach section** on `/coach/clients/<client>`, with its own address `…/messages`: the thread (the
  client's messages marked read once they are on screen), a reply box, and **Reply** on a voice note
  or a reflection in What they shared. Marking read changes the cached thread in place and lets the
  roster's pulse refetch the rest, so nothing else on the page reloads under the coach. The thread is
  a live log too, and a sent reply says "Sent" politely. Times are in the client's zone, said as What
  they shared says it; a reply being written names its note ("Replying to their video note, Tue 15
  Dec 20:10") above the box's label. The client sees when the coach has read theirs ("Seen"); the
  coach isn't shown whether the client read the coach's, so nothing presses the client to answer.
- **Notifications, at no cost.** No new cron job or service: message pushes ride on the
  session-reminders run every 15 minutes (`claim_message_pushes`, service role only, logged in
  `notification_log` before sending, so one push per message at most): the client only with Gentle
  reminders on, the coach on any device they saved; unread messages of the last day, in open threads;
  never the words. The client's says "Message from your coach" (never the coach by name, DECISIONS
  2026-12-25); the coach's names the client by first name; both say how many. The coach's email alert "a client sent a message" goes
  through coach-notify inside the existing caps (one an hour, eight a day), on its own switch on
  `/coach/notifications` (off until turned on), set through its own RPC
  (`set_coach_message_alerts`) so the existing settings RPC keeps its signature. An alert waiting when
  the messages have been read is dropped; the email never carries the words either.

## 2026-12-30 · The guide films' picture on the narration's clock

The coach noticed the films' picture running behind their sound: the burned-in subtitles and what
happens on screen trailed the voice by about 0.8 s at 0:08, 2.7 s at 1:15 and 3 to 4 s by 2:30 in
the client film (measured against a local transcription; the `.vtt` captions were right, as they
follow the voice).

- **Why.** The renderer (`scripts/video/render.ts`) films the stage with Chromium's screencast, which
  sends a frame only when something changes, stamped with the moment it was drawn. The stamps don't
  always arrive in order: 72 times in the first 76 s of the client film a frame came 50 to 80 ms
  older than the one before it. The frames were laid end to end in arrival order, each held until the
  next one's stamp (at least 1 ms), so each late frame added the time it stepped back, and the
  picture fell further behind with every one: the first 76 s of picture lasted 81 s. The narration
  is placed on the system clock, so nothing pulled the two back together.
- **The fix.** `scripts/video/timeline.ts` places every frame at its own stamp, in stamp order, to
  the microsecond (the concat demuxer's unit, so rounding adds nothing up): the picture at any moment
  is the last frame drawn by then, and the film is exactly as long as the recording.
- **Each scene starts when the page gets to it.** On a busy machine the page can take a second or
  more to get to a scene; its subtitles then started late against a narration placed from when the
  renderer asked. Now the renderer starts the scene's subtitles first and takes the moment the page
  answers as the scene's start, for the narration and the director's cues too (the page's own clock
  is the demo's fixed date, so the renderer reads the time as the call returns).
- **Subtitles drawn by the compositor.** The burned-in subtitles were switched cue by cue and word
  by word from a timer, and the page's timers wait while its main thread is busy: Week's entrance
  held the cue and its lit word about half a second behind the voice, even in a quiet render. Now
  every cue and word of a line is made at once and shown by animations of opacity and transform from
  one start time (Web Animations on `document.timeline`, which the demo's installed clock doesn't
  touch), so the compositor draws each on time while the page is busy. Each word's lit and said
  colours are copies laid over it, faded in turn.
- **Words timed from when they're said.** The recogniser that times the AI voice's clips hangs the
  pause after a comma or a full stop on the next word ("Past" over 1.06 s after a full stop, "and"
  over 0.66 s after a comma), so the subtitles lit those words up to a second early (3 times in the
  coach film by a second, 20 times in both films by 0.2 to 0.4 s). A line's first word, or one after
  punctuation, lasting more than 0.2 s beyond what its letters take to say (0.15 s and 0.07 s a
  letter) now starts that long before its end (`whenSaid` in `scripts/video/narration.ts`); a long
  word in mid-phrase ("M4A") is said slowly and keeps its time.
- **The check.** Each render measures every frame's place in the encoded list against its stamp,
  and the encoded picture's length against the recording's, and stops with the worst scenes named
  if any is off by more than 0.3 s (`MAX_DRIFT`; `scripts/video/timeline.test.ts` shows the old
  arrival-order list failing it). It logs the worst offset of each render.
- **Re-rendered and checked.** Both films were filmed again on a quiet machine: the client film is
  now 2 min 42 s (it was 2 min 50 s; scenes that ran past their lines left silences), the coach film
  5 min 33 s. The renderer's own check put every frame within 0.05 s of its stamp. Against a local
  transcription (faster-whisper), every scene's first subtitle arrives within 0.1 s of its words in
  the picture (the subtitle pill's first frame against the captions' cue), and the captions' cues sit
  where the voice says them (client: worst 0.30 s, median 0.01 s; coach: median 0.00 s, worst
  0.55 s, at the few pauses where the two recognisers disagree). `public/films/client-guide-en.*`
  replaced (8.96 MB; the poster is now 123.1 s, Week's rings just before its line).

## 2026-12-31 · The guide films show this release's features

The guide films were last filmed before Progress, Messages, weekly questions, Record here and the
download estimate. They now show each of them, briefly, in the same plain voice.

- **Client film** (2 min 56 s; the page and email still say "under three minutes"). Five tabs.
  Week's reflection now includes the coach's weekly questions (a point of five). A new Progress
  scene leads with the month just ended. A new Messages scene shows the dot on Sessions and the
  coach's reply to a voice note. To fit them, waits elsewhere were trimmed and each tab opens at its
  top. The demo clock moved to Friday 4 December 2026, so the reflection is open and Progress shows
  November; sessions and feelings are now dated from that day.
- **Coach film** (6 min 03 s). New scenes: Reply on a voice note, which opens the Messages thread,
  and Weekly questions, with Energy added from a suggestion and the answers lit week by week.
  23-recording now makes a take with Record here; Notifications switches on the message alert; and
  Usage lights "Downloads this month" (#193).
- **Record here on Linux.** Chromium on Linux has no AAC encoder, so the app's own check refuses
  to record. The film's page gets a stand-in `AudioEncoder` for AAC only. It hands back real AAC
  frames that ffmpeg made from the demo recording (`scripts/video/demo/aac-stand-in.ts`), and every
  other codec goes to the real encoder. The app's code is unchanged. Chromium's default fake
  microphone only beeps, and the app judged that silent, so the render feeds it a soft, phrased tone
  (`microphoneClip` in `render.ts`).
- **Only the changed lines were voiced.** The voice workflow takes a `lines` input and reads only
  those lines, in the script's order and style. `video:narrate` takes the same ids, writes only
  those clips and merges their timings. That made three requests on the free tier: client (3
  lines), coach (5 lines) and coach (1 line, the Usage line after #193 landed). No line names a real
  client.
- **Checked.** Both films were rendered on a quiet machine. The renderer's worst frame offset was
  0.062 s for the client film and 0.040 s for the coach film. Against a local transcription, each
  scene's first subtitle appears within 0.09 s of its cue wherever the detector finds it (in the
  client film's sheets and dim, two scenes were checked by eye). The captions sit where the voice
  says them: client worst 0.27 s, coach worst 0.49 s, both medians 0.00 s.
  `public/films/client-guide-en.*` was replaced (9.5 MB at CRF 25, one step up to stay under
  10 MB). The poster is 119.9 s, Week's rings.
