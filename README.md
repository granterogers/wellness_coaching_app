<div align="center">

<img src="public/icon-192.png" width="88" alt="">

# Grant Rogers Wellness

**A calm daily companion for coaching clients, and a clear desk for their coach.**

Invite-only · Installs like an app · English and Spanish · Light and dark · Database in London · Runs on free plans

[app.grantrogerswellness.com](https://app.grantrogerswellness.com)

<img src="docs/screenshots/client-today-light.webp" width="200" alt="Today: the day's orbit with two practices done">&nbsp;
<img src="docs/screenshots/client-practice-light.webp" width="200" alt="A practice's sheet: breathing guide, Watch how and why it helps">&nbsp;
<img src="docs/screenshots/client-week-light.webp" width="200" alt="Week: seven rings, one per day">&nbsp;
<img src="docs/screenshots/client-today-dark.webp" width="200" alt="Today in dark mode">

</div>

---

## What it is

Grant Rogers Wellness is a private app for **one coach and their clients**. The coach sets each
client a programme (yoga, breathwork, mobility, meditation, supplements and more), and the client
opens the app each day to see what's on, follow a guide, tick it off and say how it felt. The coach
sees who needs them first, in plain words, and keeps everything about a client on one page.

- **For clients:** a quiet phone app that feels like the coach's website in your hand. One ring for
  the day, one point per practice. Nothing nags, nothing scolds.
- **For the coach:** a desktop workspace: the client list, each client's progress, programmes, a
  practice library with recordings and demo videos, sessions, bookings and email updates.
- **Invite-only:** there is no sign-up. The coach invites someone by email; they sign in with a
  6-digit code. No passwords to forget.

All screenshots use fictional people and demo data. They are made from the real app by
[`scripts/screenshots/capture.ts`](scripts/screenshots/capture.ts) (see
[Screenshots and films](#screenshots-and-films)).

## Contents

- [Features for clients](#features-for-clients)
- [Features for the coach](#features-for-the-coach)
- [Privacy and security, in plain words](#privacy-and-security-in-plain-words)
- [How it looks and feels](#how-it-looks-and-feels)
- [How it's built](#how-its-built)
- [Quality: how it's tested](#quality-how-its-tested)
- [Getting started (developers)](#getting-started-developers)
- [Releases and deploys](#releases-and-deploys)
- [Screenshots and films](#screenshots-and-films)
- [Documentation](#documentation)

---

## Features for clients

The client app is built for a phone first, and installs to the Home Screen like a native app.

### Getting started

|                                                                                  |                                                                                  |                                                                                  |
| :------------------------------------------------------------------------------: | :------------------------------------------------------------------------------: | :------------------------------------------------------------------------------: |
| <img src="docs/screenshots/client-sign-in-light.webp" width="240" alt="Sign-in"> | <img src="docs/screenshots/client-welcome-light.webp" width="240" alt="Welcome"> | <img src="docs/screenshots/client-consent-light.webp" width="240" alt="Consent"> |
|                      **Sign in with a code**, sent by email                      |                     **A two-minute welcome** with their name                     |                **Clear consent**, each kind asked for on its own                 |

- **Invite, then a code.** No account to create and no password. The code lasts ten minutes.
- **A short film of how the app works** (under three minutes, narrated by an AI voice, with
  subtitles) at `/guide`: linked from the invite email, so a new client can watch it before signing
  in, and from Me (Help). It needs no sign-in, and is served from the app's own site at no cost.
  A Spanish reader is told the film and its subtitles are in English.
- **Onboarding in about two minutes:** their name, language and daily reminder time, consent to
  health data (and, separately, to voice notes), a short health screening, gentle reminders, and an
  offer to install the app.

### Today: the orbit and the day's practices

|                                                                                      |                                                                                              |                                                                                                  |
| :----------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------: |
|     <img src="docs/screenshots/client-today-light.webp" width="240" alt="Today">     | <img src="docs/screenshots/client-practice-light.webp" width="240" alt="A practice's guide"> | <img src="docs/screenshots/client-breathing-guide-light.webp" width="240" alt="Breathing guide"> |
|    **The orbit:** one ring for the day, one point per practice, lit as it's done     |                  **Each practice opens** with how to do it and why it helps                  |                  **Guides and timers:** a paced breathing guide or a countdown                   |
| <img src="docs/screenshots/client-watch-how-light.webp" width="240" alt="Watch how"> |  <img src="docs/screenshots/client-feeling-light.webp" width="240" alt="How do you feel?">   |     <img src="docs/screenshots/client-supplements-light.webp" width="240" alt="Supplements">     |
|             **Watch how:** the coach's own demo video, kept for offline              |            **How did it feel?** Five quiet choices, a note, a voice or video note            |                        **Supplements:** amount and when, ticked as taken                         |

- **The orbit** replaces every progress bar. A practice done lights its point and fills its arc; a
  practice partly done is half lit. Missed practices are never red: they simply aren't lit.
- **Guided practices:** a line drawing for each practice, day or night, a breathing pattern (such as
  box breathing, 4-4-4-4) or a countdown, the coach's own audio recording, the coach's **demo
  video**, and a short "why it helps" with links to the research.
- **One tap to tick**, with Undo. It lights at once, even offline, and syncs when the phone is back
  online.
- **Feelings and notes:** after a tick, Heavy, Flat, Steady, Light or Radiant, an optional written
  note, a **voice note**, or a **short video note** (up to 30 seconds) for the coach.
- **Supplements** sit apart from practices: the coach's amounts and timing (with food, before bed),
  ticked as taken, and never counted against the day.
- **Rest days:** "Take a rest day" turns the ring into a calm dashed circle. Rest is practice too.
- **Points, levels and streaks** that only ever reward: points for practices, feelings and notes,
  a level that warms the ring, and a daily or weekly streak with pause days. The whole picture is on
  **Progress**.

<p align="center"><img src="docs/screenshots/client-level-light.webp" width="240" alt="A level reached"><br><sub>A new level, celebrated quietly.</sub></p>

### Week and reflections

|                                                                            |                                                                                               |                                                                                          |
| :------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/client-week-light.webp" width="240" alt="Week"> | <img src="docs/screenshots/client-reflection-light.webp" width="240" alt="Weekly reflection"> | <img src="docs/screenshots/client-week-es-light.webp" width="240" alt="Week in Spanish"> |
|    **Seven rings**, Monday innermost, a day-by-day grid and the streak     |                 **A weekly reflection** for the coach, and supplements taken                  |                             **Every screen in Spanish** too                              |

- **Weekly questions:** the coach's own questions (a 1–5 scale or a short answer) asked in the
  reflection, answered in a tap, saved offline too.

### Progress: the months behind you

|                                                                                                          |                                                                                                           |                                                                                                  |
| :------------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/client-progress-light.webp" width="240" alt="Progress, the month just ended"> | <img src="docs/screenshots/client-progress-weeks-light.webp" width="240" alt="Twelve weeks and feelings"> | <img src="docs/screenshots/client-progress-es-light.webp" width="240" alt="Progress in Spanish"> |
|                    **"Your November"**: the month just ended, from the 1st to the 7th                    |                    **Twelve weeks** in the orbit's language, and **how they've felt**                     |                               **Past reflections** and past months                               |

- **A tab of its own,** between Week and Sessions: level, points and streak (moved here from Me), so
  nothing is shown twice.
- **Twelve weeks as twelve small orbits:** each week a ring, each day a point that lights when
  practised (half lit when partly done), a dashed point for a rest day. Nothing missed is counted.
- **How they've felt:** their own feelings week by week, the one given most often, and whether
  lately has been lighter or heavier, said gently.
- **Their weekly reflections,** newest first, and a **monthly summary**: days practised, practices
  done, rest days, the level reached, the longest streak and the month's feelings in words. It leads
  the tab for the first week of a month, then joins the list of past months.

### Sessions and Me

|                                                                                    |                                                                        |
| :--------------------------------------------------------------------------------: | :--------------------------------------------------------------------: |
| <img src="docs/screenshots/client-sessions-light.webp" width="240" alt="Sessions"> | <img src="docs/screenshots/client-me-light.webp" width="240" alt="Me"> |
|        **Sessions:** the next one with a countdown, Join, and Book another         |    **Me:** profile photo, language, appearance, reminders, privacy     |

- **Sessions with the coach:** the next session with a countdown and a Join button, what's coming
  up, past sessions, **Add to calendar**, a private **calendar feed** to subscribe to, and **Book
  another session** through the coach's Calendly.
- **Messages with the coach,** from the top of Sessions: one written thread, a dot on the Sessions
  tab only when the coach's words wait unread, "Seen" once the coach has read yours. Written offline,
  a message waits on the phone and sends itself later. A push says a message came, never its words.
- **Reminders:** a gentle daily push notification on days with practices left, and session reminders
  24 hours and 1 hour before, by email and push.
- **Me:** a **profile photo** (made small on the phone, with no location data), English or Spanish,
  Light, Dark or Device appearance, time zone, reminder time, consents to review or withdraw,
  **Download my data** (a ZIP), **Delete my account**, and the guide film under Help.
- **Fact of the day:** the installed app's first open each day shows a finding from published
  research, with its source.
- **Works offline:** screens load from the phone, ticks queue and send themselves later, and a
  played demo video stays on the device.
- **When coaching ends,** the client sees a warm farewell with their download and delete options,
  or keeps using the app if the coach makes them an **app member**.

<details>
<summary><b>Every client screen in dark mode</b></summary>
<br>

|                                                                                           |                                                                                                   |                                                                                                       |
| :---------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------: |
|   <img src="docs/screenshots/client-sign-in-dark.webp" width="240" alt="Sign-in, dark">   |       <img src="docs/screenshots/client-welcome-dark.webp" width="240" alt="Welcome, dark">       |         <img src="docs/screenshots/client-consent-dark.webp" width="240" alt="Consent, dark">         |
|     <img src="docs/screenshots/client-today-dark.webp" width="240" alt="Today, dark">     |      <img src="docs/screenshots/client-practice-dark.webp" width="240" alt="Practice, dark">      | <img src="docs/screenshots/client-breathing-guide-dark.webp" width="240" alt="Breathing guide, dark"> |
| <img src="docs/screenshots/client-watch-how-dark.webp" width="240" alt="Watch how, dark"> |       <img src="docs/screenshots/client-feeling-dark.webp" width="240" alt="Feeling, dark">       |     <img src="docs/screenshots/client-supplements-dark.webp" width="240" alt="Supplements, dark">     |
|     <img src="docs/screenshots/client-level-dark.webp" width="240" alt="Level, dark">     |          <img src="docs/screenshots/client-week-dark.webp" width="240" alt="Week, dark">          |      <img src="docs/screenshots/client-reflection-dark.webp" width="240" alt="Reflection, dark">      |
|  <img src="docs/screenshots/client-sessions-dark.webp" width="240" alt="Sessions, dark">  |            <img src="docs/screenshots/client-me-dark.webp" width="240" alt="Me, dark">            |      <img src="docs/screenshots/client-today-es-light.webp" width="240" alt="Today in Spanish">       |
|  <img src="docs/screenshots/client-progress-dark.webp" width="240" alt="Progress, dark">  | <img src="docs/screenshots/client-progress-weeks-dark.webp" width="240" alt="Twelve weeks, dark"> |                                                                                                       |

</details>

---

## Features for the coach

The coach's area is desktop-first, opens only after a second sign-in step (an authenticator app
code), and is kept out of the client app's code: a client's phone never loads or runs it.

### Clients: who needs you, first

<img src="docs/screenshots/coach-roster-light.webp" alt="The client list, with attention flags">

- **Attention flags in plain words:** a voice or video note waiting, a message waiting, mood
  dropping, a low week, no activity, health info updated, an invite not accepted. Whoever needs the coach most comes first.
- **Each row at a glance:** day of the programme, the last two weeks of practice, a feelings
  sparkline, last active, the next session and notes waiting. It updates live.
- **Invite a client** with their name, email and language. **App members** (clients who keep the app
  after coaching) and **past clients** are listed apart.

<details>
<summary><b>The same list in dark mode</b></summary>
<br>
<img src="docs/screenshots/coach-roster-dark.webp" alt="The client list in dark mode">
</details>

### A client's page

|                                                                                              |                                                                                                        |
| :------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------: |
|          <img src="docs/screenshots/coach-client-light.webp" alt="A client's page">          | <img src="docs/screenshots/coach-client-shared-light.webp" alt="What they shared, notes and coaching"> |
| **Twelve weeks of practice**, feelings over time, each practice's completion, health answers |   **What they shared:** feelings, notes, reflections, voice and video notes; private notes; coaching   |

- **Practice heatmap**, a feelings chart, completion per practice, and points and streak settings.
- **Health information** with every earlier version, marked when read.
- **Voice and video notes** played through short-lived private links, then marked heard.
- **Messages:** the written thread with the client and a reply box; **Reply** on a voice note or a
  reflection answers it in a message. Read once on screen; read-only once coaching ends.
- **Private notes** on the client and on each session, seen only by the coach.
- **Sessions:** Calendly bookings appear by themselves; add others by hand.
- **Coaching:** pause, resume or end it, set rest days a week, or make them an app member.
- **Weekly questions:** up to three per client (sleep, stress, energy, anything), written in
  the client's language; answers week by week, a scale as a quiet line.
- **A printable one-page brief** to read before a session, with the latest answers to the weekly questions.

### Programmes, library and supplements

|                                                                                  |                                                                              |
| :------------------------------------------------------------------------------: | :--------------------------------------------------------------------------: |
|  <img src="docs/screenshots/coach-programme-light.webp" alt="Programme editor">  | <img src="docs/screenshots/coach-library-light.webp" alt="Practice library"> |
| **The programme editor:** how often, what time of day, in order; supplements too |   **The library:** every practice in English and Spanish, grouped by type    |

<img src="docs/screenshots/coach-practice-video-light.webp" alt="A practice's demo video in the editor">

- **Programme editor:** dates, practices with cadence (every day, weekdays, chosen days) and time of
  day, drag to reorder, supplements with amounts. An edit to a practice that has started applies from
  tomorrow, so history never changes.
- **Practice library:** written in both languages, with a drawing, day or night, a timer or
  breathing pattern, "why it helps" and research links, the coach's **audio recording** (a file, or
  **recorded right there** in the browser: a level meter, pause, listen back, record again, an
  optional trim of the quiet at either end, and tips for a clear recording; made an M4A on the
  coach's computer), and a **demo video** (made small on the coach's computer before upload: 720p,
  about 8 MB a minute).
- **Starter techniques** to review and add, and a **supplement library**.

### Bookings, email updates and usage

|                                                                                |                                                                                 |                                                                 |
| :----------------------------------------------------------------------------: | :-----------------------------------------------------------------------------: | :-------------------------------------------------------------: |
|     <img src="docs/screenshots/coach-bookings-light.webp" alt="Bookings">      | <img src="docs/screenshots/coach-email-updates-light.webp" alt="Email updates"> | <img src="docs/screenshots/coach-usage-light.webp" alt="Usage"> |
| **Bookings:** Calendly connected; bookings that don't match a client wait here |     **Email updates:** a daily summary, first sign-ins and finished set-ups     |   **Usage:** how close the app is to each free plan's limits    |

- **Calendly:** bookings, reschedules and cancellations arrive by webhook and a sync every 30
  minutes; cancelling in the app cancels in Calendly.
- **Email updates:** a daily summary at the coach's chosen time (who practised, who's been quiet,
  notes to hear, today's sessions, and a note when downloads near the free plan's limit), and alerts
  when a client first signs in, finishes setting up or sends a message (their first name only, never
  what they wrote). Every address is confirmed with a code.
- **Usage:** database, file storage, demo videos, emails and server tasks against the free plans, so
  the coach can see the app stays within them, plus an estimate of this month's downloads against the
  free 5 GB (the files the app hands out), with a line in the daily summary once it passes about 80%.
- **Every part of the coach's area has its own address** ([list](docs/COACH_ADDRESSES.md)).

---

## Privacy and security, in plain words

- **The database is in London (UK),** on Supabase. Email (Resend), bookings (Calendly) and the
  encrypted backups (GitHub) are handled in the USA, each under that company's data processing
  terms; [`docs/PRIVACY.md`](docs/PRIVACY.md) lists every place data goes.
- **The database itself decides who sees what.** Every table has row-level security: a client
  sees only their own rows, and the coach sees only their own clients, by the state of each
  coaching link. Thousands of automated checks try to break these rules from every side.
- **Consent comes first.** Health data, voice notes and video notes each need their own consent.
  Withdrawing it hides the data from the coach and pauses logging; voice and video notes are deleted
  within a day.
- **The coach's area needs two steps** to open: an email code and an authenticator app code.
- **No analytics, no trackers, no adverts.** No client data in logs.
- **Short-lived links** (10 minutes at most) for every voice note, video note, recording and demo
  video. Video notes are deleted 30 days after they're sent.
- **Clients own their data:** download it all as a ZIP, or delete the account, at any time.
- **Retention:** 12 months after coaching ends, the client is reminded to download their data, and
  the account is deleted 30 days later.
- **Encrypted backups:** the database nightly and voice notes weekly, encrypted to a key only the
  coach holds, with a monthly restore drill.
- **No secrets in this repository.** It is public; keys live only in GitHub and Supabase secrets.

The full record of processing, DPIA and privacy notice (English and Spanish) are in
[docs/PRIVACY.md](docs/PRIVACY.md).

## How it looks and feels

**"Lab notebook × meditation room":** warm, not clinical; precise, not noisy, with soft depth and
glow. The client app should feel like [grantrogerswellness.com](https://grantrogerswellness.com) in
your hand.

- **One signature, the orbit,** taken from the logo's atom orbits. It replaces every progress bar.
- **Mostly calm, neutral surfaces;** colour is earned. Light is Sage and Saffron, dark is Moss and
  Honey, each practice type has its own soft tint, and every text colour is contrast-tested.
- **Motion follows breath:** slow and soft, nothing loops on an idle screen, and reduced motion is
  respected everywhere.
- **Feels like an iPhone app:** every touch answers within a frame, sheets follow the finger, tabs
  slide, and haptics tick where the phone supports them.
- **Never guilt-inducing:** no red for a missed practice, no streak flames, no leaderboards, no
  confetti.

The full direction, tokens and rules are in [docs/design-direction.md](docs/design-direction.md).

## How it's built

```mermaid
flowchart LR
  subgraph devices["Devices"]
    client["Client's phone<br/>installed web app,<br/>offline cache and write queue"]
    coach["Coach's computer<br/>coach area, lazy-loaded"]
  end
  pages["Cloudflare Pages<br/>static app, strict CSP"]
  subgraph supabase["Supabase, London"]
    auth["Auth<br/>email codes, TOTP for the coach"]
    db[("Postgres<br/>row-level security")]
    storage[("Storage<br/>private buckets")]
    functions["Edge Functions"]
    cron["pg_cron<br/>reminders, sync, retention"]
    realtime["Realtime<br/>roster pulse"]
  end
  calendly["Calendly"]
  resend["Resend<br/>email"]
  push["Browser push services"]

  pages -->|serves| client
  pages -->|serves| coach
  client -->|own JWT| db
  coach -->|own JWT, AAL2| db
  client --> auth
  coach --> auth
  client -->|signed links| storage
  coach --> realtime
  cron --> functions
  functions --> db
  functions --> resend
  functions --> push
  calendly -->|webhook| functions
  functions -->|sync| calendly
```

| Layer     | What                                                                                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Front end | Vite, React 19, TypeScript (strict), React Router, TanStack Query (persisted to IndexedDB), Tailwind 4, react-i18next, Workbox service worker                     |
| Back end  | Supabase (Free plan, London): Postgres with RLS, Auth (email OTP, TOTP), Storage, Realtime, Edge Functions (Deno), pg_cron and pg_net                             |
| Hosting   | Cloudflare Pages (direct upload), a strict Content Security Policy written at build time                                                                          |
| Services  | Calendly (bookings), Resend (email), Web Push (VAPID)                                                                                                             |
| Rules     | The client bundle never includes coach code; pure domain logic (time zones, cadence, streaks, flags) lives in `src/shared` with property tests and ≥ 90% coverage |

```
src/
  app/        routes, shell, service worker registration, styleguide
  client/     client screens (Today, Week, Progress, Sessions, Me, sign-in, onboarding)
  coach/      coach screens, lazy-loaded behind role + AAL2
  shared/     pure domain logic: dates and time zones, cadence, consistency, rest days, flags
  ui/         the design system: orbit, glyphs, controls
  adapters/   platform seams: haptics, push, recording, storage
  i18n/       English and Spanish, parity enforced
supabase/
  migrations/ schema, RLS policies and RPCs, by CLI migration only
  functions/  Edge Functions: invites, reminders, Calendly, calendar feed, signed links, retention
  tests/      pgTAP: every policy, an RLS fuzzer, a 90-day simulation
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quality: how it's tested

Every change goes through a pull request and a single merge check, `ci-gate`, which needs every job
and the test-integrity gate to pass on the PR's latest commit.

| Layer                         |     Count | Notes                                                               |
| ----------------------------- | --------: | ------------------------------------------------------------------- |
| Unit tests (Vitest)           | **1,361** | ≥ 90% coverage on `src/shared`, property tests for domain logic     |
| End-to-end tests (Playwright) |   **580** | WebKit (iPhone) and Chromium, light and dark, English and Spanish   |
| Database assertions (pgTAP)   | **2,408** | Every policy, negative cases, an RLS fuzzer and a 90-day simulation |
| Edge Function tests (Deno)    |   **236** | Against the real local Supabase                                     |
| Load test (k6)                |         1 | 500 clients, ten coaches, a spike of doubled ticks                  |

_Tests as written in the code, counted by `node scripts/test-integrity/check.ts` on 30 December 2026. Some run over many inputs: Vitest runs 1,939 unit tests in all._

| Lane      | What runs                                                                                                                            | When                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Fast**  | TypeScript, ESLint (import boundaries), Prettier, i18n parity, design-token check, bundle budget, unit tests with coverage           | Draft PRs, every push to `main`, locally |
| **Full**  | Fast, plus pgTAP, Edge Functions, e2e, accessibility (axe), installability, visual comparison, Lighthouse, live e2e against Supabase | PRs marked ready, releases               |
| **Heavy** | k6 load, mutation testing (Stryker), security scans                                                                                  | Weekly, and before every release         |

**Thresholds** (they may only get stricter): initial client JavaScript ≤ 170 KB gzipped; Lighthouse
performance ≥ 0.90, accessibility and best practices ≥ 0.95; zero serious or critical axe issues;
visual difference ≤ 0.1%; mutation score ≥ 70; load p95 ≤ 300 ms, zero duplicate ticks and zero
RLS violations; **no retries anywhere**.

**The integrity gate** stops tests being weakened quietly: no skipped or focused tests, no retries,
no loosened thresholds, no drop in the number of tests in any layer, and no changed test or visual
baseline without a written reason (and, for baselines, the coach's own approval). On pull requests it
runs the base branch's copy of itself, so a change can't weaken the check that judges it. See
[docs/TESTING.md](docs/TESTING.md).

## Getting started (developers)

Needs Node 22+, pnpm 10, ffmpeg (for the screenshots and films), and Docker for local Supabase (Deno for the Edge Function tests).

```bash
pnpm install
pnpm dev                      # the app at http://localhost:5173
```

| Task                                   | Command                                                |
| -------------------------------------- | ------------------------------------------------------ |
| Fast lane (static checks + unit tests) | `pnpm test:fast`                                       |
| Unit tests / coverage                  | `pnpm test:unit` / `pnpm test:coverage`                |
| Build + bundle budget                  | `pnpm build && pnpm check:bundle`                      |
| End-to-end (after `pnpm build:e2e`)    | `pnpm test:e2e --project=desktop-chromium`             |
| Local Supabase                         | `pnpm db:start`                                        |
| Reset the database and seed it         | `pnpm db:reset`                                        |
| Database tests (pgTAP)                 | `pnpm db:test`                                         |
| Test-integrity check against `main`    | `node scripts/test-integrity/check.ts`                 |
| Screenshots for this README            | `pnpm build:e2e && pnpm screenshots`                   |
| Guide films                            | see [scripts/video/README.md](scripts/video/README.md) |

House rules for contributors (and for Claude, which builds most of this app) are in
[CLAUDE.md](CLAUDE.md): design tokens only, client code never imports coach code, every table gets
RLS and pgTAP tests, every string in English and Spanish, never weaken a test, and nothing that
costs money without the coach's say-so.

## Releases and deploys

1. Changes land on `main` through squash-merged PRs with Conventional Commit titles.
2. **release-please** keeps a release PR with the next version and the [changelog](CHANGELOG.md).
3. Merging it runs the full and heavy lanes again on the release commit, then deploys **staging**,
   then **production**: an encrypted database backup, migrations, secrets, Auth settings, Edge
   Functions, the app on Cloudflare Pages, and a smoke test. A failed smoke test rolls Pages back.

Staging can also be deployed by hand to try a fix; production is deployed only by a release. Full runbook:
[docs/RELEASE.md](docs/RELEASE.md); restoring a backup: [docs/RESTORE.md](docs/RESTORE.md).

## Screenshots and films

- **Screenshots** in this README are made by
  [`scripts/screenshots/capture.ts`](scripts/screenshots/capture.ts): the real app built for tests,
  answered by fictional demo data, on an iPhone-sized phone (light and dark, English and Spanish)
  and a 1440 × 900 desktop. Re-make them after a release with `pnpm build:e2e && pnpm screenshots`.
- **Guide films:** two narrated walkthroughs recorded from the real app with the same demo data: one
  for clients (portrait, with subtitles) and one for the coach (desktop). Render them with
  `pnpm video client` and `pnpm video coach` as described in
  [scripts/video/README.md](scripts/video/README.md). The client film, made smaller, is the one
  kept in the repository (`public/films/`), shown to clients at `/guide`.

## Documentation

| Document                                                                           | What's in it                                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                       | Front end, back end, Edge Functions, storage and the RLS model             |
| [docs/design-direction.md](docs/design-direction.md)                               | The look and feel: colour, type, the orbit, motion, touch, bans            |
| [docs/TESTING.md](docs/TESTING.md)                                                 | Test lanes, the integrity gate, RLS fuzzing, concurrency checks, baselines |
| [docs/PRIVACY.md](docs/PRIVACY.md)                                                 | Record of processing, processors, DPIA, privacy notice (EN and ES)         |
| [docs/DECISIONS.md](docs/DECISIONS.md)                                             | Every decision and platform fact, with dates                               |
| [docs/PLAN.md](docs/PLAN.md)                                                       | The build plan, phase by phase                                             |
| [docs/RELEASE.md](docs/RELEASE.md)                                                 | What a release does, and what to do when a deploy fails                    |
| [docs/RESTORE.md](docs/RESTORE.md)                                                 | Restoring from an encrypted backup                                         |
| [docs/SETUP.md](docs/SETUP.md)                                                     | The coach's one-off set-up steps                                           |
| [docs/COACH_ADDRESSES.md](docs/COACH_ADDRESSES.md)                                 | Every address in the coach's area and the client app                       |
| [docs/TEST_CHANGES.md](docs/TEST_CHANGES.md)                                       | The written reason for every changed test or baseline                      |
| [docs/research/platform-facts-2026-12.md](docs/research/platform-facts-2026-12.md) | Platform limits and facts checked at build time, with sources              |
| [PROGRESS.md](PROGRESS.md)                                                         | Living checklist of what's done and what's next                            |
| [CHANGELOG.md](CHANGELOG.md)                                                       | Every release                                                              |
| [COACH_APP_BUILD_PROMPT.md](COACH_APP_BUILD_PROMPT.md)                             | The original brief                                                         |
| [scripts/video/README.md](scripts/video/README.md)                                 | Rendering the guide films                                                  |
| [scripts/voice/README.md](scripts/voice/README.md)                                 | The films' AI voice-overs                                                  |

---

<div align="center">
<sub>Grant Rogers Wellness · built with care, tested without shortcuts</sub>
</div>
