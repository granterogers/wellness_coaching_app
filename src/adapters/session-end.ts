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
let endedHere: boolean | null = null;

/**
 * Whether sign-in should say the session ended elsewhere. The note is taken from storage once, and
 * kept for this page load, so sign-in drawn again (a remount) still says it, and a reload doesn't.
 */
export function takeEndedFlag(): boolean {
  if (endedHere !== null) return endedHere;
  try {
    endedHere = sessionStorage.getItem(ENDED_FLAG) === '1';
    sessionStorage.removeItem(ENDED_FLAG);
  } catch {
    endedHere = false;
  }
  return endedHere;
}
