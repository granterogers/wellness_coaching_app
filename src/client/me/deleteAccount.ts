import { signOut } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';

/**
 * Deleted (or already gone); refused (not this person's to delete); not deleted (the account is
 * still there: try again); or unknown (no answer, and no way to check just now).
 */
export type DeleteResult = 'deleted' | 'refused' | 'failed' | 'unknown';

/** Sent with the request, so it can only come from the confirmed step, never by accident. */
const CONFIRM = 'delete my account';
/** A long history of voice notes takes a while to remove. */
const TIMEOUT_MS = 30_000;
/** Set just before sign-in opens after a deletion, so only a real deletion shows "deleted". */
export const DELETED_FLAG = 'grw-deleted';

/**
 * Delete my account (brief §8): the `delete-account` Edge Function, with the client's own session.
 * It removes the voice-note files, then the account, which takes every row with it. The function
 * answering "no account" means an earlier attempt finished after its answer was lost: done. With
 * no clear answer (a timeout, a server error: the deletion may have finished anyway), Postgres is
 * asked whether this account still exists before the client is told anything.
 */
export async function deleteMyAccount(): Promise<DeleteResult> {
  let sb: Awaited<ReturnType<typeof supabase>>;
  try {
    sb = await supabase();
  } catch {
    return 'unknown';
  }
  try {
    const reply = await sb.functions.invoke('delete-account', {
      body: { confirm: CONFIRM },
      timeout: TIMEOUT_MS,
    });
    const error: unknown = reply.error;
    if (!error) return 'deleted';
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response && context.status < 500) {
      // Only the function's own answer counts: a gateway 404 (no such function) is not a deletion.
      const body = (await context.json().catch(() => null)) as { error?: unknown } | null;
      if (context.status === 404 && body?.error === 'no_account') return 'deleted';
      if (context.status === 403) return 'refused';
      return 'failed';
    }
  } catch {
    // Checked below.
  }
  return stillThere(sb);
}

/** After an unclear answer: gone (my_account names nobody), still there, or can't tell. */
async function stillThere(sb: Awaited<ReturnType<typeof supabase>>): Promise<DeleteResult> {
  try {
    const me = await sb.rpc('my_account');
    if (me.error) return 'unknown';
    return Array.isArray(me.data) && me.data.length === 0 ? 'deleted' : 'failed';
  } catch {
    return 'unknown';
  }
}

/** Afterwards: everything on this device goes too, and sign-in says what happened. */
export function leaveDeleted(): Promise<void> {
  return signOut((path) => {
    // After the local clean-up (which empties sessionStorage), so the note survives it.
    sessionStorage.setItem(DELETED_FLAG, '1');
    location.replace(path);
  });
}

/** Read once by sign-in: true only straight after a deletion on this device. */
export function takeDeletedFlag(): boolean {
  const set = sessionStorage.getItem(DELETED_FLAG) === '1';
  sessionStorage.removeItem(DELETED_FLAG);
  return set;
}
