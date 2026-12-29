import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  breathAt,
  breathLength,
  breathsIn,
  clock,
  countdownAt,
  isGuided,
  toGuide,
  toPattern,
  type BreathPattern,
  plannedTimeShown,
} from './guide';

const AUDIO = '00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002.mp3';
const pattern = fc.tuple(
  fc.integer({ min: 1, max: 20 }),
  fc.integer({ min: 0, max: 20 }),
  fc.integer({ min: 1, max: 20 }),
  fc.integer({ min: 0, max: 20 }),
) as fc.Arbitrary<BreathPattern>;

describe('toPattern', () => {
  it('keeps what the database allows', () => {
    expect(toPattern([4, 4, 4, 4])).toEqual([4, 4, 4, 4]);
    expect(toPattern([4, 7, 8, 0])).toEqual([4, 7, 8, 0]);
  });
  it('refuses anything else', () => {
    for (const bad of [
      null,
      'x',
      [4, 4, 4],
      [4, 4, 4, 4, 4],
      [0, 4, 4, 4],
      [4, 4, 0, 4],
      [4, 21, 4, 4],
      [4, -1, 4, 4],
      [4, 1.5, 4, 4],
      [4, '4', 4, 4],
    ]) {
      expect(toPattern(bad)).toBeNull();
    }
  });
});

