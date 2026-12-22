/**
 * Whether this page is ending the session itself (signing out, deleting the account), and the note
 * sign-in reads after a session ended elsewhere. Kept apart from auth.ts so screens can read it
 * without loading sign-in code.
 */
let leaving = false;
/** A session end that came while held, to be dealt with if the hold is released. */
let missed = false;

/** Set just before sign-in opens after the session ended elsewhere, so sign-in can say so. */
export const ENDED_FLAG = 'grw-session-ended';

/**
 * This page ends the session itself from here (or, with false, after all didn't: then a session end
 * that came meanwhile is dealt with now, as nothing will say it again).
 */
export function holdSessionEnd(on: boolean): void {
  leaving = on;
  if (on) {
    missed = false;
    return;
  }
  if (missed) {
    missed = false;
    void import('./auth').then((auth) => auth.sessionEnded());
  }
}

/** Whether a session end should be left to this page's own sign-out (and noted, in case it isn't). */
export function isLeaving(): boolean {
  if (leaving) missed = true;
  return leaving;
}

/** Read once by sign-in: true only straight after the session ended elsewhere. */
export function takeEndedFlag(): boolean {
  try {
    const set = sessionStorage.getItem(ENDED_FLAG) === '1';
    sessionStorage.removeItem(ENDED_FLAG);
    return set;
  } catch {
    return false;
  }
}
