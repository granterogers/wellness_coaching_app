# Build brief v3: Grant Rogers Wellness, client & coach PWA

You are Claude Code, building a production-quality PWA for my 1:1 wellness coaching practice, autonomously, end to end. Read this entire brief first. Then write `docs/PLAN.md` (phases, tasks, risks) and `PROGRESS.md` (a living checklist) before writing any code.

---

## 0. Operating rules

1. **One batch of questions, then work on your own.** Ask everything in §22 in ONE message. After that, stop only for things only I can do (accounts, secrets, DNS records). Tell me exactly what you need, and keep working on everything else in the meantime.
2. **£0/month is absolute.** If anything would cost money (a paid plan, overage, paid API, larger runners), stop and ask first.
3. **Plan → build → verify for every task.** Every task ends with a pass/fail check (a test, a script or a screenshot review). Never declare something done because it "looks right".
4. **Keep your context small.** `CLAUDE.md` stays under 200 lines; detail lives in `docs/` and is imported with @. Use subagents: research, independent code review (`.claude/agents/reviewer.md`), RLS/security review (`rls-auditor.md`) and design critique (`design-critic.md`). Update `PROGRESS.md` after every task so you can resume after /clear or compaction.
5. **Never weaken tests to go green.** You may not delete or skip tests, add `.only/.skip/.fixme/test.fail`, lower coverage, Lighthouse or axe thresholds, loosen RLS assertions, add retries, or update visual baselines to hide a regression. If a test is genuinely wrong, record why in `docs/TEST_CHANGES.md` and in the PR description. The `test-integrity` job enforces this (§19.7).
6. **Read CI yourself.** Use `gh run watch`, `gh run view --log-failed` and the downloaded artifacts, and fix root causes. Make at most 3 attempts on the same failure; then write a diagnosis in `PROGRESS.md` and move on.
7. **Check platform facts at build time** with a research subagent, and record the results in `docs/DECISIONS.md`. Limits and APIs below were checked in December 2026 but can change.
8. **Conventional Commits**, small PRs, one concern each.

---

## 1. Who I am and what this is

- I'm Grant Rogers, a "scientist turned practitioner". I run private, customised 3–6 month coaching programmes for people in demanding careers (men and women equally). Practices: yoga, meditation, breathwork, mantra, mobility, stretching, strength (7 types).
- Public website: https://grantrogerswellness.com. It's an Astro + Tailwind v4 site on GitHub Pages, repo `granterogers/wellness_coaching`, in English and Spanish with a flag switcher. The app must look like it belongs to that site.
- I work on Windows. I'm comfortable with GitHub and have shipped Next.js + Supabase before.
- **The product:** clients open a calm, beautiful app, tick off today's practices, say in one tap how they feel (with an optional note or voice note), and see when our next session is. I see it all in a coach view, so I can spot who needs attention.
- **Core principle:** logging is the last breath of the practice. Completion plus feeling takes about 3 seconds. Feedback is never required to count a completion.

---

## 2. Fixed decisions and checked platform facts

- **Stack:** Vite + React + TypeScript (strict) single-page app, static build, ready to wrap in Capacitor later through adapters (push, haptics, recording, storage). React Router, TanStack Query (persisted to IndexedDB), Zod, Tailwind v4, Radix (shadcn/ui only as a starting point, fully restyled), Motion, Vaul, vite-plugin-pwa (injectManifest), react-i18next.
- **Supabase Free, London (eu-west-2), on a separate Supabase account with two projects:** `prod`, and `staging` (fake data only, used by PR previews). Postgres + RLS, Auth (email OTP), Storage, Edge Functions, pg_cron + pg_net, Realtime, Vault. Design within these limits:
  - 500 MB database, 1 GB storage, 5 GB egress;
  - Edge Functions: 2 s CPU, 256 MB memory, 150 s wall clock; 500k invocations a month;
  - Realtime: 200 connections, 100 messages a second;
  - projects pause after 1 week without activity; no automatic backups.
- **Hosting: Cloudflare Pages (free)** at `app.grantrogerswellness.com`.
  - The domain stays at GoDaddy with its DNS unchanged. Add the custom domain in the Pages project, then I add one CNAME record at GoDaddy: `app` → `<project>.pages.dev`. Put the exact steps in `docs/SETUP.md`.
  - Deploy only with `wrangler pages deploy` from GitHub Actions (direct upload). **Do not connect the Pages project to Git**, so nothing reaches production without passing the tests.
  - Free plan: 500 deploys a month; static requests are free and unlimited.
