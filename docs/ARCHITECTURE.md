# Architecture

## Front end (static SPA)

```
src/
  app/        routes, shell, service-worker registration, styleguide
  client/     client screens (Today, Week, Progress, Sessions, Me, Join, onboarding)
  coach/      coach screens, lazy-loaded behind role + AAL2 (never imported by client code)
  shared/     pure domain logic: dates/time zones, cadence, consistency, rest days, flags
  ui/         design-system components (orbit, glyphs, controls) shared by client and coach
  adapters/   platform seams (haptics, push, recording, storage) — web now, Capacitor later
  i18n/       react-i18next, en.json + es.json (parity enforced); coach strings in src/coach/locales
  styles/     tokens.css (only place for raw values) + app.css (Tailwind v4)
  sw.ts       Workbox service worker (injectManifest)
```

- Data: `@supabase/supabase-js` straight from the browser; RLS is the boundary. TanStack Query
  persisted to IndexedDB; writes are optimistic and queued in IndexedDB with a
  `client_generated_id`, replayed on open / online / visible.
- Import boundaries (ESLint): `src/client`, `src/shared`, `src/adapters` and `src/ui` never import
  `src/coach`; `src/shared` imports nothing from React, Supabase, adapters, app or ui.
- Routing: React Router. `/` → `/today`. Tabs Today · Week · Progress · Sessions · Me (DECISIONS
  2026-12-30); every tab but Today is a lazy chunk, fetched while idle, its data fetched from a press
  on its tab (`src/client/tabs.ts`). Progress reads only what the client already reads under RLS:
  `progress_days` (the points' history), their own `feedback` (mood, with its tick's day) and
  `reflections`; its shared rules are `src/shared/progressView.ts` and its strings load with it
  (`src/client/progress/locales`). Coach and styleguide are lazy chunks; the bundle
  check fails if any `src/coach/**` chunk is in the initial graph, and an e2e test asserts no
  coach chunk is requested on `/today`.
- Sign-in arrives drawn (DECISIONS 2026-12-29): the build renders the app's first render at `/join`
  into `dist/join.html` (`scripts/prerender.ts`), shown before any script where the inline
  saved-theme script finds it right for the device, then adopted in place (`hydrateRoot`,
  `src/app/drawn.ts`). Every other path, and every other device, gets the empty shell.
- Service worker: precache shell (not join.html, nor the guide film), SPA navigation fallback (deny
  `/functions/` and `/films/`), cache-first fonts/images (not `/films/`), never caches Supabase API
  responses. `registerType: 'prompt'` + update toast.

## Back end (Supabase Free, London)

- Postgres + RLS for every table; pgTAP for every policy. Schema changes only via CLI migrations.
- Auth: email OTP (6 digits, 600 s), sign-ups disabled, invite-only. Coach requires TOTP; coach
  policies require `(auth.jwt()->>'aal') = 'aal2'`.
