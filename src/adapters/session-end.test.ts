import { beforeEach, describe, expect, it, vi } from 'vitest';

const sessionEnded = vi.fn<() => void>();
vi.mock('./auth', () => ({
  sessionEnded: () => {
    sessionEnded();
  },
}));

const { ENDED_FLAG, holdSessionEnd, isLeaving } = await import('./session-end');

// Long enough for the dynamic import of ./auth that a released hold makes (see the waitFor above).
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  // A new hold forgets anything an earlier test left missed, so releasing it calls nothing.
  holdSessionEnd(true);
  holdSessionEnd(false);
  sessionEnded.mockClear();
  sessionStorage.clear();
});

describe('holdSessionEnd', () => {
  it('lets a session end through when nothing holds it', () => {
    expect(isLeaving()).toBe(false);
  });

  it('holds a session end while this page ends the session itself', async () => {
    holdSessionEnd(true);
    expect(isLeaving()).toBe(true);
    await settle();
    expect(sessionEnded).not.toHaveBeenCalled();
  });

  it('deals with a session end that came while held, once the hold is released', async () => {
    holdSessionEnd(true);
    expect(isLeaving()).toBe(true);
    holdSessionEnd(false);
    await vi.waitFor(() => {
      expect(sessionEnded).toHaveBeenCalledTimes(1);
    });
    // Only once: releasing again says nothing more.
    holdSessionEnd(false);
    await settle();
    expect(sessionEnded).toHaveBeenCalledTimes(1);
  });

  it('a released hold with no session end meanwhile does nothing', async () => {
    holdSessionEnd(true);
    holdSessionEnd(false);
    await settle();
    expect(sessionEnded).not.toHaveBeenCalled();
  });

  it('a new hold forgets a session end missed by an earlier one', async () => {
    holdSessionEnd(true);
    isLeaving();
    holdSessionEnd(true);
    holdSessionEnd(false);
    await settle();
    expect(sessionEnded).not.toHaveBeenCalled();
  });
});

describe('takeEndedFlag', () => {
  it('is taken from storage once, and kept for this page load', async () => {
    vi.resetModules();
    sessionStorage.setItem(ENDED_FLAG, '1');
    const fresh = await import('./session-end');
    expect(fresh.takeEndedFlag()).toBe(true);
    // Gone from storage, so a reload doesn't say it again …
    expect(sessionStorage.getItem(ENDED_FLAG)).toBeNull();
    // … but sign-in drawn again in this page load still does.
    expect(fresh.takeEndedFlag()).toBe(true);
  });

  it('with no note, says nothing, and a note stored later waits for the next page load', async () => {
    vi.resetModules();
    const fresh = await import('./session-end');
    expect(fresh.takeEndedFlag()).toBe(false);
    sessionStorage.setItem(ENDED_FLAG, '1');
    expect(fresh.takeEndedFlag()).toBe(false);
    expect(sessionStorage.getItem(ENDED_FLAG)).toBe('1');
  });
});