- **Email:** Resend Free (3,000 a month, 100 per UTC day) as Supabase's custom SMTP, and for invite and session emails, sent from a verified subdomain (ask me which). Set Supabase's auth email rate limit to 60 an hour.
- **Booking:** Calendly Free. API v2 and webhooks are available on Free (re-check); 50 requests per user per minute.
- **Repo: private** on GitHub Free: `granterogers/wellness_coaching_app` (already created; this brief is its first commit). Branch protection and rulesets are **not enforced** on private Free repos, so the pipeline must gate itself (§20.3), and it must stay within the 2,000 free Actions minutes a month (§19.8).
- **No server-side app code.** The browser talks to Supabase with RLS as the security boundary. Privileged work runs in Edge Functions or `SECURITY DEFINER` functions (with `set search_path = ''`). The service-role key never goes in the front end or the repo.
- Every table has RLS, explicit policies and pgTAP tests. All schema changes are Supabase CLI migrations. Bilingual from day one.

---

## 3. Architecture

- `src/app` (routes), `src/client/**`, `src/coach/**` (lazy-loaded; client code must never import it, enforced by ESLint `no-restricted-imports` plus a bundle check that no coach chunk loads on `/today`), `src/shared/**` (pure, unit-tested domain logic: cadence, consistency, rest days, flags, time zones), `src/adapters/**` (web now, Capacitor later).
- `supabase/` (migrations, `seed.sql`, `tests/`, `functions/` with `_shared/`), `e2e/`, `load/` (k6), `scripts/` (`configure-auth.ts`, `gen-vapid.ts`, `make-coach.sql`, backup, restore).
- Edge Functions:
  - `invite-client`, `delete-account`;
  - `send-reminders`, `session-reminders`;
  - `calendly-webhook` (`verify_jwt = false`, checked by HMAC signature), `sync-calendly`;
  - `ics` (`verify_jwt = false`, checked by hashed token).

  "Download my data" is built in the browser.

---

## 4. Repo setup and guardrail files

- **`CLAUDE.md` (under 200 lines):** commands (dev, fast and full tests, db reset, e2e), hard rules, and @imports of `docs/design-direction.md` (§14), `docs/ARCHITECTURE.md` and `docs/TESTING.md`. The hard rules:
  - design tokens only: no raw hex or arbitrary px outside `tokens.css`;
  - client code never imports coach code;
  - every new table gets RLS + pgTAP;
  - every copy key exists in both languages;
  - mobile-first;
  - never weaken tests.
- `docs/SETUP.md` (numbered manual steps for me, written for a non-expert), `docs/PRIVACY.md`, `docs/DECISIONS.md`, `docs/TEST_CHANGES.md`, `PROGRESS.md`, `.env.example`.
- **`.claude/settings.json` hooks:**
  - **PostToolUse:** runs Prettier and ESLint on edited files.
  - **PreToolUse:** blocks edits to `.github/workflows/test-integrity.yml`, to coverage, Lighthouse and axe thresholds and to `e2e/__baselines__/**`, and blocks deleting test files unless a reason is recorded in `docs/TEST_CHANGES.md`. Also denies reading `.env*`.
  - **Stop:** runs the fast test lane locally.

---

## 5. Authentication: invite-only, email + 6-digit code

- **Config as code:** `supabase/config.toml` sets `enable_signup = false`, `[auth.email] otp_length = 6` and `otp_expiry = 600`, plus custom templates. Newer hosted projects may default to 8-digit codes. `scripts/configure-auth.ts` applies the same settings to prod and staging through the Supabase Management API: sign-ups off, OTP 6 digits / 600 s, branded templates, SMTP, rate limit 60 an hour, `site_url` and the redirect allow-list. A smoke test checks these settings.
- The "Magic link or OTP" and "Confirm sign up" templates both show `{{ .Token }}` large and first, branded, in both languages. Don't rely on links: on iPhone a link opens Safari, not the installed app.
- **Invite flow:**
  1. I enter the client's name, email, language and timezone, then press Invite.
  2. `invite-client` checks that the caller is the coach at AAL2 (2FA passed), calls the admin `createUser({ email, email_confirm: true })`, inserts `profiles` (role `client`) and `coach_clients` (status `invited`), and sends a branded invite through Resend in the client's language, linking to `https://app.grantrogerswellness.com/join#email=…` (in the URL fragment, so the email stays out of logs). Re-inviting resends without creating duplicates.
  3. **The iPhone order matters.** Home Screen web apps keep their storage separate from Safari, so a sign-in in a Safari tab doesn't carry over to the installed app. `/join` detects the platform:
     - **iOS Safari tab:** show the "Add to Home Screen" guide first, then "Open the app from your Home Screen". The client enters their email and code there.
     - **Android or desktop:** go straight to the code.
  4. "Send me a code" calls `signInWithOtp({ email, options: { shouldCreateUser: false } })`.
  5. A single 6-digit input: `inputmode="numeric"`, `autocomplete="one-time-code"`, auto-advance, paste, auto-submit, resend after 60 s.
  6. First sign-in leads to onboarding, and the status becomes `active`.
