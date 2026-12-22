# Privacy and data protection

Brief §15. This is a working draft for the coach. It is not legal advice: the coach is the
controller and decides what goes out. Square brackets mark what only the coach can fill in. Platform
facts were checked on 2026-12-22 (sources at the end); check them again before go-live.

## 1. Record of processing (UK GDPR Article 30)

**Controller:** [the coach's trading name], [postal address], [contact address for privacy
requests]. A sole trader; no DPO is needed (no large-scale processing of special-category data).

| What                                                                          | Whose                       | Why                                     | Lawful basis (Art. 6)                      | Special category (Art. 9)                | Where it lives                                | How long                                                                                                  |
| ----------------------------------------------------------------------------- | --------------------------- | --------------------------------------- | ------------------------------------------ | ---------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Name, email, language, time zone, reminder time                               | Clients                     | An account; reminders in their language | Contract (6(1)(b))                         | —                                        | Supabase (London)                             | Until the account is deleted, or 12 months after coaching ends                                            |
| Health screening (injury, condition, pregnancy, free text)                    | Clients                     | Keep practices safe                     | Contract                                   | Explicit consent (9(2)(a)), versioned    | Supabase (London)                             | As above; each version kept (a new answer adds a version)                                                 |
| Practices logged, how they felt, notes, weekly reflections, rest days         | Clients                     | Coaching                                | Contract                                   | Explicit consent (health data)           | Supabase (London)                             | As above. Withdrawing consent hides them from the coach and pauses logging                                |
| Voice notes (audio files)                                                     | Clients                     | Coaching                                | Contract                                   | Explicit consent (voice notes, separate) | Supabase Storage (London)                     | Deleted within 24 hours of withdrawing that consent; otherwise as above                                   |
| Consent records (kind, version, given, withdrawn)                             | Clients                     | Proof of consent (Art. 7(1))            | Legal obligation (6(1)(c))                 | —                                        | Supabase (London)                             | As the account                                                                                            |
| Coach's notes (on a client, on a session)                                     | Clients                     | Coaching                                | Legitimate interests (6(1)(f))             | May contain health data: consent         | Supabase (London)                             | Deleted with the client's account or when the coach deletes the link                                      |
| Sessions (times, status, meeting link)                                        | Clients                     | Scheduling                              | Contract                                   | —                                        | Supabase (London); Calendly for bookings      | As the account; Calendly per its own retention, which the coach controls in Calendly                      |
| Booking name and email not yet matched to a client                            | People booking via Calendly | Match a booking to a client             | Legitimate interests                       | —                                        | Supabase (London)                             | Until matched, or 7 days after the booking ends                                                           |
| Push subscriptions (browser endpoint and keys), reminder log                  | Clients and the coach       | Send reminders once                     | Consent (Gentle reminders, a switch in Me) | —                                        | Supabase (London)                             | Push: until switched off, sign-out or 410 from the push service. Log: 14 days (daily), 30 days (sessions) |
| Calendar feed token (only its SHA-256 is stored)                              | Clients                     | Sessions in their calendar app          | Contract                                   | —                                        | Supabase (London)                             | Until the client turns the feed off or deletes the account                                                |
| Email delivery (address, subject, body of invites, reminders, retention mail) | Clients                     | Sign-in codes, invites, reminders       | Contract                                   | —                                        | Resend (USA)                                  | Resend's own logs (see §2)                                                                                |
| Encrypted backups                                                             | Everyone in the database    | Recovery                                | Legitimate interests                       | Same data, encrypted                     | GitHub Actions artifacts (USA), age-encrypted | 14 days. A restore brings back people deleted since the backup; they're deleted again (`docs/RESTORE.md`) |

Not collected: analytics, advertising identifiers, location, contacts, cookies beyond the sign-in
session in the browser's own storage. Nothing about clients goes into logs (rule 9 of the build).

## 2. Processors

