import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { coachingClosed, coachingRead, coachingState } from './coaching';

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

describe('coachingRead', () => {
  const q = (over: Partial<Parameters<typeof coachingRead>[0]> = {}) =>
    coachingRead({ data: undefined, pending: true, fetching: false, failures: 0, restoring: false, ...over });

  it('is the answer once there is one, saved or fetched', () => {
    expect(q({ data: 'ended', restoring: true })).toBe('ended');
    expect(q({ data: 'open', pending: false })).toBe('open');
  });

  it('waits while the saved cache is read back, or the first try is out', () => {
    expect(q({ restoring: true })).toBe('loading');
    expect(q({ fetching: true })).toBe('loading');
  });

  it('never waits offline, after a failed try, or with no read at all', () => {
    expect(q()).toBe('unknown');
    expect(q({ fetching: true, failures: 1 })).toBe('unknown');
    expect(q({ pending: false })).toBe('unknown');
  });

  it('waits only with no answer, and never once a try has failed (property)', () => {
    fc.assert(
      fc.property(
        fc.record({
          data: fc.constantFrom(undefined, 'open', 'ended', 'withdrawn', 'unknown'),
          pending: fc.boolean(),
          fetching: fc.boolean(),
          failures: fc.nat(5),
          restoring: fc.boolean(),
        }),
        (x) => {
          const got = coachingRead(x);
          if (x.data !== undefined) expect(got).toBe(x.data);
          else if (got === 'loading') expect(x.restoring || x.failures === 0).toBe(true);
        },
      ),
    );
  });
});
