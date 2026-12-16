import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PULSE_SETTLE_MS, joinRosterChannel } from './data';

// The live roster's channel logic against a stand-in for supabase-js's realtime client.

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

function fakeRealtime(existing: { topic: string }[] = []) {
  const channels = [...existing];
  let onPulse = () => {};
  let onStatus: (s: Status) => void = () => {};
  const made: { topic: string; opts: unknown; event: unknown }[] = [];
  const removed: { topic: string }[] = [];
  const setAuth = vi.fn(() => Promise.resolve());
  const sb = {
    realtime: { setAuth },
    getChannels: () => channels,
    removeChannel: (c: { topic: string }) => {
      removed.push(c);
      const at = channels.indexOf(c);
      if (at >= 0) channels.splice(at, 1);
      return Promise.resolve('ok' as const);
    },
    channel: (topic: string, opts: unknown) => {
      const ch = {
        topic: `realtime:${topic}`,
        on: (_type: string, event: unknown, cb: () => void) => {
          made.push({ topic, opts, event });
          onPulse = cb;
          return ch;
        },
        subscribe: (cb: (s: Status) => void) => {
          onStatus = cb;
          return ch;
        },
      };
      channels.push(ch);
      return ch;
    },
  };
  return {
    // The stand-in covers only what joinRosterChannel touches.
    sb: sb as unknown as Parameters<typeof joinRosterChannel>[0],
    setAuth,
    made,
    removed,
    pulse: () => {
      onPulse();
    },
    status: (s: Status) => {
      onStatus(s);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('joinRosterChannel', () => {
  it('joins the coach’s private topic, authorised, for "roster" broadcasts only', async () => {
    const rt = fakeRealtime();
    await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    expect(rt.setAuth).toHaveBeenCalledOnce();
    expect(rt.made).toEqual([
      { topic: 'roster:coach-1', opts: { config: { private: true } }, event: { event: 'roster' } },
    ]);
  });

  it('a burst of pulses refetches once, after it settles', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    rt.pulse();
    vi.advanceTimersByTime(PULSE_SETTLE_MS / 2);
    rt.pulse();
    rt.pulse();
    vi.advanceTimersByTime(PULSE_SETTLE_MS - 1);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('the first join does not refetch (the roster has just loaded); a rejoin after a drop does, once', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    // Retrying after a drop reports errors over and over: none of them refetches.
    rt.status('CHANNEL_ERROR');
    rt.status('TIMED_OUT');
    rt.status('CHANNEL_ERROR');
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).toHaveBeenCalledOnce();
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('removes a channel left on the same topic first, and only that one', async () => {
    const stale = { topic: 'realtime:roster:coach-1' };
    const other = { topic: 'realtime:something-else' };
    const rt = fakeRealtime([stale, other]);
    await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    expect(rt.removed).toEqual([stale]);
  });

  it('after leaving, nothing calls back: not a pending pulse, not a late one', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    const leave = await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    rt.pulse();
    leave();
    rt.pulse();
    rt.status('CLOSED');
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    expect(rt.removed).toHaveLength(1);
  });
});
