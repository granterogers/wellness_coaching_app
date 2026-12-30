# Privacy and data protection

Brief §15. This is a working draft for the coach. It is not legal advice: the coach is the
controller and decides what goes out. Square brackets mark what only the coach can fill in. Platform
facts were checked on 2026-12-22 (sources at the end); check them again before go-live.

## 1. Record of processing (UK GDPR Article 30)

**Controller:** [the coach's trading name], [postal address], [contact address for privacy
requests]. A sole trader; no DPO is needed (no large-scale processing of special-category data).

| What                                                                                                                                                                                                                                                                                                                                                                                                                                              | Whose                                                                               | Why                                     | Lawful basis (Art. 6)                                                                | Special category (Art. 9)                                                                                                                                                       | Where it lives                                                                                                                | How long                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name, email (in Supabase Auth), language, time zone, reminder time                                                                                                                                                                                                                                                                                                                                                                                | Clients, and people invited who never accept (the coach types their name and email) | An account; reminders in their language | Contract (6(1)(b)); for an invite, steps before a contract                           | —                                                                                                                                                                               | Supabase (London)                                                                                                             | See "Retention" below                                                                                                                                                                                                                                                                                             |
| Profile photo (optional: a square JPEG made on the client's device, without EXIF or location)                                                                                                                                                                                                                                                                                                                                                     | Clients                                                                             | Shown to the client and their coach     | Contract                                                                             | —                                                                                                                                                                               | Supabase Storage (London)                                                                                                     | Until the client removes or changes it (the old file goes within the hour), deletes the account, or retention                                                                                                                                                                                                     |
| Sign-in records: Auth's audit log (email, IP address, time), Supabase API and function logs (IP addresses)                                                                                                                                                                                                                                                                                                                                        | Everyone who signs in                                                               | Security                                | Legitimate interests (6(1)(f))                                                       | —                                                                                                                                                                               | Supabase (London)                                                                                                             | Platform logs: 1 day on the free plan. The database copy of Auth's audit log is to be turned off at go-live (PROGRESS), as it would outlive a deleted account                                                                                                                                                     |
| Health screening (injury, condition, pregnancy, free text)                                                                                                                                                                                                                                                                                                                                                                                        | Clients                                                                             | Keep practices safe                     | Contract                                                                             | Explicit consent (9(2)(a)), versioned                                                                                                                                           | Supabase (London)                                                                                                             | Each version kept (a new answer adds one); see "Retention"                                                                                                                                                                                                                                                        |
| Practices logged, supplements ticked as taken, how they felt, notes, weekly reflections and answers to the coach's weekly check-in questions (each with the question's words as asked), rest days                                                                                                                                                                                                                                                 | Clients                                                                             | Coaching                                | Contract                                                                             | Explicit consent (health data)                                                                                                                                                  | Supabase (London)                                                                                                             | Withdrawing consent hides them from the coach and pauses logging; see "Retention"                                                                                                                                                                                                                                 |
| Voice notes (audio files)                                                                                                                                                                                                                                                                                                                                                                                                                         | Clients                                                                             | Coaching                                | Contract                                                                             | Explicit consent (voice notes, separate)                                                                                                                                        | Supabase Storage (London)                                                                                                     | Deleted within 24 hours of withdrawing that consent; see "Retention"                                                                                                                                                                                                                                              |
| Video notes (short video files, 30 s at most)                                                                                                                                                                                                                                                                                                                                                                                                     | Clients                                                                             | Coaching                                | Contract                                                                             | Explicit consent (video notes, separate from voice notes)                                                                                                                       | Supabase Storage (London)                                                                                                     | Deleted 30 days after they are sent, and within 24 hours of withdrawing that consent; the files never in the backups                                                                                                                                                                                              |
| Programmes, practices and supplements (name, amount, when) the coach assigns, the coach's weekly check-in questions for the client, the coach's mark that a screening was read                                                                                                                                                                                                                                                                    | Clients                                                                             | Coaching                                | Contract                                                                             | A programme can reveal health (its title, what it avoids): the health-data consent. They stay visible to the coach after a withdrawal (§4)                                      | Supabase (London)                                                                                                             | See "Retention"                                                                                                                                                                                                                                                                                                   |
| The coach's practice recordings and demo videos (DECISIONS 2026-12-26, 2026-12-29: the coach's own audio, and video of the coach showing a practice; no client appears in them)                                                                                                                                                                                                                                                                   | The coach                                                                           | Showing clients how to practise         | Contract                                                                             | —                                                                                                                                                                               | Supabase Storage (London); on a client's device once played (Cache Storage)                                                   | Until the coach replaces or removes it, or deletes the practice or their account (the file goes within the hour); not in the backups; a client's device keeps a played copy until they sign out or it is pushed out by newer ones                                                                                 |
| Settings (rest allowance, theme, streak and points settings)                                                                                                                                                                                                                                                                                                                                                                                      | Clients                                                                             | The app's features                      | Contract                                                                             | —                                                                                                                                                                               | Supabase (London)                                                                                                             | See "Retention"                                                                                                                                                                                                                                                                                                   |
| Consent records (kind, version, given, withdrawn)                                                                                                                                                                                                                                                                                                                                                                                                 | Clients                                                                             | Proof of consent (Art. 7(1))            | Legal obligation (6(1)(c))                                                           | —                                                                                                                                                                               | Supabase (London)                                                                                                             | As the account                                                                                                                                                                                                                                                                                                    |
| Coach's notes (on a client, on a session)                                                                                                                                                                                                                                                                                                                                                                                                         | Clients                                                                             | Coaching                                | Legitimate interests                                                                 | May hold health details: the health-data consent. They stay readable to the coach after a withdrawal, so the coach adds no health details to them after one (§4)                | Supabase (London)                                                                                                             | Deleted with the client's account, when the coach deletes the link, or by retention                                                                                                                                                                                                                               |
| Sessions (times, status, meeting link)                                                                                                                                                                                                                                                                                                                                                                                                            | Clients                                                                             | Scheduling                              | Contract                                                                             | —                                                                                                                                                                               | Supabase (London)                                                                                                             | See "Retention"                                                                                                                                                                                                                                                                                                   |
| Messages between a client and their coach (DECISIONS 2026-12-30: plain text, at most 2,000 characters, when each was written and read, what a coach's message answers)                                                                                                                                                                                                                                                                            | Clients, the coach                                                                  | Correspondence about the coaching       | Contract                                                                             | None asked for. A client may volunteer health details in a message: [the coach: confirm with advice that explicit consent (9(2)(a)) covers these, as for notes]                 | Supabase (London); a push or an email says only that a message came and from whom (a first name), never its words             | As the account; never edited or deleted on their own, gone with the coaching link (a deleted invite) or the account                                                                                                                                                                                               |
| Calendly bookings: the name and email the app pre-fills, an internal client id (in the booking link), times                                                                                                                                                                                                                                                                                                                                       | Clients and anyone booking with the coach's link                                    | Booking; matching a booking to a client | Contract; legitimate interests for someone not yet a client                          | —                                                                                                                                                                               | Calendly (USA); Supabase (London)                                                                                             | Calendly: the coach's account, under the coach's control. Supabase: unmatched bookings until matched or 7 days after the booking ends; a deleted client's booking ids (pseudonymous) kept so the next sync ignores them, and cancels in Calendly the bookings still to come, until a week after each booking ends |
| Push subscriptions (browser endpoint and keys)                                                                                                                                                                                                                                                                                                                                                                                                    | Clients and the coach                                                               | Reminders                               | Consent: the browser's own permission prompt, then the Gentle reminders switch in Me | —                                                                                                                                                                               | Supabase (London)                                                                                                             | Until switched off, signed out, ten newer devices, or the push service says it's gone                                                                                                                                                                                                                             |
| Reminder log (who, which reminder or message notification, which day)                                                                                                                                                                                                                                                                                                                                                                             | Clients and the coach                                                               | Send each reminder once                 | Contract                                                                             | —                                                                                                                                                                               | Supabase (London)                                                                                                             | 14 days (daily reminders), 30 days (session reminders, message notifications)                                                                                                                                                                                                                                     |
| Calendar feed token (only its SHA-256 is stored)                                                                                                                                                                                                                                                                                                                                                                                                  | Clients                                                                             | Sessions in their calendar app          | Contract                                                                             | —                                                                                                                                                                               | Supabase (London)                                                                                                             | Until the client turns the feed off or deletes the account                                                                                                                                                                                                                                                        |
| Retention reminders sent (who, when)                                                                                                                                                                                                                                                                                                                                                                                                              | Clients                                                                             | Delete only after a confirmed reminder  | Legal obligation                                                                     | —                                                                                                                                                                               | Supabase (London)                                                                                                             | Until the account goes                                                                                                                                                                                                                                                                                            |
| Emails (address, subject and body of invites, one-time codes, session reminders, retention reminders)                                                                                                                                                                                                                                                                                                                                             | Clients                                                                             | Sign-in, invites, reminders             | Contract                                                                             | — (no health data in any email)                                                                                                                                                 | Resend (USA)                                                                                                                  | Resend's own logs                                                                                                                                                                                                                                                                                                 |
| The coach's email updates (DECISIONS 2026-12-29): a daily summary (each client's first name, yesterday's practices done as a count or a rest day, when they were last active, the roster's practice and activity flags (never feelings, health answers or consents), how many voice notes are waiting, today's session times, who hasn't signed in or finished setting up) and alerts (a client's first sign-in or finished setup, by first name) | Clients                                                                             | Coaching: notice who needs a word       | Legitimate interests (the coach already sees all of it in the app)                   | Counts and dates derived from what the client logs: only for a client whose health-data consent stands. Never how they felt, notes, reflections, screening answers or free text | Resend (USA), then the coach's own mailbox (an address the coach proved by a code)                                            | Resend's own logs and the coach's mailbox; in the app, a queued email at most 30 minutes, the first-sign-in and setup events 60 days                                                                                                                                                                              |
| On the client's devices: the app's cache of their data and their own photo, unsent ticks and messages, unsent voice recordings, settings flags                                                                                                                                                                                                                                                                                                    | Clients                                                                             | Working offline                         | Contract                                                                             | The same health data, on the client's own device                                                                                                                                | The browser's storage (IndexedDB, localStorage)                                                                               | Until the client signs out on that device or clears the browser. A deletion clears the device it's made on; other devices keep their copy until then. The device's language and theme stay after a sign-out or deletion: a setting of the device, not the client's data (DECISIONS 2026-12-28)                    |
| Encrypted backups: the database nightly, voice notes weekly (from go-live; `docs/RESTORE.md`)                                                                                                                                                                                                                                                                                                                                                     | Everyone in the database                                                            | Recovery                                | Legitimate interests                                                                 | The same data, encrypted with age to a key only the coach holds                                                                                                                 | GitHub Actions artifacts (USA); plaintext only on GitHub's runner while it's encrypted, or during the monthly drill (minutes) | 14 days. A voice note withdrawn or an account deleted lives on in the backups until they expire. A restore would undo deletions and withdrawals made since the backup, so every health-data consent is withdrawn after one and clients are asked to repeat any deletion (`docs/RESTORE.md`)                       |

**App members** (DECISIONS 2026-12-24). A client who keeps the app after coaching, paying the coach
for it, has an open link: the same data, purposes and lawful bases as a coached client (the contract
is now for the app rather than coaching), and the coach keeps seeing what they log for as long as
the health-data consent stands, which they can withdraw in Me at any time. The membership's start date
is recorded on the link. Retention runs from when the membership ends, as from the end of coaching.

**Retention.** A client's data goes when they delete their account (straight away, from the app), or
automatically about 12 months after coaching (or app membership) ends: the daily job emails an export reminder, and
deletes the account no sooner than 30 days after that email was accepted. A withdrawn invite goes 12
months after it was sent, a deleted invite after a week, and a sign-in account that never got a
profile after a week. Coaching that is still open (invited, active or paused) never expires, so the
coach ends coaching with clients who stop (§4).

**Profile photos** (DECISIONS 2026-12-29). A client may add a photo in Me; with none, their initial
shows. Only they and their coach (once they have accepted the coaching: never on an invite alone,
nor a withdrawn invite's coach) can read it, each with their own session; the app makes no link to
it, and a coach's browser doesn't store it. Only a client whose coaching is open adds one. It is made on the device
(the camera's EXIF, location included, is dropped), is in Download my data, and goes with the
account. Photo files are not in the backups (a restore shows the initial where one is gone).

Not collected: analytics, advertising identifiers, location, contacts. No cookies: the sign-in
session lives in the browser's storage. Nothing about clients goes into the app's logs.

## 2. Processors

| Processor          | What it does                                                                   | Personal data it sees                                                                                                                                                                                                                                                        | Where                                                                     | DPA                                                                                                     | Transfer mechanism                                     |
| ------------------ | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Supabase           | Database, sign-in, file storage, server functions                              | All of §1                                                                                                                                                                                                                                                                    | London (AWS eu-west-2); support and sub-processors may reach from the USA | Supabase DPA. Signing a copy: request it from Supabase (a PandaDoc link); check the free plan qualifies | UK IDTA / Addendum to the EU SCCs in its DPA           |
| Cloudflare         | Serves the app's files                                                         | Visitors' IP addresses and request details in its edge logs; no client data (the app talks to Supabase directly)                                                                                                                                                             | Global edge                                                               | Cloudflare's DPA, part of its self-serve terms                                                          | Data Privacy Framework (UK Extension) and SCCs         |
| Resend             | Sends email                                                                    | Recipient address and each email's content (invites, one-time codes, session reminders, retention reminders, the coach's email updates)                                                                                                                                      | **USA**, whatever sending region is chosen                                | Pre-signed DPA for every account                                                                        | Data Privacy Framework (UK Extension) and SCCs         |
| Calendly           | Booking (the coach's Standard plan)                                            | The name and email the app pre-fills (and anything the person types), an internal client id in the booking link, times; the app also cancels bookings through its API                                                                                                        | USA                                                                       | Calendly DPA (updated 2026-06-01); a signed copy on request                                             | Data Privacy Framework, then SCCs with the UK Addendum |
| GitHub (Microsoft) | Runs the backups (from go-live) and stores the encrypted artifacts for 14 days | Its runners hold the plaintext dump while it's encrypted and during the monthly restore drill (minutes), and the production credentials as secrets; the stored artifacts are ciphertext. The repository is public, so any signed-in GitHub user can download that ciphertext | USA                                                                       | GitHub's DPA (in its customer terms)                                                                    | Data Privacy Framework (UK Extension) and SCCs         |

**Not processors in practice.** The browsers' push services (Apple, Google, Mozilla, Microsoft) carry
reminders end to end encrypted (Web Push): they see an endpoint and ciphertext, never the text.
The coach's own email and calendar providers receive what the coach forwards or subscribes to.

## 3. DPIA (data protection impact assessment)

The ICO expects one for health data. This follows the ICO's template headings.

**Need.** Health data, about people who may be vulnerable (an injury, pregnancy), tracked day by
day: two of the EDPB's criteria, and good practice for health data at any scale.

**Nature.** Collected from the client in the app (and voice recordings), from Calendly bookings, and
written by the coach. Kept in Supabase London. Reached by the client, and by their coach as
`docs/ARCHITECTURE.md` (RLS model) sets out: health data only while the health-data consent stands;
an ended client's data read-only until retention (an app member's link is still open, so the same as a
coached client's, consent included); invited and withdrawn people's profile and status
only; sessions, programmes, messages (correspondence, DECISIONS 2026-12-30) and the coach's own notes
whatever the consent. Enforced in the database
(row-level security, tested exhaustively: `supabase/tests/030_rls_fuzz.sql`). The coach signs in with a one-time code and an
authenticator app (two factors); clients with a one-time code.

**Scope.** One coach, tens of clients, UK and Spanish-speaking clients. Health data is brief and
self-reported: how a practice felt (five moods), short notes, a three-question screening.

**Context.** Clients are adults who chose coaching and were invited. They expect the coach to see
what they log. Some may be vulnerable (an injury, pregnancy). The app is not a medical device and
says so.

**Purposes.** To coach: adapt practices, notice someone struggling, keep practices safe.

**Consultation.** [The coach: ask two or three clients to read the privacy notice and the consent
screen, and note what they said.]

**Necessity and proportionality.** Minimal fields; free text optional; voice notes and video notes
each separately optional (video notes at most 30 seconds, deleted after 30 days, their files never backed up); no analytics; export (ZIP with voice and video notes) and deletion in Me, tested end to end;
retention automatic once coaching ends (about 12 months, a reminder at least 30 days before); consent
withdrawn as easily as given, from Me.

**Risks and measures.**

| Risk                                                               | Likelihood / severity | Measures                                                                                                                                                                                                                                                                                                               | Residual |
| ------------------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| One client sees another's data                                     | Remote / severe       | RLS on every table, deny by default; pgTAP and fuzz tests across every actor; reviewed on every database change                                                                                                                                                                                                        | Low      |
| The coach's account is taken over                                  | Possible / severe     | Two factors required for every coach read (AAL2 in the database); 2FA on every provider account (checklist)                                                                                                                                                                                                            | Low      |
| A former coach keeps seeing a client                               | Remote / moderate     | Links end; an ended coach sees only what the rules allow, read-only, until retention                                                                                                                                                                                                                                   | Low      |
| Data kept too long                                                 | Possible / moderate   | Daily retention job; voice notes purged within 24 hours of withdrawal; video notes 30 days after they are sent; backups expire after 14 days; the coach ends coaching with clients who stop                                                                                                                            | Low      |
| Transfer to the USA (Resend, Calendly, GitHub)                     | Certain / low         | Emails and bookings hold no health data (the coach adds no health questions in Calendly), apart from the coach's own email updates, which carry first names and practice counts only, only with the client's health-data consent, and only once the coach turns them on; backups encrypted before upload; DPF and SCCs | Low      |
| Leak through logs or error reports                                 | Remote / moderate     | No third-party analytics or error tracking; the app's logs carry no client data; backup errors print no client data                                                                                                                                                                                                    | Low      |
| Loss of data                                                       | Remote / moderate     | Nightly encrypted backups from go-live; a restore drill on every full test run (test data), and monthly from production into a throwaway database on the runner                                                                                                                                                        | Low      |
| Backups exposed (public artifacts; the private key lost or stolen) | Remote / severe       | age encryption (X25519, ChaCha20-Poly1305); the key only with the coach, kept offline too; secrets limited to `main` (SETUP step 9); the coach restores on their own computer; 14-day expiry                                                                                                                           | Low      |
| A client relies on the app instead of a doctor                     | Possible / moderate   | The disclaimer before starting; screening flags shown to the coach                                                                                                                                                                                                                                                     | Low      |

**Sign-off.** [The coach: name, date, and "approved"; review yearly or when anything above changes.]

## 4. The coach's checklist

- [ ] **ICO data protection fee.** Pay at <https://ico.org.uk/fee> (tier 1, £52 a year; £5 off by
      Direct Debit, as of 2026). Processing health data for coaching isn't exempt.
- [ ] **Two-factor sign-in on every account:** GitHub, Supabase, Cloudflare, Resend, Calendly, the
      domain registrar, the email account all of these send resets to, and the password manager.
- [ ] **Processor terms.** Keep a copy (PDF) of each DPA in §2. Ask Supabase for the signed copy.
- [ ] **EU representative (Article 27 EU GDPR).** Needed only if the coach offers coaching to people
      in the EU (for example clients in Spain) without an establishment there, and the processing isn't
      occasional. Health data at any scale makes the "occasional and low risk" exemption hard to rely
      on. Options: take advice, or appoint a representative service (it costs money: ask before
      committing, rule 7), or coach only people in the UK. Clients outside the EU and UK (Latin
      America) bring their own local laws; take advice if that grows.
- [ ] **The privacy notice** (§5): fill in the brackets, publish it on grantrogerswellness.com, and
      link it from the invite email and the consent screen.
- [ ] **The DPIA** (§3): consultation and sign-off.
- [ ] **A breach plan.** If client data leaks: within 72 hours tell the ICO (unless unlikely to harm
      anyone) and, if the risk is high, the people affected. Keep a log of any incident, reported or
      not.
- [ ] **Requests from clients.** Export, deletion and consent are self-serve in Me. The export
      covers what the client logged; it doesn't hold the coach's notes about them, their sign-in
      email or device records. A client asking for everything gets those from the coach (Claude can
      write the query). Any request gets an answer within one month.
- [ ] **End coaching with clients who stop.** Open coaching never expires, so retention starts only
      once the coach ends it.
- [ ] **Notes, programmes and messages after a withdrawal.** The coach's notes and programmes, and
      the messages between the coach and a client, stay visible after a client withdraws health
      consent (messages are correspondence, not health data, and the client's notice says so). Add
      no health details to notes or programmes after that.
- [ ] **Calendly.** Add no booking questions that invite health details, and keep Calendly's own
      data retention in step with the app's (Calendly → Settings).

## 5. Privacy notice

For the coach to review. The app's consent screen is consistent with it, in brief.

### English

**Your privacy with GR Wellness**

I'm [Grant Rogers], a wellness coach, and I'm responsible for your information ("controller").
Contact me at [privacy contact address].

**What I collect, and why.** Your name and email address, to give you an account and send your
sign-in codes. Your language, time zone and reminder time, so the app works for you. A profile
photo, if you add one (only you and I see it). To coach you,
with your explicit consent: your answers to the health questions before you start, the practices
you log, the supplements you mark as taken, how they felt, your notes and reflections (with your answers to my weekly questions), and, if you choose, voice notes and short video notes (to show me
something, such as where it hurts). When you book a
session, Calendly receives your name and email (the app fills them in) and an internal reference.
The messages you and I write to each other in the app (a notification of
one says only that it came, never what it says). My own notes about our coaching.

**What I don't do.** No advertising, no analytics, no selling or sharing of your information. Only
I see your health information, and I stop seeing what you log if you withdraw your consent. Our
messages aren't health data, so they stay, for both of us, if you do.

**Legal basis.** Coaching you under our agreement; your explicit consent for health information,
voice notes and video notes (each asked for separately); keeping a record of your consent because the law asks me to.

**Where it's kept.** In the UK (Supabase, London). Cloudflare delivers the app itself. A few
services I use are based in the USA: Resend sends the app's emails, Calendly handles bookings, and
GitHub stores encrypted backups for 14 days. Each is bound by a data processing agreement and
approved transfer safeguards. Your health information is never in bookings, and the only emails
that mention it are the summaries the app can send me (if I turn them on): your first name, how many
of your practices you did and when you were last active, never how they felt, your notes or your
health answers, and only while your consent for health information stands. Backups are encrypted with
a key only I hold.

**If you keep the app after coaching.** As an app member, the app works as before and I can still
see what you log while your consent for health information stands; you can withdraw it in Me at any
time.

**How long.** While our coaching (or your app membership) lasts, and for about 12 months after it ends; you'll get an email at
least a month before I delete your data, so you can download a copy. Voice notes are deleted within a day
if you withdraw consent for them (encrypted backups expire within 14 days). Video notes are deleted 30
days after you send them, or within a day if you withdraw consent for them, and the videos are never
backed up. If you delete your account, it goes from the app straight away.
Copies elsewhere follow their own timetable: encrypted backups expire within 14 days, Resend keeps
its record of emails sent to you, and your bookings stay in my Calendly until I remove them. When you
delete your account, the app cancels your sessions still to come there, and Calendly emails you about
each: usually within the hour for the next 60 days, later ones as they come into that window.

**Your rights.** In the app (Me) you can download a copy of everything you've logged and delete
your account. You can withdraw consent at any time, as easily as you gave it; logging pauses until
you give it again. You can ask me for anything else I hold about you (my notes included), ask me to
correct something or limit how I use it, or object to how I use it, and I'll answer within a
month. If you're unhappy, you can complain to the
Information Commissioner's Office (ico.org.uk) [or, in Spain, the AEPD (aepd.es)].

**Not medical advice.** This is coaching, not medical treatment. If you're not sure a practice is
right for you, check with your doctor first.

Last updated: [date]. Version 2026-12 (the consent version the app records).

### Español

**Tu privacidad en GR Wellness**

Soy [Grant Rogers], coach de bienestar, y soy responsable de tu información («responsable del
tratamiento»). Puedes escribirme a [dirección de contacto para privacidad].

**Qué recojo y por qué.** Tu nombre y tu correo, para darte una cuenta y enviarte los códigos de
acceso. Tu idioma, tu zona horaria y la hora de tus recordatorios, para que la app funcione para ti.
Una foto de perfil, si añades una (solo la vemos tú y yo).
Para acompañarte, con tu consentimiento explícito: tus respuestas a las preguntas de salud antes de
empezar, las prácticas que registras, los suplementos que marcas como tomados, cómo te sentiste, tus notas y reflexiones y, si lo eliges,
notas de voz y notas de vídeo cortas (para enseñarme algo, como dónde te duele). Cuando reservas una sesión, Calendly recibe tu nombre y tu correo (la app los
rellena) y una referencia interna. Los mensajes que nos escribimos en la app (su aviso solo dice que
ha llegado, nunca lo que pone). Mis propias notas sobre nuestro trabajo.

**Lo que no hago.** Nada de publicidad ni estadísticas de uso, y no vendo ni comparto tu
información. Solo yo veo tu información de salud, y dejo de ver lo que registras si retiras tu
consentimiento. Nuestros mensajes no son datos de salud, así que, si lo retiras, siguen ahí para
los dos.

**Base legal.** Acompañarte según lo que acordamos; tu consentimiento explícito para la información
de salud, las notas de voz y las notas de vídeo (cada uno por separado); guardar constancia de tu consentimiento porque la ley me lo pide.

**Dónde se guarda.** En el Reino Unido (Supabase, Londres). Cloudflare entrega la propia app.
Algunos servicios que uso están en Estados Unidos: Resend envía los correos de la app, Calendly gestiona las reservas y GitHub guarda
copias de seguridad cifradas durante 14 días. Todos están sujetos a un acuerdo de tratamiento de
datos y a garantías de transferencia aprobadas. Tu información de salud nunca va en las reservas, y
los únicos correos que la mencionan son los resúmenes que la app puede enviarme (si los activo): tu
nombre de pila, cuántas de tus prácticas hiciste y cuándo estuviste activo o activa por última vez,
nunca cómo te sentiste, tus notas ni tus respuestas de salud, y solo mientras mantengas tu
consentimiento para la información de salud. Las copias se cifran con una clave que solo tengo yo.

**Si conservas la app después del acompañamiento.** Como miembro de la app, todo funciona igual y
puedo seguir viendo lo que registras mientras mantengas tu consentimiento para la información de
salud; puedes retirarlo en Yo cuando quieras.

**Cuánto tiempo.** Mientras dure nuestro acompañamiento (o tu membresía de la app) y unos 12 meses después de que termine; te
llegará un correo al menos un mes antes de borrar tus datos, para que puedas descargar una copia. Si
retiras el consentimiento para las notas de voz, se borran en un día (las copias de seguridad
cifradas caducan en 14 días). Las notas de vídeo se borran 30 días después de enviarlas, o en un día
si retiras el consentimiento para ellas, y los vídeos nunca entran en las copias de seguridad. Si borras tu cuenta,
desaparece de la app al momento. Las copias en otros sitios siguen sus propios plazos: las copias de
seguridad cifradas caducan en 14 días, Resend conserva su registro de los correos que te envió y tus
reservas siguen en mi Calendly hasta que las quite. Cuando borras tu cuenta, la app cancela allí tus
sesiones por venir y Calendly te avisa por correo de cada una: normalmente en menos de una hora para
los próximos 60 días, y las posteriores cuando entran en ese plazo.

**Tus derechos.** Desde la app (Yo) puedes descargar una copia de todo lo que has registrado y
borrar tu cuenta. Puedes retirar tu consentimiento cuando quieras, tan fácilmente como lo diste; el
registro se pausa hasta que lo vuelvas a dar. Puedes pedirme cualquier otra cosa que tenga sobre ti
(también mis notas), pedirme que corrija algo o que limite su uso, u oponerte a cómo uso tu información, y te
responderé en un mes. Si no estás conforme, puedes
reclamar ante la Information Commissioner's Office (ico.org.uk) [o, en España, la AEPD (aepd.es)].

**No es consejo médico.** Esto es coaching, no un tratamiento médico. Si no tienes claro que una
práctica sea adecuada para ti, consulta antes con tu médico.

Última actualización: [fecha]. Versión 2026-12 (la versión del consentimiento que guarda la app).

## 6. The disclaimer

Shown before the first practice (onboarding), and in the notice above. The app's copy, in
`src/i18n/locales`:

- EN: "This is coaching, not medical treatment. If you're not sure a practice is right for you, check
  with your doctor first."
- ES: "Esto es coaching, no un tratamiento médico. Si no tienes claro que una práctica sea adecuada
  para ti, consulta antes con tu médico."

## Sources (checked 2026-12-22)

- ICO fee: <https://ico.org.uk/for-organisations/data-protection-fee/>
- Supabase DPA: <https://supabase.com/legal/dpa>
- Cloudflare DPA: <https://www.cloudflare.com/cloudflare-customer-dpa/>
- Resend DPA and data location: <https://resend.com/legal/dpa>, <https://resend.com/security/gdpr>
- Calendly DPA and transfers: <https://calendly.com/legal/data-processing-addendum>,
  <https://calendly.com/help/data-storage-and-international-data-transfers>
- GitHub DPA: <https://github.com/customer-terms/github-data-protection-agreement>
