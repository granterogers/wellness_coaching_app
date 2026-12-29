// retention (brief §15): a client's data goes 12 months after their coaching ends, with an export
// reminder by email 30 days before. Called daily by pg_cron (app.call_retention) with the shared
// secret in `x-cron-secret`. Postgres decides everything (public.claim_retention): it claims the
// reminders due (at most 20 a day) and names the accounts that may go. Each reminder Resend accepts
// is confirmed (public.retention_reminder_sent), and only a confirmed one starts the 30 days; one
// that fails gives its claim back, and one never confirmed is claimed again the next day. For each
// account, Postgres is asked again whether it may go (an invite since the claim keeps its files),
// then the voice- and video-note files go (two buckets), through the Storage API, then Postgres
// deletes the account (public.retention_delete), checking again under a lock. Logs counts only:
// never a name, address or id.
import { COLOURS, escapeHtml, firstName } from './invite_email.ts';
import type { OutgoingEmail } from './invite.ts';
import { MIN_SECRET_LENGTH, secretMatches } from './purge_voice_notes.ts';
import { PERSON_BUCKETS, type PersonBucket } from './note_buckets.ts';

export type Locale = 'en' | 'es';

export interface RetentionRow {
  action: 'remind' | 'delete';
  user_id: string | null;
  email: string | null;
  locale: string | null;
  name: string | null;
  /** The day the account became due (the reminder's claim). */
  due_on: string | null;
  /** For a reminder, the day the account will go. */
  delete_on: string | null;
}

export interface RetentionDeps {
  /** Postgres's own clock decides what is due: the runtime's never moves a deletion earlier. */
  claim(max: number): Promise<RetentionRow[]>;
  sendEmail(email: OutgoingEmail): Promise<boolean>;
  /** Resend accepted it: the 30 days start now. */
  reminderSent(userId: string, dueOn: string): Promise<void>;
  reminderFailed(userId: string, dueOn: string): Promise<void>;
  /** Whether the account may still go (asked before its files are removed). */
  mayDelete(userId: string): Promise<boolean>;
  /** The account's files in this bucket (voice or video notes), at most a page. */
  listFiles(userId: string, bucket: PersonBucket): Promise<string[]>;
  removeFiles(paths: string[], bucket: PersonBucket): Promise<void>;
  /** Postgres deletes the account if it may still go; false otherwise. */
  deleteAccount(userId: string): Promise<boolean>;
  now(): number;
}

/** Accounts a run names (Postgres claims at most 20 reminders). Anything left waits a day. */
export const MAX_ROWS = 200;
export const EMAIL_CONCURRENCY = 2;
export const SEND_TIMEOUT_MS = 8_000;
/** No email or deletion starts this long after the run began (the wall-clock limit is 150 s). */
export const HARD_LIMIT_MS = 60_000;
/** Pages of files removed per account before giving up until the next run. */
export const MAX_FILE_PAGES = 20;

/** Runs `task` over `items`, at most `limit` at a time. */
async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

async function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('send timeout')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The app's address from APP_URL (default the production app): https with no credentials, query or
 * fragment; on a local Supabase stack only, also http on localhost or 127.0.0.1 for the integration
 * tests. Null otherwise, which leaves the function unconfigured rather than sending broken links.
 */
export function retentionAppUrl(raw: string | undefined, local: boolean): string | null {
  try {
    const u = new URL((raw || 'https://app.grantrogerswellness.com').trim());
    if (u.username || u.password || u.search || u.hash) return null;
    const localHttp = local && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.protocol !== 'https:' && !localHttp) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const COPY = {
  en: {
    subject: 'Your Grant Rogers Wellness data',
    greeting: (name: string) => `Hi ${name},`,
    ended: (date: string) =>
      `We only keep your records for a limited time. On ${date}, we’ll delete your account and everything in it: your practices, moods, notes and voice notes.`,
    copy: 'If you’d like a copy first, open the app, go to Me and tap Download my data.',
    stays: 'Any questions? Just reply to this email.',
    open: 'Open the app',
  },
  es: {
    subject: 'Tus datos de Grant Rogers Wellness',
    greeting: (name: string) => `Hola, ${name}:`,
    ended: (date: string) =>
      `Solo guardamos tus datos durante un tiempo limitado. El ${date} borraremos tu cuenta y todo lo que contiene: tus prácticas, estados de ánimo, notas y notas de voz.`,
    copy: 'Si quieres una copia antes, abre la app, entra en «Yo» y toca «Descargar mis datos».',
    stays: '¿Tienes alguna pregunta? Responde a este correo.',
    open: 'Abrir la app',
  },
} as const;

/** A calendar date (YYYY-MM-DD) as words in the person's language: "14 March 2027". */
export function longDate(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'es' ? 'es-ES' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The export reminder, in the person's language. Null without an address or a day. */
export function reminderEmail(row: RetentionRow, appUrl: string): OutgoingEmail | null {
  if (row.action !== 'remind' || !row.email || !row.user_id || !row.delete_on || !row.due_on) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.delete_on)) return null;
  const locale: Locale = row.locale === 'es' ? 'es' : 'en';
  const c = COPY[locale];
  const greeting = c.greeting(firstName(row.name ?? ''));
  const ended = c.ended(longDate(row.delete_on, locale));
  const me = `${appUrl.replace(/\/+$/, '')}/me`;
  const text = [greeting, '', ended, '', `${c.copy} ${me}`, '', c.stays, '', 'Grant Rogers Wellness'].join(
    '\n',
  );
  const p = (body: string, colour: string = COLOURS.ink) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${colour}">${body}</p>`;
  const html = `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escapeHtml(c.subject)}</title></head>
<body style="margin:0;padding:0;background:${COLOURS.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLOURS.bg}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:${COLOURS.surface};border:1px solid ${COLOURS.rule};border-radius:12px">
<tr><td style="padding:32px 28px;font-family:'Hanken Grotesk',Helvetica,Arial,sans-serif">
<p style="margin:0 0 24px;font-family:Newsreader,Georgia,serif;font-size:20px;line-height:28px;color:${COLOURS.accent}">Grant Rogers Wellness</p>
${p(escapeHtml(greeting))}
${p(escapeHtml(ended))}
${p(`${escapeHtml(c.copy)} <a href="${escapeHtml(me)}" style="color:${COLOURS.accent}">${escapeHtml(c.open)}</a>`)}
${p(escapeHtml(c.stays), COLOURS.muted)}
</td></tr></table>
</td></tr></table>
</body>
</html>`;
  return {
    to: row.email,
    subject: c.subject,
    text,
    html,
    // A retried send of the same email within Resend's 24 hours goes once; a reminder sent again
    // on a later day names a later date, so it is a new email with its own key.
    idempotencyKey: `retention/${row.user_id}/${row.due_on}/${row.delete_on}`,
  };
}