- Edge Functions: `invite-client` (Postgres decides via `invite_client` with the coach's JWT;
  service key only for creating the sign-in account, and for counting usage), `delete-account`, `send-reminders` (cron secret; every 15 minutes, Postgres claims what's due through
  `claim_reminders`, logging each before it is sent),
  `session-reminders` (cron secret; every 15 minutes, Postgres claims each session's 24-hour and 1-hour reminders through `claim_session_reminders`, logging each before it is sent: the client by email and, with Gentle reminders on, push; the coach by push; then the pushes for new messages, claimed and logged through `claim_message_pushes`: one per reader and thread, never the words, the client only with Gentle reminders on, DECISIONS 2026-12-30),
  `coach-notify` (DECISIONS 2026-12-29; no JWT check at the gateway, two ways in: with the cron secret, it sends what
  pg_cron queued, every 15 minutes, in `app.coach_outbox` and claims through `claim_coach_emails`, which deletes each row as
  it returns it, so an email goes at most once, and filters it as things stand then (`app.coach_payload_now`: queued
  within 30 minutes, else dropped and its news given back to the next email by `app.coach_news_back`; links still open,
  consents, switches): the coach's daily summary at their time and alerts of a client's
  first sign-in, finished setup or new message (`on_message`, its own switch through `set_coach_message_alerts`; a message alert
  only while the client's messages wait unread), at most one an hour and eight a day; with the coach's own JWT, a code for an address (every one but the one already confirmed), which Postgres decides
  on through `request_coach_email_code` and the service key issues through `issue_coach_email_code`, or a test email, decided by
  `coach_test_email`). The summary's facts are read as the coach, through RLS: `app.coach_digest_facts` runs as postgres
  under pg_cron, sets the coach's claims (AAL2) and `set local role authenticated`, reads `coach_client_summary`,
  consents, screenings and sessions, then resets both, so consent hides in the email exactly what it hides in the app. The
  roster's flag rules are the client's own `src/shared/flags.ts` and `time.ts`, copied into `supabase/functions/_shared/roster/`
  by `scripts/sync-function-copies.ts` (a unit test fails when a copy is stale),
  `calendly-webhook` (HMAC over the raw body with our signing key; Postgres applies each booking through
  `calendly_apply`), `sync-calendly` (cron secret; every 30 minutes, the coach's Calendly token, the next
  60 days, the webhook subscription kept alive, and the bookings the app cancelled, or a deleted account's still to come, cancelled in Calendly), `ics` (no JWT: the client's calendar feed by its token, of which Postgres keeps only the SHA-256;
  the service key only for `calendar_feed`), `purge-voice-notes` (cron
  secret; hourly, voice and video notes after a withdrawn consent, video notes 30 days after they were
  sent, and files no note names 15 minutes after they landed: `note_files_orphaned`; demo videos no
  practice names, the same: `practice_video_files_orphaned`), `retention` (cron secret; daily, Postgres claims the
  export reminders through `claim_retention` and each is confirmed once Resend accepted it; the
  service key removes a departing account's voice- and video-note files, then `retention_delete` deletes the
  account under a lock; 12 months after coaching ends, the account goes 30 days after a confirmed
  reminder), `practice-audio-url` (the same for a practice's recording, by `practice_audio_to_play`: the
  practice's coach, or a client who may read the practice; and with `kind: 'video'` for its demo
  video, by `practice_video_to_play`), `voice-note-url` (Postgres names the file via
  `note_file_to_play` (bucket and file) with the coach's JWT; service key only to sign it, ≤ 600 s, and to count usage). The coach has
  no direct read on voice- or video-note files. Every function counts its calls (and its emails:
  invite-client, session-reminders, retention, coach-notify) through `note_usage` for the coach's usage panel (`usage_summary`, coach at AAL2).
  practice-audio-url and voice-note-url also count each file they sign through `note_download` (service role: Postgres
  looks the file's size up in `storage.objects` and keeps only the UTC day, the bucket, the files and the bytes, in
  `app.usage_counts` as kind `download`), the month's download estimate against the free plan's 5 GB of egress
  (`download_summary`, coach at AAL2, whole MiB; DECISIONS 2026-12-30), which the coach's daily summary also carries
  (`app.coach_payload_now`) and names from about 80%.
- pg_cron + pg_net drive scheduled functions; the shared secret lives in Vault.
- Realtime: one private broadcast topic per coach, `roster:<coach id>`, carrying an empty pulse from
  triggers when something the coach may read changes (a session too, on its own coach's topic, while
  its link isn't deleted); the roster, its next sessions and an open client's sessions refetch
  through RLS.
- Push (brief §9): `push_subscriptions` (one row per browser, endpoints limited to the browsers'
  push services) and `notification_log` (one row per person, kind, local date and session, written
  before a reminder goes out). The API roles reach neither table: the signed-in user saves or forgets
  their own browser through `save_push_subscription` / `forget_push_subscription` (saving an endpoint
  another account saved hands it over; ten devices each); server code reads them as the service role.
  Signing out forgets the browser. The service worker shows a push (classic or declarative fields) and
  opens a same-origin page on a tap.
- Storage: private `voice-notes` bucket, `{client_id}/{uuid}.{ext}`; signed URLs ≤10 min. Video notes
  (DECISIONS 2026-12-28) are `voice_notes` rows with a video type whose files are in their own private
  `video-notes` bucket (3 MiB, video only; voice-notes stays 2 MiB, audio only, so neither passes for
  the other on any way into Storage), `.mp4` or `.webm`, 30 s at most, never tied to a feeling, with
  their own consent (`video_notes`), three kept from a day and ten from 30 days, hidden and purged 30
  days after they were sent, and left out of the backups. voice-note-url signs either through
  `note_file_to_play` (bucket and file); delete-account and retention empty both folders. Private
  `practice-audio` bucket (DECISIONS 2026-12-26), `{coach_id}/{uuid}.{ext}`, 50 MiB a file: the coach
  (AAL2) uploads, reads and removes their own; nobody rewrites a file. A recording is a file the coach
  chose, or one recorded in the practice editor (DECISIONS 2026-12-30: the microphone made AAC in an
  M4A on the coach's computer by Mediabunny over WebCodecs, in the coach's lazy chunk; uploaded on
  save exactly as a chosen M4A). A client reads no file directly:
  `practice-audio-url` asks `practice_audio_to_play` with their JWT (a practice they may read) and
  signs the file for ≤10 min with the service key, as `voice-note-url` does. Private `profile-photos`
  bucket (DECISIONS 2026-12-29), `{user_id}/{uuid}.jpg`, 512 KiB, JPEG only (made on the device: a
  centred square ≤512, no EXIF), four files a folder: a client uploads while their coaching is open
  (`app.i_am_linked()`), reads and removes their own (never rewrites; a removed current photo
  clears `avatar_path`, by a trigger);
  `set_my_photo` (a client; a new photo only while coaching is open, a file landed in the last 10
  minutes) makes one their photo (`profiles.avatar_path`, which the API roles can't write). Their
  coach (AAL2) reads only the current photo of a person whose link they accepted
  (`app.coach_sees_photo`: active, paused or ended; never an invite's or a withdrawn invite's).
  Readers download with their own session (`no-store`; no function) and show an object URL;
  `note_files_orphaned` and purge-voice-notes take a photo no profile names; delete-account and
  retention empty the folder. Private `practice-video` bucket (DECISIONS 2026-12-29),
  `{coach_id}/{uuid}.mp4`, 30 MiB a file, `video/mp4` only (made on the coach's computer: H.264 + AAC,
  ≤720 px on the short side, about 1 Mbps), named by `practices.video_path` only while its file is
  fresh (landed in the last 10 minutes: `practices_video_arrived`), 500 MiB per coach and 850 MiB
  across every bucket (`practice_video_capped`, a trigger under one lock, which
  `practice_audio_capped` also takes for the coach's recordings; clients' files are never refused by
  it; `practice_video_space` for the editor and Usage, every bucket's figure in whole MiB): the coach (AAL2) uploads, reads and removes their own; nobody rewrites a file. A
  client watches through `practice-audio-url` (`kind: 'video'`, `practice_video_to_play`), and keeps
  the file on the device (Cache Storage, `practice-video-v1`) once downloaded. Files no practice
  names go after 15 minutes (`practice_video_files_orphaned`, purge-voice-notes); not backed up.

## Hosting and delivery

- Cloudflare Pages (direct upload only, never Git-connected) at `app.grantrogerswellness.com`.
  The build writes `dist/_headers` (`scripts/headers.ts`): a strict CSP naming the build's Supabase
  project, security headers, and caching per path.
- The client guide film (DECISIONS 2026-12-30) is a static file of the Pages site,
  `public/films/client-guide-en.mp4` (9 MB, with poster and captions), shown at `/guide`, a public
  lazy route that needs no sign-in. Never precached nor in the worker's image cache; the service
  worker's navigation fallback leaves `/films/` alone; cached a day (`/films/*`).
- PR previews: `wrangler pages deploy dist --branch=pr-<n>` against the **staging** project.
- Releases: release-please → same run re-runs full + heavy lanes → `deploy.yml` for staging, then
  production: backup (prod), migrations, secrets, Auth, functions, Pages, smoke → Pages rollback on
  failure (`docs/RELEASE.md`).

## RLS model (summary; detail lands with the Phase 3/4 migrations)

- Clients: full access to their own rows except coach-only tables. Programmes, their items and
  practices are the coach's: a client reads their published ones only from a coach they have or had
  (invited, active, paused or ended; not a withdrawn invite's, nor a deleted link's).
- Coach: linked clients by status — invited or withdrawn (profile + status only, and an invite's
  message thread; withdrawn only while no other coach has the person), active, paused, ended (read-only until retention, and no health data recorded after the link ended (`ended_at`, fixed when it ends); of the client's consents and settings, only the health-data, voice-note and video-note consents (whenever made) and the game settings kept on the link as it ended; a client who deletes their account takes it all with them). Writes programmes, items, practices, sessions and private notes (`coach_notes`: read only by the coach who wrote them, written while the link is open).
- Sessions (`sessions`): the coach's diary, not health data (consent doesn't hide them). The client
  reads their own; the coach reads theirs while they have the person (not a withdrawn invite), adds
  and changes manual ones while the link is open, and marks a Calendly booking completed (anything
  else about it changes in Calendly, through the sync). Never deleted: cancelled, completed, or
  superseded by a reschedule (`rescheduled_from`). Ending a link or withdrawing or deleting an
  invite cancels the sessions still to come (a coach's session still to come share-locks the open
  link, so an ending can't slip past it); a deleted link's sessions leave that coach's sight for
  good (`link_deleted_at`). One private note per session (`session_notes`), coach only, like
  `coach_notes`, and gone with the link.
- App members (DECISIONS 2026-12-24): an active or paused link can carry `member_since`, set or
  cleared only by its coach at AAL2 through `set_app_member` (locks the link row first). The link
  stays open, so every rule above holds as it is; the roster lists members apart, with no flag but
  unheard voice notes. Ending the link ends membership (the date stays on the ended link).
- Link lifecycle: invited → active (the client's first sign-in, `activate_my_membership`) ⇄ paused
  → ended; invited → withdrawn (coach). Dates follow the status (constraints): invites carry none,
  accepted links a local start date, only ended links an end date. `set_client_status` locks the
  link row first, so concurrent changes serialise.
- Supplements (DECISIONS 2026-12-23): a `practices` row of type `supplement` (`amount_en` /
  `amount_es`, no length) in the coach's library, a `programme_items` row with the client's amounts and a time such
  as `before_bed`, and a tick in `completions` (only `done`, never feedback). So they take the
  programme, tick, consent, link-lifecycle, export, deletion and retention rules as they are, with no
  new table or policy. `app.due_items_core` leaves them out, so they never reach the orbit, Week's
  rings, consistency, progress days, points, the roster's figures, flags or the daily reminder's
  count; consistency's practised days and the roster's last active time skip their ticks too. They are
  read through `supplement_days` (security invoker, at most 31 days), which says `taken` only to a
  reader who sees the client's logs (the client; their coach with health-data consent, within an
  ended link's window), and null otherwise, or on a day logging was closed all day.
- The coach's email updates (DECISIONS 2026-12-29): `app.coach_email_settings` (one row per coach: the confirmed
  address, a pending one with the SHA-256 of its code, the switches and the summary's time), `app.coach_events` (a client's
  first sign-in and finished setup, written by triggers, unique per link and kind, gone with the link) and
  `app.coach_outbox`. No API role reaches any of them (restrictive policies and no grants); the coach at AAL2 reads and
  changes their own settings through RPCs, never the code's hash.
- Weekly check-in questions (DECISIONS 2026-12-30): `checkin_questions` (the coach's, up to three a
  client, a 1–5 scale with two end words or a short answer) and `checkin_answers` (one per question
  and week, health data as reflections are). The coach at AAL2 writes questions while the link is
  open and reads them while they have the person; the client reads them only while that coaching is
  open. Answers are written by the client while coaching is open and with consent (`app.i_can_log()`),
  read by the coach with consent and inside an ended link's window; the database copies the
  question's words into each answer (a guard trigger, the caller's own RLS deciding the question
  is theirs; only when the answer is given or changed, and only this week's or last), so rewording
  or removing a question (`question_id` set null) never rewrites one. As with reflections, a
  client's new coach reads their earlier answers, with the earlier coach's question words. A coach's
  question write share-locks the open link (`app.lock_open_link`). Server code only reads and
  deletes answers. A deleted link takes that coach's questions; a change to an answer pulses the
  roster.
- Messages (DECISIONS 2026-12-30): `public.messages`, one thread per coaching link (coach, client),
  plain text of at most 2,000 characters, written by the client or by their coach at AAL2 while the
  link is open (a guard, running as the writer, share-locks the open link after the client's
  profile, as `lock_open_link` does, then stamps the time on the clock, and checks that what a coach's
  message answers, a voice note or a reflection, is the client's and readable by that coach through
  their own RLS; an ending moves `ended_at` just past the thread's latest message,
  `coach_clients_ended_messages`, so a message that held the link while the ending waited is still
  before it). Never updated or deleted by the API roles (only `read_at`, through
  `mark_messages_read`, by the reader: a client on the coach's, a coach at AAL2 on the client's,
  while the link is open); gone with the link or the account. The client reads their threads with
  any coach but a withdrawn invite's; the coach reads theirs while the link is invited, active or
  paused, and an ended link's written before it ended. A withdrawn invite sent again
  (`invite_client`) is the same link, so its thread opens again for both. Correspondence, not health
  data: consent doesn't hide it. Inserts and reads pulse the roster; the roster and the coach's
  summary count the client's unread while coaching is open (`unread_messages`, the "Message waiting"
  flag; an ended thread is read-only, so it counts none); the client's links read counts the coach's
  unread in the same request (an embedded count), for the Sessions tab's dot, open coaching only. In
  the app the client reads only the open coaching's thread: once coaching has ended the farewell
  takes the tabs' place, and an ended thread is read in Download my data. The export has every thread
  the client may read, and their own messages in a withdrawn invite's thread
  (`app.my_withdrawn_messages`, the right of access). The client's unsent messages wait in the
  offline queue (kind `message`); one the server refuses waits, for that page load, until the
  Messages screen puts its words back in the box.
- Column-level writes (e.g. voice note heard, a message read) go through RPCs.
- Programme edits that take more than one row go through RPCs that run as the coach (policies and
  guards decide): `revise_programme_item` (in place until it starts, then a new version from the
  day after the latest date on earth), `end_programme_item`, and `start_programme` (ends the live
  one). A programme goes live only under a share lock on its open link, so it can't race the
  link ending. Moving the start of a programme that hasn't started shifts its practices not
  started by as many days (`programmes_move_items`).
- Withdrawn health-data consent hides the client's data from coach views and pauses logging.
- Clients write health data (consent grants, screenings, and every later client-written health
  table and storage policy) only while coaching is open: `app.i_am_linked()` (invited, active or
  paused). Ended clients are read-only. In the app, a client with no open link and an ended link
  (or only a withdrawn invite) sees a farewell in place of the tabs, keeping Download my data, Delete
  my account and Sign out (`src/shared/coaching.ts`, `src/client/CoachingEnded.tsx`; DECISIONS
  2026-12-24). Their data stays readable to them through RLS, for the export.