describe('toGuide', () => {
  it('reads a full row', () => {
    const g = toGuide({
      illustration: 'box-breathing',
      daypart: 'night',
      timer: 'breath',
      breath_pattern: [4, 4, 4, 4],
      benefits_en: 'Calms.',
      benefits_es: 'Calma.',
      research: [{ title: ' A study ', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' }],
      audio_path: AUDIO,
    });
    expect(g).toEqual({
      illustration: 'box-breathing',
      daypart: 'night',
      timer: 'breath',
      breath: [4, 4, 4, 4],
      benefits_en: 'Calms.',
      benefits_es: 'Calma.',
      research: [{ title: 'A study', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' }],
      audio_path: AUDIO,
      video_path: null,
    });
  });
  it('drops what it can’t use safely', () => {
    const g = toGuide({
      illustration: '<svg>',
      daypart: 'evening',
      timer: 'breath',
      breath_pattern: [0, 0, 0, 0],
      benefits_en: 3,
      research: [
        { title: 'Plain', url: 'http://example.test/' },
        { title: '', url: 'https://example.test/' },
        { title: 'Script', url: 'javascript:alert(1)' },
        'nope',
        null,
        { title: 'Kept', url: 'https://example.test/kept' },
      ],
      audio_path: '../voice-notes/x.m4a',
    });
    expect(g).toEqual({
      illustration: null,
      daypart: null,
      timer: null,
      breath: null,
      benefits_en: '',
      benefits_es: '',
      research: [{ title: 'Kept', url: 'https://example.test/kept' }],
      audio_path: null,
      video_path: null,
    });
  });
  it('a countdown has no pattern, and research is at most eight', () => {
    const g = toGuide({
      timer: 'countdown',
      breath_pattern: [4, 4, 4, 4],
      research: Array.from({ length: 12 }, (_, i) => ({ title: `S${i}`, url: `https://e.test/${i}` })),
    });
    expect(g.timer).toBe('countdown');
    expect(g.breath).toBeNull();
    expect(g.research).toHaveLength(8);
  });
  it('an unknown timer is none, and an empty row is an empty guide', () => {
    expect(toGuide({ timer: 'stopwatch' }).timer).toBeNull();
    expect(toGuide({ daypart: 'day' }).daypart).toBe('day');
    expect(toGuide({})).toEqual({
      illustration: null,
      daypart: null,
      timer: null,
      breath: null,
      benefits_en: '',
      benefits_es: '',
      research: [],
      audio_path: null,
      video_path: null,
    });
  });
});

describe('isGuided', () => {
  it('is true for a recording, a pacer, or a countdown with minutes', () => {
    const none = toGuide({});
    expect(isGuided(undefined, 5)).toBe(false);
    expect(isGuided(none, 5)).toBe(false);
    expect(isGuided({ ...none, audio_path: AUDIO }, null)).toBe(true);
    expect(isGuided({ ...none, timer: 'breath', breath: [4, 4, 4, 4] }, null)).toBe(true);
    expect(isGuided({ ...none, timer: 'countdown' }, 5)).toBe(true);
    expect(isGuided({ ...none, timer: 'countdown' }, null)).toBe(false);
  });
});

describe('breathAt', () => {
  it('walks box breathing', () => {
    const p: BreathPattern = [4, 4, 4, 4];
    expect(breathAt(p, 0)).toEqual({ phase: 'in', left: 4, progress: 0, breaths: 0 });
    expect(breathAt(p, 1000)).toMatchObject({ phase: 'in', left: 3, progress: 0.25 });
    expect(breathAt(p, 4000)).toMatchObject({ phase: 'holdIn', left: 4 });
    expect(breathAt(p, 8500)).toMatchObject({ phase: 'out', left: 4 });
    expect(breathAt(p, 15999)).toMatchObject({ phase: 'holdOut', left: 1 });
    expect(breathAt(p, 16000)).toEqual({ phase: 'in', left: 4, progress: 0, breaths: 1 });
  });
  it('skips holds of nothing (4-7-8)', () => {
    const p: BreathPattern = [4, 7, 8, 0];
    expect(breathAt(p, 11000).phase).toBe('out');
    expect(breathAt(p, 18999).phase).toBe('out');
    expect(breathAt(p, 19000)).toMatchObject({ phase: 'in', breaths: 1 });
    expect(breathAt([5, 0, 5, 0], 5000).phase).toBe('out');
  });
  it('before the start is the start', () => {
    expect(breathAt([4, 4, 4, 4], -500)).toEqual({ phase: 'in', left: 4, progress: 0, breaths: 0 });
  });
  it('property: never a phase of 0 seconds, left within the phase, progress in [0, 1), breaths counted', () => {
    fc.assert(
      fc.property(pattern, fc.integer({ min: 0, max: 3_600_000 }), (p, ms) => {
        const m = breathAt(p, ms);
        const seconds = p[['in', 'holdIn', 'out', 'holdOut'].indexOf(m.phase) as 0 | 1 | 2 | 3];
        expect(seconds).toBeGreaterThan(0);
        expect(m.left).toBeGreaterThanOrEqual(1);
        expect(m.left).toBeLessThanOrEqual(seconds);
        expect(m.progress).toBeGreaterThanOrEqual(0);
        expect(m.progress).toBeLessThan(1);
        expect(m.breaths).toBe(Math.floor(ms / (breathLength(p) * 1000)));
      }),
    );
  });
  it('property: the phases come in order, in → (hold) → out → (hold) → in', () => {
    const order = ['in', 'holdIn', 'out', 'holdOut'];
    fc.assert(
      fc.property(pattern, fc.integer({ min: 0, max: 600_000 }), (p, ms) => {
        const a = order.indexOf(breathAt(p, ms).phase);
        const b = order.indexOf(breathAt(p, ms + 1000).phase);
        // A second later: the same phase, or one of the phases that follow it (skipping 0-second ones).
        const next = [a];
        for (let i = 1; i <= 4; i++) {
          const j = (a + i) % 4;
          next.push(j);
          if (p[j as 0 | 1 | 2 | 3] > 0) break;
        }
        expect(next).toContain(b);
      }),
    );
  });
});

describe('breathsIn, countdownAt, clock', () => {
  it('counts whole breaths, at least one', () => {
    expect(breathsIn([4, 4, 4, 4], 5)).toBe(18);
    expect(breathsIn([20, 20, 20, 20], 1)).toBe(1);
  });
  it('counts down and ends', () => {
    expect(countdownAt(300, 0)).toEqual({ left: 300, done: false });
    expect(countdownAt(300, 299_001)).toEqual({ left: 1, done: false });
    expect(countdownAt(300, 300_000)).toEqual({ left: 0, done: true });
    expect(countdownAt(300, 999_999)).toEqual({ left: 0, done: true });
    expect(countdownAt(300, -10)).toEqual({ left: 300, done: false });
  });
  it('property: a countdown never goes up as time passes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 14_400 }), fc.nat(20_000_000), fc.nat(5_000), (total, a, d) => {
        expect(countdownAt(total, a + d).left).toBeLessThanOrEqual(countdownAt(total, a).left);
      }),
    );
  });
  it('writes minutes and seconds', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(125)).toBe('2:05');
    expect(clock(3600)).toBe('60:00');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('plannedTimeShown', () => {
  it('says the planned time once: left out when day or night already says it, kept when it differs', () => {
    const table = {
      none: { morning: true, afternoon: true, evening: true, anytime: true },
      day: { morning: false, afternoon: false, evening: true, anytime: false },
      night: { morning: true, afternoon: true, evening: false, anytime: false },
    } as const;
    for (const [daypart, slots] of Object.entries(table)) {
      for (const [slot, shown] of Object.entries(slots)) {
        expect(
          plannedTimeShown(
            daypart === 'none' ? null : (daypart as 'day' | 'night'),
            slot as keyof typeof slots,
          ),
          `${daypart} · ${slot}`,
        ).toBe(shown);
      }
    }
  });
});
