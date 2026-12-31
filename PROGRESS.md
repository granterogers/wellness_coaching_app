# Progress

Living checklist. Update after every task. Plan: `docs/PLAN.md`.

## Open items waiting on the coach

- [x] Coach email: received 2026-12-14 (`docs/DECISIONS.md`, "Coach account").
- [ ] Calendly link for the secret "Coaching session" event type, promised before Phase 6. Only that
      event type syncs; Discovery calls are ignored. Calendly Standard approved (`docs/DECISIONS.md`).
- [ ] Credentials, asked for step by step when needed (see `docs/SETUP.md`).
- [ ] Switching programmes: the old programme's last day is the day it's replaced, so its practices
      not done yet that day can no longer be ticked. Should they count as not done, or not count
      at all? (Today: as when any programme ends. `docs/DECISIONS.md`, "The programme editor's
      writes".)

## Phase 1: Foundations, pipeline and spikes

- [x] 1.1 Plan docs
- [x] 1.2 SPA scaffold (PR #1, green in CI before review)
- [x] 1.3 Static checks
- [x] 1.4 CLAUDE.md, docs, agents, hooks
- [x] 1.5 Supabase skeleton + pgTAP guards (PR #3, merged; the trusted gate passed for real on it)
- [x] 1.6 CI lanes + test-integrity + ci-gate (PR #1; guardrail re-review fixes in PR #2, merged with
      the owner-approved one-off override recorded in `docs/TEST_CHANGES.md`)
- [ ] 1.7 Pages preview deploys (needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`)
- [~] 1.8 Web-push spike: Deno half green locally; Edge Runtime half runs in CI (`db + functions`)
- [~] 1.9 configure-auth / gen-vapid (PR #4, review fixes in); make-coach.sql moves to Phase 3
- [x] 1.10 release-please, Dependabot, gitleaks, keep-alive (PR #8, merged). Releases stay off until
      the coach sets `RELEASE_ENABLED` (`docs/SETUP.md` step 8).
- [x] CI artifacts moved to the Actions cache after the account's artifact quota ran out (PR #10)
- [~] Baseline rules, redesign exception (coach's option A) and hook coverage for worktrees: PR #6,
  waiting on the coach's `integrity-change` label. The `baselines` workflow follows in its own PR
  once #6 is on `main`; the first visual-baseline PR needs it.

Exit: fast + full lanes green on an empty app; spike results in DECISIONS.md.

## Phase 2: Design system

- [x] Tokens from the website + app tokens; every text/UI pair contrast-tested (branch `claude/p2-design-tokens`)
- [x] Self-hosted fonts with metric-matched fallbacks; logo icons; `docs/design-direction.md`
- [x] Orbit (per-practice arcs, property-tested geometry), practice + mood glyphs (PR #9, merged)
- [x] `/styleguide` state matrix, light/dark side by side, EN/ES
- [x] design-critic loop: blocker (orbit dash maths) and majors fixed; nothing above minor
- [x] Tints approved by the coach in chat on 2026-12-14: heather tint-7, deeper light honey, dark sage
- [ ] Visual baselines (need a CI-generated first set; `e2e/__baselines__/` is protected)
- [x] Lighthouse CI in the full lane against `vite preview` (thresholds from `quality/thresholds.json`; local: /today 100/100/100, /styleguide 96/100/100) (PR #11)
- [x] axe on `/styleguide` in EN and ES and `/today` in light and dark; fixed `<html lang>` not following the first language
- [ ] Styleguide preview deploy (needs Cloudflare, task 1.7)
- [x] Depth & glow (the coach's request, 2026-12-23; branch `claude/depth-and-glow`, DECISIONS
      2026-12-23): ambient light, `--shadow-1..4`, glass tab bar / sheets / snackbar / coach bar,
      staggered entrances, orbit drawing in and blooming, Week rings in turn, sign-in hero orbit.
      CSS only, no new dependency; glass and glows contrast-tested in both themes. An animated
      `filter: blur` on entrances crashed WebKit's web process, so entrances only rise.
      Review fixes: Me fits 360 px (new e2e at 360 px for every client screen), idle Today does no
      style or layout work per frame (no SVG loops), blooms only on a fresh tick, done glow kept to
      the point, tab light centred, solid glass for reduced transparency and forced colours.
      CI fix (iPhone 15 job over 15 minutes, a mood tap timing out): no loops anywhere (every
      animation ends), entrances 340 ms, solid sheets, snackbar without overshoot; tappables never
      move on entrance, nothing animates a shadow, scroll padding above the tab bar, only what is
      touched casts a shadow (flat sections and panels), the ambient light in the page background.
- [x] Grant's logo and a tactile feel (the coach's request, 2026-12-23; branch
      `claude/logo-and-touch`, DECISIONS 2026-12-23): the real logo (meditating figure in the atom's
      orbits) replaces the old snake-and-orbit mark everywhere: the sign-in/onboarding hero's large
      centrepiece, beside Today's greeting, the coach bar, the favicon and every icon (new maskable
      icon). Served once from `public/brand/logo.svg` as a CSS mask in `--color-logo` (one line to
      switch to ink), precached. Touch: every press sinks at the finger's first contact and springs
      back (`src/ui/press.ts`), haptics on tick / tab / choice / sheet dismissed / long press (Android
      vibration, iOS 18 switch tick), tabs slide in from their side (React `<ViewTransition>`, one per
      tab change), the next practice edged in the accent. New tests: `e2e/touch.spec.ts`,
      `e2e/brand.spec.ts`, `src/ui/press.test.ts`, `src/adapters/haptics.test.ts`. Walkthrough videos
      and stills for the coach in `artifacts/walkthrough/` and `artifacts/logo-touch/` (not in git).
      After the design and code reviews: the sign-in form fits a 375 × 667 and 320 × 568 phone
      without a scroll (smaller hero on short screens, one orbit ring), iOS-style tab changes (old
      screen fades, new one comes in after; each tab's data fetched from the press, so no skeleton slides in),
      a 70 ms rest before a finger's press shows, PNG favicon tiles, the logo preloaded and fetched
      once, a hollow not-yet-done point in dark, Today's logo at 40.

## Phase 3: auth and onboarding

- [x] Schema: profiles, coach links (explicit `withdrawn` status, dates constrained by status,
      row-locked status changes), settings, consents (`client_generated_id`), versioned screenings (append-only, stale edits refused, `current_screenings`, coach-only `coach_health_reviews`); lifecycle trigger for every role, one open link per client; RLS,
      column grants and RPCs; 257 pgTAP tests incl. lifecycle, screening versions, time zones and negatives (PR #12)
- [x] `/join`: iOS install-first path (iOS 26 wording), email, 6-digit code, resend timer with a
      visible "New code sent.", neutral wording, offline message; client screens need a local
      session and `/join` sends a signed-in client on; activation retried on every app start;
      sign-out adapter clears local data and reloads; routed-Supabase e2e (PR #13)
- [x] `invite-client` Edge Function: Postgres decides (`invite_client`, coach at AAL2), idempotent
      re-invite, bilingual Resend email with an idempotency key; plus the auditor's hardening (no
      TRUNCATE for the service role, ended links dated today, screenings' FK-only update) (PR #14)
- [x] Withdrawn invitees and ended clients can no longer grant health-data consent or record a
      screening (rls-auditor L2 on PR #14): both need an invited, active or paused link;
      withdrawing consent stays always allowed (PR #17)
- [ ] Check the hosted key model (legacy vs `sb_secret_`) when staging is created (DECISIONS)
- [x] Coach TOTP / AAL2 gate: email code at `/join?next=coach`, then authenticator set-up (QR + key)
      or code; clients never offered enrolment; revoked sessions cleared; sign-out; checked live
      against local Supabase (PR #16)
- [ ] make-coach for the coach's account on staging and prod (with step 2 of SETUP, needs the
      projects)
- [x] A coach who opens `/today` goes to `/coach` once the device has read the role (activation or
      the coach gate; the gate clears it for anyone else, so no Today ↔ coach loop)
- [x] Design-critic minors on PR #16: code-box digits in Plex Mono (data); secondary text (labels,
      errors) on a 20 px line, back on the 4 px grid
- [ ] configure-auth live run (needs credentials)
- [x] Coach invite form (name, email, language, time zone) on the coach home, calling
      `invite-client` with the coach's own session; refusals, a failed email, offline and a lapsed
      session each explained; e2e: coach invites → client opens the `/join` link → code → Today
      (WebKit runs in CI only)
- [ ] Extend the invite e2e through onboarding once Phase 4's onboarding screens exist
- [ ] Staging `invite-client`: add the PR preview origins to `ALLOWED_ORIGINS`, or a refused CORS
      check reads as "We couldn't connect" on every preview (reviewer note on the invite form)
- [x] rls-auditor follow-up from the invite form PR: a withdrawn invite reads the profile only
      while no other coach has the person; pgTAP pins `invite_client` refusals to `{result}`; the
      account-existence signal in refusals is accepted with one coach (DECISIONS)
- [x] Invite form minors (design critic): the time-zone select draws its chevron from the glyph set
      and lines up with the inputs; the shared Button keeps its width while it shows the spinner
- [ ] Give the invite form's "coaching has ended" refusal a next step once ending/re-opening exists
- [x] `/join` follow-ups from the PR #13 review: the offline message on the email step no longer
      marks the field invalid (it is the field's description); activation stops retrying for a coach;
      the retry e2e waits for the link request instead of a fixed 200 ms (PR #15)
- [x] Code step: offline (resend and verify) is a notice in the field's message slot, never an
      `aria-invalid` code error; the code stays as typed (PR #19)

## Phase 4: Client core

- [x] Practices, programmes, versioned programme items and completions: RLS, lifecycle guards,
      `record_completion` (idempotent upsert), 53 pgTAP tests
- [x] Rest days (weekly allowance, concurrency-safe), feedback, voice notes (+ private bucket and
      `mark_voice_note_heard`), reflections: RLS, guards, 65 pgTAP tests, rest-day concurrency test
- [x] `todays_items`, `consistency`, `export_my_data` (invoker, under the caller's RLS) and the same
      cadence rules in `src/shared/cadence.ts` (property tests); one worked example pinned both sides
- [x] Concurrency test for `record_completion` (parallel replays and two devices,
      `supabase/functions/tests/record_completion_test.ts`)
- [x] Client shell: bottom tabs Today · Week · Sessions · Me (placeholders for Week/Sessions),
      query cache persisted to IndexedDB (client keys only, keyed by user), offline write queue
      (`src/shared/queue.ts` folding rules + model-based property test; `src/adapters/queue.ts`
      storage, Web Locks, replay on open/online/visible; `src/adapters/sync.ts` sends each write)
- [x] Offline queue: a supabase-js token refresh on a hanging connection can hold the replay
      until the browser's own timeout (the 15 s limit covers PostgREST requests only); writes are
      still saved meanwhile. Bound the refresh too, or skip the replay round while refreshing
      (2026-12-22: the client's fetch cuts off the token refresh and user read after 15 s, which auth-js reports as a
      network failure that keeps the session, so a refresh gives up within its 30 s tick; and each
      send's 15 s now covers the whole send, session read included, so a round ends on time and the
      next one sends; `src/adapters/replay-bounds.test.ts` runs the real client against a hanging
      token endpoint)
- [x] Today: greeting, `DAY n · N`, orbit, practice cards from `todays_items`; tap ticks (haptic,
      then "How do you feel?" sheet: one tap saves, a note goes with a picked mood, closes after
      5 s idle); partly done by long-press or the practice's details (instructions, media); rest
      day; 5 s undo once no sheet covers it (held while pointed at or focused); "not done yet" is
      stored held in the queue (`holdUntil`) for the undo window, since deleting a completion
      deletes its feeling and note; Undo or a second tap takes it back unsent; accepted writes are
      patched into the cached list (in-flight reads cancelled) before they leave the queue; after
      midnight the screen reloads the new day once no sheet or offer is open, and refuses new ticks
      to the old one (feedback and undo still go through); all writes
      through the offline queue. Mood labels now match the brief. e2e `today.spec.ts` (stateful
      routed back end)
- [x] Today: a rest day refused by the weekly allowance (or a tick refused after logging closed)
      is dropped by the queue and the screen silently returns to the server's view; say why. The
      queue tells listeners what it drops (`onDropped`), `refusalOf` reads why (rest allowance;
      logging closed, RLS's 42501, e.g. consent withdrawn; practice no longer in the programme,
      the guards' 23514, which also covers coaching having ended; other), and Today says so in the
      snackbar in place of that write's undo offer (an offer about something else, such as a held
      "not done yet", is never cut short: the reason waits for it to end; a refused tick takes its
      feeling sheet with it; a reason left waiting over two minutes is dropped). While logging is
      closed (consent withdrawn, or a refusal said so) Today offers nothing new: cards stay
      focusable but `aria-disabled`, described by a quiet line that replaces the rest-day button
      (pointing to Me when it's the consent), and the details sheet shows that line in place of
      its ways to log; `src/client/refused.ts`, e2e `refused-writes.spec.ts`
- [ ] Refused writes are explained only in the tab whose replay sent them
- [ ] Today: offline, "not done yet" on a tick that never reached the server removes the unsent
      tick and its unsent feeling; Undo puts the tick back but not the feeling
- [ ] Today: another open tab flashes the old state briefly when this tab's write is sent
- [ ] Today e2e: under heavy local load (8 workers, repeated runs) a few undo and "partly done" steps
      time out, on main as on branches (their 5 s undo window runs in real time); give them the
      voice spec's still clock
- [x] Today: microphone button in the feeling sheet (with the voice-note recorder)
- [x] Week: the reflection form shows for clients whose logging is closed (ended link, consent
      withdrawn); the server refuses and the queue drops it, so the status stays blank. Hide it
      with the same signal Today needs for refused writes. Hidden while the health-data consent
      is withdrawn (Me's consents; a quiet line points to Me) or once a write was refused as
      logging closed on this page load (no client-side signal for an ended link; giving the
      consent again reopens it); a refused reflection says why in a snackbar, what was written
      stays to read and copy (as does this week's saved one), and focus moves to the heading
- [ ] Week: across devices the last reflection sent wins, not the last written (a device coming
      back online late can replace a newer one)
- [x] `week_items(client, from, to)` (invoker, ≤ 31 days): each day's due items with ticks and the
      rest-day flag, ended programmes included for the days they ran (while an early-ended
      programme's last day is still today, only what was ticked); pgTAP pins it to `todays_items` day by day (`021_week.sql`)
- [x] Week: seven rings and a day-by-day grid (done, partly, not ticked, still to come, rest; never
      red), consistency over the last seven days and the month so far, "welcome back" after 3+
      missed practice days, and the weekly reflection from Friday (offline queue, one per week)
- [x] Me: language, theme, time zone, daily reminder time, reminders on/off, privacy consents
      (view, withdraw with a confirmation, give again), sign-out. The language and theme apply
      on every screen and are kept on the device for the first paint; dates are British English
- [ ] Me: a reminder time that didn't save is put back, so it has to be typed again (as every
      other setting is put back); keep what was typed if clients find that annoying
- [x] Me: a chosen dark theme on a light device showed one light frame before the app script ran:
      fixed by the saved-theme script, now inline and allowed by its hash (DECISIONS 2026-12-28)
- [x] Me: download my data: one ZIP built in the browser (fflate, loaded only when asked) with
      `export_my_data()` as JSON and each voice note's audio, fetched with the client's own session
- [ ] Me: try Download my data on an iPhone from the Home Screen app (add it to the 10-minute
      check). If the save sheet doesn't appear, fall back to the share sheet with the ZIP as a file
      (`navigator.share`), which needs a second tap
- [x] Me: delete my account, confirmed twice. `delete-account` asks Postgres who the caller is
      (`my_account`), refuses the coach, removes the `{client_id}/` files with the client's own
      token, then deletes the auth user with the service key (every row goes by cascade); tested
      end to end against the local stack (export ⇒ delete ⇒ files gone, no sign-in)
- [ ] Coach, at production setup: turn off Auth's database audit log in the dashboard (it keeps a
      deleted client's email and IP: DECISIONS; the Management API has no setting for it, checked
      2026-12-22, SETUP step 2), and check a deleted test client leaves nothing in `auth.*`
- [ ] Me: language flags (the brief asks for UK and Spanish flags; text labels for now, as the
      design bans emoji: hand-drawn SVG flags need the coach's go-ahead)
- [x] Onboarding (`/welcome`): welcome with the coach's photo slot, name / language / reminder
      time, health-data consent (not pre-ticked; voice notes separate and optional), the screening
      with the "coaching, not medical treatment" note, then the install guide in a browser or the
      reminders question in the installed app; lands on Today. Shown when no health-data answer
      exists, or after consent with no screening; remembered on the device once complete;
      "Not now" on a refused save opens the app for the session
- [ ] Onboarding: the coach's own photograph for the welcome screen (the mark stands in)
- [ ] Onboarding: a client who agrees, closes the app and resumes at the screening loses an
      unsaved voice-notes choice only if they never pressed Continue (each choice saves on
      Continue); `/welcome` relies on `RequireSession` sending the coach to `/coach` once the
      device knows the role, and a withdrawn client signing in again would reach it: check both
      when re-invites land
- [x] Phase 6: subscribe to push once permission is granted (onboarding asks and subscribes), and
      "Reminders on this device" in Me for clients who onboarded in a browser (Phase 6.4a)
- [x] Voice recorder: the first tap explains who hears it, then the browser asks; a breathing ring,
      timer, Cancel and Send, a two-minute cap that sends what there is; AAC/MP4 first, else
      Opus/WebM; kept on the device and sent in the background (row, then file) on open, online and
      visible, every 30 s while some wait
- [x] Voice recorder review fixes: offline isn't a fault, a refused file renews its row once, the
      recording survives interruptions and size/empty checks, the sheet holds while recording,
      per-note audio keys
- [ ] Voice notes on a real iPhone: confirm a call mutes (not ends) the track, and the bitrate
      Safari records at (DECISIONS)
- [x] Voice notes: back off retries during a long server outage (now every 30 s while notes wait)
      (2026-12-22: 30 s, 1, 2, 5, then every 10 minutes, each shortened at random by up to half;
      stops once the outbox empties; from 30 s again back online or visible; `src/shared/backoff.ts`)
- [ ] Ask the coach: a backlog over the 20-a-day cap sent at once after days offline drops the
      extras (the cap's 23514 is a refusal); keep, or retry them the next day?
- [ ] Voice notes: after a note is refused for good, its row delete is best-effort (one try; a
      failure leaves a row without a file for the coach's player to handle, see Phase 5 below)
- [ ] Voice notes: Me's "Download my data" leaves out notes still waiting on the device (they are
      sent, or dropped if refused, the next time the app is online)
- [x] Voice notes in the app: create the row, then upload to its path
- [x] Phase 5: the coach's player handles a row whose upload hasn't landed yet ("Still on its way")
- [x] Phase 5: `voice-note-url` Edge Function (AAL2, consent, `app.coach_hears_voice_note` so an ended link gets only notes from its time, expiry ≤ 600 s) and drop the coach's
      direct `storage.objects` read policy (DECISIONS)
- [x] When a session ends without the app's own sign-out (the account deleted on another device, a
      revoked session), clear this device's local data too (`onAuthStateChange` → SIGNED_OUT): see
      the 2026-12-22 item below
- [x] Delete voice notes within 24 h of voice-note consent being withdrawn (brief §15): hourly
      pg_cron → `purge-voice-notes` (shared secret, no user token), files then rows; pgTAP +
      integration test
- [ ] Deploy (Phase 7). Done: `scripts/deploy/secrets.sh` makes the secret at the first deploy and
      smoke.sql checks both exist. Still open: a POST with the secret answering 200, and the
      recurring check below. Per project, generate a random `CRON_SECRET` (≥ 32 chars), set it as a
      function secret and in Vault as `cron_secret`, with `project_url`; until then the hourly job
      does nothing (it returns early without both). The release smoke checks both secrets exist and
      that a POST with the secret answers 200; a recurring check fails if a withdrawal over 2 h old
      still has notes due (pg_net reports no failures, so a broken job is otherwise silent)
- [ ] Voice outbox: a note recorded before a withdrawal but sent after agreeing again gets a fresh
      row date, so it escapes the purge; send `recordedAt` and refuse it server-side, or drop such
      notes on the device
- [ ] Phase 6/7: sweep folders without a profile (also catches an upload that lands while the account is being deleted:
      Auth's check can't see an upload not yet committed)
- [x] RLS fuzzing (Phase 4 exit, brief §19.3): `030_rls_fuzz.sql` (see `docs/TESTING.md`):
      exhaustive reads, random, exhaustive and forged writes, blind writes, every RPC against an
      oracle written from the rules, with controls; relation, RPC and bucket lists checked against
      the database. It found a real leak (a former coach reading later health data), fixed in
      `20261223000000_ended_link_window.sql`. 27 of 30 planted mistakes fail it; the rest are
      explained in TESTING
- [x] Concurrency and offline e2e (Phase 4 exit, brief §19.5): `e2e/live/ticks.spec.ts` runs the
      built app against local Supabase on Chromium and WebKit; double tap, two devices, offline
      reconnect (one and two devices) and a flaky network each make exactly one tick per practice.
      It found two bugs, both fixed: a double tap ticked and then took the tick back (a tap within
      400 ms of a tick is now ignored), and an app reopened straight after a sync could show a
      ticked practice as not done (the query cache is now written to the device straight away,
      not a second later)
- [ ] Realtime (Phase 5): DELETE events skip RLS, so keep `feedback`/`voice_notes` deletes out of
      the publication or carry no data in them
- [x] A former coach reads only health data recorded while they coached (found by the RLS fuzz;
      `20261223000000_ended_link_window.sql`, pgTAP `025`, DECISIONS 2026-12-16)
- [x] Seed data (brief §18): 14 practices, programmes (active, ended, draft, a versioned item),
      six weeks of ticks with a gap, rest days, feedback, voice notes (both formats, rows only),
      reflections. Sessions and the reschedule chain landed with Phase 6.1
- [x] Phase 6 `send-reminders` runs without a user, so it can't use `todays_items`/`due_items`:
      `app.due_items_core` (due_items' body, ticks read when asked) serves both (6.4b). Roster
      sparklines still to check
- [ ] Consistency: decide whether days while logging is paused (consent withdrawn) or the link is
      paused should leave the count, as rest days do (today they count as scheduled)

## Phase 5: Coach core

- [x] Attention flags (brief §7) in `src/shared/flags.ts` (unit + property tests), the
      `coach_client_summary` view (security invoker; pgTAP `031`, added to the RLS fuzz), and a
      seeded example of every flag (new seed clients Tomás and Mei), checked live
      (`e2e/live/flags.spec.ts`). DECISIONS 2026-12-16. After the rls-auditor: data subqueries
      bounded to 28 days and skipped when the caller can't read the data (plus indexes),
      `health_updated` null for non-coaches, no days rather than zeros without consent, no consent
      flag on ended links, more negative cases in `031`, and a fuzz check of the view's figures
- [ ] Follow-up (rls-auditor, pre-existing): `feedback_select_coach` isn't limited to the coach's
      own programmes, unlike `completions_select_coach`, so a client who moves coaches shows the
      new coach their feelings on the old coach's ticks (not the ticks). Decide with the coach
      whether a new coach should see any history from before their link
- [ ] Follow-up (reviewer): "low week" counts a times-per-week practice as due every day until its
      count is met, so a client spreading a 3-a-week practice (done Monday, due again Tuesday and
      Wednesday) can show under half on Thursday while on track. Ask the coach; the fix would count
      such a practice as due at most its weekly number of times
- [x] Roster on the coach home (`src/coach/roster`, logic in `src/shared/roster.ts` with property
      tests): flags in words, programme day (or not started / finished), 14-day practice spark in
      the orbit's language and feeling line, last active, voice notes to hear, past clients apart;
      sticky client column and its own scrolling region on narrow screens; offline state. Live
      through an empty private broadcast per coach, one per statement and only to coaches who may
      read the change (migration `roster_pulse`, pgTAP `032`, 30 tests; checked against local
      Realtime). e2e `roster.spec.ts` (both languages, dark, axe, phone overflow, a routed
      WebSocket pulse). DECISIONS 2026-12-16. Next session column waits for Phase 6
- [ ] Phase 7 deploy: turn off Realtime "Allow public access" in staging and production
      (DECISIONS 2026-12-16, roster pulse). `scripts/deploy/realtime.ts` sets `private_only` each
      deploy; a token without Realtime config write gets a warning naming the fix. Done once a
      deploy logs "private channels only" for each project (staging's token may need the permission)
- [x] Client detail, first slice (`src/coach/client`, logic in `src/shared/clientDetail.ts` with
      property tests): the roster links to `/coach/clients/:id`; twelve weeks of practice as a
      heatmap table (each day in words), a feeling line with programme start/change/end marks,
      completion per practice over 28 days (rest days left out), and the feed of feelings, notes,
      voice notes, reflections and rest days by the client's local day, where a voice note is
      marked heard (optimistic, rolled back on failure). Without consent or for an invite nothing
      is read and the page says why; an ended link's weeks end on its last day. The roster pulse now refreshes every coach query,
      mounted once by the coach shell. Coach dates use `en-GB`. e2e `client-detail.spec.ts`
      (both languages, dark, axe, phone, a live pulse)
- [x] Client detail: voice-note playback (`voice-note-url` + `voice_note_to_play`, signed path
      ≤ 600 s, the coach's direct file read dropped; Play / Pause, time, 1.5×, one at a time,
      download when the browser can't play it; pgTAP, fuzz, Deno unit + integration, e2e)
- [x] Voice player asks the browser first (`canPlayType`): a note it says it can't play shows
      "This browser can't play it" and the download at once, with no Play and nothing fetched
- [x] Phase 7 deploy: `supabase functions deploy voice-note-url` with the other functions (deployed
      by name with the rest; the staging smoke test found it, 2026-12-22)
- [ ] Voice player on real Safari (macOS and iPad): Play after the URL fetch still plays (the tap
      primes the element with `load()`); a WebM note offers the download
- [x] Client detail: private coach notes (`coach_notes`: only the writing coach reads them while
      they have the person, written and deleted while coaching is open, read-only once it ends, gone
      with the link; filed under the programme running now; a retried save lands once; RLS + 57
      pgTAP + fuzz; e2e in both languages, focus followed)
- [x] Phase 7 retention purge: once a client has no open link, the daily `retention` job deletes the
      whole account, links and coach notes included (DECISIONS 2026-12-22)
- [ ] Ask the coach: private notes stay out of the client's "Download my data" (brief §5: coach
      only). If a client asks for everything held about them (UK GDPR subject access), the coach
      would export their notes on that person by hand; say if they want a button for that
- [x] Printable pre-session brief (`/coach/clients/:id/brief`, logic in `src/shared/brief.ts` with
      property tests): the last two weeks against the two before (days practised, rest days,
      feeling; today counts once something is done), the practice slipping (due 4+ times in 28 days,
      done at most half), their words, the latest reflection, the coach's last three notes (long
      ones cut short); prints as ink on paper in either theme, named after the client. Next session and the screening join it with Phase 6 and screening versions
- [x] Client detail: health information (current answers, each change shown as "was Yes", earlier
      versions behind a disclosure); opening it while "Health info updated" is raised calls
      `mark_health_seen` with the version shown, then the flag clears. Also first on the brief
- [x] Client detail: sessions and session notes (Phase 6.2)
- [x] Bundle: the coach's strings moved to `src/coach/locales/` and load with the coach chunk
      (initial client JS 168.9 → 163.9 of 170 KB); the parity check reads both and refuses a
      `coach.*` key used outside `src/coach`
- [x] Practice library (`/coach/library`): practices by type in English and Spanish, templates
      first, archived apart; add (from a template too), edit, archive, restore, delete one no
      programme used; a practice a started programme uses keeps its type and length (the guard's
      refusal is named). `src/shared/library.ts` + property tests, `e2e/library.spec.ts` + axe.
      A new practice's id is made on the device (a lost save lands once); the archive time is the
      database's (pgTAP `036`). DECISIONS 2026-12-21
- [x] Coach home: the h1 is "Clients", matching the coach bar, and names the roster (its h2 gone);
      the coach e2e tests now look for that heading (TEST_CHANGES 2026-12-22)
- [x] Checkboxes are drawn with tokens everywhere (a surface box with a rule-strong outline, the accent
      fill and a tick once ticked; the system's own in forced colours), not the browser's white or
      grey; the coach column is the roster's width plus gutters, so the bar's Sign out ends where
      every page does. Me's section headings are serif at body size, keeping Me to three type sizes
      (`e2e/me.spec.ts` checks both)
- [x] Programme RPCs (#63): `revise_programme_item` (in place until it starts, then a new version
      from the day after the latest date on earth, naming the version it replaces),
      `end_programme_item`, `start_programme` (ends the live one under a share lock on the link);
      no backdated starts; each lands once when sent again. pgTAP `037`, fuzzed, races checked by
      hand (TESTING.md). DECISIONS 2026-12-21
- [x] Programme editor (`/coach/clients/:id/programme`): live programme and next draft, add /
      change / take out / reorder (buttons or drag) practices, title and dates, start a draft,
      delete one, past programmes; read-only once coaching ends. A started practice's change names
      the date it applies from. Moving a programme's start before it begins takes its practices
      along (`programmes_move_items`, pgTAP `038`). `src/shared/programme.ts` + property tests,
      `e2e/programme.spec.ts` + axe
- [ ] Moving a live programme's start (direct update) locks programme → link → items; ending a link
      (or deleting the account) locks link → programmes, so the two could deadlock: an RPC locking
      the link first if it's seen
- [ ] Ending a live programme that hasn't started can leave items dated before the client's today
      due (an item added with a past `valid_from`, see below); and the service role can still write
      a live programme with a past start. Consider the "client's today or later" rule for both
- [x] Client management: pause, resume and end coaching, or withdraw an invite, from the client
      page, each asked about first (`set_client_status`; a lost answer is checked against the link).
      A withdrawn invite goes back to the client list, which says so; sending an invite again is
      the invite form’s resend. `e2e/client-detail.spec.ts` + axe; reviewer and design-critic
      findings folded in (nothing above minor)
- [x] Usage panel (`/coach/usage`): database and file storage size, emails today and this month,
      server tasks (Edge Function calls) this month, each against its free plan's limit, with a
      note from four fifths on. Functions count into `app.usage_counts` via `note_usage` (service
      role); the coach reads `usage_summary` (AAL2). pgTAP 039, Deno unit + integration,
      `e2e/usage.spec.ts` + axe. DECISIONS 2026-12-21
- [ ] Count sign-in code emails too (an Auth "send email" hook), if Resend's daily limit gets close
- [ ] A coach can still add an item to a live programme with a `valid_from` in the past through the
      API (the editor never does): consider the same "client's today or later" rule as programmes
- [x] Points rules (`src/shared/points.ts`, property tests): points per practice, partial, feeling,
      note, full day, rest day, reflection; levels; weekly, protected daily, classic daily or no
      streak; milestones; points for a tick. DECISIONS 2026-12-17 has the numbers
- [ ] Ask the coach: in the daily streaks, a "3 times a week" practice counts as due each day until
      its 3 are done, so skipping a day it didn't need breaks the streak (weekly is unaffected)
- [ ] Ask the coach: should days while coaching is paused count as "nothing asked"? (Needs a record
      of pauses over time; today they count like any other day.) And should a practice done on a
      day it wasn't due earn points? (Today it doesn't; consistency counts the day.)
- [x] Points in the database: game settings on `client_settings` (coach-only `set_game_settings`)
      and `progress_days` (per-day counts, ≤366 days, paused-logging days ask nothing); pgTAP
      `026_points.sql` + fuzz
- [x] Follow-up (rls-auditor, pre-existing): an ended link's coach reads only the health-data and
      voice-note consents (`app.coach_reads_consent`), and the game settings kept on the link as it
      ended (`coach_clients.ended_*`), not `client_settings`; pulses follow. pgTAP `035`, fuzz
      oracle + fixture, `032` (reminders), e2e (an ended link scores by its kept settings)
- [ ] Ask the coach (pre-existing, rls-auditor): a client who withdrew health-data consent and later
      agrees again for a new coach also re-opens a former coach's view of their own time. Should a
      former coach's view stay closed after a withdrawal?
- [x] Points on the client: Today's points line (+N as a practice is ticked), level as the
      orbit's halo, milestone cards once each, streak on Week, progress on Me; a lazy chunk that
      stays quiet if it fails; `src/shared/progress.ts` + `e2e/points.spec.ts`
- [x] Points on client detail: the client's level, points and streak (as they see them, from this
      link's start) and the streak type, weekly target and pause days (`set_game_settings`, active
      or paused links only); both languages
- [ ] Points, next: a roster column (needs a light server summary rather than a year of
      `progress_days` per client on every roster load)
- [ ] Ask the coach: a client with a previous coach scores points only from this link's start on
      client detail, but from their first coaching day on their own screens
- [ ] Segmented control: unselected segments have no 3:1 edge (design-critic 2026-12-17; the
      chosen one does); give them an outline or underline everywhere it's used

## Phase 5–7

- [x] Seed sessions, including a reschedule chain (brief §18): by hand and through Calendly, past
      and to come, one superseded by its reschedule, notes on two
- [x] Phase 6.1 Sessions schema: `sessions` and `session_notes` with RLS, the lifecycle guard, cancel
      on ending or withdrawing, notes gone with the link, sessions in Download my data. pgTAP `040`,
      fuzzed (030). DECISIONS 2026-12-21 "Sessions"
- [x] Phase 6.2 Coach: sessions on client detail (coming up and past in the coach's time with the
      client's beside it; add, move, cancel after asking, mark completed; one note per session, the
      last save wins). Times across clock changes in `src/shared/sessions.ts` (property tests).
      DECISIONS 2026-12-21 "Sessions on client detail"
- [x] Roster "next session" column and a roster pulse on sessions (`app.sessions_pulse`, pgTAP 041).
      DECISIONS 2026-12-21 "The roster's next session"
- [ ] `coach_notes`: a note written while its link is being deleted can outlive the deletion (no
      link lock, unlike session notes): lock the open link in a guard as `session_notes` does
- [x] Phase 6.3 Client Sessions tab (next session with countdown, join link, .ics; coming up with cancelled marked; past sessions, five then the rest; saved for offline use; times in the client's settings zone, with a hint when the device differs; e2e `sessions.spec.ts`)
  - Follow-up: check "Add to calendar" on a real iPhone (home-screen app) and Android; if it fails, serve the file from the 6.6 `ics` function.
  - Follow-up (app-wide, from the design review): the tab bar spreads across wide screens instead of the content width; route changes have no transition yet (design direction, Motion).
- [x] Phase 6.4a Push subscriptions and the notification log (`20270105000000_push.sql`, pgTAP 042), Me's "Reminders on this device", onboarding subscribes, sign-out forgets, service worker `push`/`notificationclick` (e2e `push.spec.ts`)
- Bundle headroom is about 1 KB (169.0 of 170 KB after 6.4a): the next client feature needs room made first
  (e.g. lazy-load Me's rarer parts).
- Follow-ups from 6.4a: production builds need `VITE_VAPID_PUBLIC_KEY` set in the release workflow
  before go-live; Me (pre-existing) uses four
  type sizes, its checkbox is white on light, and the group spacing is uneven; a failed device
  message looks like a hint.
- [x] Phase 6.4b `send-reminders` (`20270106000000_send_reminders.sql`, pgTAP 043, Deno
      `send_reminders_test.ts`): pg_cron every 15 minutes, the hour after each client's reminder time in
      their zone, practices left, one per day, the weekly reflection Sunday 18:00, gone devices deleted,
      the log pruned
- Before go-live (Phase 7 release): deploy `send-reminders` (never `push-selftest`), set its secrets
  `VAPID_KEYS_JWK` (and optionally `VAPID_CONTACT`; defaults to the app's address) and `CRON_SECRET`;
  a live test of a real send needs a local push receiver the function may post to (today only the
  self-test can). On staging set `APP_URL` to the staging address (it defaults to production, and
  notifications open it). Keep PostgREST's max rows at or above 50 (the default is 1000).
  `send-reminders/index.ts` itself is covered by `deno check` only; its logic is in
  `_shared/send_reminders.ts` (tested)
- [x] Phase 6.5a Calendly back end (`20270107000000_calendly.sql`, pgTAP 044, Deno
      `calendly_test.ts`): booking links, `calendly_apply` (own event type only, idempotent, order-free,
      reschedules linked, unmatched list), `calendly-webhook` (HMAC) and `sync-calendly` (every 30
      minutes, subscription kept alive). The apply locks profile, then link, and leaves a deleted
      link's sessions alone
- [x] Phase 6.5b: the coach's Bookings page (`/coach/bookings`: the Calendly link, checked by the same
      rule as Postgres in `src/shared/booking.ts`, whether bookings arrive, and the bookings to match);
      the client's Book a session button on Sessions (the coach's link with their name, email and
      client id as `utm_content`, in a new tab; primary only when nothing is booked, after what's
      coming up once something is). Clients are offered the link only once the sync has found it
      (`20270108000000_booking_link_found.sql`, pgTAP 045); the coach's page says when it hasn't after
      35 minutes. Moving or cancelling a Calendly booking stays in Calendly's own email (said beside a
      Calendly session; the app stores no reschedule links). Not done: a confirm step on Remove link
- [x] Phase 6.5c: a Calendly session the app cancels (coaching ended, an invite withdrawn or deleted)
      is cancelled in Calendly by the next sync that lists it (within 60 days, 10 a run; `20270109000000_calendly_cancel.sql`, pgTAP 046, Deno
      tests): only while Calendly still has it active with its one invitee. A deleted account's
      bookings still to come are cancelled too (2026-12-22, `20270117000000_calendly_forgotten_cancel.sql`,
      pgTAP 055; unmatched ones are forgotten, not cancelled)
- Before go-live (Calendly): deploy `calendly-webhook` and `sync-calendly`; Supabase secrets
  `CALENDLY_TOKEN` (the coach's personal access token, with users:read, event_types:read,
  webhooks:read, webhooks:write, scheduled_events:read and scheduled_events:write if Calendly asks
  for scopes),
  `CALENDLY_SIGNING_KEY` (32+ random characters) and `CALENDLY_COACH_ID` (the coach's user id); the
  coach pastes their booking link in the app (a secret event type). Check a real booking, reschedule
  and cancellation arrive (the first real test of Calendly's payloads, written from its docs), and that
  a retried delivery is signed afresh (make the webhook answer 500 once: a retry signed with the old
  timestamp would be refused after 5 minutes). Then end a test client's coaching with a Calendly
  booking to come and check the next sync cancels it in Calendly (`invitees_counter` and the
  cancellation call are also written from the docs) and the webhook that follows changes nothing
- [x] Programmes: `lock_open_link` now locks the client's profile (key share) before the open link,
      the order an account deletion takes them in, so a programme saved during a deletion can't
      deadlock (`20270116000000_lock_open_link_order.sql`, pgTAP 054 reads the row locks)
- [x] Phase 6.6a ICS feed back end: `calendar_feeds` (the token's SHA-256 only), the client's
      `create_my_calendar_feed` / `revoke_my_calendar_feed` / `my_calendar_feed`, `calendar_feed` for
      the `ics` function (no JWT; `Cache-Control: private, max-age=900`); migration
      `20270110000000_calendar_feed.sql`, pgTAP 047, Deno unit and integration tests
- [x] Phase 6.6b: Me's calendar feed (`src/client/calendar/`): turn on, the link shown once with
      "Open in my calendar" (webcal) and "Copy link", later "Get a new link" or "Turn off"; a lazy
      chunk of Me with its own strings (`src/client/calendar/locales`, read by the parity check), so
      the first load doesn't grow; e2e `calendar-feed.spec.ts`
- [x] Me: the calendar section loaded on its own and appeared above Privacy, moving the consent
      buttons under a tap (a WebKit e2e tap on "Give consent" landed on it). The shell starts its
      code once the page has loaded; Me's content waits up to 1.5 s for it, then shows with it or,
      for that visit, without it (never adding it later), and the section comes last. e2e
      `me.spec.ts` checks the consent buttons stay put when its read lands late, and Sign out when
      its code is slow or held on a direct open. The e2e fakes for Me now answer that read (an
      unanswered one became an error row a second later). If CI shows the calendar specs missing the
      section, open Me from the tabs after /today there (the 1.5 s wait)
- [ ] Me: still moving under a tap: this device's reminders row appears inside Settings once the
      push code loads, moving Privacy and the consent buttons (show the row, with its label, while it
      loads); the calendar section's own read (a one-line placeholder until it lands) and progress
      grow when they arrive, moving Sign out and Delete account. Me also uses four type sizes
      (helper lines at 15)
- [x] Bundle headroom (done in PR #94: 154.9 of 170 KB): the initial client JS was 169.7 of 170 KB (0.3 KB left; the budget may only
      get stricter). Making Week, Sessions and Me lazy frees 8.6 KB but broke opening Me offline on a first visit (before the service worker has
      precached the chunks; `points.spec.ts` "a tick made offline counts at once"); new client
      sections load lazily with their own strings until a better split is found
- [x] Phase 6.7 session reminders (push + email): `claim_session_reminders` (pgTAP 048),
      `session-reminders` (Deno unit + integration tests), cron at :07/:22/:37/:52 (DECISIONS 2026-12-22).
- Before go-live (session reminders): deploy `session-reminders` (JWT verification off, from
  `config.jsonc`); it uses the same `CRON_SECRET`, `APP_URL`, `VAPID_KEYS_JWK` and `RESEND_API_KEY`
  as the other functions. Check on a real phone: a test session 24 hours ahead sends the email and the
  push; leave Calendly's own reminder workflows off.
- [x] Phase 7 retention (brief §15): `claim_retention` / `retention_delete` (pgTAP 051: people aged
      12 months and more, time zones, the reminder claimed then confirmed, 30 local days, at most 20
      a day, files first, a late invite keeps the account, nothing about a deleted person left), the
      `retention` function (Deno unit tests; integration end to end over `tests/retention_fixture.sql`:
      a reminder sent and confirmed, a file and an account deleted), daily at 02:43 UTC, the export
      reminder in both languages. DECISIONS 2026-12-22 "Retention"
- [ ] Retention: an address Resend refuses for good is retried daily and the account stays; nothing
      tells the coach. Show a count on the usage panel
- Before go-live (retention): deploy `retention` (JWT verification off, from `config.jsonc`); it
  uses the same `CRON_SECRET`, `APP_URL`, `RESEND_API_KEY` and `EMAIL_REPLY_TO` (the email invites a
  reply). The coach to review the reminder's
  wording (DECISIONS 2026-12-22) alongside the privacy notice
- Before go-live (ICS): deploy `ics` (JWT verification off, from `config.jsonc`); subscribe to a feed
  from Apple Calendar, Google Calendar and Outlook and check a moved session moves
- [ ] Integration tests use seed clients (Nuno, Lucía, Priya) and leave Nuno without an active
      programme and Lucía without voice-note consent locally: give them a dedicated fixture client
      (needs a `docs/TEST_CHANGES.md` entry)
- [x] Phase 7 (load test finding): the select policies on `programme_items` and the client's on
      `practices` called a helper per programme item in the database, so Today's `todays_items` took
      ~125 ms with 1,500 items and grew with the whole practice. They now test membership of the
      caller's own programmes / practices (`app.coach_programmes`, `app.client_programmes`,
      `app.client_practices`; `client_sees_programme` asks the same set): ~7 ms, same rows (pgTAP
      `049` checks the sets against the rules for every person at both AALs, across coaches and link
      states, and reads the tables as the API does)
- [x] Phase 7 heavy lane (`heavy.yml`, weekly, on demand, callable from the release run): Stryker
      on `src/shared` (90.84% on the first run, break at 70) and the k6 load test against local
      Supabase (500 clients with four weeks of history under ten coaches, 50 roster refreshes, a
      spike of 200 doubled ticks in ten bursts of 20; each tick checked to be stored once as that
      write, cross-client reads under the same and another coach, per-scenario thresholds, roster
      guard 1 s). DECISIONS 2026-12-22 "The heavy lane"
- [x] Ticks faster: `app.is_valid_timezone` read every zone file on each call (~24 ms, most of a
      tick's time; the first heavy run's spike p95 was 299 ms of 300). It now looks the name up in
      `app.known_timezones` (pgTAP 052: the same answer for every zone and odd string). DECISIONS
      2026-12-22 "The time-zone check"
- [ ] Load test: the coach to confirm the 10 × 50 split and the spike's pacing (DECISIONS
      2026-12-22)
- [x] The 90-day simulation (brief §19.2 layer 11): `supabase/tests/053_simulation_90d.sql` and
      `src/shared/simulation.test.ts` (full lane's pgTAP; unit tests, so the fast lane too; a few
      seconds each); DECISIONS 2026-12-22
- [x] Wire `heavy.yml` into the release run with the deploy jobs
- [x] 030's oracle now lets a client read a programme (and its items) only from a coach they have or
      had, with fixtures for a published programme under a withdrawn invite and under a deleted link
      (the old rule fails the clients' read control on them)
- [x] Coach-side health-data read policies (completions, feedback, rest days, reflections,
      screenings) ask `app.coach_open_health_clients()` (open links with consent, once per statement)
      before the row-by-row `app.coach_reads_health`: the roster for 50 clients with four weeks of
      history went from ~1.5 s to ~0.4 s, same rows (pgTAP `050`: every row in the set passes the
      helper, for every caller, table and link state). Voice notes keep their own test.
- [ ] Roster: ~5 ms per client remains (each client's `due_items` call re-runs its policy sets).
      Measured 2026-12-22 on the load fixture: 50 clients with four weeks of history, 250 ms, of which
      `due_items` is 167 ms (under the 300 ms budget; it would pass it at about 60 clients). A
      set-based `due_items` (all clients in one pass) would fix it. Not worth rewriting the function
      behind every schedule read before a coach's practice grows that far
      Carried in from Phase 3 decisions:

- [ ] Me: sign-out button + e2e that seeds IndexedDB, Cache Storage and localStorage and asserts
      all empty; warn first when queued writes haven't synced (sign-out clears them)
- [x] Data screens: listen for `onAuthStateChange('SIGNED_OUT')` / a failed refresh and send the
      client to `/join` (the local-session guard alone never notices a revoked session): see the
      2026-12-22 item below
- [ ] With coach sign-in: `/join` opened while someone else is signed in (shared device) should
      not silently drop the invite's `#email`
- [ ] Me: "Update my health information" (new screening version, same consent rules)
- [x] Coach client detail: current screening plus earlier versions
- [x] Roster flag "Health info updated": latest version is not the first and its id is above
      `coach_health_reviews.seen_screening_id`; opening the health section calls
      `mark_health_seen(client, <id shown>)`
- [ ] Prompt the client to review their screening when a new programme starts
- [ ] Logs, voice notes and the `voice-notes` storage insert policy: require `app.i_am_linked()`
- [x] Retention (Phase 7): delete never-accepted withdrawn accounts (12 months after the invite;
      with no link left, a week after the account was made)
- [ ] Re-invite after withdrawal: onboarding asks for health-data consent again (consent given
      before the withdrawal carries over today)
- [x] Backups (brief §16): nightly database, weekly voice notes (age-encrypted, 14-day artifacts,
      400 MB guard), monthly drill into a throwaway local Supabase, and the drill on every full lane
      (`scripts/backup/`, `backup.yml`); DECISIONS 2026-12-22. Skips until SETUP step 9.
- [ ] Coach: SETUP step 9 (age key, a `backups` environment limited to main, `PROD_DB_URL`,
      `PROD_SERVICE_ROLE_KEY`), then list one artifact. Restore runbook: `docs/RESTORE.md`.
- [x] Restore: the coach restores on their own computer; `after-restore.sql` withdraws every health-data
      consent before the app reopens (DECISIONS 2026-12-22)
- [x] Pages headers (brief §12): `dist/_headers` built with the project's Supabase origin in a strict
      CSP (inline `<style>` elements only, for vaul and the scroll lock), caching per path; e2e runs the
      app under it; DECISIONS 2026-12-22.
- [ ] Release (Phase 7): build `dist` once per environment (staging, production) with its own
      `VITE_SUPABASE_URL`, never one build for both; the smoke test checks `curl -sI /today` gives a CSP
      naming that environment's Supabase origin, and `Cache-Control` on `/assets/*` and `/sw.js`

- [x] `docs/PRIVACY.md` (brief §15): record of processing, processors and their DPAs (checked
      2026-12-22: Resend keeps data in the USA whatever the sending region), DPIA, the coach's checklist,
      the privacy notice in English and Spanish, the disclaimer
- [ ] Coach decision: should withdrawing health consent also hide the coach's own notes from the
      coach? Today they stay readable (PRIVACY.md §1, §4)
- [ ] Coach: PRIVACY.md §4 checklist (ICO fee, 2FA everywhere, DPAs, Article 27 advice if coaching
      people in the EU), fill in the notice's brackets, publish it and sign off the DPIA
- [x] CodeQL (`codeql.yml`, free while the repository is public): JavaScript/TypeScript and Actions
      on PRs, main and weekly; DECISIONS 2026-12-22
- [x] Triage CodeQL's first findings (PR #92: actions pinned, service worker origin check; two false
      positives recorded in DECISIONS)
- [x] Update prompt: "A fresh version is ready · Refresh · Later" at the foot of every screen
      (stacked above Today's undo) when a new service worker waits (`src/app/UpdatePrompt.tsx`); e2e `update.spec.ts` serves a second release
      on its own origin and checks it waits, then takes over on Refresh
- [x] Bundle headroom: Week, Sessions, Me and Join load when opened (Today ships with the app), and
      the shell fetches the three tabs once idle, so they open offline even on a first visit; initial
      client JS 170.0 → 154.8 / 170 KB. A screen whose code can't load shows a calm error with a
      reload (`RouteError`, the router's error element), which also covers a failed lazy chunk
- [ ] WebKit keeps a screen's code that failed to load for the life of the page, even across a reload,
      so on an iPhone browser (not the installed app, whose service worker serves the code) Try
      again can't recover until the app is reopened. The idle prefetch makes it rare; a fix would
      need the chunk URLs to re-fetch with `cache: 'reload'` before reloading
- [x] Bundle headroom: initial client JS was 170.0 / 170 KB (PR #94 split it: 154.9 KB)
- [x] Update prompt, two windows open: only the window where Refresh was tapped reloads; another
      keeps its page and what is being typed, and offers Refresh again, which reloads it
      (`newVersionInControl` through vite-plugin-pwa's `onNeedReload`; unit tests, e2e two windows)
- [x] Release deploys (brief §20.2): `deploy.yml` per environment (backup, migrations, Vault and
      function secrets, Auth, functions by name, per-environment build, Pages, smoke test, Pages
      rollback), called by `release.yml` after the full and heavy lanes; `docs/RELEASE.md`; DECISIONS
      2026-12-22
- [ ] Coach: SETUP step 10 (Pages projects, tokens, `staging` and `production` environments); then
      Claude runs the first staging deploy by hand
- [x] Update prompt: Refresh reloads after 3 s if the new version hasn't taken over (Chromium can
      hold the takeover while the page keeps the old worker busy; e2e/update.spec.ts failed about
      one run in twenty under load, and the worker stayed waiting after SKIP_WAITING arrived); the
      takeover itself cancels the fallback
- [x] Deploy smoke test: the browser's preflight for the three functions the app calls; Dependabot
      proposes updates to the three pinned third-party actions (monthly, one PR)
- [x] First staging deploy (2026-12-22, by hand, run 51152600233): migrations, secrets, Auth, all
      Edge Functions, Pages; all 27 smoke checks passed; keep-alive then reached staging (HTTP 200)
- [ ] On staging, by hand: the coach account (SETUP step 3), invite a test client, play a voice note,
      delete the account (RELEASE.md), since the smoke test can't show the token-checked functions start
- [x] Production Supabase project `grw-prod` (coach, 2026-12-23), with the `production` (main only,
      the coach approves) and `backups` environments, `RELEASE_ENABLED` on
- [x] Backups to the coach's post-quantum age key (branch `claude/age-pq-backups`, DECISIONS
      2026-12-23): age v1.4.0 pinned by SHA-256 (`scripts/backup/install-age.sh`; Ubuntu's 1.1.1 refuses
      the key); `scripts/backup/encrypt.sh` fails, leaving no file, unless the output is age to exactly
      the listed `age1pq1…` keys; `encrypt-selftest.sh` in CI; drill passes locally; Windows steps in
      RESTORE.md
- [x] Backups merged (PR #120). The first production backup (run 51461570647) failed loudly with
      nothing uploaded: production is empty until the first release. A never-migrated database is now
      skipped with a notice by the backups and the pre-deploy backup (`never-migrated.sh`)
- [x] Release 1.0.0 (run 51472216185): full and heavy lanes passed; the staging deploy stopped before
      changing anything (no secrets reach a called workflow unless passed). `secrets: inherit` added;
      release-please's manifest left out of Prettier (PR #123)
- [x] Release 1.0.1 (run 51478925194): stopped in the full lane before deploying (the release's
      Chromium e2e ran out of its 15 minutes; touch.spec caught a tab's first visit coming in without
      sliding). Chromium runs in two shards on releases; a tap waits for the tab's code (loaded once,
      rendered from its module) and data, then navigates in its own transition (1 failure in 180 runs
      under load, from about 1 in 5); the last screen stays while a tab's code loads
- [x] Release 1.0.2 (run 51495546891): production live at app.grantrogerswellness.com, 27 of 27 smoke
      checks. First production backup (run 51549229840, 54 tables, post-quantum key) opened on the
      coach's PC. Coach account set up in grw-prod with TOTP. Flakes on the way (re-run green):
      `join-auth.spec.ts:285` on WebKit (status still "New code sent." when cleared), `programme.spec.ts:753`
      on Pixel 7 (old title in the saved message), k6's container port
- [x] Sign-in emails: `supabase/templates/` was never committed, so the deploy applied none and
      Supabase sent its default link. Templates added (code, English then Spanish), used locally too;
      a deploy now refuses to run without them (checked against local Supabase's mail)
- [x] Release 1.0.3 (run 51571086919): the sign-in email templates and the tab fix in production;
      the pre-deploy backup kept (56 KB, encrypted), auth config matches the repo, 27 of 27 smoke checks
- [x] Stress test (local stack, 2026-12-24): k6 to saturation with ten coaches writing, and 12 browser
      clients plus a coach on the real app. No duplicate, lost or leaked rows; offline ticks and undo
      held. The roster's live refresh waited for a quiet gap, so steady activity postponed it: it
      now refetches at least every 2 s during a burst (`PULSE_MAX_WAIT_MS`)
- [x] Release 1.0.4's staging deploy failed one smoke check ("the shell served is the one just
      built") though the wait before the checks had just seen it: Pages answered with either
      deployment for a moment. The wait now needs the new shell three times in a row, 5 s apart
- [x] Coaching ended → the client app shows a farewell (Download my data, Delete my account, Sign
      out) instead of the tabs (coach's decision 2026-12-24; `e2e/coaching-ended.spec.ts`)
- [x] App members: the coach marks a client App member (keeps the app, listed apart, out of Needs
      attention); payment outside the app for now (DECISIONS 2026-12-24)
- [x] Polish round after 1.1.0 (DECISIONS 2026-12-24): client copy and spacing, coach client
      page balance, dark segmented wells, roster scroll shade, 44 px links.
- [x] Programme editor: a programme with one practice shows no Up/Down buttons.
- [ ] Watch: `join-auth.spec.ts:285` (WebKit) and `programme.spec.ts:753` (Pixel 7), each failed once
      on release 1.0.2's run
- [x] `points.spec.ts:195` (WebKit, no "+20" after the second tick; 1.0.3's run and PR #132): a real
      race. The CI video shows "+10" up to the frame the total became 420, then no "+20": the second tick
      came as the "+10" went, and its timer fired after "+20" was set and before the render that would
      have cleared it. The timer now clears only its own "+N" (`Points.test.tsx`)
- [x] `today.spec.ts` (undo held under the pointer): failed once locally and once on WebKit in CI (PR
      #128). The pause's hold is stored in IndexedDB a moment late, and the test moved the fake clock
      90 s at once, past holds not yet renewed; it now moves 30 s at a time, each once the renewal
      is stored
- [x] `pushsubscriptionchange`: the service worker replaces a dropped subscription with the same key
      and tells open windows, which save it at once (with none open, the next open saves it);
      `src/shared/push.ts` `renewPushSubscription`, e2e "renewed while the app is open"
- [ ] Coach decision: after an invite is withdrawn or a link deleted, the client no longer reads that
      coach's programmes, so their data export keeps ticks pointing at items it doesn't list
      (rls-auditor, PR #101). Keep as is, or let clients keep reading programmes they practised?
- [ ] PR previews (1.7) and the styleguide preview: `wrangler pages deploy --branch=pr-<n>` to
      `grw-staging` from ci.yml, once the Cloudflare secrets exist
- [x] Supplements (branch `claude/supplements`, DECISIONS 2026-12-23): the coach recommends what to
      take and when (on waking, morning, with food, afternoon, evening, before bed, any time). A
      supplement is a practice of type `supplement` with an amount; a programme gives the client's
      amount, time and days. Today lists them under the practices (tick queued offline, the coach's
      note in a sheet, the GP/pharmacist line); Week has a taken row per day; the coach adds them in
      the library (`/coach/library/supplements`) and in each programme, with "taken 3 of 3 days this
      week". Never in the orbit, points, streaks, consistency, the roster, flags or the reminder count.
      pgTAP `056_supplements.sql`, 030 extended; e2e `supplements.spec.ts`, `supplements-coach.spec.ts`.
      Screenshots in `artifacts/supplements/` (not in git).
- [x] Supplements review fixes (2026-12-23): amounts in English and Spanish (`amount_en` /
      `amount_es`); `supplement_days` says null on days logging was closed; a swapped supplement
      starts from its library amount; each supplement its own card on Today, lined up with the
      practices, glowing when taken; today counts as due only once taken; a supplements-only draft can
      start; no timeline mark for a supplement change; library header button; plain tiles. pgTAP 056
      (66) and 030 figures; the supplement revise concurrency check run and recorded.
- [x] Supplement amounts hardened (branch `claude/supplement-amounts`, DECISIONS 2026-12-23
      "Supplement amounts in both languages"): `revise_programme_item` refuses an amount in one
      language only (22023); consistency and the roster leave supplement ticks out through
      `app.is_supplement_item`, whatever the reader sees. pgTAP `057_supplement_amounts.sql` (41); one
      line of 056 now passes both amounts (`docs/TEST_CHANGES.md`).
- [x] Coach decided (2026-12-24): supplements need no "every n days".
- [x] Guide films (branch `claude/videos`, DECISIONS 2026-12-25): `pnpm video client|coach` records
      the built app on a branded stage with demo data, a free Piper voice per scene (replaceable by
      the coach's own recordings, `scripts/video/README.md`) and original music; 1920 × 1080 MP4s in
      `artifacts/video/` (not in git), sent to the coach.
- [x] AI voice-overs (branch `claude/gemini-voice`, DECISIONS 2026-12-25): `voice` workflow
      (manual, GitHub-hosted) speaks a script from `scripts/voice/scripts.json` with Gemini TTS on
      the free tier, labelled "Voice: AI"; 43 tests with a fake Google. Waiting on the coach's
      `GEMINI_VOICE_KEY` secret.
- [x] No coach's name in the client app (coach's feedback 2026-12-25, DECISIONS 2026-12-25): copy
      says "your coach" where it must, nothing where it needn't; invite email too.
- [x] Guided practices, back end (PR #150, DECISIONS 2026-12-26): practices carry an illustration,
      a countdown or breath pacer, day or night, why it helps with research links, and a recording
      in the private `practice-audio` bucket, played through `practice-audio-url` (≤ 10 min links).
      rls-auditor (two medium gaps fixed) and reviewer findings addressed.
- [x] Practice card option B and guided practices on Today (DECISIONS 2026-12-26): the card opens
      the practice, a round tick logs it, Start for a recording or timer, day or night in words, the
      breath pacer, countdown, recording player (kept on the device), why it helps and research.
      Supplements take the same layout.
- [x] The coach sets the guide in the library editor (PR #152, DECISIONS 2026-12-26): drawing tiles, best
      time of day, timer and breathing counts, why it helps in each language, studies, and a recording
      (uploaded on save; the old file removed once the save is kept, the new one on a refusal; a lost
      answer reads the practice first; deleting a practice removes its recording).
- [x] Starter techniques (DECISIONS 2026-12-26): 14 techniques across the seven types, with draft
      benefits and studies (every link checked against PubMed), at `/coach/library/starter`. Nothing
      reaches clients until the coach reviews one and saves it into the library.
- [x] An address for every part of the coach's area (the coach, 2026-12-28; DECISIONS 2026-12-28):
      `/coach/clients/<client>/<part>`, `/coach/invite`, `/coach/members`, `/coach/past`, listed in
      `docs/COACH_ADDRESSES.md`.
- [x] Launch screen and quote of the day (the coach, 2026-12-28; DECISIONS 2026-12-28): the logo in
      its light while the app opens (`index.html`, never adds a wait); in the installed app the
      first open of each day holds the day's quote for one breath. `e2e/launch.spec.ts`.
- [ ] The coach approves the 30 facts of the day (`src/shared/quotes.ts`, each with its source) before the next release
- [x] Video notes (the coach, 2026-12-26; DECISIONS 2026-12-28): a client sends a short video, like a
      voice note. Back end (PR #154): its own bucket, consent, caps, 30-day expiry and purge, the
      orphan sweep, signed upload URLs fenced in (no rewrites, ten fresh deletes a day), the signer and
      account deletion across both buckets. Client and coach UI: Record a video in the feeling sheet
      (its own consent, preview with Switch camera, 30 s with the seconds left), the coach's inline
      player with "Kept until", and Download my data. `e2e/video.spec.ts`; rls-auditor, reviewer and
      design-critic run, findings fixed.
- [x] Points fixes from the client deep test (2026-12-28; DECISIONS 2026-12-28): a voice or video
      note earns a note's points (`feedback.spoken`, set once the recording is kept on the device,
      dropped by `feedback_guard` without its consent, counted by `progress_days`; migrations
      `20270123140000_spoken_notes.sql` and `20270123150000_spoken_guard.sql`, pgTAP `061`); a rest
      day after a full day keeps the full day's bonus (930 stays 930); partly done is half lit on the
      orbit, Today's card and Week's grid, and the orbit's name says "and 1 partly done". Offline
      feelings still count once sent (dropped: double counting). `e2e/points.spec.ts`,
      `today.spec.ts`, `voice.spec.ts`, `video.spec.ts`.
- [x] Coach deep-test fixes (2026-12-28; DECISIONS 2026-12-28, coach area fixes):
  - Library: a recording must be audio (first bytes and a readable length) before it is taken; saving waits while it is checked.
  - Client page: "Each practice, last 28 days" no longer counts today as missed while the day is open.
  - Client page: private notes refetch across tabs (BroadcastChannel), on focus and on pulses.
  - Client page: a note shows the room left near 4,000 characters, and past it says so instead of cutting.
  - Client page: a "Rest days" section, under points and streak, sets the weekly allowance through `set_rest_allowance`.
  - Review follow-ups: the brief's slipping practice counts an ended link's last day; notes announce going over once; Keep/Remove during a file check drops it; percents round to nearest; print spacing; M4A and 8 s e2e.
  - Programme: a new draft starts the day after the live programme ends.
  - Brief: printing hides the coach's links. Coach not-found leads back to the clients, heading focused.
  - Roster and sessions: one date shape. Copy for the voice-or-video flag, storage, "0 of 0", "Every day", an empty Calendly field.
- [ ] Coach's feedback on film v2 (2026-12-25), still to do: clearer practice-card buttons (offer
      options), practices that contain the exercise (illustrations, timers, audio such as Yoga Nidra,
      benefits with research links), a library of the coach's techniques, and film v3 (done:
      see below).
- [x] Client film v2 (coach's feedback 2026-12-25; DECISIONS 2026-12-25): portrait 1080 × 1920,
      the Sulafat AI voice split into scenes by `pnpm video:narrate` (faster-whisper, local), subtitles
      and a glow on each part as it's named, 16 scenes from scripts.json's `client-guide` including a
      practice's guide, the feel check-in, a voice note, supplements, the streak, a rest day, the
      reminder, Week's reflection, Sessions and Me. 2 min 41 s; sent to the coach for review.
      `scripts/video/narration.test.ts` (11 tests).
- [x] Client film v3 (coach's feedback on v2, 2026-12-25): a plain, instructional `client-guide` script
      (19 lines: what to tap and what happens, no jokes), read by the Sulafat AI voice in a brisker
      style (1 min 42 s of speech); the app as it is now (the fact of the day on
      opening, the card that opens the practice, Start with the breath pacer, the round tick, voice and
      video notes); subtitles kept clear of whatever is lit, tapped or arriving. 2 min 35 s (v2: 2 min 41 s).
      `scripts/video/films.test.ts` checks every scene's phrases against its line.
- [ ] Coach decisions on supplements: whether the daily reminder should name supplements (not yet: no health
      details in a notification); the Spanish safety line's "embarazada".

- [x] Deep-test client fixes (2026-12-28), branch `claude/client-deeptest-fixes`:
  - Time zones compared by meaning, not spelling (`src/shared/zones.ts`): Chrome's Asia/Calcutta and
    a profile's Asia/Kolkata no longer offer "Use this device's time zone" in Me or the hint in
    Sessions; the zone list shows each zone once by today's name, and the device's is saved that way.
  - Sessions, Week and Me never loaded on this device say calmly they'll show once back online
    instead of a skeleton for ever; each placeholder names what is loading.
  - Me: a reminder time that fails to save stays in the field (typing the server's own back, or
    another while a save is in flight, behaves); a push refusal is said once, in the row; segments
    fit on one line at 320 px in Spanish; the zone list is built once per zone; offline, Delete my
    account waits for a connection.
  - Onboarding: the missing-name message follows a switch of language; "Answer each question" goes
    once all are answered. Sign-in: an empty email asks for one.
  - Sign-out and deletion keep this device's language and theme (DECISIONS 2026-12-28).
  - Copy: Your data names video notes; Spanish zone hint reworded; Spanish says "buenas tardes"
    until 21:00 (DECISIONS 2026-12-28); Spanish feelings no longer depend on gender ("Con soltura",
    not "Con ligereza"), and the coach's feed reads "se sintió con soltura" (open for the coach to
    confirm). Week's feelings: five equal columns, glyphs level, 54 px each at 320 px.

- 2026-12-29: onboarding's install step offers the browser's own install dialog ("Install the
  app"), moves on once the app is installed, and says "Continue" where no offer exists (coach's
  test of the live app). DECISIONS 2026-12-29.

- [x] Profile photos (coach's request 2026-12-29; DECISIONS 2026-12-29), branch
      `claude/profile-photo`: the client adds, changes or removes a photo at the top of Me (made on
      the device: a centred 512 square JPEG, no EXIF; the code loads only on a tap); their initial
      shows otherwise. The coach sees it on roster rows and the client's page. Private
      `profile-photos` bucket, `set_my_photo`, reads with each reader's own session (no links), the
      purge, delete-account, retention and Download my data cover it. pgTAP `063`, fuzzed (030),
      Deno, Vitest and `e2e/profile-photo.spec.ts`. After the rls-auditor and reviewer pass: a
      coach sees a photo only once the link is accepted (never on an invite); only a client whose
      coaching is open uploads or sets one; `set_my_photo` takes only a file under 10 minutes old
      (never one the purge may be taking); removing the current file clears `avatar_path` (so
      delete-account works with a photo); no answer
      from `set_my_photo` leaves the file; focus returns after a save; Escape keeps the photo;
      photos downloaded `no-store` and stored `max-age=0`; large pictures opened at most 1536 wide;
      an EXIF Orientation 6 e2e check; the restore script clears photos (not backed up).
- [ ] Profile photos, next: an avatar section in `/styleguide` (needs its own baselines PR and the
      coach's label); the coach to review the privacy notice's new line on photos.
- [x] Coach email updates (2026-12-29; DECISIONS 2026-12-29), branch `claude/coach-email-updates`:
      Notifications at `/coach/notifications`: the address (proved by a 6-digit code; the sign-in
      address needed none at first, see the follow-ups), a daily summary at the coach's time, alerts of a client's first sign-in and
      finished setup, and a test email. Off until the coach turns it on. `coach-notify` (cron every
      15 minutes and the coach's own requests), migration `20270124000000_coach_email_updates.sql`,
      pgTAP `062_coach_email_updates.sql` (130), Deno `_shared/coach_notify_test.ts` (18) and
      `tests/coach_notify_test.ts`, unit `src/coach/notifications/data.test.ts` and
      `scripts/checks/function-copies.test.ts`, e2e `notifications.spec.ts`. No new secret.
  - [ ] The coach: re-read the privacy notice (`docs/PRIVACY.md` §5, the emails line changed), then
        turn the updates on in Notifications and send a test email.
- [x] Coach email updates, follow-ups (2026-12-29; DECISIONS 2026-12-29, follow-ups), branch
      `claude/coach-email-followups`: every address needs a code (the sign-in address too; the button
      fills it in and sends one), an email dropped for its age gives its news back to the next alert
      and summary, and a summary's unheard notes are counted again by their consents when sent.
      Migration `20270125000000_coach_email_followups.sql`; pgTAP 062 now 150.
- [x] Practice demo videos (coach's request 2026-12-29; DECISIONS 2026-12-29), branch
      `claude/practice-videos`: in the practice editor the coach adds a clip, which their browser
      makes an H.264 + AAC MP4 (720p at most, about 1 Mbps, 96 kbps sound, about 8 MB a minute;
      Mediabunny over WebCodecs, loaded only on a choice and left out of the precache) with progress
      and Stop, then watches it and saves; replace, keep and remove as for recordings; "Demo videos: x
      of 500 MB used." in the editor and Usage. Private `practice-video` bucket, `practices.video_path`
      (named only while its file is fresh, 10 minutes), 500 MiB per coach and 850 MiB across every
      bucket (a trigger under a lock), `practice_video_to_play` and `practice-audio-url`
      with `kind: 'video'`, the hourly purge for files no practice names; not backed up. The client
      taps "Watch how" on the practice's sheet: downloaded once, kept on the device (120 MB), plays
      offline after that. Migration `20270127000000_practice_videos.sql`, pgTAP `064` (100), fuzzed
      (030, plan 39), Deno (signing, purge, copies' types: `tests/practice_video_url_test.ts`,
      `tests/storage_copy_test.ts`), Vitest (`src/shared/demoVideo.test.ts`,
      `src/client/today/demoVideo.test.ts`, `WatchHow.test.tsx`, `src/coach/library/save.test.ts`,
      `DemoVideoField.test.tsx`, `encodeVideo.test.ts`), e2e `practice-video.spec.ts` (the real
      encoder on Chromium and WebKit, and a clip WebKit made played on both). Review round: failed
      saves remove only files they made, the 10-minute naming rule against the purge, restores clear
      `video_path`, the room lowered to 500 MiB with 850 MiB across buckets, true LRU on the device,
      `canPlayType` first, HEVC named, and the design review's quieter "Watch how" row. Re-audit:
      the coach's recordings count against the 850 MiB too (clients' files never), and every
      bucket's figure is rounded to whole MiB.
  - [ ] Follow-ups: captions (WebVTT) if the coach wants them; keep an eye on egress (5 GB a month)
        once videos are in use.

- [x] Sign-in arrives drawn (2026-12-29; DECISIONS 2026-12-29), branch `claude/join-lcp` (PR #182):
      `/join` is served as `join.html`, the app's first render there drawn at build in English
      (`scripts/prerender.ts`, `src/app/prerender.tsx`) and adopted in place by React
      (`src/app/drawn.ts`), shown before any script where the saved-theme script finds it right for
      the device (English, not iOS, signed out). A submit before the app arrives is held and sent
      once it does; if the app's code never comes, a line says so with Try again. Lighthouse /join
      0.86–0.90 → 0.96–1.00 locally, LCP 3.6 s → 0.9 s; initial JS 164.4 → 165.2 KB. Unit
      `drawn.test.ts`, `theme-boot.test.ts`, `prerender.test.tsx`, `UpdatePrompt.test.tsx`,
      `scripts/prerender.test.ts`, `scripts/prerender-lang.test.ts`, smoke `/join` (wait, page,
      caching); e2e `join-drawn.spec.ts`, `headers.spec.ts` (`/join` under the policy).

- [x] README with screenshots (2026-12-30), branch `claude/readme`: a root `README.md` for a
      non-technical reader first (what it is, client and coach features with screenshots, privacy
      in plain words, look and feel), then the stack (Mermaid), test lanes and counts, commands,
      releases and a docs index. 40 WebP screenshots in `docs/screenshots/` (about 1.5 MB), made by
      `pnpm build:e2e && pnpm screenshots` (`scripts/screenshots/capture.ts`: the films' demo data,
      plus stand-in photos and a demo video made with ffmpeg). Re-make them after a release.

- [x] Downloads this month, estimated (coach's request 2026-12-30; DECISIONS 2026-12-30), branch
      `claude/usage-downloads`: practice-audio-url and voice-note-url count each file they sign by its
      size (`note_download`, service role; `app.usage_counts` kind `download` with `bytes`); Usage shows
      "About x of 5 GB" with plain words on what it counts, "getting close" from 80%, and the daily
      summary adds a line from 80%. Supabase's real egress meter needs an org-wide access token: not
      stored (the coach's call). Migration `20270129200000_download_estimate.sql`, pgTAP `067` (42),
      fuzz list, Deno (`usage_test`, both signers, `coach_notify_test`, `tests/usage_test.ts`), Vitest
      `limits.test.ts`, e2e `usage.spec.ts`.

- [x] Record a practice in the browser, and the player's last minors (coach's request 2026-12-30;
      DECISIONS 2026-12-30), branch `claude/record-practice`: **Record here** beside Choose a
      recording in the practice editor: why the microphone is asked for, a level meter, Record,
      Pause / Carry on, Stop, Listen, Record again, Keep this take, an optional trim of the quiet at
      either end (AAC packets copied, no second encoding), "no sound reaching the microphone", plain
      lines for a blocked, missing or busy microphone, and tips for a clear recording. AAC in an M4A
      made as it records (Mediabunny over WebCodecs, coach chunk only); where a browser can't make AAC
      (Chrome on Linux, Firefox) it says which can before asking for anything. Size and room checked
      before the upload; an hour at most. Player: one-line failure copy, the track's fill under the
      point's centre and the time by the same second, Listen's glyph muted while loading, a closer
      status line, the retry glyph, the breathing count line reserved, a sheet's colour under an
      upward over-drag, and wide drawings framed 2:1 in the sheet. Unit `silence.test.ts` (with a
      property test), `recordAudio.test.ts`, `illustrations.test.tsx`; e2e `record-practice.spec.ts`
      (a fake microphone: the whole flow on WebKit, which encodes AAC; Chromium on Linux shows the
      "can't" line in its place; blocked and missing microphones, Spanish, no WebCodecs). Initial JS
      unchanged (165.8 KB). The guide film's "Tap the three" cue is left to the films.
      Review round (reviewer and design-critic): the microphone let go when a recorder fails to start
      and before Try again asks again; one recorder at a time (Record waits while one starts); one
      main button keeping the focus; the state announced, the running time beside it unspoken (with
      a still warm point); quiet on its own line, 10 s while recording, 15 s once a voice was heard,
      never while paused (the meter dimmed); an inline "throw away this take?" before Close or Record
      again; an unplugged microphone stops and keeps the take; the trim forced to copy; the stop glyph
      a line drawing; alerts above the buttons, empty lines taking no room; sizes in MB; trim lines
      naming only the side trimmed. Nine new e2e tests (the hour's stop on Playwright's clock, no
      room, a failed trim, an encoder failing part-way, Close mid-take, a recorder failing to start,
      a double press, an unplugged microphone, the confirm), and the room fixture's shape fixed.

- [x] Client guide film at `/guide` (2026-12-30; DECISIONS 2026-12-30), branch
      `claude/guide-video-invite`: the client film re-encoded to 720 × 1280, 9.0 MB, in
      `public/films/` (with poster and captions), served by Pages at no cost and never precached.
      `/guide` is a public lazy route (`src/client/AppGuide.tsx`) on one screen: the words ("Narrated
      by an AI voice"; in Spanish, that the film and its subtitles are in English), the film in the
      height left, and Open the app (from the email) or Back (from the app); a film that can't load
      gives way to a panel with Try again. The invite email links to it in both languages
      (`guideUrl`, from `APP_URL`, `?lang=es` in Spanish); Me has Help → "Watch how the app works".
      Review fixes: layout, failure panel, poster from inside the film, poster out of the image
      cache. Not on onboarding (its last step is the install guide or the reminders question).
      Unit `AppGuide.test.tsx`, `scripts/headers.test.ts`; Deno `invite_email_test.ts`; e2e
      `guide-film.spec.ts`, `me.spec.ts` (Help), `headers.spec.ts` (`/guide` under the policy).

- [x] Weekly check-in questions (coach's request 2026-12-30; DECISIONS 2026-12-30), branch
      `claude/checkin-questions`: on a client's page ("Weekly questions",
      `/coach/clients/<id>/checkin`) the coach sets up to three questions, each a 1–5 scale with two
      end words or a short answer, written in the client's language (the editor names it; five
      suggestions fill in in that language); changed or removed while coaching is open. The client
      answers them in Week's reflection under their own words, offline too (the queued reflection
      carries the answers). The coach sees each question's answers over twelve weeks (a scale as a
      quiet line with the latest and the average, short answers as a list); the brief and its print
      carry the latest week. Answers keep the words they answered. Review round (reviewer,
      rls-auditor, design-critic): a save sends only the answers that changed, leaves the
      reflection alone when only answers changed, and sends each answer on its own (one refused as
      its question changed is skipped, with a calm note); the scale is native radios with its own
      Clear; the week rule on updates too; a question write share-locks the open link; the service
      role only reads and deletes answers; 320 px, legend spacing, the coach's end-word fields, the
      brief's place (after the fortnight, one line an answer), week-placed trend points. Migration
      `20270128300000_checkin_questions.sql` (two tables, guards, export, the reflection reminder),
      pgTAP `065` (85), fuzzed (030), seed (Ana and Lucía), Vitest (`src/shared/checkin.test.ts`,
      `src/adapters/sync-checkin.test.ts`), e2e `week-checkin.spec.ts` and `client-detail.spec.ts`
      ("weekly check-in questions"). Initial client JS 166.1 KB.
  - [ ] Follow-ups: the questions in the coach's email summary, if wanted; a styleguide section for
        the scale row (needs its own baselines PR).

- [x] Progress tab and monthly summary (2026-12-30), branch `claude/progress-tab` (coach approved;
      DECISIONS 2026-12-30): a fifth tab, Today · Week · Progress · Sessions · Me, a lazy chunk with
      its own strings. Level, points and streak moved from Me; twelve weeks as twelve small orbits
      (`src/ui/OrbitWeeks.tsx`); feelings week by week as a line with the most common feeling and a
      gentle trend; past weekly reflections; "Your November" from the 1st to the 7th, then a list of
      past months. Reads only `progress_days`, the client's `feedback` and `reflections` under RLS; no
      new table. Rules in `src/shared/progressView.ts` (100% lines, property tests). Five tabs fit at
      320 px in Spanish. Initial JS 166.0 KB. Unit `progressView.test.ts`, `OrbitWeeks.test.tsx`,
      `Glyph.test.tsx`; e2e `progress.spec.ts` (both projects, axe light and Spanish dark at 320 px);
      `points.spec.ts` reads the facts on Progress (TEST_CHANGES). README screenshots by
      `pnpm screenshots`. Not done: a Today card for the new month (left out on purpose).
      Review round: every day's streak in one pass (`streakByDay`; twelve months of a two-year
      history in about 20 ms, was about a second), a quiet month has no streak, the weeks start at
      the week coaching began, the history error sits in its own section, rest points mask the
      track, tab labels 8 px apart at 320 px, a new Progress glyph, the milestone card says "reached",
      and today scores the same on every screen (`todayRow` keeps the server's rest day).

- [x] Messages between the coach and each client (2026-12-30; DECISIONS 2026-12-30), branch
      `claude/messages`: `public.messages` (one thread per link, plain text ≤ 2,000 characters, written
      while the link is open, read-only after, never edited; read through `mark_messages_read`;
      correspondence, so consent doesn't hide it), in the roster (`unread_messages`, "Message
      waiting"), the export, deletion and retention by cascade. Client `/sessions/messages` (lazy,
      offline queue kind `message`, a dot on Sessions only while unread, from an embedded count in the
      existing coaching read); coach section on the client's page (`…/messages`) with Reply from a voice
      note or reflection. Pushes on the session-reminders run (`claim_message_pushes`), the coach's
      email alert on its own switch (`set_coach_message_alerts`). Initial JS 167.0 KB. pgTAP
      `065_messages.sql` (127) and the fuzz (plan 40), Deno `message_pushes_test.ts` and
      `coach_notify_test.ts`, unit `messages.test.ts`, `queue.test.ts`, `flags.test.ts`, e2e
      `messages.spec.ts` and `client-detail.spec.ts`. Races with ending the link checked by hand.
  - [x] Review rounds (reviewer, rls-auditor, design-critic): unread only while the link is open; a
        message written just before an ending stays in the coach's window (ending trigger); a withdrawn
        invite's own messages in the export; live logs and polite "Sent"; client push "Message from
        your coach"; refused words appended and kept for the page load; the box and Send above the tab
        bar; "Sending…" online; named replies (kind and day, the client's zone for the coach); the coach
        no longer sees "Seen"; pluralised flag, "Notes waiting" column; dark and light bubble edges;
        three type sizes on the empty screens.
  - [x] Send kept above the tab bar after a send (2026-12-30, branch `claude/messages-send-scroll`):
        the screen held the box at the end for one second, and any press (the tap on Send among
        them) ended the hold, so on a loaded WebKit runner a change after the new row landed left
        Send under the bar (main's full lane, PR #193). Now the hold lasts until the client moves the
        page themselves, follows entrances ending, and is set in a layout effect; a scroll the page
        didn't cause (a screen reader's swipe, find in page) lets go (review of #199). New e2e: the
        box followed as the page grows and held through a tap; let go after a wheel, a bare scroll,
        Tab away from the box and Page Up.
  - [ ] Follow-ups: the coach's Messages section has no screenshot in the README yet; a coach-wide
        inbox (all threads) if the coach wants one.

- [x] Guide films' picture on their sound (2026-12-30; DECISIONS 2026-12-30), branch
      `claude/film-av-sync`: the picture trailed the voice by up to 4 s because screencast frames
      that arrived out of order were laid end to end (`scripts/video/timeline.ts` now places each at
      its own stamp); each scene starts when the page gets to it; subtitles are drawn by
      compositor animations, so a busy page can't hold them back; words after a pause start when
      they're said (`whenSaid`). Every render stops if a frame is more than 0.3 s off. Both films
      re-rendered; `public/films/client-guide-en.*` replaced. Unit `timeline.test.ts`,
      `when-said.test.ts`.
- [x] Guide films show this release's features (2026-12-31; DECISIONS 2026-12-31), branch
      `claude/films-new-features`. Client film (2:56): five tabs, weekly questions in Week's
      reflection, Progress with the monthly summary, Messages from Sessions. Coach film (6:03): Reply
      and the Messages thread, Weekly questions, Record here (a stand-in AAC encoder and a fake
      microphone tone at render time), the message alert, and Downloads on Usage. The voice workflow
      and `video:narrate` take line ids, so only the 9 new or changed lines were voiced (3
      requests). Unit `only-lines.test.ts`.

## CI notes

- Mark a PR ready **before** pushing to it, not straight after: two runs started in the same second,
  and the push's run (its event still said draft) cancelled the full-lane one (PR #11).
- The WebKit job installs system libraries from the Ubuntu mirror on every run; a slow mirror once
  pushed it past its 15-minute limit before any test ran (PR #9, passed on re-run). It recurred on
  PR #17, so the Playwright setup action now keeps apt's downloaded packages in a cached folder
  (keyed by runner image and Playwright version) with apt retries and timeouts. Caches saved on a PR
  branch are only visible to that PR, so after a Playwright or runner-image change, run CI once on
  `main` (workflow_dispatch) to fill the shared caches.
- The live tick tests run against the real clock, and the fixture client's day is London's: a run
  at 00:00 UTC (PR #59, 2026-12-18) ticked one day and looked for the sheet on the next. They now
  wait out the last two minutes of London's day before each test.
- [x] Session ended elsewhere (2026-12-22): when supabase-js's refresh is refused (revoked, or the
      account deleted, on another device) it says SIGNED_OUT; the device then drops its push
      subscription, clears its data as signing out does (keeping writes and voice notes not yet sent, under the
      account's own id, as a refused refresh can also be a lost reply or a rate limit), and opens sign-in saying "You were signed
      out on this device" (`sessionEnded` in `src/adapters/auth.ts`, `src/adapters/session-end.ts`).
      A refresh that fails offline keeps the session. The app's own sign-out and account deletion
      are not mistaken for it. e2e `session-ended.spec.ts`

- WebKit e2e flakes (2026-12-30): the first view transition on a fresh CI runner compiled Mesa's
  shaders and held the page for seconds, so whichever test tapped a tab first could miss its 5 s
  (points.spec "leaving Today…"). A `webkit-warm-up` setup project now makes one tab change first.
  Also fixed: a 50 ms clock margin, a tick check hidden by the modal feeling sheet, and an Escape
  pressed before the feeling sheet had registered (DECISIONS 2026-12-30, TEST_CHANGES).

## Diagnoses (failures after 3 attempts)

None yet.
