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
  /** Same invite, same key: a retried request never sends twice; a resend (new invited_at) does. */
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
  /** Origin allowed to call from a browser (the app). */
  allowedOrigin: string;
  log?: (message: string) => void;
}

const REFUSALS = new Set(['active', 'ended', 'not_client', 'linked_elsewhere']);
const MAX_FIELD = 320;

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

function json(status: number, body: unknown, origin: string): Response {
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
  if (code === '22023') return json(400, { error: 'invalid_request' }, origin);
  log(`invite-client: invite_client failed (${code ?? 'no code'})`);
  return json(500, { error: 'server_error' }, origin);
}

export async function handleInvite(req: Request, deps: InviteDeps): Promise<Response> {
  const origin = deps.allowedOrigin;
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
    if (created.error && created.error.code !== 'email_exists') {
      log(`invite-client: createUser failed (${created.error.code ?? 'no code'})`);
      return json(500, { error: 'server_error' }, origin);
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
    idempotencyKey: `invite/${data.client_id}/${data.invited_at}`,
  });
  // The invite stands either way; the coach can press Resend if the email did not go.
  return json(
    200,
    { result: data.result, client_id: data.client_id, email: sent ? 'sent' : 'failed' },
    origin,
  );
}