| Processor          | What it does                                                 | Personal data it sees                                                                                            | Where                                                                     | DPA                                                                                                     | Transfer mechanism                                     |
| ------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Supabase           | Database, sign-in, file storage, server functions            | All of §1                                                                                                        | London (AWS eu-west-2); support and sub-processors may reach from the USA | Supabase DPA. Signing a copy: request it from Supabase (a PandaDoc link); check the free plan qualifies | UK IDTA / Addendum to the EU SCCs in its DPA           |
| Cloudflare         | Serves the app's files                                       | Visitors' IP addresses and request details in its edge logs; no client data (the app talks to Supabase directly) | Global edge                                                               | Cloudflare's DPA, part of its self-serve terms                                                          | Data Privacy Framework (UK Extension) and SCCs         |
| Resend             | Sends email                                                  | Recipient address and each email's content (invites, one-time codes, session reminders, retention reminders)     | **USA**, whatever sending region is chosen                                | Pre-signed DPA for every account                                                                        | Data Privacy Framework (UK Extension) and SCCs         |
| Calendly           | Booking (the coach's Standard plan)                          | What people type when booking (name, email), times                                                               | USA                                                                       | Calendly DPA (updated 2026-06-01); a signed copy on request                                             | Data Privacy Framework, then SCCs with the UK Addendum |
| GitHub (Microsoft) | Runs the backups, stores the encrypted artifacts for 14 days | Only ciphertext: the private key never leaves the coach                                                          | USA                                                                       | GitHub's DPA (in its customer terms)                                                                    | Data Privacy Framework (UK Extension) and SCCs         |

**Not processors in practice.** The browsers' push services (Apple, Google, Mozilla, Microsoft) carry
reminders end to end encrypted (Web Push): they see an endpoint and ciphertext, never the text.
The coach's own email and calendar providers receive what the coach forwards or subscribes to.

## 3. DPIA (data protection impact assessment)

The ICO expects one for health data. This follows the ICO's template headings.

**Need.** The app processes special-category data (health) about clients being coached, so a DPIA
is required (ICO list: special-category data, and tracking).

**Nature.** Collected from the client in the app (and voice recordings), from Calendly bookings, and
written by the coach. Kept in Supabase London. Reached by the client, and by their coach only while
coaching is open and consent stands, enforced in the database (row-level security, tested
exhaustively: `supabase/tests/030_rls_fuzz.sql`). The coach signs in with a one-time code and an
authenticator app (two factors); clients with a one-time code.

**Scope.** One coach, tens of clients, UK and Spanish-speaking clients. Health data is brief and
self-reported: how a practice felt (five moods), short notes, a three-question screening.

**Context.** Clients are adults who chose coaching and were invited. They expect the coach to see
what they log. Some may be vulnerable (an injury, pregnancy). The app is not a medical device and
says so.

**Purposes.** To coach: adapt practices, notice someone struggling, keep practices safe.

**Consultation.** [The coach: ask two or three clients to read the privacy notice and the consent
screen, and note what they said.]

**Necessity and proportionality.** Minimal fields; free text optional; voice notes separately
optional; no analytics; export (ZIP with voice notes) and deletion in Me, tested end to end;
retention automatic (12 months after coaching ends, a reminder 30 days before); consent withdrawn
as easily as given, from Me.

**Risks and measures.**

| Risk                                           | Likelihood / severity | Measures                                                                                                        | Residual |
| ---------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------- | -------- |
| One client sees another's data                 | Remote / severe       | RLS on every table, deny by default; pgTAP and fuzz tests across every actor; reviewed on every database change | Low      |
| The coach's account is taken over              | Possible / severe     | Two factors required for every coach read (AAL2 in the database); 2FA on every provider account (checklist)     | Low      |
| A former coach keeps seeing a client           | Remote / moderate     | Links end; an ended coach sees only what the rules allow, read-only, until retention                            | Low      |
| Data kept too long                             | Possible / moderate   | Daily retention job; voice notes purged within 24 hours of withdrawal; backups 14 days                          | Low      |
| Transfer to the USA (Resend, Calendly, GitHub) | Certain / low         | Emails hold no health data; Calendly holds bookings only; backups encrypted before upload; DPF and SCCs         | Low      |
| Leak through logs or error reports             | Remote / moderate     | No third-party analytics or error tracking; logs carry no client data; backup errors print only codes           | Low      |
| Loss of data                                   | Remote / moderate     | Nightly encrypted backups, a restore drill on every full test run and monthly against production                | Low      |
| A client relies on the app instead of a doctor | Possible / moderate   | The disclaimer before starting; screening flags shown to the coach                                              | Low      |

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
- [ ] **Requests from clients.** Most are self-serve (export, deletion, consent in Me). Anything
      else (a correction, an objection) gets an answer within one month.

## 5. Privacy notice

For the coach to review. The app's consent screen already says what this says, briefly.

### English

**Your privacy with GR Wellness**

I'm [Grant Rogers], a wellness coach, and I'm responsible for your information ("controller").
Contact me at [privacy contact address].

**What I collect, and why.** Your name and email address, to give you an account and send your
sign-in codes. Your language, time zone and reminder time, so the app works for you. To coach you,
with your explicit consent: your answers to the health questions before you start, the practices
you log, how they felt, your notes and reflections, and, if you choose, voice notes. When you book a
session through Calendly, the details you give there. My own notes about our coaching.

**What I don't do.** No advertising, no analytics, no selling or sharing of your information. Only
I see your health information.

**Legal basis.** Coaching you under our agreement; your explicit consent for health information and
voice notes; keeping a record of your consent because the law asks me to.

**Where it's kept.** In the UK (Supabase, London). A few services I use are based in the USA: Resend
sends the app's emails, Calendly handles bookings, and GitHub stores encrypted backups for 14 days.
Each is bound by a data processing agreement and approved transfer safeguards. Your health
information is never in emails or bookings, and backups are encrypted with a key only I hold.

**How long.** While we're working together, and for 12 months after our coaching ends; you'll get an
email a month before, so you can download a copy. Voice notes are deleted within a day if you
withdraw consent for them. If you delete your account, everything goes straight away, except that
encrypted backups take up to 14 days to expire.

**Your rights.** You can download all your data and delete your account in the app (Me). You can
withdraw consent at any time, as easily as you gave it; logging pauses until you give it again.
You can ask me to correct anything, to restrict or object to how I use it, or for anything else
about your data, and I'll answer within a month. If you're unhappy, you can complain to the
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
Para acompañarte, con tu consentimiento explícito: tus respuestas a las preguntas de salud antes de
empezar, las prácticas que registras, cómo te sentiste, tus notas y reflexiones y, si lo eliges,
notas de voz. Cuando reservas una sesión en Calendly, los datos que das allí. Mis propias notas
sobre nuestro trabajo.

**Lo que no hago.** Nada de publicidad ni analíticas, y no vendo ni comparto tu información. Solo
yo veo tu información de salud.

**Base legal.** Acompañarte según lo que acordamos; tu consentimiento explícito para la información
de salud y las notas de voz; guardar constancia de tu consentimiento porque la ley me lo pide.

**Dónde se guarda.** En el Reino Unido (Supabase, Londres). Algunos servicios que uso están en
Estados Unidos: Resend envía los correos de la app, Calendly gestiona las reservas y GitHub guarda
copias de seguridad cifradas durante 14 días. Todos están sujetos a un acuerdo de tratamiento de
datos y a garantías de transferencia aprobadas. Tu información de salud nunca va en los correos ni
en las reservas, y las copias se cifran con una clave que solo tengo yo.

**Cuánto tiempo.** Mientras trabajamos juntos y durante 12 meses después de terminar; te llegará un
correo un mes antes para que puedas descargar una copia. Si retiras el consentimiento para las
notas de voz, se borran en un día. Si borras tu cuenta, todo se va al momento, salvo las copias de
seguridad cifradas, que tardan hasta 14 días en caducar.

**Tus derechos.** Puedes descargar todos tus datos y borrar tu cuenta desde la app (Yo). Puedes
retirar tu consentimiento cuando quieras, tan fácilmente como lo diste; el registro se pausa hasta
que lo vuelvas a dar. Puedes pedirme que corrija algo, que limite el uso o te opongas a él, o
cualquier otra cosa sobre tus datos, y te responderé en un mes. Si no estás conforme, puedes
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
