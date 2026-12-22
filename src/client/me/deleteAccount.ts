import { signOut } from '@/adapters/auth';
import { holdSessionEnd } from '@/adapters/session-end';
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
 * It removes the voice-note files, then the account, which takes every row with it. Only the
 * function's own answers count: `{deleted: true}`, or "no account" (an earlier attempt finished
 * after its answer was lost). With anything less clear, Auth is asked whether this sign-in account
 * still exists before the client is told anything.
 */
export async function deleteMyAccount(): Promise<DeleteResult> {
  // Asking Auth about an account just deleted can end the session in supabase-js; this flow says
  // "deleted" itself, so the general "signed out elsewhere" handling waits until it knows.
  holdSessionEnd(true);
  const result = await attemptDelete();
  if (result !== 'deleted') holdSessionEnd(false);
  return result;
}

async function attemptDelete(): Promise<DeleteResult> {
  let sb: Awaited<ReturnType<typeof supabase>>;
  try {
    sb = await supabase();
  } catch {
    return 'unknown';
  }
  // True once the function has answered: it has stopped, so an account still there wasn't deleted.
  let answered = false;
  try {
    const reply = await sb.functions.invoke<{ deleted?: unknown }>('delete-account', {
      body: { confirm: CONFIRM },
      timeout: TIMEOUT_MS,
    });
    const error: unknown = reply.error;
    if (!error && reply.data?.deleted === true) return 'deleted';
    const context = (error as { context?: unknown } | null)?.context;
    if (context instanceof Response) {
      // A gateway 404 (no such function) is not a deletion; a 401 may be a session cleared because
      // the account is already gone, so it is checked below.
      const body = (await context.json().catch(() => null)) as { error?: unknown } | null;
      if (context.status === 404 && body?.error === 'no_account') return 'deleted';
      if (context.status === 403 && body?.error === 'forbidden') return 'refused';
      answered = context.status >= 500 && body?.error === 'try_again';
    }
  } catch {
    // Checked below.
  }
  return stillThere(sb, answered);
}

/**
 * After an unclear answer, Auth says whether the sign-in account still exists: gone; still there
 * (after the function's own failure: not deleted; after no answer it may still be working: can't
 * tell); or no way to check just now.
 */
async function stillThere(
  sb: Awaited<ReturnType<typeof supabase>>,
  answered: boolean,
): Promise<DeleteResult> {
  try {
    const { error } = await sb.auth.getUser();
    if (error) return (error as { code?: unknown }).code === 'user_not_found' ? 'deleted' : 'unknown';
    return answered ? 'failed' : 'unknown';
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
