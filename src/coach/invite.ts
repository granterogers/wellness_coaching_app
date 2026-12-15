import { isNetworkFailure } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';

/** What the coach enters to invite a client (brief §5, invite flow step 1). */
export interface InviteInput {
  fullName: string;
  email: string;
  locale: 'en' | 'es';
  timezone: string;
}

/** Why Postgres refused an invite (`public.invite_client`); the function answers 409. */
export type InviteRefusal = 'active' | 'ended' | 'not_client' | 'linked_elsewhere';
const REFUSALS = new Set<string>(['active', 'ended', 'not_client', 'linked_elsewhere']);

/**
 * - `invited` / `resent`: the link is open; `email` says whether Resend took the message.
 * - `refused`: the person can't be invited from here (see InviteRefusal).
 * - `invalid`: the server rejected the details (an address Auth won't take, a bad time zone).
 * - `signed-out`: the session is gone, or no longer at AAL2: sign in again.
 * - `offline` / `error`: nothing is known to have changed; try again.
 */
export type InviteOutcome =
  | { kind: 'invited' | 'resent'; email: 'sent' | 'failed' }
  | { kind: 'refused'; reason: InviteRefusal }
  | { kind: 'invalid' | 'signed-out' | 'offline' | 'error' };

interface InviteReply {
  result?: unknown;
  email?: unknown;
}

interface FunctionsErrorLike {
  name?: string;
  context?: unknown;
}

async function fromHttpError(response: Response): Promise<InviteOutcome> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const code = typeof body?.error === 'string' ? body.error : '';
  if (response.status === 409 && REFUSALS.has(code))
    return { kind: 'refused', reason: code as InviteRefusal };
  if (response.status === 400) return { kind: 'invalid' };
  if (response.status === 401 || response.status === 403) return { kind: 'signed-out' };
  return { kind: 'error' };
}

/**
 * Calls the `invite-client` Edge Function with the coach's own session (supabase-js sends its
 * access token), so Postgres checks the coach at AAL2 exactly as for every coach query.
 */
export async function inviteClient(input: InviteInput): Promise<InviteOutcome> {
  try {
    const sb = await supabase();
    const reply = await sb.functions.invoke<InviteReply>('invite-client', {
      body: {
        full_name: input.fullName,
        email: input.email,
        locale: input.locale,
        timezone: input.timezone,
      },
    });
    // functions-js types its error as `any`; narrow it before reading anything.
    const error: unknown = reply.error;
    const data = reply.data;
    if (error) {
      const e = error as FunctionsErrorLike;
      if (e.name === 'FunctionsFetchError') return { kind: 'offline' };
      if (e.name === 'FunctionsHttpError' && e.context instanceof Response)
        return await fromHttpError(e.context);
      return isNetworkFailure(error) ? { kind: 'offline' } : { kind: 'error' };
    }
    if (data?.result === 'invited' || data?.result === 'resent') {
      return { kind: data.result, email: data.email === 'sent' ? 'sent' : 'failed' };
    }
    return { kind: 'error' };
  } catch (error) {
    return isNetworkFailure(error) ? { kind: 'offline' } : { kind: 'error' };
  }
}

/** Every IANA time zone the browser knows, with the client's likely default first. */
export function timeZones(preferred = 'Europe/London'): string[] {
  // Older Safari lacks supportedValuesOf; the cast admits that the method may be missing.
  const intl = Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] };
  const all = typeof intl.supportedValuesOf === 'function' ? intl.supportedValuesOf('timeZone') : [];
  const list = all.length > 0 ? all : ['Europe/London', 'Europe/Madrid', 'UTC'];
  return [preferred, ...list.filter((z) => z !== preferred)];
}
