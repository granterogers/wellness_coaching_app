import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PULSE_MAX_WAIT_MS, PULSE_SETTLE_MS, REJOIN_MAX_MS, joinRosterChannel } from './data';

// The live roster's channel logic against a stand-in for supabase-js's realtime client. Like
// realtime-js, removing a channel reports CLOSED to it, and a close from the server removes the
// channel without rejoining.

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

interface FakeChannel {
  topic: string;
  onPulse?: () => void;
  onStatus?: (s: Status) => void;
}

function fakeRealtime(existing: FakeChannel[] = []) {
  const channels = [...existing];
  const made: { topic: string; opts: unknown; event: unknown }[] = [];
  const joined: FakeChannel[] = [];
  const removed: FakeChannel[] = [];
  const setAuth = vi.fn(() => Promise.resolve());
  const drop = (c: FakeChannel) => {
    const at = channels.indexOf(c);
    if (at >= 0) channels.splice(at, 1);
  };
  const sb = {
    realtime: { setAuth },
    getChannels: () => channels,
    removeChannel: (c: FakeChannel) => {
      removed.push(c);
      drop(c);
      c.onStatus?.('CLOSED');
      return Promise.resolve('ok' as const);
    },
    channel: (topic: string, opts: unknown) => {
      const ch: FakeChannel & {
        on: (type: string, event: unknown, cb: () => void) => typeof ch;
        subscribe: (cb: (s: Status) => void) => typeof ch;
      } = {
        topic: `realtime:${topic}`,
        on: (_type, event, cb) => {
          made.push({ topic, opts, event });
          ch.onPulse = cb;
          return ch;
        },
        subscribe: (cb) => {
          ch.onStatus = cb;
          joined.push(ch);
          return ch;
        },
      };
      channels.push(ch);
      return ch;
    },
  };
  const latest = () => joined.at(-1);
  return {
    // The stand-in covers only what joinRosterChannel touches.
    sb: sb as unknown as Parameters<typeof joinRosterChannel>[0],
    setAuth,
    made,
    joined,
    removed,
    pulse: () => {
      latest()?.onPulse?.();
    },
    status: (s: Status) => {
      latest()?.onStatus?.(s);
    },
    /** The server closes the channel (an expired token): realtime-js drops it and reports CLOSED. */
    closeFromServer: () => {
      const ch = latest();
      if (ch === undefined) return;
      drop(ch);
      ch.onStatus?.('CLOSED');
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

  it('a burst that never settles still refetches every few seconds', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    // A pulse every 300 ms: never the 600 ms of quiet a burst waits for.
    rt.pulse();
    for (let elapsed = 300; elapsed < PULSE_MAX_WAIT_MS; elapsed += 300) {
      vi.advanceTimersByTime(300);
      rt.pulse();
    }
    // The burst began at 0: it refetches exactly PULSE_MAX_WAIT_MS later, pulses or not.
    vi.advanceTimersByTime(PULSE_MAX_WAIT_MS - 1 - (Math.ceil(PULSE_MAX_WAIT_MS / 300) - 1) * 300);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledOnce();
    // The next pulse starts a new burst, which also refetches PULSE_MAX_WAIT_MS after it began.
    rt.pulse();
    for (let elapsed = 300; elapsed < PULSE_MAX_WAIT_MS; elapsed += 300) {
      vi.advanceTimersByTime(300);
      rt.pulse();
    }
    vi.advanceTimersByTime(PULSE_MAX_WAIT_MS - (Math.ceil(PULSE_MAX_WAIT_MS / 300) - 1) * 300);
    expect(onChange).toHaveBeenCalledTimes(2);
    // Once quiet, the last change of the burst still lands, after the usual settle.
    rt.pulse();
    vi.advanceTimersByTime(PULSE_SETTLE_MS);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('the first join does not refetch (the roster has just loaded); a rejoin after an error does, once', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).not.toHaveBeenCalled();
    // realtime-js retries errors itself and reports each one: none of them refetches or rejoins.
    rt.status('CHANNEL_ERROR');
    rt.status('TIMED_OUT');
    rt.status('CHANNEL_ERROR');
    await vi.runAllTimersAsync();
    expect(onChange).not.toHaveBeenCalled();
    expect(rt.joined).toHaveLength(1);
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).toHaveBeenCalledOnce();
    rt.status('SUBSCRIBED');
    vi.runAllTimers();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('a close from the server joins afresh, with a fresh token, then catches up once', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    rt.closeFromServer();
    await vi.advanceTimersByTimeAsync(999);
    expect(rt.joined).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(rt.joined).toHaveLength(2);
    expect(rt.setAuth).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
    rt.status('SUBSCRIBED');
    vi.advanceTimersByTime(PULSE_SETTLE_MS);
    expect(onChange).toHaveBeenCalledOnce();
    // Pulses now come on the new channel.
    rt.pulse();
    vi.advanceTimersByTime(PULSE_SETTLE_MS);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('closes again and again: the waits double, up to a ceiling, and reset once joined', async () => {
    const rt = fakeRealtime();
    await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      rt.closeFromServer();
      const before = rt.joined.length;
      let waited = 0;
      while (rt.joined.length === before) {
        await vi.advanceTimersByTimeAsync(1000);
        waited += 1000;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, REJOIN_MAX_MS, REJOIN_MAX_MS]);
    rt.status('SUBSCRIBED');
    rt.closeFromServer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(rt.joined).toHaveLength(9);
  });

  it('removes a channel left on the same topic first, and only that one', async () => {
    const stale = { topic: 'realtime:roster:coach-1' };
    const other = { topic: 'realtime:something-else' };
    const rt = fakeRealtime([stale, other]);
    await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    expect(rt.removed).toEqual([stale]);
  });

  it('after leaving, nothing calls back and nothing rejoins', async () => {
    const rt = fakeRealtime();
    const onChange = vi.fn();
    const leave = await joinRosterChannel(rt.sb, 'coach-1', onChange);
    rt.status('SUBSCRIBED');
    rt.pulse();
    leave(); // reports CLOSED to the channel, as realtime-js does
    rt.pulse();
    rt.status('SUBSCRIBED');
    await vi.runAllTimersAsync();
    expect(onChange).not.toHaveBeenCalled();
    expect(rt.removed).toHaveLength(1);
    expect(rt.joined).toHaveLength(1);
  });

  it('leaving while a rejoin waits cancels it', async () => {
    const rt = fakeRealtime();
    const leave = await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    rt.closeFromServer();
    leave();
    await vi.runAllTimersAsync();
    expect(rt.joined).toHaveLength(1);
  });

  it('a rejoin that fails (no token yet) is tried again later', async () => {
    const rt = fakeRealtime();
    await joinRosterChannel(rt.sb, 'coach-1', vi.fn());
    rt.setAuth.mockRejectedValueOnce(new Error('offline'));
    rt.closeFromServer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(rt.joined).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(rt.joined).toHaveLength(2);
  });
});
