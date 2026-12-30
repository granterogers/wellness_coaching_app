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
  - `@chromium-only`: service worker registration/control, offline reload; a screen whose code failed
    to load opening after Try again (WebKit keeps a module that failed to load for the life of the
    page, even across a reload, so there the error stays until the app is reopened; checked against a
    real server on 2026-12-22, not only Playwright's routing).; emulating `prefers-reduced-transparency`
    and forced colours (only Chromium's DevTools protocol can; `e2e/depth.spec.ts`); a tap on sign-in
    drawn ahead before the app's script has arrived (`e2e/join-drawn.spec.ts`): Playwright's WebKit
    paints nothing and runs no animation frame while a page's module script is still loading (checked
    on 2026-12-29 on `/join` and `/today`), so a click, which waits for one, can't land there; the same
    hold by Enter runs on WebKit; a demo video
    kept on the device playing offline (`e2e/practice-video.spec.ts`). Evidence, reproduced locally
    on 2026-12-29 with the tag taken off: after `context.setOffline(true)`, Playwright's WebKit
    (Linux) fires `error` on the video as soon as it is given the `blob:` URL of the kept file, and
    the sheet shows "The video didn’t load"; online, the same kept file, read from Cache Storage with
    no call, plays in the same test's second watch, which runs on WebKit (`@core Watch how…`), and the
    offline test passes on Chromium. So the kept copy is read offline on both; only WebKit's media
    loader under Playwright's offline emulation refuses a `blob:` URL. Not checked on a real iPhone
    offline (no device in CI).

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

## Heavy lane

`heavy.yml` runs weekly and on demand; it is callable, so the release run can call it once the deploy
jobs land. It runs Stryker on `src/shared` (`pnpm test:mutation`, which breaks below
`mutation.minScore`) and k6 against local Supabase (`load/today.js` over `load/fixture.sql`). The
90-day simulation is fast enough for the full lane: `supabase/tests/053_simulation_90d.sql` and
`src/shared/simulation.test.ts` (DECISIONS 2026-12-22). The heavy lane's k6 run covers:

- 500 clients with four weeks of history, under ten coaches;
- 50 roster refreshes;
- a spike of 200 doubled ticks within 10 seconds.

See DECISIONS 2026-12-22. Locally, after `pnpm db:start`, with [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/)
installed:

```bash
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -q -f load/fixture.sql
```

```bash
eval "$(pnpm exec supabase status -o env | grep -E '^(ANON_KEY|JWT_SECRET|API_URL)=' | sed 's/^/export SUPABASE_/')"
```

```bash
SUPABASE_URL=$SUPABASE_API_URL LOAD_DAY=$(TZ=Europe/London date +%F) pnpm test:load
```

`LOAD_MINUTES` shortens the run for a quick look. The clients and roster then arrive 10 / `LOAD_MINUTES`
times faster than the real pace. The fixture stays until `pnpm db:reset`. 030 is slow with it
loaded, so reset before `pnpm db:test`.

## RLS fuzzing

`supabase/tests/030_rls_fuzz.sql` checks zero cross-client access from every side, over the seeded
data plus fixtures: a second coach with their own client and a link with Ana that ended in 2025 (with
rows and sessions from then), a coach with no clients who withdrew an invite, a client with no rows, published programmes under a withdrawn invite and a deleted link, an ended link
(with a reminders change after it ended), a paused link and withdrawn consent. Actors: every client at both AALs, a token whose account is
gone, both coaches at AAL1 and AAL2, the coach with no clients and anon. What each may see or write
comes from an oracle in the test, written from the rules in `ARCHITECTURE.md`, not from the policies:
link states, consent (and which kinds an ended link's coach reads), an ended link's window, and clients writing health data only while coaching is
open and with consent.

- Reads are exhaustive: every actor reads every relation; nothing outside the oracle comes back.
- Writes: three seeded random rounds of actor × relation × update/delete/insert on rows the actor
  may not write (their own included, when the oracle says no), plus every coach on every programme,
  item and practice.
- Forged inserts: rows an actor builds, valid for the guards, naming another client or their parents,
  or the actor's own id against someone else's tick or item.
- Blind writes: `UPDATE`/`DELETE` with no `WHERE`, so no column is read and only the write policies
  decide (a keyed write also passes the select policies, which would hide a write-only mistake).
  Nobody touches more rows than the oracle lets them write.
- RPCs: the read RPCs say nothing about a client to anyone not coaching them, and `export_my_data`
  names nobody else; each write RPC (status, rest allowance, game settings, health seen, voice note
  heard, voice note to play, tick, programme item revised or ended, programme started, app membership) is tried by
  every actor on every client and must succeed exactly when the oracle says so.
- Controls: clients and the coach read their own rows through the same queries; owners and the coach
  write through the same statements (the list of writes that go only through an RPC, or are
  append-only, is pinned); allowed forged rows land; every refusal is a permission, constraint or
  guard error.
- Figures: the roster's counts and `progress_days` (rest days flagged, feelings and notes counted)
  are compared, for every reader allowed to call them, with the rows the oracle lets that reader see.
- Lists are checked against the database (every `public` relation and RPC the API roles can reach,
  every storage bucket), so a new one fails the test until it is fuzzed or listed.

Video notes (DECISIONS 2026-12-28) are `voice_notes` rows with a video type, their files in the
`video-notes` bucket: the fuzz adds one (row and file) for each client with an open link (before the
voice notes, so the write RPCs still aim at a voice note), one from the day before Nuno's coaching
ended and one from C2's time with Ana (long expired); Other, Ana, Nuno and Priya (no health-data
consent) agree to video notes. The oracle lets the coach read a note by the consent its type needs
(voice or video) and a video only for 30 days, and lets a client write one only with that consent;
`note_file_to_play` is tried by every actor on every note and must name the note's bucket and file
exactly to the coaches who may read it. `060_video_notes.sql` covers their own rules: shapes, a video
never tied to a feeling, consent per kind, the caps, the two buckets (each file only in its kind's
bucket, at its size), the row kept while its file is, the coach's reads, heard and play, an ended
link's window, expiry, withdrawal and agreeing again, the roster's pulse, the purge, and
`note_files_orphaned` (a file no row of its kind names, 15 minutes on: a signed upload that landed
after its row went), no note file or practice recording rewritten (a signed upsert URL), and at most
10 fresh fileless rows deleted a day;
`supabase/functions/tests/video_notes_test.ts` and `voice_note_url_test.ts` check the bucket and the
signed URL through the real Storage API, and `delete_account_test.ts` that the video files go with the
account.

Practice recordings (DECISIONS 2026-12-26) are files in the `practice-audio` bucket, in each
coach's folder: the fuzz adds one on a practice each coach's programmes use and one no practice
names, and the oracle lets a coach (AAL2) read, add and remove their own (never rewrite) and nobody
else read one; `practice_audio_to_play` is tried by every actor on every practice with a recording and
names the file exactly to those the oracle lets read the practice. `059_practice_guides.sql` covers
the guided-practice columns' shapes, the bucket's rules and `practice_audio_to_play` one by one, and
that a copied file can't become a voice note.

Practice demo videos (DECISIONS 2026-12-29) are files in the `practice-video` bucket, named by
`practices.video_path`: the fuzz gives each coach's recorded practice a video (row and file) and adds
one file no practice names per coach; the oracle treats the bucket as it does `practice-audio` (a
coach at AAL2 reads, adds and removes their own, never rewrites; nobody else reads one), and
`practice_video_to_play` is tried by every actor on every practice with a video and names the file
exactly to those the oracle lets read the practice; `practice_video_space` is listed (the calling
coach's own folder). `064_practice_videos.sql` covers the rest: the column's shape (the coach's own
folder, `.mp4`, never on a supplement, one practice a file), the bucket (private, 30 MiB, MP4 only,
the type and size checked on an upload, a copy's type only a label, no rewrite, the coach at AAL2
only), naming a file (only one in the coach's folder that landed in the last 10 minutes: a
20-minute-old or missing file refused with 22023, a 9-minute-old one taken, an older name kept),
watching for every kind of reader (the coach, a client with a published programme, a draft only,
another coach's client, an ended link, a withdrawn invite, anon), the 500 MiB room (to the byte,
signed uploads past RLS refused too, each coach's own, made again by a removal, a re-upload of a name
already there failing on the name, 23505, not the room), the 850 MiB across every bucket (a byte
over refused, even past RLS, for a video and for a recording; a client's voice note and photo still
landing; every bucket's figure rounded up to whole MiB) and the purge list (a file
no practice names after 15 minutes, a deleted practice's, a deleted coach account's; batches; only
the service role). `supabase/functions/_shared/practice_audio_url_test.ts` and
`tests/practice_video_url_test.ts` check the signing (the video's bucket only, refusals),
`purge_voice_notes_test.ts` the purge of videos no practice names, and `tests/storage_copy_test.ts`
pins, through the real Storage API, that a copy can give a file any content type (a demo video
copied into practice-audio as `audio/mp4`, a recording into practice-video as `video/mp4`), so no
rule leans on a type.

Profile photos (DECISIONS 2026-12-29) are files in the `profile-photos` bucket: the fuzz gives every
client but one a photo (named by their profile) and Ana a second file no profile names, and the
oracle lets a client read their own, add one while coaching is open and remove any of theirs, the
current photo included (never rewrite), and a coach (AAL2) read only the current photo of a person whose link is
active, paused or ended (not an invite); forged uploads into another client's folder, and into every
actor's own folder (a coach's, a gone account's), fail unless the oracle allows them, and
`set_my_photo` is in the RPC list. `063_profile_photos.sql` covers their own rules: the path's shape
and owner, uploads only by a client whose coaching is open, the column written only through
`set_my_photo` (a client, own folder, landed in the last 10 minutes, a new photo only while coaching is
open, clearing always), the bucket's type and size (metadata and content length), no rewrite or upsert
(Storage's superuser included), four files a folder, the coach's reads by link state (paused, ended,
an invite to someone whose coaching ended elsewhere) and AAL, the roster view's `avatar_path`, removal
(the current file too, which clears `avatar_path`), `note_files_orphaned`, export, the account kept
while a photo remains and deleted once the client's own session has removed their files (as
delete-account does; `delete_account_test.ts` checks it end to end with a current photo), and a photo never copied into practice-audio (nor anything over 50 MiB), voice-notes or
video-notes.
The coach's email updates (DECISIONS 2026-12-29) live in `app` tables no API role reaches, and the
fuzz's RPC list names their six RPCs as the calling coach's own; `062_coach_email_updates.sql` covers
them: privileges and RLS, each RPC for the coach at AAL2 and refused at AAL1, to a client and to anon,
the address (plain ASCII; every one by a code, the sign-in address too, only re-saving the confirmed one
without), the code (only its hash
stored, issued once per request within 2 minutes, 5 tries, 15 minutes, 5 an hour and 10 a day, tied to
its address, meaningless to another coach), test emails (5 a day), the first summary waiting for the
next time, the first-sign-in and setup triggers, the summary's facts compared with the coach's own
`coach_client_summary` rows (read as the coach, a paused client included, consent withdrawn hiding the
figures, the caller's role and claims restored, after a failed read too), the queue's timing (once per
local date, 23:45 at the latest, the spring gap, autumn's repeated hour, Asia/Kathmandu, a coach whose
zone changes, no address, no clients, no verified authenticator), alerts by kind, at most one an hour
and eight a day, what waits going in the summary, and the claim (service role only, never twice,
switched-off rows and kinds dropped, a row older than 30 minutes dropped, and consent withdrawn, a link
ended or an account deleted between queue and claim leaving no figures or no name, and unheard notes
counted again by their voice- and video-note consents), and no news lost (an email dropped for its age,
at the claim or by the next queue run, gives its first sign-ins and finished setups back to the next
alert, and a summary its start back to the next summary, two dropped in a row stepping back past both).
`scripts/checks/function-copies.test.ts` fails when the roster rules copied into
`supabase/functions/_shared/roster/` differ from `src/shared` (`pnpm exec tsx scripts/sync-function-copies.ts`
writes them).

Weekly check-in questions (DECISIONS 2026-12-30): the fuzz adds questions from each coach (an open
link, a paused one, an ended one, a withdrawn invite, C2's time with Ana) and answers to them (one
from the day before Nuno's coaching ended, one from C2's time with Ana); the oracle treats questions
as the coach's own rows (read while they have the person, written while the link is open) that the
client reads only while that coaching is open, and answers as health data the client writes with
consent; forged inserts answer a crossed client's question and add a question in another client's
or coach's name. `065_checkin_questions.sql` covers the rest: privileges (the service role only
reads and deletes answers), the three-question cap (four in one statement too), words and shapes,
AAL, every link state for both sides, the answer's copied words (a forged prompt or kind refused),
the week rule (this week or last, on insert and on update: a four-week-old answer isn't changed), a
question that isn't the client's, upsert, rewording and removal keeping history (the same answer
sent again after a rewording, or after a scale became a short answer, keeps the words it answered;
a new scale answer to a short-answer question refused), no answer moved between weeks or questions,
the coach writing, changing or removing no answer, consent withdrawn and given again, an ended
link's window, a client's new coach reading their earlier answers with the earlier coach's words,
the pulse, export, the reflection reminder counting answers, and a deleted invite or account taking
what it should.

Messages (DECISIONS 2026-12-30) are rows of `public.messages`: the fuzz adds threads for every
kind of link (C1 and Ana both ways, with C1's replies to her latest voice note and a reflection; C1 to
Sam's invite; Lucía (paused), Priya (no health-data consent) and B0 to C1, unread; Nuno's before his
coaching ended; C2 and Ana in 2025, one after that link ended; C2 and their own client; C2 to Sam and
C0 to W0 before withdrawing). The oracle lets the client read their threads but a withdrawn invite's,
the coach theirs at AAL2 while the link is open and an ended link's written before it ended, whatever
the consent; nobody updates or deletes one (pinned as RPC-only). `mark_messages_read` is a write RPC
tried by every actor on every client and on every coach (a client marks their coach's words read); forged messages (to a client's coach in their name, from that
coach, in the actor's own name, replying to their own client's voice note or another client's) land
only where the oracle allows; and the roster's figures add the unread count, with a control that it
was compared where there are some.
`065_messages.sql` covers their own rules: privileges, the shapes (empty, too long, a client's reply,
two targets, a reply to a note consent hides, a video note past its 30 days), the guard (not security
definer; stamped with the clock after the link's lock; nothing written on a link that ended, which
never reopens), the ending trigger (a message written just before the end stays inside the coach's
window), each reader by link state and AAL, the read RPC for each side, the pulse, the export (a
withdrawn invite's thread: the client's own words, no write ids), cascades, the roster's count and flag
(unread only while the link is open: an ended thread's unread count is 0), `claim_message_pushes`
(service role only, once, the client's Gentle reminders, devices, a day at most, never for an ended or
withdrawn thread) and the coach's alerts (the
switch, one waiting event per thread, the hourly and daily caps, news given back, the summary's count
capped at what is still unread). `supabase/functions/_shared/message_pushes_test.ts` checks the pushes
(no words, the address each opens, the time to live) and `coach_notify_test.ts` the alert's copy;
`e2e/messages.spec.ts` the client's screen (the dot, read on sight, sent once, offline replay, "Sending…"
only while online, refusals given back after what is being written, an ended thread's unread never a dot,
the box and Send above the tab bar at 390×844 and 320×568, and held there as the page changes until
the client moves the page themselves: a wheel, a scroll with no input, Tab away, Page Up) and `e2e/client-detail.spec.ts` the coach's section (read on screen, a lost answer sent
once, Reply from a voice note and a reflection, an ended link read-only).

Supplements (DECISIONS 2026-12-23) are rows of the tables above, so the fuzz covers them as it
does practices; its fixtures add a supplement in an ended link's programme with a tick, the read RPCs
include `supplement_days` (nothing about a client to anyone not coaching them, and `taken` null when
the oracle says the reader may not see logs), and the roster's last active time leaves supplement
ticks out. `056_supplements.sql` covers their own rules: the shapes, the editor RPC's amount, ticks
only `done` and without feedback, every figure leaving them out, and `supplement_days` for every
reader, plus export and deletion.

Guard triggers run before the insert policies, so where a guard reads through the caller's own RLS
(ticks, feedback) it refuses a forged row before the policy is reached: a policy regression there is
caught only if the guard regresses too. Planted mistakes (2026-12-16, sessions 2026-12-21): 39, of
which 35 fail the test. The other four are the two guarded inserts above, a practices policy change
that the programme policies still contain, and a sessions update policy whose `USING` drops the
open-link test, which its `WITH CHECK` still holds.

## Recording in the browser (DECISIONS 2026-12-30)

`e2e/record-practice.spec.ts` gives the page a fake microphone (an oscillator through a
`MediaStreamAudioDestinationNode`, in place of `getUserMedia`, its loudness set by the test) and
records with it. Making AAC is the browser's own: Playwright's WebKit can, its Chromium on Linux
can't (as Chrome on Linux can't; checked 2026-12-30). So the two tests that record first pin that
fact (`aacHere`: WebKit yes, Chromium no) and, on Chromium, check the panel's "this browser can't"
line in place of the recording; on WebKit they record, pause, listen, trim, keep and upload. This is
not a tag or a skip: both browsers run every test, each checking what that browser really does. The
tests about the microphone itself (blocked, missing, Spanish) make the browser claim an AAC encoder,
as they never encode; the one without WebCodecs removes it, on both. Playwright's WebKit leaves a
Blob's bytes out of the request a route sees, so the uploaded file's type and first box (`ftyp`) are
read in the page, as it is handed to Storage's client. The fake microphone also carries the switches
the failure tests throw: a recorder handed something that isn't a microphone's track (it fails to
start), the browser's encoder throwing part-way, reading a take failing (the trim), the track ending
as an unplugged microphone's does, and a count of the recorders' encoders (set up with a bit rate,
unlike Mediabunny's one-off check of the encoder's delay) for the double press; the hour's stop runs
on Playwright's clock. These record, so on Chromium they stop at `aacHere`.

## Live e2e (ticks against the real back end)

Most e2e tests route the Supabase calls they expect. `e2e/live/` instead runs the built app against
local Supabase (brief §19.5): a double tap, two devices, offline ticks then reconnecting, and a flaky
network (30% of back-end calls failing on a fixed sequence, half before reaching the server and half
after it committed, plus offline toggles and a reload) each end with exactly one completion per
practice. The database keeps one tick per practice and day whatever arrives, so the tests also
check the devices: one write id per tick, the stored tick is that write, and no answer was refused.

- They add their own client (`e2e/live/fixture.sql`: three practices due every day, Europe/London)
  as postgres, sign a real local session for it with the local JWT secret, send the local anon key
  with each request, and clear its ticks before each test, so they run one worker at a time.
- The service worker is blocked so every request is visible to the test.
- They run only with `E2E_LIVE=1` (projects `live-chromium` and `live-webkit`; the other projects
  ignore `e2e/live/`), in the `e2e-live` job of the full lane.

Locally (after `pnpm db:start` and `pnpm build:e2e`; stop any `vite preview` left from another
checkout first, as Playwright reuses a running one):

```bash
eval "$(pnpm exec supabase status -o env | grep -E '^(ANON_KEY|JWT_SECRET|SERVICE_ROLE_KEY|DB_URL)=' | sed 's/^/export SUPABASE_/')"
```

```bash
E2E_LIVE=1 pnpm exec playwright test --project=live-chromium
```

The fixture client stays in the local database until `pnpm db:reset`; reset before `pnpm db:test`.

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
- `set_game_settings` vs ending the link (2026-12-18): the ending waits for the settings write, and
  the link keeps the settings just written (`ended_*`).
- `start_programme` vs ending the link (2026-12-21), with a live programme to end: a start first
  makes the ending wait for its link lock, and the ending then ends the programme just started; an
  ending first makes the start wait, then refuses it (42501) and the draft stays a draft. The start
  locks the link before the live programme, in `set_client_status`'s order, so neither deadlocks.
- `revise_programme_item` vs itself on one started item (2026-12-21): the second waits for the row
  lock, then sees the version already stopping tomorrow and fails with 23514.
- `start_programme` vs itself, two drafts of one client (2026-12-21): the second waits, then fails
  on the one-live-programme index (23505).
- moving a live programme's start vs `revise_programme_item` on one of its started items
  (2026-12-21): a revise first makes the move wait for the item's lock, and the move then sees the
  new version and fails with 23514 (under way); a move first makes the revise wait, and it then
  adds its version from tomorrow, joined to the one it replaces, the move's shift already applied
  to the practices not started.
- adding a session still to come vs ending the link (2026-12-21): every coach write to a session
  or session note share-locks the open link, so a session first makes the ending wait, and the
  ending then cancels it; an ending first makes the session wait, then refuses it (42501, "coaching with this client
  isn't open").
- adding a session vs the client deleting their account (2026-12-21): the session's write locks
  the client's profile before the link, in the deletion's order, so one waits for the other and
  neither deadlocks (40P01).
- `calendly_apply` (a new booking) vs ending the link (2026-12-21): a booking first makes the ending
  wait for its link lock, and the ending then cancels it; an ending first makes the booking wait, and
  it is then unmatched (no session). The same with a reschedule (a new booking naming a stored one):
  the ending waits, then cancels the new one; the old one stays superseded.
- `calendly_apply` vs the client deleting their account (2026-12-21), for a new booking, a reschedule
  of a stored one, a booking already unmatched now matched, the same with the link held by a third
  session, an unmatched booking (no link), and a booking naming the client only by id: a booking
  first makes the deletion wait for its account lock, and the deletion then forgets it (its invitee
  URI kept, no session or unmatched row left); a deletion first makes the booking wait, and it is
  then ignored and forgotten, so the next sync ignores it too. The same for a stored reschedule sent
  again (it locks its sessions' accounts first): a delivery first makes the deletion wait, a deletion
  first leaves it ignored. No deadlock in any.
- `calendly_apply` vs itself, both halves of a reschedule at once (2026-12-21): the new booking (naming
  the old) and the old one's cancellation (naming the new) lock the two sessions in one order, so the
  second waits for the first, then changes nothing; the old one ends superseded and the new one
  points at it, no deadlock.
- `claim_reminders` vs itself at the same instant (2026-12-21): the second waits about as long as
  the first's transaction stays open, then claims nothing; the log holds one row.
- `claim_session_reminders` vs itself (2026-12-22), a session 23½ hours away: the second waits about
  as long as the first's transaction stays open, then claims nothing; the log holds one row per person.
- `claim_retention` vs itself (2026-12-22), a reminder due: the second waits about as long as the
  first's transaction stays open, then claims nothing; one claim row.
- `retention_delete` vs `invite_client` for the same person (2026-12-22, rls-auditor): a deletion
  first makes the invite wait, which then fails on the profile's foreign key (the coach's retry goes
  through as a new person); an invite first makes the deletion wait, which then returns false and the
  invite stays.
- `lock_open_link` vs a deletion holding the client's profile (2026-12-22): the coach waits for the
  profile and holds no link while it waits (`pgrowlocks` shows none), then takes the link once the
  deletion lets go, so a programme or session written during an account deletion can't deadlock.
  An UPDATE of a live programme, a session or a note still locks its row before the profile
  (Postgres locks the row before the trigger runs): with a deletion that held the profile first, one
  of the two fails with 40P01 (reproduced by the rls-auditor). Today's deletions remove the auth user
  in one statement, so that window is tiny.
- `revise_programme_item` vs itself on one started supplement item (2026-12-23; it now takes the
  amount in each language, its locks in the same order): Ana's vitamin D revised to two new amounts
  at once, the first holding its transaction open for 5 s: the second waited about 4 s for the row
  lock, then saw the version already stopping tomorrow and failed with 23514; one new version.
- `set_app_member` vs ending the link and vs deleting the account (2026-12-24, rls-auditor): an
  ending first (held 3 s) makes it wait, then fail with 22023 (it is ended); a membership first makes
  the ending wait, and the ended link keeps `member_since`; a membership first makes a deletion wait,
  which then goes through; a deletion first makes it wait, then fail with 42501. It locks only the
  link (then reads the profile without a lock), so it can't deadlock with `lock_open_link` or a
  deletion.
- `set_my_photo` vs the purge (2026-12-29): `set_my_photo` takes up only a file that landed in the
  last 10 minutes (or the current photo), and `note_files_orphaned` lists a file no profile names only
  at 15 minutes, so the purge never removes a file being made someone's photo; pgTAP checks an
  11-minute-old file is refused. Two `set_my_photo` calls for one person: the second waits for the
  first's profile lock, then returns the photo the first set (one `avatar_path`, the other file left
  for the app or the purge).
- Two uploads into one photo folder at once (2026-12-29), with three files there: the cap's trigger
  takes a transaction lock on the folder, so the second waits for the first to commit, then counts
  four and fails (42501); one lands.
- `queue_coach_emails` vs itself (2026-12-29), a coach's summary due: the second waits for the first's
  lock on the coach's settings (about as long as its transaction stays open), then sees the day done
  and queues nothing; the outbox holds one summary.
- `claim_coach_emails` vs itself (2026-12-29), two emails queued, the first claiming one and holding
  its transaction 4 s: the second doesn't wait (skip locked), claims the other, and each is claimed
  once; the outbox is empty after both.
- `claim_coach_emails` vs `queue_coach_emails` (2026-12-29, follow-ups), a summary waiting past its 30
  minutes: the claim drops it and gives its news back, holding its transaction 4 s; the queue waits
  about 3 s for it, then finds nothing left to clear, so the coach's summary start steps back once, to
  where it was before the dropped one. A queue first leaves the row locked, so the claim skips it.
- `request_coach_email_code` vs `confirm_coach_email` (2026-12-29), a code waiting: a request for
  another address first makes the confirm wait for the settings row, which then answers `none` (the
  request ended the code) and the new address waits for its own; a confirm first makes the request
  wait, then go through: the first address confirmed, the second waiting for its code.
- `practice_video_capped` vs itself, two demo videos uploaded at once (2026-12-29, run on a
  throwaway Postgres container restored from the local schema, the shared database untouched): the
  coach's folder at 500 MiB − 101 bytes, two 100-byte uploads (each fits alone, not both), the first
  holding its transaction open for 3 s. The second waited for the first's lock, then, once it
  committed, was refused ("no room for this video", 42501); with the first rolled back instead, the
  second waited about 2.3 s and then went in. The lock is one key for every video upload, so the
  check across every bucket (850 MiB) is serialised the same way, recordings included
  (`practice_audio_capped` takes the same key; same code path, not raced separately).
- Two coach sessions adding a client's third check-in question at once (2026-12-30, rls-auditor):
  the cap's trigger takes a transaction lock per coach and client, so the second waited about 2.0 s
  for the first, then went in after the first rolled back. Re-run the same day with the open-link
  lock added (the first holding its transaction 3 s): the second waited about 2.5 s, then was refused
  as the fourth (23514) after a commit, or went in after a rollback.
- A coach's check-in question write vs a change to the link (2026-12-30): the question's insert
  share-locks the open link, so an update of the link (pausing it, here) waited about 2.5 s for it.
- A client's message vs ending the link (2026-12-30): the message's guard share-locks the open link
  (after the client's profile), so a message first, holding its transaction 3 s, makes the ending wait
  until it commits, and the message stays, written before the end; an ending first, held 3 s, makes the
  message wait, then refuses it ("this conversation isn't open"), and nothing is written.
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
- Edge Function integration tests: after `pnpm db:reset`, apply
  `supabase/functions/tests/retention_fixture.sql` with psql (two people past retention; the test
  deletes one), serve the functions with `--env-file supabase/functions/test.env`, then
  `deno test --allow-net --allow-env tests/` in `supabase/functions`.
