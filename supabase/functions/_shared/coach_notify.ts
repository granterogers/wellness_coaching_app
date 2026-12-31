// coach-notify (DECISIONS 2026-12-29): the coach's email updates. Two ways in:
//
// - pg_cron (app.call_coach_notify, every 15 minutes, the shared secret in `x-cron-secret`): sends what
//   Postgres queued (app.queue_coach_emails): each coach's daily summary, and one alert per run for
//   the first sign-ins and finished setups of their clients. public.claim_coach_emails deletes each
//   email before it is returned, so a retried or overlapping run never sends one twice; one that fails
//   is not retried (at most once, never twice).
// - The coach area (the coach's own JWT): `{ action: 'code', address }` asks Postgres
//   (request_coach_email_code) whether the address needs a code (all but the one already confirmed
//   do), then has the code made (issue_coach_email_code, service role) and emails it there;
//   `{ action: 'test' }` sends a test email to the confirmed address (coach_test_email decides).
//   Postgres makes every access decision.
//
// The summary says only what the coach area would (Postgres reads it as the coach, through RLS): first
// names, practices done yesterday, last active, the roster's own attention flags (./roster/flags.ts, a
// copy of src/shared/flags.ts), notes waiting, today's sessions, who hasn't signed in or finished
// setting up. Never a feeling, a note, a screening answer or any free text. Logs counts only: never a
// name, an address or a code.
import { COLOURS, escapeHtml, firstName } from './invite_email.ts';
import { corsHeaders, corsOrigin, json, type OutgoingEmail } from './invite.ts';
import { MIN_SECRET_LENGTH, secretMatches } from './purge_voice_notes.ts';
import {
  attentionFlags,
  compareByFlags,
  type FlagKind,
  summaryFromRow,
  type SummaryRow,
} from './roster/flags.ts';
import { addDays, asLocalDate, daysBetween, isLocalDate, localDateIn } from './roster/time.ts';

export type Locale = 'en' | 'es';
export type EventKind = 'first_signin' | 'setup_done' | 'message';

export interface CoachEvent {
  kind: EventKind;
  full_name: string;
  occurred_at: string;
}

/** A row of the summary: the roster's row, whether setup is finished, today's sessions. */
export interface DigestClient extends SummaryRow {
  setup_done: boolean;
  sessions_today: string[];
}

export interface Claimed {
  id: number;
  kind: 'digest' | 'alert';
  coach_id: string;
  address: string;
  locale: Locale;
  timezone: string;
  /** The coach's name. */
  full_name: string;
  local_date: string;
  payload: unknown;
}

/** Emails claimed a call. */
export const BATCH = 20;
/** Resend allows 10 requests a second (DECISIONS); two at a time stays well under it. */
export const EMAIL_CONCURRENCY = 2;
export const BUDGET_MS = 20_000;
/** No send starts this long after the run began, within the Edge Function's wall-clock limit. */
export const HARD_LIMIT_MS = 60_000;
export const SEND_TIMEOUT_MS = 16_000;
const MAX_ADDRESS = 320;

const LOCALES: Record<Locale, string> = { en: 'en-GB', es: 'es-ES' };

// Small helpers of its own, so the function loads nothing from the network at cold start (the push
// modules' JSR dependency stays with the reminders).