export interface RetentionResult {
  reminded: number;
  /** Sent, but the confirmation failed: claimed again the next day (same idempotency key). */
  unconfirmed: number;
  remindFailed: number;
  deleted: number;
  kept: number;
  failed: number;
}

/** One run: claim, send the reminders, then remove each due account's files and the account. */
export async function runRetention(deps: RetentionDeps, appUrl: string): Promise<RetentionResult> {
  const started = deps.now();
  const rows = await deps.claim(MAX_ROWS);
  const result: RetentionResult = {
    reminded: 0,
    unconfirmed: 0,
    remindFailed: 0,
    deleted: 0,
    kept: 0,
    failed: 0,
  };
  const reminders: RetentionRow[] = [];
  const accounts: string[] = [];
  for (const r of rows) {
    if (r.action === 'remind') reminders.push(r);
    else if (r.action === 'delete' && r.user_id) accounts.push(r.user_id);
  }
  const late = () => deps.now() - started >= HARD_LIMIT_MS;

  await pool(reminders, EMAIL_CONCURRENCY, async (r) => {
    let sent = false;
    try {
      const email = late() ? null : reminderEmail(r, appUrl);
      sent = email !== null && (await timeout(deps.sendEmail(email), SEND_TIMEOUT_MS * 2));
    } catch {
      sent = false;
    }
    if (!r.user_id || !r.due_on) {
      result.remindFailed++;
      return;
    }
    if (sent) {
      // If this fails, the claim stays unconfirmed: it starts no 30 days, and tomorrow's run sends
      // it again.
      try {
        await deps.reminderSent(r.user_id, r.due_on);
        result.reminded++;
      } catch {
        result.unconfirmed++;
      }
      return;
    }
    result.remindFailed++;
    // Give the claim back so tomorrow's run tries again; if that fails too, the unconfirmed claim is
    // taken again tomorrow anyway.
    await deps.reminderFailed(r.user_id, r.due_on).catch(() => undefined);
  });

  for (const id of accounts) {
    if (late()) break;
    try {
      // An invite since the claim keeps the account, and its voice notes with it.
      if (!(await deps.mayDelete(id))) {
        result.kept++;
        continue;
      }
      for (const bucket of PERSON_BUCKETS) {
        let pages = 0;
        for (;;) {
          const files = await deps.listFiles(id, bucket);
          if (files.length === 0) break;
          // Within the run's time too: what's left waits for tomorrow.
          if (++pages > MAX_FILE_PAGES || late()) throw new Error('too many files');
          await deps.removeFiles(files, bucket);
        }
      }
      if (await deps.deleteAccount(id)) result.deleted++;
      else result.kept++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/** The request handler: the shared secret, then one run. Answers and logs counts only. */
export async function handleRetention(
  req: Request,
  { secret, appUrl, deps }: { secret: string; appUrl: string | null; deps: RetentionDeps | null },
): Promise<Response> {
  if (secret.length < MIN_SECRET_LENGTH || deps === null || appUrl === null) {
    return reply(503, { error: 'not_configured' });
  }
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  if (!secretMatches(req.headers.get('x-cron-secret'), secret)) return reply(401, { error: 'unauthorised' });
  try {
    const r = await runRetention(deps, appUrl);
    if (r.reminded + r.unconfirmed + r.remindFailed + r.deleted + r.kept + r.failed > 0) {
      console.log(
        `retention: reminders sent ${r.reminded}, unconfirmed ${r.unconfirmed}, failed ${r.remindFailed}; ` +
          `accounts deleted ${r.deleted}, kept ${r.kept}, failed ${r.failed}`,
      );
    }
    return reply(200, r);
  } catch (e) {
    const own = e instanceof Error && /^claim \d{3}$/.test(e.message);
    console.error(`retention: ${own ? e.message : e instanceof Error ? e.name : 'error'}`);
    return reply(500, { error: 'try_again' });
  }
}
