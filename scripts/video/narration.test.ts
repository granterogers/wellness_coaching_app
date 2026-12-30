import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { align, cues, lcs, moment, norm, whenSaid, type Heard } from './narration.ts';

const lines = [
  { id: 'one', text: 'Hi! So, you’re here.' },
  { id: 'two', text: 'Getting in is easy: a six-digit code.' },
  { id: 'three', text: 'Go on, light it up.' },
];

/** What a recogniser might hear: the words with times, a sentence the script doesn't have, a misheard word. */
const heard: Heard[] = [
  ['Hi,', 0.1, 0.3],
  ['so', 0.4, 0.5],
  ["you're", 0.5, 0.7],
  ['here.', 0.7, 1.0],
  ['Getting', 1.6, 1.9],
  ['in', 1.9, 2.0],
  ['is', 2.0, 2.1],
  ['easy,', 2.1, 2.5],
  ['a', 2.6, 2.7],
  ['six', 2.7, 2.9],
  ['-digit', 2.9, 3.2],
  ['code.', 3.2, 3.6],
  ['Now', 4.0, 4.2],
  ["you're", 4.2, 4.4],
  ['all', 4.4, 4.5],
  ['set.', 4.5, 4.8],
  ['Kuon,', 5.5, 5.8],
  ['light', 5.9, 6.1],
  ['it', 6.1, 6.2],
  ['up.', 6.2, 6.5],
].map(([w, start, end]) => ({ w: w as string, start: start as number, end: end as number }));

describe('norm', () => {
  it('keeps letters, digits and apostrophes, and splits hyphens', () => {
    expect(norm('You’re')).toEqual(["you're"]);
    expect(norm('six-digit')).toEqual(['six', 'digit']);
    expect(norm('-digit')).toEqual(['digit']);
    expect(norm('Today.')).toEqual(['today']);
    expect(norm('—')).toEqual([]);
  });
});

describe('lcs', () => {
  it('pairs the words both lists share, in order', () => {
    expect(lcs(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'y'])).toEqual([
      [0, 0],
      [2, 2],
      [3, 3],
    ]);
    expect(lcs([], ['a'])).toEqual([]);
  });
});

describe('align', () => {
  const result = align(lines, heard);

  it('gives each line a clip that stops before speech the script doesn’t have', () => {
    expect(result.lines.map((l) => l.id)).toEqual(['one', 'two', 'three']);
    const two = result.lines[1];
    const three = result.lines[2];
    expect(two?.from).toBeCloseTo(1.48, 3);
    expect(two?.to).toBeCloseTo(3.85, 3);
    // "Now you're all set." (4.0–4.8) is in no clip.
    expect(three?.from).toBeGreaterThan(4.8);
    expect(result.extras).toEqual([{ from: 4, to: 4.8, text: "Now you're all set." }]);
  });

  it('times the script’s own words, relative to the clip', () => {
    const one = result.lines[0];
    expect(one?.words.map((w) => w.text)).toEqual(['Hi!', 'So,', 'you’re', 'here.']);
    expect(one?.words[0]?.start).toBeCloseTo(0.1 - (one?.from ?? 0), 3);
    const six = result.lines[1]?.words.find((w) => w.text === 'six-digit');
    expect(six?.start).toBeCloseTo(2.7 - 1.48, 3);
    expect(six?.end).toBeCloseTo(3.2 - 1.48, 3);
  });

  it('spreads a misheard word between its neighbours', () => {
    const three = result.lines[2];
    const go = three?.words[0];
    const on = three?.words[1];
    expect(go?.text).toBe('Go');
    expect(on?.text).toBe('on,');
    // Between "set." (4.8) and "light" (5.9), in order.
    expect((go?.start ?? 0) + (three?.from ?? 0)).toBeGreaterThan(4.8);
    expect((on?.end ?? 0) + (three?.from ?? 0)).toBeLessThanOrEqual(5.9 + 1e-9);
    expect(go?.start ?? 0).toBeLessThan(on?.start ?? 0);
    expect(result.matched).toBeGreaterThan(0.8);
  });

  it('takes the copy of a repeated word that belongs with its own line', () => {
    const script = [
      { id: 'a', text: 'Book one whenever it suits you.' },
      { id: 'b', text: 'And Me is all yours.' },
    ];
    const said: Heard[] = [
      ['Book', 0, 0.2],
      ['one', 0.2, 0.4],
      ['whenever', 0.4, 0.8],
      ['it', 0.8, 0.9],
      ['suits', 0.9, 1.1],
      ['you.', 1.1, 1.3],
      ['And', 2.0, 2.2],
      ['honestly,', 2.2, 2.6],
      ['anything', 2.6, 3.0],
      ['is', 3.0, 3.1],
      ['possible.', 3.1, 3.6],
      ['And', 4.2, 4.4],
      ['me', 4.4, 4.6],
      ['is', 4.6, 4.7],
      ['all', 4.7, 4.8],
      ['yours.', 4.8, 5.1],
    ].map(([w, start, end]) => ({ w: w as string, start: start as number, end: end as number }));
    const r = align(script, said);
    expect(r.lines[1]?.from).toBeGreaterThan(3.6);
    expect(r.extras.map((e) => e.text)).toEqual(['And honestly, anything is possible.']);
  });

  it('refuses a recording that doesn’t match the script', () => {
    expect(() => align(lines, [{ w: 'Something', start: 0, end: 1 }])).toThrow(/right recording/);
  });

  /** The words of some text, said one after another from `at`, 0.3 s each. */
  const say = (text: string, at: number): Heard[] =>
    text.split(' ').map((w, i) => ({ w, start: at + i * 0.3, end: at + i * 0.3 + 0.25 }));
  const story = [
    { id: 'a', text: 'Every tick earns points, and a run of good days becomes a streak.' },
    { id: 'b', text: 'Need a break?' },
    { id: 'c', text: 'Week shows how your last seven days went, ring by ring, at a glance.' },
  ];

  it('refuses a recording that leaves a line out, naming it', () => {
    const skipped = [...say(story[0]?.text ?? '', 0), ...say(story[2]?.text ?? '', 5)];
    expect(() => align(story, skipped)).toThrow(/Line "b"/);
  });

  it('names speech added inside a line, which its clip keeps', () => {
    const words = (story[0]?.text ?? '').split(' ');
    const added = [
      ...say(words.slice(0, 4).join(' '), 0),
      ...say('Now you are all set.', 1.4),
      ...say(words.slice(4).join(' '), 3),
      ...say(story[1]?.text ?? '', 6),
      ...say(story[2]?.text ?? '', 8),
    ];
    const r = align(story, added);
    expect(r.extras).toEqual([{ from: 1.4, to: 2.85, text: 'Now you are all set.', line: 'a' }]);
  });

  it('lines up every script in scripts.json against itself', () => {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '../voice/scripts.json'), 'utf8')) as {
      scripts: Record<string, { lines: { id: string; text: string }[] }>;
    };
    for (const s of Object.values(file.scripts)) {
      let t = 0;
      const self = s.lines.flatMap((l) =>
        l.text.split(/\s+/).map((w) => {
          t += 0.4;
          return { w, start: t, end: t + 0.3 };
        }),
      );
      const r = align(s.lines, self);
      expect(r.matched).toBe(1);
      expect(r.extras).toEqual([]);
      r.lines.forEach((l, i) => {
        expect(l.to).toBeGreaterThan(l.from);
        if (i > 0) expect(l.from).toBeGreaterThanOrEqual(r.lines[i - 1]?.to ?? 0);
      });
    }
  });
});

