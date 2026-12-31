import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { concatList, drift, MAX_DRIFT, shots, type Frame, type Shot } from './timeline.ts';

// The film's picture must sit on the narration's clock: every frame shown from its own stamp, the
// film as long as the recording, whatever order the screencast delivers the frames in.

const START = 1000;
const frame = (t: number, n: number): Frame => ({ t: START + t, file: `${String(n)}.jpg` });

/** The list as the renderer built it before 2026-12-30: arrival order, each until the next. */
function arrivalOrder(frames: Frame[], start: number, end: number): Shot[] {
  const first = frames[0] as Frame;
  let at = 0;
  const out: Shot[] = [{ file: first.file, at, duration: first.t - start + 0.001 }];
  at += first.t - start + 0.001;
  frames.forEach((f, i) => {
    const d = Math.max(0.001, (frames[i + 1]?.t ?? end) - f.t);
    out.push({ file: f.file, at, duration: d });
    at += d;
  });
  return out;
}

/** About 76 s of frames every 1/15 s, a quarter of them arriving after the next one. */
function recording(): Frame[] {
  const frames: Frame[] = [];
  for (let n = 0; n < 1140; n++) frames.push(frame(0.03 + n / 15, n));
  for (let n = 4; n < frames.length - 1; n += 4) {
    const a = frames[n] as Frame;
    frames[n] = frames[n + 1] as Frame;
    frames[n + 1] = a;
  }
  return frames;
}

const total = (list: Shot[]) => list.reduce((n, s) => n + s.duration, 0);

describe('the film timeline', () => {
  it('places each frame at its own stamp, in stamp order', () => {
    const list = shots([frame(0.2, 0), frame(0.5, 2), frame(0.4, 1), frame(1, 3)], START, START + 2);
    expect(list).toEqual([
      { file: '0.jpg', at: 0, duration: 0.4 },
      { file: '1.jpg', at: 0.4, duration: 0.1 },
      { file: '2.jpg', at: 0.5, duration: 0.5 },
      { file: '3.jpg', at: 1, duration: 1 },
    ]);
  });

  it('shows the last of frames stamped alike, and none stamped before filming began or after it ended', () => {
    const list = shots(
      [frame(-0.5, 0), frame(-0.1, 1), frame(0.3, 2), frame(0.3, 3), frame(2.5, 4)],
      START,
      START + 2,
    );
    expect(list.map((s) => s.file)).toEqual(['1.jpg', '3.jpg']);
    expect(list.map((s) => s.at)).toEqual([0, 0.3]);
    expect(total(list)).toBeCloseTo(2, 9);
  });

  it('is exactly as long as the recording, and never drifts, whatever order the frames arrive in', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 200, noNaN: true }), { minLength: 1, maxLength: 300 }),
        fc.double({ min: 200.001, max: 300, noNaN: true }),
        (times, length) => {
          const frames = times.map((t, n) => frame(t, n));
          const list = shots(frames, START, START + length);
          expect(Math.abs(total(list) - length)).toBeLessThan(1e-5);
          for (const d of drift(list, frames, START, START + length, [], length)) {
            expect(Math.abs(d.drift)).toBeLessThan(1e-5);
          }
        },
      ),
    );
  });

  it('writes durations the concat demuxer adds up to the recording, to the microsecond', () => {
    const frames = recording();
    const text = concatList(shots(frames, START, START + 76.1));
    const durations = [...text.matchAll(/^duration (\S+)$/gm)].map((m) => Number(m[1]));
    expect(Math.round(durations.reduce((n, d) => n + d * 1e6, 0))).toBe(76_100_000);
    // The concat demuxer ignores the last entry's duration unless its file is listed once more.
    const files = text.split('\n').filter((l) => l.startsWith('file '));
    expect(files.at(-1)).toBe(files.at(-2));
  });

  it('finds the drift the old arrival-order list had, and none in the new one', () => {
    const frames = recording();
    const end = START + 76.1;
    const marks = [
      { id: '01-hello', t: START },
      { id: '05-today', t: START + 38 },
    ];
    const old = drift(arrivalOrder(frames, START, end), frames, START, end, marks, 81);
    const late = old.filter((d) => d.drift > MAX_DRIFT).map((d) => d.scene);
    expect(late).toEqual(['01-hello', '05-today', 'length']);
    const now = drift(shots(frames, START, end), frames, START, end, marks, 76.1);
    expect(now.map((d) => d.scene)).toEqual(['01-hello', '05-today', 'length']);
    for (const d of now) expect(Math.abs(d.drift)).toBeLessThan(MAX_DRIFT);
  });

  it('counts an encoded picture shorter or longer than the recording as drift', () => {
    const frames = recording();
    const list = shots(frames, START, START + 76.1);
    expect(drift(list, frames, START, START + 76.1, [], 75.7).at(-1)).toEqual({
      scene: 'length',
      drift: expect.closeTo(-0.4, 6) as number,
    });
  });

  it('refuses a recording with no frames or no length', () => {
    expect(() => shots([], START, START + 1)).toThrow('No frames');
    expect(() => shots([frame(0, 0)], START, START)).toThrow('no length');
  });
});