- **Errors:** use the same wording for an unknown email and for other failures, so nobody can discover who is a client: "If you've been invited, a code is on its way. Not arrived? Contact Grant."
- **Coach:** role set by `scripts/make-coach.sql`. TOTP 2FA is required (it's free on Supabase). Coach RLS policies require `(auth.jwt()->>'aal') = 'aal2'`.
- Signing out clears that user's IndexedDB queue and caches.

---

## 6. Data model

- `profiles(id → auth.users ON DELETE CASCADE, role coach|client, full_name, locale en|es, timezone (IANA), reminder_time null, avatar_path, created_at)`
- `client_settings(client_id PK, rest_days_per_week default 2, reminders_enabled, theme system|light|dark)`
- `coach_clients(coach_id, client_id, status invited|active|paused|ended, invited_at, started_on, ends_on, PK(coach_id, client_id))`
- `consents(id, user_id, kind health_data|voice_notes|reminders, granted, policy_version, granted_at, withdrawn_at)`: append-only, with the current state available through a view.
- `screenings(client_id PK, has_injury, has_condition, is_pregnant, details, policy_version, created_at)`: the client can insert and read their own; the coach can read.
- `practices(id, coach_id, type (7 types), title_en, title_es, instructions_en, instructions_es, duration_min, media_url, is_template, archived_at)`
- `programmes(id, coach_id, client_id, title, starts_on, ends_on, status)`
- `coach_notes(id, coach_id, client_id, programme_id null, body, created_at)`: coach only. RLS works on rows, not columns, so private notes **never** sit on tables clients can read.
- `programme_items(id, programme_id, practice_id, cadence daily|weekdays|specific_days|times_per_week, days_of_week int[], times_per_week, time_of_day, sort_order, valid_from, valid_to null)`: once an item has a completion it can't be edited; end-date it and insert a new one (a trigger enforces this). For `times_per_week`, show the item on Today until N are done in that ISO week.
- `completions(id, client_id, programme_item_id, scheduled_for date (client-local), tz, status done|partial, completed_at, client_generated_id uuid UNIQUE, UNIQUE(client_id, programme_item_id, scheduled_for))`: upsert partial → done; never duplicate.
- `rest_days(client_id, local_date, PK(client_id, local_date))`: rest is per day, not per practice. A trigger enforces the allowance per ISO week (Monday start).
- `feedback(id, completion_id UNIQUE, client_id, mood 1–5, note, created_at)`
- `voice_notes(id, feedback_id null, client_id, storage_path, duration_sec ≤ 120, mime_type, heard_by_coach_at, created_at)`
- `reflections(id, client_id, week_start, mood, text, UNIQUE(client_id, week_start))`
- `sessions(id, coach_id, client_id, starts_at timestamptz, ends_at, status scheduled|cancelled|completed|superseded, meeting_url, source calendly|manual, calendly_event_uri, calendly_invitee_uri UNIQUE null, rescheduled_from null)`
- `session_notes(session_id PK, coach_id, body)`: coach only.
- `push_subscriptions(id, user_id, endpoint UNIQUE, p256dh, auth, user_agent, created_at, last_success_at)`
- `notification_log(user_id, kind, local_date, ref_id null, sent_at, UNIQUE(user_id, kind, local_date, ref_id))`: guarantees at most one reminder per day, even when cron runs overlap or retry.
- `calendar_tokens(user_id PK, token_hash, created_at, rotated_at)`
- `webhook_events(id, source, dedupe_key UNIQUE, received_at, processed_at, error)`

**RLS:**
- Clients have full access to their own rows, except coach-only tables.
- The coach reads linked clients by status: `invited` (profile and status only), `active`, `paused`, and `ended` (read-only until retention deletes it).
- The coach writes programmes, items, practices, sessions, `coach_notes` and `session_notes`. Marking a voice note as heard goes through a `mark_voice_note_heard(id)` RPC, because RLS can't limit writes to a single column.
- Withdrawing health-data consent hides that client's data from coach views and pauses logging.

**Storage:** private bucket `voice-notes`, path `{client_id}/{uuid}.{ext}`, with policies using `storage.foldername(name)[1] = auth.uid()::text`. The coach can read through a linked-client check. Signed URLs last at most 10 minutes.

**SQL helpers:**
- `todays_items(client_id, local_date)`;
- `consistency(client_id, from, to)`, with rest days left out of the denominator;
- view `coach_client_summary`;
- `export_my_data()`.

---

## 7. Attention flags (coach roster)

- No activity for 2 or more local days.
- 7-day mood average more than 1.0 below the 28-day average (with at least 3 data points).
- Completion below 50% in the ISO week, checked from Wednesday onward.
- An unheard voice note.
- Consent withdrawn.
- Invite not accepted after 3 days.

Each flag has a unit test and a seeded example.

---

## 8. Client app

Mobile-first, one job per screen, touch targets of 44 px or more, bottom tabs **Today · Week · Sessions · Me**.

**Onboarding (under 2 minutes):**
1. Welcome in my voice, with my photo.
2. Name, language and reminder time.
3. Explicit health-data consent: not pre-ticked, voice notes as a separate optional toggle, stored with `policy_version`.
4. Short health screening (injury, condition, pregnancy, plus optional text) and the "coaching, not medical treatment" disclaimer.
5. Install guide if the app isn't running standalone.
6. When standalone, "Turn on gentle reminders" requests notification permission on tap, and the app calls `navigator.storage.persist()`.
7. Land on Today.

**Today:**
- Serif greeting, mono label `DAY 23 · 90`, the orbit motif, and practice cards (icon, title, duration, time of day; tap for instructions and media).
- **Tick:** tap → haptic adapter (10 ms on Android; nothing on iOS) → 600 ms orbit fill → a Vaul sheet asks "How do you feel?".
  - Five glyphs with labels **Heavy · Flat · Steady · Light · Radiant** / **Pesado · Apagado · Estable · Ligero · Radiante**, stored as 1–5.
  - One tap saves and closes the sheet.
  - Collapsed below: "Add a note" and a microphone button.
  - The sheet closes itself after 5 s idle (the timer pauses while the client interacts). The completion is already saved.
- "Partial" through long-press or an overflow menu. "Rest day" applies to the whole day.
- An undo snackbar for 5 s.
- Every write is optimistic, queued in IndexedDB with `client_generated_id`, and replayed when the app opens, comes back online, or becomes visible again.

**Voice notes:**
- Ask for microphone permission on the first tap ("Only Grant hears this.").
- Record as `audio/mp4` (AAC) wherever `MediaRecorder.isTypeSupported` allows, otherwise `audio/webm;codecs=opus`. iPhones before iOS 18.4 can't play WebM/Opus, so this order maximises playback. Use 32–64 kbps and store the real MIME type.
- Pulsing ring, timer, cancel and send buttons, 2-minute cap. Save locally, then upload in the background with retries.

**Week:**
- 7-day rings and per-practice ticks, with the weekly reflection from Friday.
- Show consistency in words ("5 of the last 7 days", "82% this month"). No red, no X marks, no guilt.
- After a gap: "Welcome back. Today's practice is ready."

**Sessions:**
- Next-session card: client's timezone, countdown, join link, `.ics` download.
- Book / Reschedule opens Calendly with name and email pre-filled.
- Calendar subscription (`webcal://`).
- Past sessions.

**Me:**
- Language (UK and Spanish flags), reminder time, notifications, timezone, theme.
- Privacy: view and withdraw consents.
- **Download my data:** a ZIP built in the browser with fflate, containing JSON from `export_my_data()` plus audio fetched through signed URLs. Zipping audio inside an Edge Function would hit the 2 s CPU limit.
- **Delete my account:** confirm twice, then `delete-account` deletes files through the Storage API (SQL deletes leave files behind), then rows, then the auth user.
- Sign out.

---

## 9. Push reminders

- **Library:** `jsr:@negrel/webpush` (Web Crypto only). `npm:web-push` can fail in Supabase's Deno runtime, so spike negrel in Phase 1 and fall back to `npm:web-push` only if negrel fails. `scripts/gen-vapid.ts` outputs keys in both base64url and JWK.
- **Payload:** one JSON object with the classic fields `{title, body, url, badge}` and the Declarative Web Push fields `{"web_push": 8030, "notification": {title, body, navigate (absolute URL), lang, tag}, "app_badge": n}`, no larger than 4,096 bytes (tested). In the service worker, `push` shows the notification and sets the badge on browsers without declarative push, and `notificationclick` opens `/today`.
- **`send-reminders`** runs every 15 minutes (pg_cron → pg_net, authenticated with a secret stored in Vault). It sends one gentle push in the client's language to each client who:
  - has their local reminder time inside the current window;
  - still has practices left today;
  - has no `notification_log` row for today.
- **Other reminders:**
  - weekly reflection, Sunday 18:00 local time;
  - sessions, 24 hours and 1 hour before, by push and by Resend email.
- A 404 or 410 response deletes the subscription.
- iOS: push only works after Home Screen install and a tap-triggered permission request. Explain this kindly in the app.

---

## 10. Coach app (`/coach`, gated by role and AAL2)

Desktop-first and dense. Numbers in IBM Plex Mono with tabular figures.

- **Roster,** sorted by flags: name, programme day (D23/90), 14-day completion and mood sparklines, last active, next session, unheard voice notes. Realtime on completions, feedback and voice notes (one channel).
- **Client detail:**
  - heatmap; mood line with programme changes marked; completion rate per practice;
  - feed, with a 1×/1.5× voice-note player that checks `canPlayType` and offers a download fallback, and "mark heard";
  - printable pre-session brief;
  - private session notes.
- **Programme editor:** cadence, time of day, drag to reorder (with a keyboard alternative), versioned items.
- **Practice library:** English and Spanish text, templates.
- **Clients:** invite, resend, pause, end.
- **Sessions:** Calendly-synced plus manual.
- **Usage panel:** database and storage size, emails sent today, function invocations.

---

## 11. Calendly integration

- **Booking:** link or inline embed with name, email and `utm_content=<client_id>` pre-filled.
- **`calendly-webhook`** (user-scope subscription; personal access token with `webhooks:write` and `scheduled_events:read`):
  - Verify the `Calendly-Webhook-Signature` header (HMAC-SHA256 of `"<t>." + raw body`, 5-minute tolerance, constant-time compare).
  - Deduplicate on `payload.uri + event`, and return 2xx fast.
  - Process events in any order:
    - `invitee.created` upserts by `calendly_invitee_uri`, linking `old_invitee` to `rescheduled_from`;
    - `invitee.canceled` with `rescheduled: true` marks the old session `superseded`; otherwise it marks it `cancelled`.
  - Match the client by email (case-insensitive). Unknown emails go to an "unmatched" list in the coach view.
- **`sync-calendly`** runs every 30 minutes: it reads the next 60 days, makes at most 50 requests a minute, reconciles differences, and re-creates the webhook subscription if Calendly disabled it after 24 hours of failures. Store the signing key when the subscription is created, because it can't be read back later.
- A manual "Add session" form. Unique keys and tests make sure there are no duplicates.
- **`ics` feed** at `/functions/v1/ics/{token}.ics`:
  - 32 random bytes per token; only the SHA-256 hash is stored;
  - rotate or revoke from Me;
  - generic event titles;
  - `Cache-Control: private, max-age=900`.

---

## 12. PWA and offline (Cloudflare Pages)

- **Manifest:** name "Grant Rogers Wellness", short name (§22), `id` and `start_url` `/today`, scope `/`, standalone, brand theme and background colours, icons 192/512/maskable plus an apple-touch-icon, screenshots. iOS meta tags and `apple-touch-startup-image` splash screens in light and dark.
- **Service worker** (injectManifest, Workbox):
  - precache the app shell;
  - `navigateFallback` to `index.html`, with `/functions/` on the denylist;
  - runtime-cache fonts and images;
  - never cache Supabase API responses.
- **Updates:** `registerType: 'prompt'`, a toast saying "A fresh version is ready" that calls `updateSW(true)`, and an update check on `visibilitychange`.
- **Pages routing and headers:**
  - **Routing:** don't ship a top-level `404.html`, so Pages serves `index.html` for unknown routes (single-page app mode).
  - **`_headers`:** long cache for hashed assets; `no-cache` for `index.html` and `sw.js`; a Content Security Policy allowing only Supabase and Calendly; `Referrer-Policy`, `X-Content-Type-Options`, and `Permissions-Policy` allowing the microphone for self only.

---

## 13. Accessibility

- WCAG 2.2 AA.
- Visible, brand-styled focus rings and labelled controls.
- Screen-reader text for the glyphs and the orbit (e.g. "3 of 5 practices done").
- rem-based type that respects the user's text size.
- `prefers-reduced-motion`: the orbit fills instantly and the breathing idle is off.
- Colour is never the only signal.

---

## 14. Visual design: a $1M feel without templates

Write the full spec to `docs/design-direction.md`.

**Source of truth:** clone `granterogers/wellness_coaching`, copy `src/styles/tokens.css` and the self-hosted fonts (Newsreader, Hanken Grotesk, IBM Plex Mono), and read `design/CHOSEN.md` and `knowledge/design-system.md`.

- **Light, "Sage & Saffron":** bg `#ECEDE4`, alt `#E1E5D6`, ink `#1F2A24`, muted `#56615A`, rule `#CDD2C2` / `#7D877E`, accent `#3F5F4A` with text on it `#F4F2EA`, warm `#E3A63E`, night `#22302A`, tints `#D7DFCB #F1DDAF #E9E0CC #D6E0DD #EED6A2 #CBD5BE`.
- **Dark, "Moss & Honey":** bg `#1D2420`, alt `#252E29`, ink `#EFE8D8`, muted `#AEB3A6`, rule `#34403A`, accent `#E2B65C` with text on it `#1D2420`.
- Follow the device's light/dark setting by default, with a switch in Me.
- There are seven practice types but six tints. Propose a seventh tint harmonised in OKLCH, show it in `/styleguide`, flag it for me, and carry on.

**Direction: "lab notebook × meditation room".**
- Warm, not clinical. 85–90% neutral surfaces.
- No noise: no grid textures, figure captions, section eyebrows or decorative diagrams.
- Reuse the website's fine-line breath pacer and body-scan style for the orbit, practice icons and mood glyphs: 1.25 px stroke at 24 px, round caps and joins.
- **Signature motif: orbit rings** from the atom logo. Each day is a ring, each practice an electron that lights up when completed, and a week is concentric rings. Hand-built SVG, and it replaces progress bars everywhere.

**Type:**
- **Newsreader:** greetings, titles and prompts (display 34/40, title 26/32, prompt 20/28, −0.01em).
- **Hanken Grotesk:** UI and body (body 17/26; never below 16 px in inputs, to avoid iOS zoom; secondary 15/22; caption 13/18).
- **IBM Plex Mono:** data only, tabular figures, labels 12/16 uppercase at +0.06em.
- At most 3 sizes per screen. Preload fonts, with metric-matched fallbacks.

**Spacing and shape:** 4 px base, scale 4/8/12/16/24/32/48/64, 20 px gutters on mobile. Radius: cards 20, controls 14, sheets 28. 1 px hairline rules. One soft elevation token, for sheets only.

**Motion tokens:**
- instant 90 ms (press, scale 0.97);
- quick 180 ms (fades, toasts);
- standard 320 ms `cubic-bezier(0.2, 0, 0, 1)` (route changes);
- gentle 600 ms orbit fill (spring: stiffness 120, damping 20, mass 1);
- breathing idle 5.5 s (inhale 2.2 s / exhale 3.3 s, scale 1 → 1.03).

Route changes use View Transitions where supported, otherwise a cross-fade with an 8 px rise. Choreography: the orbit point lights → the ring fills → the sheet rises 150 ms after the fill begins. Reduced motion uses opacity only. An optional completion bell, off by default; I'll record my own, so leave a slot for the file.

**iOS / native polish (each item tested):**
- `viewport-fit=cover` with `env(safe-area-inset-*)`, and `100dvh`.
- `overscroll-behavior: none` on the root and inner scrollers.
- No tap highlight; `touch-action: manipulation`.
- `theme-color` per scheme; status-bar style matched to the theme; startup images.
- No hover-only affordances; `:active` states within one frame.
- Tab bar 49 px plus the safe area.
- Sheets track `visualViewport`, so the keyboard causes no layout jump.

**Dark mode craft:**
- Never pure black.
- Elevation means a lighter surface, not a shadow.
- Honey desaturated 5% for large fills; images dimmed 8%.
- Every token pair at least 4.5:1 for text and 3:1 for UI, tested.

**Component state matrix in `/styleguide`:** default, hover (desktop), pressed, focus-visible, disabled, loading (brand-tone skeleton, 1.6 s shimmer), empty (real copy plus a line illustration), error (calm copy, retry) and offline (queued indicator). Show each in both themes and both languages; Spanish runs about 20% longer, with no truncation.

**Copy:** warm, short, never guilt-inducing, never gamified; in my voice; British English and neutral Spanish (tú). Write real empty states ("No practices today. Rest is practice too.").

**Bans:** default shadcn look, Inter, purple or blue gradients, glassmorphism, 3D blobs, stock illustrations or photos, confetti, badges, streak flames, emoji in the UI, red for a missed practice, card-grid dashboards on client screens, more than one accent per screen. Use placeholders sized for my own photography.

**Design review loop:** after each UI task, the `design-critic` subagent opens the page with Playwright at 390×844, 412×915 and 1440×900, in both themes and both languages.
1. It saves screenshots to `artifacts/design-review/`.
2. It scores them against `docs/design-direction.md` (type, rhythm, alignment, contrast, motion, copy, bans) and lists issues worst-first.
3. It compares them with screenshots of grantrogerswellness.com for brand fit.
4. You fix the issues and repeat until nothing above "minor" remains.

Deploy `/styleguide` to a staging preview and send me the link as an FYI; don't wait for me.

---

## 15. Privacy and GDPR (health data)

- Explicit, versioned consent; withdrawing is as easy as giving. Data hosted in the UK.
- Export and deletion (rows and storage), tested end to end.
- A daily retention job deletes:
  - voice notes within 24 hours of voice-note consent being withdrawn;
  - all of a client's data 12 months after their programme ends, with an export reminder sent 30 days before.
- No third-party analytics and no client data in logs.
- `docs/PRIVACY.md` contains:
  - the record of processing;
  - the processors (Supabase, Cloudflare, Resend, Calendly) and their DPAs;
  - a DPIA template filled in for this app;
  - a checklist for me: ICO fee, 2FA on every account, advice on an EU representative under Article 27;
  - the privacy notice in English and Spanish, for me to review;
  - the disclaimer.

---

## 16. Free-tier safety and backups

- **Nightly (GitHub Actions):** `supabase db dump` (roles, schema, data) of prod, encrypted with age (public key in the repo, private key only with me), kept as an artifact for 14 days. Private repos get 500 MB of artifact storage, so add a size guard at 400 MB. This activity also stops the project pausing.
- **Weekly:** an encrypted sync of voice notes (`pg_dump` doesn't include Storage files).
- **Monthly:** a restore drill into staging.
- Limits documented, alongside the usage panel.

---

## 17. Out of scope

Payments, chat, transcription, video hosting, a programme marketplace, a native app (stay Capacitor-ready).

---

## 18. Seed data

- 1 coach.
- 5 clients:
  - active, English, London;
  - active, Spanish, Madrid;
  - invited only;
  - Goa (UTC+5:30);
  - Mindelo (UTC−1, no summer time).
- 14 practices across all 7 types, with mixed cadences.
- 6 weeks of history, including a 3-day gap, rest days, voice notes in both MIME types, and sessions including a reschedule chain.

---

## 19. Automated QA in GitHub Actions (Ubuntu runners only)

### 19.1 Environment
- Local Supabase in each run: `supabase start -x studio,imgproxy,vector,logflare`, then migrations and seed.
- OTP codes read from the local Mailpit API; real email is never sent from tests.
- **Mocks:**
  - Calendly fixtures signed with a test key;
  - Resend;
  - a Web Push receiver that decrypts and records payloads.
- **Clock control:** Playwright `page.clock` plus a test-only `app.now_override()` SQL setting that doesn't exist in production. Use it to simulate the next day, a 2-day gap, Sunday evening, summer-time changes and the four time zones.

### 19.2 Test layers
1. **Static:** tsc strict, ESLint (including import boundaries), Prettier, i18n key parity, no raw hex/px outside tokens, bundle budget (client initial JS ≤ 170 KB gzipped; no coach chunk on `/today`).
2. **Unit (Vitest):** at least 90% coverage on `src/shared/**`, plus property-based tests (fast-check) for cadence and consistency rules.
3. **pgTAP:** RLS isolation for every table and for storage:
   - client A vs client B;
   - coach-only tables;
   - an unlinked coach;
   - invited and ended (read-only) clients;
   - withdrawn consent;
   - a coach without 2FA (AAL1) denied.

   Plus constraint tests, and RLS fuzzing over a random actor/table/operation matrix that asserts zero cross-client access.
4. **Edge Functions** (Deno test + `supabase functions serve`):
   - invite;
   - Calendly signature, duplicate, out-of-order, reschedule and cancel;
   - reminders: window, summer-time change, one per day under concurrent runs;
   - ICS, delete, retention;
   - push payload size and decryptability.
5. **End-to-end human journeys (Playwright):** iPhone 15 WebKit, Pixel 7 Chromium and desktop Chromium, with coach and client contexts running at the same time and a fake media stream.
   - invite → code → onboarding, including the iOS install-first step;
   - programme → Today, in the client's language;
   - tick → feeling → note → voice note → the coach sees each one live → plays it → marks it heard;
   - double tap, two devices, and offline ticks then reconnecting ⇒ exactly one completion each;
   - flaky network (30% of requests aborted, offline toggles) ⇒ no duplicates;
   - +2 days ⇒ flag on the roster and kind copy for the client;
   - rest day ⇒ consistency % unchanged;
   - Calendly fixtures ⇒ next session, reschedule, cancel, ICS;
   - reminder ⇒ exactly one push in the right language;
   - preferences remembered;
   - export ⇒ delete ⇒ files gone and the client can't sign in;
   - security negatives: tampered JWT, other clients' IDs, direct storage paths.
6. **Installability** (replaces the Lighthouse PWA category, which Lighthouse removed in version 12): manifest fields and icons valid, the service worker registers and controls the page, `/today` reloads offline, the update prompt works.
7. **Accessibility:** axe-core on every screen in both languages and both themes, with zero serious or critical issues; keyboard-only coach flows.
8. **Visual regression:** light/dark × EN/ES × mobile/desktop.
   - Stability: animations off, wait for `document.fonts.ready`, fixed clock and seed, Linux baselines only, `maxDiffPixelRatio` 0.001.
   - Baselines are updated only through a labelled PR.
9. **Lighthouse CI (mobile):** performance ≥ 90, accessibility ≥ 95, best practices ≥ 95.
10. **Load test (k6 against local Supabase; heavy lane), thresholds: p95 < 300 ms, errors < 0.5%, zero duplicates, zero RLS violations:**
    - 500 simulated clients over 10 minutes (open Today → tick → feeling → note);
    - 50 coach roster refreshes;
    - a spike of 200 concurrent ticks in 10 seconds.
11. **90-day simulation (heavy lane):** time-travel one client through a full programme (gaps, rest days, a summer-time change, a mid-programme edit, a timezone change), checking consistency, flags, reminder counts and retention.
12. **Mutation testing** (Stryker on `src/shared/**`, heavy lane): score ≥ 70%.
13. **Security:**
    - `npm audit --audit-level=high`;
    - Dependabot;
    - gitleaks secret scanning (CodeQL and GitHub push protection aren't free on private repos, so gitleaks covers this);
    - `supabase db lint` and Supabase advisors on staging.
14. **Production smoke test** after deploy, with automatic rollback (§20.2).

### 19.3 Flaky tests
Zero retries. A test that fails intermittently can be quarantined only with an issue and a `docs/TEST_CHANGES.md` entry, and no release can ship while any test is quarantined.

### 19.4 Reports
Playwright HTML report, traces, videos and screenshots, k6 summary, coverage, and axe and Lighthouse results, as artifacts and job summaries. A combined report is attached to every GitHub Release.

### 19.5 Lanes
- **Fast** (layers 1–2, under 4 minutes): every push.
- **Full** (layers 1–9, sharded, under 15 minutes): PRs marked ready, and `main`.
- **Heavy** (layers 10–13): weekly, and before every release.

### 19.6 Caching
pnpm store, Playwright browsers, Deno cache. `concurrency: cancel-in-progress` per branch.

### 19.7 `test-integrity` job (cannot be skipped; deploy jobs depend on it)
Fails if any of these happen:
- the test count drops;
- `.only`, `.skip` or `.fixme` appear;
- thresholds change or retries are added;
- tests or baselines change without a `docs/TEST_CHANGES.md` entry.

### 19.8 Minutes budget (private repo)
- Aim for under 1,500 minutes a month out of the free 2,000.
- Each job summary prints the minutes used this month (via the GitHub API).
- Above 1,600, pause the full lane on non-release PRs and run the fast lane only.

---

## 20. Releases and deployment

### 20.1 Previews
Each PR builds against staging and runs `wrangler pages deploy dist --branch=pr-<n>`, then posts the preview URL (`pr-<n>.<project>.pages.dev`) as a PR comment. Preview URLs are public, so staging only ever holds fake data.

### 20.2 Releases
1. release-please on `main` maintains the release PR.
2. When it's merged, **the same workflow run**, gated on `steps.release.outputs.release_created`, re-runs the full and heavy lanes on that commit. Releases created with the default token don't trigger other workflows, so the deploy must happen in this run.
3. Then it deploys:
   1. `supabase db push` to staging, then a smoke test, then prod;
   2. Edge Functions;
   3. `wrangler pages deploy` to the production branch.
4. Production smoke test: a dedicated smoke account signs in, Today loads, the service worker installs, functions respond and headers are correct.
5. On failure: roll back to the previous Pages deployment through the Cloudflare API, and open an issue.

Migrations follow expand/contract, so rolling back the app is always safe. Reports are attached to the GitHub Release.

### 20.3 Self-gating (needed because the repo is private)
- Production deploy jobs `needs:` every test job and `test-integrity` in the same run.
- No other workflow or trigger deploys to production.
- The Cloudflare and Supabase deploy credentials exist **only** as GitHub Actions secrets scoped to a `production` environment used by those jobs, and never on any machine.
- A manual `workflow_dispatch` re-runs the full suite before deploying.

### 20.4 Secrets
Only in GitHub and Supabase secrets, all listed in `docs/SETUP.md`.

---

## 21. Definition of done and hand-over

All lanes green on the release commit, with no quarantined or retried tests. Production deployed and smoke-tested. One backup and one restore drill passed. Then send me **only**:
- the client URL: `https://app.grantrogerswellness.com`;
- the coach URL: `https://app.grantrogerswellness.com/coach`;
- the GitHub Release link;
- the test report link;
- any manual steps still open;
- a 10-minute iPhone checklist: install, sign in with a code, reminder permission, tick + feeling + voice note, test push, play an Android-recorded note (iOS 18.4 or later), dark mode, offline tick then reconnect.

---

## 22. Before you start: ask me in one message

- My coach email.
- Calendly link and event type.
- Short Home Screen app name (12 characters or fewer).
- Resend sending subdomain.
- Photo and logo files.
- Seventh-tint preference.
- Anything this brief leaves unclear.

Then list, in order, the accounts and secrets I need to set up, so I can do them in one sitting:
1. New Supabase account with `prod` and `staging` projects (London).
2. Cloudflare account and Pages project, plus the CNAME record to add at GoDaddy.
3. Resend DNS records to add at GoDaddy.
4. Calendly personal access token.
5. GitHub secrets: Supabase access token, project refs, DB passwords, Cloudflare API token and account ID, VAPID keys, Resend key, Calendly token and signing key, age public key, smoke-account credentials.

---

## 23. Phases (each ends green in CI; record exit criteria in PROGRESS.md)

1. **Foundations, pipeline and spikes:** repo, CLAUDE.md, hooks, lanes, local Supabase in CI, Pages preview deploys, web-push spike, auth config script. *Exit:* fast and full lanes green on an empty app; spike results in DECISIONS.md.
2. **Design system:** tokens, fonts, glyphs, orbit, `/styleguide` state matrix, review loop, baselines. *Exit:* the design critic reports nothing above minor.
3. **Auth and invites:** config, invite function, iOS install-first path, code input, coach 2FA. *Exit:* invite end-to-end test passes on all three browser projects.
4. **Client core:** Today, tick flow, offline queue, rest days, Week, voice notes, Me, export and delete. *Exit:* concurrency/offline tests and RLS fuzzing green.
5. **Coach core:** roster, flags, realtime, client detail, programme editor, library. *Exit:* flag tests, coach end-to-end tests and axe green.
6. **Sessions and reminders:** Calendly webhook and sync, ICS, push, session emails. *Exit:* Calendly fixtures and one-push-per-day tests green under concurrency.
7. **Hardening and release:** load test, 90-day simulation, mutation testing, security, backups and restore drill, production release and smoke test, then the hand-over message (§21).
