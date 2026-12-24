import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { coachingClosed, coachingState } from './coaching';

const STATUSES = ['invited', 'active', 'paused', 'ended', 'withdrawn'] as const;

describe('coachingState', () => {
  it('is open while any link is open, whatever else there is', () => {
    expect(coachingState(['active'])).toBe('open');
    expect(coachingState(['ended', 'paused'])).toBe('open');
    expect(coachingState(['withdrawn', 'invited'])).toBe('open');
  });

  it('has ended when the only links left are ended (or withdrawn)', () => {
    expect(coachingState(['ended'])).toBe('ended');
    expect(coachingState(['withdrawn', 'ended'])).toBe('ended');
  });

  it('never opened when the only link is a withdrawn invite', () => {
    expect(coachingState(['withdrawn'])).toBe('withdrawn');
  });

  it("can't tell with no link, or none it knows", () => {
    expect(coachingState([])).toBe('unknown');
    expect(coachingState(['something new'])).toBe('unknown');
  });

  it('closes the app only on an ended link or a withdrawn invite', () => {
    expect(coachingClosed('ended')).toBe(true);
    expect(coachingClosed('withdrawn')).toBe(true);
    expect(coachingClosed('open')).toBe(false);
    expect(coachingClosed('unknown')).toBe(false);
  });

  it('closes the app exactly when no link is open and one has ended or been withdrawn', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...STATUSES), { maxLength: 6 }), (statuses) => {
        const open = statuses.some((s) => s === 'invited' || s === 'active' || s === 'paused');
        const gone = statuses.some((s) => s === 'ended' || s === 'withdrawn');
        expect(coachingClosed(coachingState(statuses))).toBe(!open && gone);
        // Order never matters.
        expect(coachingState([...statuses].reverse())).toBe(coachingState(statuses));
      }),
    );
  });
});
