import { signOut } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';

/** Deleted (or already gone); refused (not this person's to delete); or not done (try again). */
export type DeleteResult = 'deleted' | 'refused' | 'failed';

/** Sent with the request, so it can only come from the confirmed step, never by accident. */
const CONFIRM = 'delete my account';
/** A long history of voice notes takes a while to remove. */
const TIMEOUT_MS = 30_000;

/**
 * Delete my account (brief §8): the `delete-account` Edge Function, with the client's own session.
 * It removes the voice-note files, then the account, which takes every row with it. An answer of
 * "no account" means an earlier attempt finished after its answer was lost: that counts as done.
 */
export async function deleteMyAccount(): Promise<DeleteResult> {
  try {
    const sb = await supabase();
    const reply = await sb.functions.invoke('delete-account', {
      body: { confirm: CONFIRM },
      timeout: TIMEOUT_MS,
    });
    const error: unknown = reply.error;
    if (!error) return 'deleted';
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      if (context.status === 404) return 'deleted';
      if (context.status === 403) return 'refused';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** Afterwards: everything on this device goes too, and sign-in says what happened. */
export function leaveDeleted(): Promise<void> {
  return signOut((path) => {
    location.replace(`${path}?deleted=1`);
  });
}