describe('cues', () => {
  const words = 'Not sure how a practice goes? Tap the three little dots, and there it is.'
    .split(' ')
    .map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 }));

  it('shows a few words at a time, breaking at punctuation', () => {
    const c = cues(words, 30);
    expect(c.map((x) => x.words.map((w) => w.text).join(' '))).toEqual([
      'Not sure how a practice goes?',
      'Tap the three little dots,',
      'and there it is.',
    ]);
    expect(c.every((x) => x.words.map((w) => w.text).join(' ').length <= 30)).toBe(true);
  });

  it('keeps to the limit after breaking at punctuation', () => {
    const long = ['x', 'y,', 'twentycharacterword!', 'tenletters'].map((text, i) => ({
      text,
      start: i,
      end: i + 0.5,
    }));
    const c = cues(long, 30);
    expect(c.every((x) => x.words.map((w) => w.text).join(' ').length <= 30)).toBe(true);
    expect(c.flatMap((x) => x.words.map((w) => w.text))).toEqual(long.map((w) => w.text));
  });

  it('holds each cue until the next begins, and the last a little after its word', () => {
    const c = cues(words, 30);
    expect(c[0]?.start).toBe(0);
    expect(c[0]?.end).toBeCloseTo((c[1]?.start ?? 0) - 0.02, 3);
    expect(c.at(-1)?.end).toBeCloseTo((words.at(-1)?.end ?? 0) + 0.4, 3);
  });
});

describe('moment', () => {
  const words = ['That', 'ring', 'is', 'your', 'day,', 'and', 'every', 'dot.'].map((text, i) => ({
    text,
    start: i,
    end: i + 0.5,
  }));

  it('finds when a phrase is said', () => {
    expect(moment(words, 'ring')).toBe(1);
    expect(moment(words, 'your day')).toBe(3);
    expect(moment(words, 'every dot')).toBe(6);
    expect(() => moment(words, 'week')).toThrow(/isn't in the line/);
  });
});

describe('whenSaid', () => {
  it('starts a word that carries the pause before it when it is said', () => {
    const words = [
      { text: 'members.', start: 4.02, end: 4.5 },
      { text: 'Past', start: 4.5, end: 5.56 },
      { text: 'clients', start: 5.56, end: 5.9 },
      { text: 'active,', start: 5.9, end: 6.3 },
      { text: 'and', start: 6.3, end: 6.96 },
    ];
    expect(whenSaid(words)).toEqual([
      words[0],
      { text: 'Past', start: 5.13, end: 5.56 },
      words[2],
      words[3],
      { text: 'and', start: 6.6, end: 6.96 },
    ]);
    expect(whenSaid([{ text: 'Then', start: 0, end: 1.08 }])).toEqual([
      { text: 'Then', start: 0.65, end: 1.08 },
    ]);
  });

  it('keeps words in mid-phrase said slowly, and every word that takes its usual time', () => {
    const words = [
      { text: 'an', start: 0.8, end: 1 },
      { text: 'MP3', start: 1, end: 1.6 },
      { text: 'or', start: 1.6, end: 1.8 },
      { text: 'M4A,', start: 1.8, end: 2.5 },
      { text: 'or', start: 2.5, end: 2.7 },
      { text: 'authenticator', start: 2.7, end: 3.44 },
    ];
    expect(whenSaid(words)).toEqual(words);
  });
});
