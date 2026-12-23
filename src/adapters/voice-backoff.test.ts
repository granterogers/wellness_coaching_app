import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startSendingVoiceNotes, VOICE_RETRY_MS } from './voiceOutbox';

/** Retries while voice notes wait back off during a long outage (PROGRESS: voice notes). */
type Result = 'done' | 'later';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A send answering from `results`, then `rest`; counts its calls. */
function sender(results: Result[], rest: Result = 'later') {
  return vi.fn(() => Promise.resolve(results.shift() ?? rest));
}

/** Moves time to just before `ms` from now and checks nothing new was sent, then to `ms`. */
async function nextRetryAfter(ms: number, send: ReturnType<typeof sender>) {
  const before = send.mock.calls.length;
  await vi.advanceTimersByTimeAsync(ms - 1);
  expect(send).toHaveBeenCalledTimes(before);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(before + 1);
}

describe('voice note retries', () => {
  it('wait 30 s, then 1, 2 and 5 minutes, then every 10 minutes while the server keeps failing', async () => {
    const send = sender([]);
    const stop = startSendingVoiceNotes(send, () => 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(VOICE_RETRY_MS).toBe(30_000);
    for (const ms of [30_000, 60_000, 120_000, 300_000, 600_000, 600_000, 600_000])
      await nextRetryAfter(ms, send);
    stop();
  });

  it('are shortened at random by up to half, never lengthened', async () => {
    const send = sender([]);
    const stop = startSendingVoiceNotes(send, () => 0.999);
    await vi.advanceTimersByTimeAsync(0);
    await nextRetryAfter(Math.round(30_000 * (1 - 0.5 * 0.999)), send);
    await nextRetryAfter(Math.round(60_000 * (1 - 0.5 * 0.999)), send);
    stop();

    const half = sender([]);
    const stopHalf = startSendingVoiceNotes(half, () => 0.5);
    await vi.advanceTimersByTimeAsync(0);
    await nextRetryAfter(22_500, half);
    stopHalf();
  });

  it('stops once every note has gone, and the next chance starts again from 30 s', async () => {
    const send = sender(['later', 'later', 'done', 'later']);
    const stop = startSendingVoiceNotes(send, () => 0);
    await vi.advanceTimersByTimeAsync(0);
    await nextRetryAfter(30_000, send); // later
    await nextRetryAfter(60_000, send); // done: no more retries
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(send).toHaveBeenCalledTimes(3);
    dispatchEvent(new Event('online')); // back online: later
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(4);
    await nextRetryAfter(30_000, send);
    stop();
  });

  it('start again from 30 s when the device comes back online, dropping the long wait', async () => {
    const send = sender([]);
    const stop = startSendingVoiceNotes(send, () => 0);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000 + 60_000 + 120_000); // now waiting 5 minutes
    expect(send).toHaveBeenCalledTimes(4);
    dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(5);
    await nextRetryAfter(30_000, send);
    await nextRetryAfter(60_000, send);
    stop();
  });

  it('start again from 30 s when the app becomes visible', async () => {
    const send = sender([]);
    const stop = startSendingVoiceNotes(send, () => 0);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(30_000 + 60_000 + 120_000 + 300_000); // now waiting 10 minutes
    expect(send).toHaveBeenCalledTimes(5);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(6);
    await nextRetryAfter(30_000, send);
    stop();
  });

  it('schedule nothing for a send that ends after stopping', async () => {
    let finish: (r: Result) => void = () => undefined;
    const send = vi.fn(
      () =>
        new Promise<Result>((resolve) => {
          finish = resolve;
        }),
    );
    const stop = startSendingVoiceNotes(send, () => 0);
    stop();
    finish('later');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
