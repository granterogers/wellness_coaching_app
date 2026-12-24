// invite-client request handling (brief §5), kept free of Supabase and network code so it can be
// unit-tested with fakes. Postgres (public.invite_client, called with the coach's own JWT) makes
// every access decision; this file only orders the steps and maps results to HTTP.
//
// Privacy: nothing here logs an email address, a name or a request body (CLAUDE.md rule 9).

import { buildInviteEmail, type InviteEmail, type Locale } from './invite_email.ts';

export type RpcResult =
  | { result: 'no_user' }
  | { result: 'invited' | 'resent'; client_id: string; full_name: string; locale: Locale; invited_at: string }
  | { result: 'active' | 'ended' | 'not_client' | 'linked_elsewhere' };

export interface InviteInput {
  email: string;
  full_name: string;
  locale: string;
  timezone: string;
}

export interface OutgoingEmail extends InviteEmail {
  to: string;
  /**
   * `invite/<client>/<invited_at>/<hash of language and name>`. invite_client keeps invited_at for a
   * repeat within a minute (a double click, a retried request), so the key repeats and Resend sends
   * once; a later resend, or a quick correction of the name or language, makes a new key and sends.
   */
  idempotencyKey: string;
}

export interface InviteDeps {
  /** public.invite_client with the caller's JWT. `code` is the Postgres SQLSTATE on failure. */
  inviteRpc(input: InviteInput): Promise<{ data: RpcResult | null; error: { code?: string } | null }>;
  /** Admin createUser({ email, email_confirm: true }). */
  createUser(email: string): Promise<{ error: { code?: string } | null }>;
  /** True when the email provider accepted the message. */
  sendEmail(email: OutgoingEmail): Promise<boolean>;
  appUrl: string;
  /** Origins allowed to call from a browser: the app first, then any extra (local dev, previews). */
  allowedOrigins: string[];
  log?: (message: string) => void;
}

const REFUSALS = new Set(['active', 'ended', 'not_client', 'linked_elsewhere']);
const INVALID_EMAIL = new Set(['email_address_invalid', 'validation_failed']);
const MAX_FIELD = 320;

/** The request's Origin when it is allowed, else the app's own (which the browser then refuses). */
export function corsOrigin(req: Request, allowed: string[]): string {
  const origin = req.headers.get('origin');
  return origin && allowed.includes(origin) ? origin : (allowed[0] ?? 'null');
}

export function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

export function json(status: number, body: unknown, origin: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...corsHeaders(origin) },
  });
}

function parseInput(body: unknown): InviteInput | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const fields = [b.email, b.full_name, b.locale, b.timezone];
  if (!fields.every((f) => typeof f === 'string' && f.length > 0 && f.length <= MAX_FIELD)) return null;
  return {
    email: (b.email as string).trim().toLowerCase(),
    full_name: b.full_name as string,
    locale: b.locale as string,
    timezone: b.timezone as string,
  };
}

function rpcFailure(code: string | undefined, origin: string, log: (m: string) => void): Response {
  if (code === '42501') return json(403, { error: 'forbidden' }, origin);
  // PostgREST refused the token itself (expired, malformed); the gateway usually catches these first.
  if (code?.startsWith('PGRST3')) return json(401, { error: 'unauthorised' }, origin);
  if (code === '22023') return json(400, { error: 'invalid_request' }, origin);
  log(`invite-client: invite_client failed (${code ?? 'no code'})`);
  return json(500, { error: 'server_error' }, origin);
}

/** 12 hex characters of SHA-256: a corrected name or language makes a new key (a new email). */
async function shortHash(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(digest.slice(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleInvite(req: Request, deps: InviteDeps): Promise<Response> {
  const origin = corsOrigin(req, deps.allowedOrigins);
  const log = deps.log ?? ((m: string) => console.error(m));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, origin);
  if (!/^Bearer\s+\S+$/i.test(req.headers.get('authorization') ?? '')) {
    return json(401, { error: 'unauthorised' }, origin);
  }
  const input = parseInput(await req.json().catch(() => null));
  if (!input) return json(400, { error: 'invalid_request' }, origin);

  let { data, error } = await deps.inviteRpc(input);
  if (error) return rpcFailure(error.code, origin, log);
  if (data?.result === 'no_user') {
    // Only a caller Postgres already accepted as a coach at AAL2 reaches this point.
    const created = await deps.createUser(input.email);
    if (created.error && INVALID_EMAIL.has(created.error.code ?? '')) {
      // Auth checks addresses more strictly than Postgres: still the coach's typo, not a fault.
      return json(400, { error: 'invalid_request' }, origin);
    }
    if (created.error && created.error.code !== 'email_exists') {
      // Two requests creating the same account at once: the loser can get a 500 from Auth, so
      // look again before giving up; the RPC below answers no_user if there really is none.
      log(`invite-client: createUser failed (${created.error.code ?? 'no code'})`);
    }
    ({ data, error } = await deps.inviteRpc(input));
    if (error) return rpcFailure(error.code, origin, log);
  }
  if (!data || data.result === 'no_user') {
    log('invite-client: account missing after createUser');
    return json(500, { error: 'server_error' }, origin);
  }
  if (REFUSALS.has(data.result)) return json(409, { error: data.result }, origin);
  if (data.result !== 'invited' && data.result !== 'resent') {
    log('invite-client: unexpected result');
    return json(500, { error: 'server_error' }, origin);
  }

  const message = buildInviteEmail({
    locale: data.locale,
    fullName: data.full_name,
    email: input.email,
    appUrl: deps.appUrl,
  });
  const sent = await deps.sendEmail({
    ...message,
    to: input.email,
    idempotencyKey: `invite/${data.client_id}/${data.invited_at}/${await shortHash(`${data.locale}\n${data.full_name}`)}`,
  });
  // The invite stands either way; the coach can press Resend if the email did not go. The name and
  // language the email used go back too: for someone who has signed in before they are the saved
  // ones, not what the coach typed, and the coach should know.
  return json(
    200,
    {
      result: data.result,
      client_id: data.client_id,
      full_name: data.full_name,
      locale: data.locale,
      email: sent ? 'sent' : 'failed',
    },
    origin,
  );
}
