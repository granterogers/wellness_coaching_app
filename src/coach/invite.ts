import { isNetworkFailure } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';

/** What the coach enters to invite a client (brief §5, invite flow step 1). */
export interface InviteInput {
  fullName: string;
  email: string;
  locale: 'en' | 'es';
  timezone: string;
}

/** The longest name `public.invite_client` accepts; the form stops there. */
export const NAME_MAX = 120;
/** The longest address Auth stores (RFC 5321 path limit). */
export const EMAIL_MAX = 254;
/**
 * The function may make three 10 s calls and then send the email. After this long the coach is
 * told the result is unknown; pressing Invite again is safe (the same link, the same email key).
 */
export const INVITE_TIMEOUT_MS = 40_000;

/** Why Postgres refused an invite (`public.invite_client`); the function answers 409. */
export type InviteRefusal = 'active' | 'ended' | 'not_client' | 'linked_elsewhere';
const REFUSALS = new Set<string>(['active', 'ended', 'not_client', 'linked_elsewhere']);

/**
 * - `invited` / `resent`: the link is open; `email` says whether Resend took the message. `name`
 *   and `locale` are the details the email used: the saved ones when the person has signed in
 *   before, which the coach's entry does not overwrite.
 * - `refused`: the person can't be invited from here (see InviteRefusal).
 * - `invalid`: the server rejected the details (an address Auth won't take, a bad time zone).
 * - `signed-out`: the session is gone, or no longer at AAL2: sign in again.
 * - `offline` / `error`: nothing is known to have changed; try again.
 * - `unknown`: no answer in time; it may or may not have gone through, and trying again is safe.
 */
export type InviteOutcome =
  | { kind: 'invited' | 'resent'; email: 'sent' | 'failed'; name?: string; locale?: 'en' | 'es' }
  | { kind: 'refused'; reason: InviteRefusal }
  | { kind: 'invalid' | 'signed-out' | 'offline' | 'error' | 'unknown' };

interface InviteReply {
  result?: unknown;
  email?: unknown;
  full_name?: unknown;
  locale?: unknown;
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

function fromReply(data: InviteReply | null): InviteOutcome {
  if (data?.result !== 'invited' && data?.result !== 'resent') return { kind: 'error' };
  // Only the function's two words count; anything else means the contract changed.
  if (data.email !== 'sent' && data.email !== 'failed') return { kind: 'error' };
  return {
    kind: data.result,
    email: data.email,
    ...(typeof data.full_name === 'string' ? { name: data.full_name } : {}),
    ...(data.locale === 'en' || data.locale === 'es' ? { locale: data.locale } : {}),
  };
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
      timeout: INVITE_TIMEOUT_MS,
    });
    // functions-js types its error as `any`; narrow it before reading anything.
    const error: unknown = reply.error;
    if (error) {
      const e = error as FunctionsErrorLike;
      if (e.name === 'FunctionsFetchError') {
        // Our timeout aborts the request; the browser's own failures (no network, CORS) do not.
        const cause = e.context as { name?: unknown } | null | undefined;
        return cause?.name === 'AbortError' ? { kind: 'unknown' } : { kind: 'offline' };
      }
      if (e.name === 'FunctionsHttpError' && e.context instanceof Response)
        return await fromHttpError(e.context);
      return isNetworkFailure(error) ? { kind: 'offline' } : { kind: 'error' };
    }
    return fromReply(reply.data);
  } catch (error) {
    return isNetworkFailure(error) ? { kind: 'offline' } : { kind: 'error' };
  }
}

/** Every IANA time zone the browser knows, with the likely ones (London, then Madrid) first. */
export function timeZones(preferred: readonly string[] = ['Europe/London', 'Europe/Madrid']): string[] {
  // Older Safari lacks supportedValuesOf; the cast admits that the method may be missing.
  const intl = Intl as unknown as { supportedValuesOf?: (key: 'timeZone') => string[] };
  const all = typeof intl.supportedValuesOf === 'function' ? intl.supportedValuesOf('timeZone') : [];
  const list = all.length > 0 ? all : ['UTC'];
  return [...preferred, ...list.filter((z) => !preferred.includes(z))];
}
