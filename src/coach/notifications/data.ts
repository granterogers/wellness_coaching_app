import { useQuery } from '@tanstack/react-query';
import { isNetworkFailure } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';

/**
 * The coach's email updates (DECISIONS 2026-12-29): where they go and which are on. Read and changed
 * only through RPCs that check the coach at AAL2; a code for another address and a test email go
 * through the coach-notify Edge Function, with the coach's own session, so Postgres decides there too.
 */

// Off the ['coach'] key: the roster's pulses are about clients, and these settings aren't.
export const NOTIFY_KEY = ['coach-email-settings'] as const;

export interface EmailSettings {
  /** Where the emails go, once confirmed; null until then. */
  address: string | null;
  /** The coach's sign-in address (already proved by every sign-in code). */
  signInAddress: string;
  /** Another address waiting for its code, and until when the code works (null when none does). */
  pendingAddress: string | null;
  codeExpiresAt: string | null;
  dailyDigest: boolean;
  /** "HH:MM", the coach's local time. */
  digestTime: string;
  onFirstSignin: boolean;
  onSetupDone: boolean;
  /** An alert when a client sends a message (DECISIONS 2026-12-30); missing reads as off. */
  onMessage?: boolean;
  /** The coach's time zone (their profile's). */
  timezone: string;
}

interface Row {
  address: string | null;
  sign_in_address: string;
  pending_address: string | null;
  code_expires_at: string | null;
  daily_digest: boolean;
  digest_time: string;
  on_first_signin: boolean;
  on_setup_done: boolean;
  /** Missing from a server older than messages: off. */
  on_message?: boolean;
  timezone: string;
}

export class NotifyFailed extends Error {
  constructor() {
    super('Notifications: couldn’t load the settings');
    this.name = 'NotifyFailed';
  }
}

export function fromRow(row: Row): EmailSettings {
  return {
    address: row.address,
    signInAddress: row.sign_in_address,
    pendingAddress: row.pending_address,
    codeExpiresAt: row.code_expires_at,
    dailyDigest: row.daily_digest,
    digestTime: row.digest_time.slice(0, 5),
    onFirstSignin: row.on_first_signin,
    onSetupDone: row.on_setup_done,
    ...(row.on_message === undefined ? {} : { onMessage: row.on_message }),
    timezone: row.timezone,
  };
}

export function useEmailSettings() {
  return useQuery({
    queryKey: NOTIFY_KEY,
    staleTime: 0,
    queryFn: async (): Promise<EmailSettings> => {
      const sb = await supabase();
      const { data, error } = await sb.rpc('coach_email_settings').single<Row>();
      if (error) throw new NotifyFailed();
      return fromRow(data);
    },
  });
}

/** Asks for the settings again (after a change made on the server). */
export function refreshSettings(): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: NOTIFY_KEY });
}

/** How a write went: done, refused because the session is gone, no network, or anything else. */
export type Saved = 'saved' | 'signed-out' | 'offline' | 'error';

function failure(error: unknown, code?: string): Exclude<Saved, 'saved'> {
  // 42501: not a coach at AAL2 now; PGRST301/303: the token is no longer accepted.
  if (code === '42501' || code === 'PGRST301' || code === 'PGRST303') return 'signed-out';
  return isNetworkFailure(error) ? 'offline' : 'error';
}

export interface Switches {
  dailyDigest: boolean;
  digestTime: string;
  onFirstSignin: boolean;
  onSetupDone: boolean;
}

export async function saveSwitches(s: Switches): Promise<Saved> {
  try {
    const sb = await supabase();
    const { error } = await sb.rpc('set_coach_email_settings', {
      daily_digest: s.dailyDigest,
      digest_time: s.digestTime,
      on_first_signin: s.onFirstSignin,
      on_setup_done: s.onSetupDone,
    });
    if (error) return failure(error, error.code);
    await refreshSettings();
    return 'saved';
  } catch (error) {
    return failure(error);
  }
}

/** The alert for a client's message, on or off (its own RPC, so the summary's settings are unchanged). */
export async function saveMessageAlerts(on: boolean): Promise<Saved> {
  try {
    const sb = await supabase();
    const { error } = await sb.rpc('set_coach_message_alerts', { on_message: on });
    if (error) return failure(error, error.code);
    await refreshSettings();
    return 'saved';
  } catch (error) {
    return failure(error);
  }
}

/** The answer to a code typed in (public.confirm_coach_email), or why it couldn't be checked. */
export type Confirmed =
  'confirmed' | 'wrong' | 'expired' | 'too_many' | 'none' | 'signed-out' | 'offline' | 'error';
const CONFIRM_ANSWERS = new Set(['confirmed', 'wrong', 'expired', 'too_many', 'none']);

export async function confirmCode(code: string): Promise<Confirmed> {
  try {
    const sb = await supabase();
    const reply = await sb.rpc('confirm_coach_email', { code });
    const data: unknown = reply.data;
    const error = reply.error;
    if (error) return failure(error, error.code);
    await refreshSettings();
    return typeof data === 'string' && CONFIRM_ANSWERS.has(data) ? (data as Confirmed) : 'error';
  } catch (error) {
    return failure(error);
  }
}

/** coach-notify's answer: a code or a test sent, the address already confirmed kept, or why not. */
export type Sent =
  | 'sent'
  | 'confirmed'
  | 'too_many'
  | 'invalid'
  | 'no_address'
  | 'not_sent'
  | 'signed-out'
  | 'offline'
  | 'error';

/**
 * Longer than the function's own worst case (two Postgres calls of 10 s each and one email of 16 s), so
 * a slow send is never reported as failed while it may still go.
 */
export const SEND_TIMEOUT_MS = 45_000;

interface FunctionsErrorLike {
  name?: string;
  context?: unknown;
}

export async function fromHttpError(response: Response): Promise<Sent> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const code = typeof body?.error === 'string' ? body.error : '';
  if (response.status === 401 || response.status === 403) return 'signed-out';
  if (response.status === 400) return 'invalid';
  if (response.status === 429) return 'too_many';
  if (response.status === 409 && code === 'no_address') return 'no_address';
  if (response.status === 502 && code === 'not_sent') return 'not_sent';
  return 'error';
}

async function callNotify(body: { action: 'code'; address: string } | { action: 'test' }): Promise<Sent> {
  try {
    const sb = await supabase();
    const reply = await sb.functions.invoke<{ result?: unknown }>('coach-notify', {
      body,
      timeout: SEND_TIMEOUT_MS,
    });
    // functions-js types its error as `any`; narrow it before reading anything.
    const error: unknown = reply.error;
    if (error) {
      const e = error as FunctionsErrorLike;
      if (e.name === 'FunctionsFetchError') return 'offline';
      if (e.name === 'FunctionsHttpError' && e.context instanceof Response)
        return await fromHttpError(e.context);
      return isNetworkFailure(error) ? 'offline' : 'error';
    }
    const result = reply.data?.result;
    if (result === 'confirmed') await refreshSettings();
    if (result === 'sent' && body.action === 'code') await refreshSettings();
    return result === 'sent' || result === 'confirmed' ? result : 'error';
  } catch (error) {
    return isNetworkFailure(error) ? 'offline' : 'error';
  }
}

/** A code for another address (or, for the sign-in address, confirmed at once). */
export function askForCode(address: string): Promise<Sent> {
  return callNotify({ action: 'code', address });
}

/** A test email to the confirmed address. */
export function sendTestEmail(): Promise<Sent> {
  return callNotify({ action: 'test' });
}