/** Rejects once `ms` pass. */
export function timeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Runs `task` over `items`, `limit` at a time. */
export async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * The app's address (APP_URL): https, no credentials, query or fragment; on a local Supabase stack
 * only, also the local preview (http://localhost or 127.0.0.1), for the integration tests. Null if
 * it is anything else.
 */
export function coachAppUrl(raw: string | undefined, local: boolean): string | null {
  try {
    const u = new URL((raw || 'https://app.grantrogerswellness.com').trim());
    if (u.username || u.password || u.search || u.hash) return null;
    const ok =
      u.protocol === 'https:' ||
      (local && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
    return ok ? u.origin + u.pathname.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Reading what Postgres returns
// ---------------------------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isText = (v: unknown): v is string => typeof v === 'string';
const isTextOrNull = (v: unknown) => v === null || typeof v === 'string';
const isDateOrNull = (v: unknown) => v === null || (typeof v === 'string' && isLocalDate(v));
const STATUSES = new Set(['invited', 'active', 'paused', 'ended', 'withdrawn']);

function isDay(v: unknown): boolean {
  return (
    isObject(v) &&
    isText(v.day) &&
    isLocalDate(v.day) &&
    [v.due, v.done, v.mood_sum, v.mood_count].every((n) => typeof n === 'number') &&
    typeof v.rest === 'boolean'
  );
}

/** A summary row as coach_digest_facts builds it, or null if anything is off. */
export function parseClient(v: unknown): DigestClient | null {
  if (!isObject(v)) return null;
  const ok =
    isText(v.full_name) &&
    isText(v.timezone) &&
    isText(v.status) &&
    STATUSES.has(v.status) &&
    isText(v.invited_at) &&
    isText(v.today) &&
    isLocalDate(v.today) &&
    isDateOrNull(v.started_on) &&
    isTextOrNull(v.programme_id) &&
    isDateOrNull(v.programme_starts_on) &&
    isDateOrNull(v.programme_ends_on) &&
    typeof v.health_consent === 'boolean' &&
    typeof v.sees_logs === 'boolean' &&
    isTextOrNull(v.last_active_at) &&
    Array.isArray(v.days) &&
    v.days.every(isDay) &&
    typeof v.unheard_voice_notes === 'number' &&
    (v.unread_messages === undefined || typeof v.unread_messages === 'number') &&
    (v.health_updated === null || typeof v.health_updated === 'boolean') &&
    isDateOrNull(v.member_since ?? null) &&
    typeof v.setup_done === 'boolean' &&
    Array.isArray(v.sessions_today) &&
    v.sessions_today.every(isText);
  if (!ok) return null;
  return { ...(v as unknown as DigestClient), client_id: '' };
}

function parseEvent(v: unknown): CoachEvent | null {
  if (!isObject(v) || !isText(v.full_name) || !isText(v.occurred_at)) return null;
  if (v.kind !== 'first_signin' && v.kind !== 'setup_done' && v.kind !== 'message') return null;
  return { kind: v.kind, full_name: v.full_name, occurred_at: v.occurred_at };
}

/** The claim's rows, keeping only what can be read; also how many couldn't be. */
export function parseClaimed(rows: unknown[]): { rows: Claimed[]; unreadable: number } {
  const out: Claimed[] = [];
  for (const r of rows) {
    if (
      isObject(r) &&
      typeof r.id === 'number' &&
      (r.kind === 'digest' || r.kind === 'alert') &&
      isText(r.coach_id) &&
      isText(r.address) &&
      isText(r.timezone) &&
      isText(r.local_date) &&
      isLocalDate(r.local_date) &&
      isObject(r.payload)
    ) {
      out.push({
        id: r.id,
        kind: r.kind,
        coach_id: r.coach_id,
        address: r.address,
        locale: r.locale === 'es' ? 'es' : 'en',
        timezone: r.timezone,
        full_name: isText(r.full_name) ? r.full_name : '',
        local_date: r.local_date,
        payload: r.payload,
      });
    }
  }
  return { rows: out, unreadable: rows.length - out.length };
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

/**
 * The flags an email may carry: practice and activity only, plus the two the email gives lines of their
 * own (notes waiting, an invite not accepted). How a client feels, their health answers and their
 * consents never leave the app (DECISIONS 2026-12-29): those flags are dropped before anything is
 * written, sorted or counted.
 */
export const EMAIL_FLAGS: ReadonlySet<FlagKind> = new Set<FlagKind>([
  'inactive',
  'week',
  'voice',
  'message',
  'invite',
]);
const emailFlags = (flags: FlagKind[]): FlagKind[] => flags.filter((f) => EMAIL_FLAGS.has(f));

/** The roster's own labels (src/coach/locales, `roster.flag`) for the flags a summary line names. */
const FLAG_LABEL: Record<Locale, Record<'inactive' | 'week', string>> = {
  en: { inactive: 'No activity', week: 'Low week' },
  es: { inactive: 'Sin actividad', week: 'Semana baja' },
};

const COPY = {
  en: {
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    digestSubject: (date: string) => `Your daily summary, ${date}`,
    digestIntro: (date: string) => `Here’s how your clients are doing, ${date}.`,
    attention: (n: number) =>
      n === 0
        ? 'Nobody needs a look today.'
        : n === 1
          ? '1 client needs a look.'
          : `${n} clients need a look.`,
    newTitle: 'New since your last summary',
    clientsTitle: 'Your clients',
    setupTitle: 'Signed in, setup not finished',
    invitedTitle: 'Not signed in yet',
    paused: 'paused',
    member: 'app member',
    yesterday: (done: number, due: number) => `yesterday ${done} of ${due} done`,
    yesterdayRest: 'yesterday a rest day',
    yesterdayNothing: 'nothing due yesterday',
    lastActive: (when: string) => `last active ${when}`,
    neverActive: 'not active yet',
    notes: (n: number) => (n === 1 ? '1 note to hear' : `${n} notes to hear`),
    messages: (n: number) => (n === 1 ? '1 unread message' : `${n} unread messages`),
    sessions: (times: string[]) =>
      times.length === 1 ? `session today at ${times[0]}` : `sessions today at ${list(times, 'and')}`,
    flagged: (labels: string[]) => `needs a look: ${labels.join(', ').toLowerCase()}`,
    signedIn: (when: string) => `signed in ${when}`,
    invited: (when: string) => `invited ${when}`,
    today: 'today',
    yesterdayWord: 'yesterday',
    daysAgo: (n: number) => `${n} days ago`,
    open: 'Open your clients',
    change: 'Change these emails',
    more: 'How each client is feeling, and anything else they share, is in the app.',
    privacy: 'Only first names and counts are in this email. Everything else stays in the app.',
    event: (e: CoachEvent, time: string) =>
      e.kind === 'first_signin'
        ? `${firstName(e.full_name)} signed in for the first time (${time}).`
        : e.kind === 'message'
          ? `${firstName(e.full_name)} sent you a message (${time}).`
          : `${firstName(e.full_name)} finished setting up (${time}).`,
    alertSubject: (events: CoachEvent[]) => {
      const [only] = events;
      if (events.length === 1 && only) {
        return only.kind === 'first_signin'
          ? `${firstName(only.full_name)} signed in for the first time`
          : only.kind === 'message'
            ? `${firstName(only.full_name)} sent you a message`
            : `${firstName(only.full_name)} finished setting up`;
      }
      return `${events.length} updates from your clients`;
    },
    alertIntro: 'News from your clients:',
    alertWhy: 'You get these because you turned them on in Notifications.',
    codeSubject: (code: string) => `${code} is your confirmation code`,
    codeIntro:
      'Enter this code in Notifications in your coach area to send your email updates to this address:',
    codeValid: 'It works for 15 minutes.',
    codeIgnore: 'Didn’t ask for it? You can ignore this email: nothing else will be sent here.',
    testSubject: 'A test from your coach area',
    testIntro: 'This is a test. Your email updates will arrive at this address.',
    downloads: (used: string, limit: string) =>
      `Downloads this month are about ${used} of the ${limit} the free plan includes. Usage in your coach area has the details.`,
    usage: 'See usage',
  },
  es: {
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    digestSubject: (date: string) => `Tu resumen diario, ${date}`,
    digestIntro: (date: string) => `Así van tus clientes, ${date}.`,
    attention: (n: number) =>
      n === 0
        ? 'Hoy nadie necesita atención.'
        : n === 1
          ? '1 cliente necesita atención.'
          : `${n} clientes necesitan atención.`,
    newTitle: 'Novedades desde tu último resumen',
    clientsTitle: 'Tus clientes',
    setupTitle: 'Han entrado, pero no han terminado la configuración',
    invitedTitle: 'Aún no han entrado',
    paused: 'en pausa',
    member: 'miembro de la app',
    yesterday: (done: number, due: number) => `ayer ${done} de ${due} hechas`,
    yesterdayRest: 'ayer día de descanso',
    yesterdayNothing: 'ayer no tenía nada previsto',
    lastActive: (when: string) => `última actividad ${when}`,
    neverActive: 'sin actividad todavía',
    notes: (n: number) => (n === 1 ? '1 nota por escuchar' : `${n} notas por escuchar`),
    messages: (n: number) => (n === 1 ? '1 mensaje sin leer' : `${n} mensajes sin leer`),
    sessions: (times: string[]) =>
      times.length === 1 ? `sesión hoy a las ${times[0]}` : `sesiones hoy a las ${list(times, 'y')}`,
    flagged: (labels: string[]) => `necesita atención: ${labels.join(', ').toLowerCase()}`,
    signedIn: (when: string) => `entró ${when}`,
    invited: (when: string) => `invitación enviada ${when}`,
    today: 'hoy',
    yesterdayWord: 'ayer',
    daysAgo: (n: number) => `hace ${n} días`,
    open: 'Abrir tus clientes',
    change: 'Cambiar estos correos',
    more: 'Cómo se siente cada cliente, y todo lo demás que comparte, está en la app.',
    privacy: 'En este correo solo hay nombres de pila y cifras. Todo lo demás se queda en la app.',
    event: (e: CoachEvent, time: string) =>
      e.kind === 'first_signin'
        ? `${firstName(e.full_name)} ha entrado por primera vez (${time}).`
        : e.kind === 'message'
          ? `${firstName(e.full_name)} te ha enviado un mensaje (${time}).`
          : `${firstName(e.full_name)} ha terminado de configurar la app (${time}).`,
    alertSubject: (events: CoachEvent[]) => {
      const [only] = events;
      if (events.length === 1 && only) {
        return only.kind === 'first_signin'
          ? `${firstName(only.full_name)} ha entrado por primera vez`
          : only.kind === 'message'
            ? `${firstName(only.full_name)} te ha enviado un mensaje`
            : `${firstName(only.full_name)} ha terminado de configurar la app`;
      }
      return `${events.length} novedades de tus clientes`;
    },
    alertIntro: 'Novedades de tus clientes:',
    alertWhy: 'Recibes estos correos porque los activaste en Avisos.',
    codeSubject: (code: string) => `${code} es tu código de confirmación`,
    codeIntro:
      'Escribe este código en Avisos, en tu área de coach, para recibir tus correos en esta dirección:',
    codeValid: 'Vale durante 15 minutos.',
    codeIgnore: '¿No lo has pedido? Puedes ignorar este correo: no se enviará nada más aquí.',
    testSubject: 'Una prueba desde tu área de coach',
    testIntro: 'Esto es una prueba. Tus correos de avisos llegarán a esta dirección.',
    downloads: (used: string, limit: string) =>
      `Las descargas de este mes van por unos ${used} de los ${limit} que incluye el plan gratuito. En Uso, en tu área de coach, tienes los detalles.`,
    usage: 'Ver el uso',
  },
} as const;

// The month's download estimate (DECISIONS 2026-12-30), as the coach's Usage page measures it
// (src/coach/usage/limits.ts: `downloadsBytes`, `NEAR`): the summary says so from about 80% of the
// free plan's 5 GB.
export const DOWNLOADS_LIMIT_BYTES = 5 * 1024 ** 3;
export const DOWNLOADS_NEAR = 0.8;

/** The summary's line on downloads, or null below about 80% (or with no figure). */
export function downloadsLine(bytes: unknown, locale: Locale): string | null {
  if (
    typeof bytes !== 'number' ||
    !Number.isFinite(bytes) ||
    bytes < DOWNLOADS_LIMIT_BYTES * DOWNLOADS_NEAR
  ) {
    return null;
  }
  const gb = (n: number, digits: number) =>
    new Intl.NumberFormat(LOCALES[locale], {
      style: 'unit',
      unit: 'gigabyte',
      maximumFractionDigits: digits,
    }).format(n / 1024 ** 3);
  return COPY[locale].downloads(gb(bytes, 1), gb(DOWNLOADS_LIMIT_BYTES, 0));
}

/** "a, b and c". */
function list(items: string[], and: string): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}

/** "Tuesday 29 December" / "martes 29 de diciembre", for a local date. */
export function longDate(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALES[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(',', '');
}

/** "09:05", in a zone. */
export function clock(instant: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALES[locale], { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    Date.parse(instant),
  );
}

/** "today", "yesterday", "3 days ago": a local date against today. */
export function relativeDay(day: string, today: string, locale: Locale): string {
  const c = COPY[locale];
  const n = Math.max(0, daysBetween(asLocalDate(day), asLocalDate(today)));
  return n === 0 ? c.today : n === 1 ? c.yesterdayWord : c.daysAgo(n);
}

// ---------------------------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------------------------

/** The look of the other emails: the brand line, then paragraphs, on the light theme's colours. */
function shell(lang: Locale, subject: string, body: string): string {
  return `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${COLOURS.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${COLOURS.surface};border:1px solid ${COLOURS.rule};border-radius:12px">
<tr><td style="padding:32px 28px;font-family:'Hanken Grotesk',Helvetica,Arial,sans-serif">
<p style="margin:0 0 24px;font-family:Newsreader,Georgia,serif;font-size:20px;line-height:28px;color:${COLOURS.accent}">Grant Rogers Wellness</p>
${body}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
}

const p = (html: string, colour: string = COLOURS.ink) =>
  `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${colour}">${html}</p>`;
const h = (text: string) =>
  `<p style="margin:24px 0 8px;font-family:Newsreader,Georgia,serif;font-size:18px;line-height:24px;color:${COLOURS.ink}">${escapeHtml(
    text,
  )}</p>`;
const ul = (items: string[]) =>
  `<ul style="margin:0 0 16px;padding:0 0 0 20px;font-size:16px;line-height:24px;color:${COLOURS.ink}">${items
    .map((i) => `<li style="margin:0 0 8px">${i}</li>`)
    .join('')}</ul>`;
const a = (href: string, label: string) =>
  `<a href="${escapeHtml(href)}" style="color:${COLOURS.accent}">${escapeHtml(label)}</a>`;
const strong = (text: string) => `<strong>${escapeHtml(text)}</strong>`;

const base = (appUrl: string) => appUrl.replace(/\/+$/, '');

interface Section {
  title: string;
  /** Empty for a list with no heading. Each line as plain text, and as HTML (names in bold). */
  lines: { text: string; html: string }[];
}

function compose(opts: {
  locale: Locale;
  to: string;
  subject: string;
  greeting: string;
  intro: string[];
  sections: Section[];
  links: { href: string; label: string }[];
  foot: string[];
  idempotencyKey: string;
}): OutgoingEmail {
  const text = [
    opts.greeting,
    '',
    ...opts.intro.flatMap((l) => [l, '']),
    ...opts.sections.flatMap((s) => [
      ...(s.title ? [s.title] : []),
      ...s.lines.map((l) => `- ${l.text}`),
      '',
    ]),
    ...opts.links.map((l) => `${l.label}: ${l.href}`),
    ...(opts.foot.length ? ['', ...opts.foot] : []),
    '',
    'Grant Rogers Wellness',
  ].join('\n');
  const html = shell(
    opts.locale,
    opts.subject,
    [
      p(escapeHtml(opts.greeting)),
      ...opts.intro.map((l) => p(escapeHtml(l))),
      ...opts.sections.map((s) => (s.title ? h(s.title) : '') + ul(s.lines.map((l) => l.html))),
      p(opts.links.map((l) => a(l.href, l.label)).join(' · ')),
      ...opts.foot.map((l) => p(escapeHtml(l), COLOURS.muted)),
    ].join('\n'),
  );
  return { to: opts.to, subject: opts.subject, text, html, idempotencyKey: opts.idempotencyKey };
}

/** One client's line in the summary: name (and state), then the facts, joined by " · ". */
function clientLine(
  c: DigestClient,
  flags: FlagKind[],
  coach: { timezone: string; today: string; locale: Locale },
): { text: string; html: string } {
  const copy = COPY[coach.locale];
  const name = firstName(c.full_name ?? '');
  const member = c.member_since != null;
  const tags = [...(c.status === 'paused' ? [copy.paused] : []), ...(member ? [copy.member] : [])];
  const facts: string[] = [];
  if (!member) {
    if (c.sees_logs) {
      const yesterday = c.days.find((d) => d.day === addDays(asLocalDate(c.today), -1));
      if (yesterday?.rest) facts.push(copy.yesterdayRest);
      else if (!yesterday || yesterday.due === 0) facts.push(copy.yesterdayNothing);
      else facts.push(copy.yesterday(Math.min(yesterday.done, yesterday.due), yesterday.due));
      facts.push(
        c.last_active_at
          ? copy.lastActive(
              relativeDay(localDateIn(new Date(c.last_active_at), coach.timezone), coach.today, coach.locale),
            )
          : copy.neverActive,
      );
    }
  }
  // Notes and invites have lines of their own; nothing else but practice and activity is named.
  const shown = flags.filter((f): f is 'inactive' | 'week' => f === 'inactive' || f === 'week');
  if (shown.length) facts.push(copy.flagged(shown.map((f) => FLAG_LABEL[coach.locale][f])));
  if (c.unheard_voice_notes > 0) facts.push(copy.notes(c.unheard_voice_notes));
  // How many are waiting, never what they say.
  if ((c.unread_messages ?? 0) > 0) facts.push(copy.messages(c.unread_messages ?? 0));
  if (c.sessions_today.length) {
    facts.push(copy.sessions(c.sessions_today.map((s) => clock(s, coach.timezone, coach.locale))));
  }
  const head = tags.length ? `${name} (${tags.join(', ')})` : name;
  const htmlHead = tags.length ? `${strong(name)} (${escapeHtml(tags.join(', '))})` : strong(name);
  const rest = facts.join(' · ');
  return {
    text: rest ? `${head}: ${rest}` : head,
    html: rest ? `${htmlHead}: ${escapeHtml(rest)}` : htmlHead,
  };
}

/** The daily summary, or null when it has nobody to tell about (or can't be read). */
export function digestEmail(row: Claimed, nowMs: number, appUrl: string): OutgoingEmail | null {
  const payload = row.payload as Record<string, unknown>;
  const clients = (Array.isArray(payload.clients) ? payload.clients : [])
    .map(parseClient)
    .filter((c): c is DigestClient => c !== null);
  const events = (Array.isArray(payload.events) ? payload.events : [])
    .map(parseEvent)
    .filter((e): e is CoachEvent => e !== null);
  if (clients.length === 0) return null;
  const locale = row.locale;
  const copy = COPY[locale];
  const now = new Date(nowMs);
  const coach = { timezone: row.timezone, today: row.local_date, locale };

  const coached = clients
    .filter((c) => (c.status === 'active' || c.status === 'paused') && c.setup_done)
    .map((c) => ({
      c,
      flags: emailFlags(attentionFlags(summaryFromRow(c), now)),
      name: firstName(c.full_name ?? ''),
    }))
    .sort(compareByFlags);
  const notSetUp = clients
    .filter((c) => (c.status === 'active' || c.status === 'paused') && !c.setup_done)
    .sort((x, y) => (x.started_on ?? '').localeCompare(y.started_on ?? ''));
  const invited = clients
    .filter((c) => c.status === 'invited')
    .sort((x, y) => x.invited_at.localeCompare(y.invited_at));
  // The flags the coach acts on that an email may name: practice, activity, notes waiting, invites.
  const needLook =
    coached.filter((x) => x.flags.length > 0).length +
    invited.filter((c) => emailFlags(attentionFlags(summaryFromRow(c), now)).length > 0).length;

  const sections: Section[] = [];
  if (events.length) {
    sections.push({
      title: copy.newTitle,
      lines: events.map((e) => {
        const text = copy.event(e, clock(e.occurred_at, row.timezone, locale));
        return { text, html: escapeHtml(text) };
      }),
    });
  }
  if (coached.length) {
    sections.push({
      title: copy.clientsTitle,
      lines: coached.map(({ c, flags }) => clientLine(c, flags, coach)),
    });
  }
  const named = (name: string, fact: string) => ({
    text: `${firstName(name)}: ${fact}`,
    html: `${strong(firstName(name))}: ${escapeHtml(fact)}`,
  });
  if (notSetUp.length) {
    sections.push({
      title: copy.setupTitle,
      lines: notSetUp.map((c) =>
        named(
          c.full_name ?? '',
          copy.signedIn(c.started_on ? relativeDay(c.started_on, c.today, locale) : copy.today),
        ),
      ),
    });
  }
  if (invited.length) {
    sections.push({
      title: copy.invitedTitle,
      lines: invited.map((c) =>
        named(
          c.full_name ?? '',
          copy.invited(
            relativeDay(localDateIn(new Date(c.invited_at), row.timezone), row.local_date, locale),
          ),
        ),
      ),
    });
  }

  const date = longDate(row.local_date, locale);
  const root = base(appUrl);
  const downloads = downloadsLine(payload.downloads_month, locale);
  return compose({
    locale,
    to: row.address,
    subject: copy.digestSubject(date),
    greeting: copy.greeting(firstName(row.full_name)),
    intro: [copy.digestIntro(date), copy.attention(needLook), ...(downloads ? [downloads] : [])],
    sections,
    links: [
      { href: `${root}/coach`, label: copy.open },
      ...(downloads ? [{ href: `${root}/coach/usage`, label: copy.usage }] : []),
      { href: `${root}/coach/notifications`, label: copy.change },
    ],
    foot: [copy.more, copy.privacy],
    // Resend keeps a key for 24 hours: one summary a coach and day.
    idempotencyKey: `coach-digest/${row.coach_id}/${row.local_date}`,
  });
}

/** An alert: the first sign-ins, finished setups and messages since the last run, in one email. */
export function alertEmail(row: Claimed, appUrl: string): OutgoingEmail | null {
  const payload = row.payload as Record<string, unknown>;
  const raw = Array.isArray(payload.events) ? payload.events : [];
  const events = raw.map(parseEvent).filter((e): e is CoachEvent => e !== null);
  if (events.length === 0) return null;
  const locale = row.locale;
  const copy = COPY[locale];
  const root = base(appUrl);
  const ids = raw
    .map((e) => (isObject(e) && typeof e.id === 'number' ? e.id : null))
    .filter((n): n is number => n !== null);
  return compose({
    locale,
    to: row.address,
    subject: copy.alertSubject(events),
    greeting: copy.greeting(firstName(row.full_name)),
    intro: [copy.alertIntro],
    sections: [
      {
        title: '',
        lines: events.map((e) => {
          const text = copy.event(e, clock(e.occurred_at, row.timezone, locale));
          return { text, html: escapeHtml(text) };
        }),
      },
    ],
    links: [
      { href: `${root}/coach`, label: copy.open },
      { href: `${root}/coach/notifications`, label: copy.change },
    ],
    foot: [copy.alertWhy],
    // Each event is alerted once: the same events, retried, are sent once.
    idempotencyKey: `coach-alert/${row.coach_id}/${ids.length ? `${Math.min(...ids)}-${Math.max(...ids)}` : row.id}`,
  });
}

/** The code for another address. */
export function codeEmail(opts: {
  coachId: string;
  to: string;
  code: string;
  expiresAt: string;
  locale: Locale;
}): OutgoingEmail {
  const copy = COPY[opts.locale];
  const subject = copy.codeSubject(opts.code);
  const text = [
    copy.codeIntro,
    '',
    opts.code,
    '',
    copy.codeValid,
    copy.codeIgnore,
    '',
    'Grant Rogers Wellness',
  ].join('\n');
  const html = shell(
    opts.locale,
    subject,
    [
      p(escapeHtml(copy.codeIntro)),
      `<p style="margin:0 0 16px;font-family:'IBM Plex Mono',Menlo,monospace;font-size:28px;line-height:36px;letter-spacing:0.2em;color:${COLOURS.ink}">${escapeHtml(
        opts.code,
      )}</p>`,
      p(escapeHtml(copy.codeValid)),
      p(escapeHtml(copy.codeIgnore), COLOURS.muted),
    ].join('\n'),
  );
  return {
    to: opts.to,
    subject,
    text,
    html,
    idempotencyKey: `coach-code/${opts.coachId}/${Date.parse(opts.expiresAt)}`,
  };
}

/** A test email to the confirmed address. */
export function testEmail(opts: {
  coachId: string;
  to: string;
  name: string;
  locale: Locale;
  day: string;
  count: number;
  appUrl: string;
}): OutgoingEmail {
  const copy = COPY[opts.locale];
  return compose({
    locale: opts.locale,
    to: opts.to,
    subject: copy.testSubject,
    greeting: copy.greeting(firstName(opts.name)),
    intro: [copy.testIntro],
    sections: [],
    links: [{ href: `${base(opts.appUrl)}/coach/notifications`, label: copy.change }],
    foot: [],
    idempotencyKey: `coach-test/${opts.coachId}/${opts.day}/${opts.count}`,
  });
}

// ---------------------------------------------------------------------------------------------
// The scheduled run
// ---------------------------------------------------------------------------------------------

export interface RunDeps {
  claim(max: number): Promise<unknown[]>;
  sendEmail(email: OutgoingEmail): Promise<boolean>;
  now(): number;
}

export interface RunResult {
  claimed: number;
  sent: number;
  failed: number;
  skipped: number;
  more: boolean;
}

/** Claims what's waiting and sends it, batch by batch, until none is left or the time is spent. */
export async function sendQueued(
  deps: RunDeps,
  appUrl: string,
  sendTimeoutMs = SEND_TIMEOUT_MS,
): Promise<RunResult> {
  const started = deps.now();
  const result: RunResult = { claimed: 0, sent: 0, failed: 0, skipped: 0, more: false };
  for (;;) {
    const raw = await deps.claim(BATCH);
    const { rows, unreadable } = parseClaimed(raw);
    result.claimed += raw.length;
    result.skipped += unreadable;
    const emails: OutgoingEmail[] = [];
    for (const row of rows) {
      try {
        const email = row.kind === 'digest' ? digestEmail(row, deps.now(), appUrl) : alertEmail(row, appUrl);
        if (email) emails.push(email);
        else result.skipped++;
      } catch {
        result.failed++;
      }
    }
    await pool(emails, EMAIL_CONCURRENCY, async (email) => {
      if (deps.now() - started >= HARD_LIMIT_MS) {
        result.failed++;
        return;
      }
      try {
        if (await timeout(deps.sendEmail(email), sendTimeoutMs)) result.sent++;
        else result.failed++;
      } catch {
        result.failed++;
      }
    });
    if (raw.length === 0) return result;
    if (deps.now() - started >= BUDGET_MS) return { ...result, more: true };
  }
}

// ---------------------------------------------------------------------------------------------
// The coach area's requests
// ---------------------------------------------------------------------------------------------

/** A PostgREST answer: the body on success, or the HTTP status and SQLSTATE (or PostgREST code). */
export type Rpc<T> = { ok: true; data: T } | { ok: false; status: number; code: string };

export interface CoachDeps {
  /** request_coach_email_code, with the coach's JWT. */
  requestCode(address: string): Promise<Rpc<unknown>>;
  /** issue_coach_email_code, with the service role. */
  issueCode(coachId: string): Promise<Rpc<unknown>>;
  /** coach_test_email, with the coach's JWT. */
  testTarget(): Promise<Rpc<unknown>>;
  sendEmail(email: OutgoingEmail): Promise<boolean>;
  now(): number;
}

const firstRow = (data: unknown): Record<string, unknown> | null => {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  return isObject(row) ? row : null;
};

/** Postgres refused or failed: the answer for the browser. */
function refused(r: { status: number; code: string }): { status: number; body: unknown } {
  if (r.code === '42501') return { status: 403, body: { error: 'not_allowed' } };
  if (r.code === '22023') return { status: 400, body: { error: 'invalid_address' } };
  if (r.status === 401) return { status: 401, body: { error: 'unauthorised' } };
  return { status: 502, body: { error: 'try_again' } };
}

export async function askForCode(
  address: string,
  deps: CoachDeps,
): Promise<{ status: number; body: unknown }> {
  const asked = await deps.requestCode(address);
  if (!asked.ok) return refused(asked);
  const row = firstRow(asked.data);
  if (row?.result === 'confirmed') return { status: 200, body: { result: 'confirmed' } };
  if (row?.result === 'too_many') return { status: 429, body: { error: 'too_many' } };
  if (row?.result !== 'code' || !isText(row.coach_id)) return { status: 502, body: { error: 'try_again' } };
  const issued = await deps.issueCode(row.coach_id);
  if (!issued.ok) return { status: 502, body: { error: 'try_again' } };
  const code = firstRow(issued.data);
  if (!code || !isText(code.code) || !isText(code.address) || !isText(code.expires_at)) {
    return { status: 409, body: { error: 'try_again' } };
  }
  const sent = await timeout(
    deps.sendEmail(
      codeEmail({
        coachId: row.coach_id,
        to: code.address,
        code: code.code,
        expiresAt: code.expires_at,
        locale: row.locale === 'es' ? 'es' : 'en',
      }),
    ),
    SEND_TIMEOUT_MS,
  ).catch(() => false);
  return sent ? { status: 200, body: { result: 'sent' } } : { status: 502, body: { error: 'not_sent' } };
}

export async function sendTest(deps: CoachDeps, appUrl: string): Promise<{ status: number; body: unknown }> {
  const asked = await deps.testTarget();
  if (!asked.ok) return refused(asked);
  const row = firstRow(asked.data);
  if (row?.result === 'no_address') return { status: 409, body: { error: 'no_address' } };
  if (row?.result === 'too_many') return { status: 429, body: { error: 'too_many' } };
  if (
    row?.result !== 'ok' ||
    !isText(row.coach_id) ||
    !isText(row.address) ||
    typeof row.sent_today !== 'number'
  ) {
    return { status: 502, body: { error: 'try_again' } };
  }
  const sent = await timeout(
    deps.sendEmail(
      testEmail({
        coachId: row.coach_id,
        to: row.address,
        name: isText(row.full_name) ? row.full_name : '',
        locale: row.locale === 'es' ? 'es' : 'en',
        day: new Date(deps.now()).toISOString().slice(0, 10),
        count: row.sent_today,
        appUrl,
      }),
    ),
    SEND_TIMEOUT_MS,
  ).catch(() => false);
  return sent ? { status: 200, body: { result: 'sent' } } : { status: 502, body: { error: 'not_sent' } };
}

// ---------------------------------------------------------------------------------------------
// The request handler
// ---------------------------------------------------------------------------------------------

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export interface HandlerOptions {
  secret: string;
  appUrl: string;
  allowedOrigins: string[];
  run: RunDeps | null;
  /** The coach area's dependencies for a request carrying this Authorization header. */
  coach: ((authorization: string) => CoachDeps) | null;
}

/**
 * pg_cron's call (the shared secret), or the coach area's (a bearer token and an action). Answers and
 * logs counts and codes only.
 */
export async function handleCoachNotify(req: Request, o: HandlerOptions): Promise<Response> {
  const origin = corsOrigin(req, o.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  const cron = req.headers.get('x-cron-secret');
  if (cron !== null) {
    if (o.secret.length < MIN_SECRET_LENGTH || o.run === null) return reply(503, { error: 'not_configured' });
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (!secretMatches(cron, o.secret)) return reply(401, { error: 'unauthorised' });
    try {
      const r = await sendQueued(o.run, o.appUrl);
      if (r.claimed > 0) {
        console.log(
          `coach-notify: ${r.claimed} emails; sent ${r.sent}, failed ${r.failed}, skipped ${r.skipped}`,
        );
      }
      return reply(200, r);
    } catch (e) {
      const own = e instanceof Error && /^claim \d{3}$/.test(e.message);
      console.error(`coach-notify: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
      return reply(500, { error: 'try_again' });
    }
  }
  const authorization = req.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization)) return json(401, { error: 'unauthorised' }, origin);
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (o.coach === null) return json(503, { error: 'not_configured' }, origin);
  const body: unknown = await req.json().catch(() => null);
  const deps = o.coach(authorization);
  try {
    let answer: { status: number; body: unknown };
    if (isObject(body) && body.action === 'code') {
      const address = body.address;
      if (!isText(address) || address.trim().length === 0 || address.length > MAX_ADDRESS) {
        return json(400, { error: 'invalid_address' }, origin);
      }
      answer = await askForCode(address.trim(), deps);
    } else if (isObject(body) && body.action === 'test') answer = await sendTest(deps, o.appUrl);
    else return json(400, { error: 'bad_request' }, origin);
    return json(answer.status, answer.body, origin);
  } catch (e) {
    console.error(`coach-notify: ${e instanceof Error ? e.name : 'error'}`);
    return json(500, { error: 'try_again' }, origin);
  }
}
