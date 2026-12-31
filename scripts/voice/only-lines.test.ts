import { describe, expect, it } from 'vitest';
import { onlyLines, transcript, type Script } from './gemini.ts';

// Speaking only the lines that are new or changed (the voice workflow's `lines` input), so a film
// brought up to date costs one request, not a whole script's worth of clips spoken again.

const script: Script = {
  title: 'Guide',
  style: 'Warm and clear.',
  lines: [
    { id: '01-hello', text: 'Hello.', note: 'Bright.' },
    { id: '02-today', text: 'This is Today.', note: 'Plain.', pause: 'long' },
    { id: '03-week', text: 'This is Week.', note: 'Plain.' },
  ],
};

describe('onlyLines', () => {
  it('keeps the lines named, in the script’s order, with the same style', () => {
    const some = onlyLines(script, ['03-week', '01-hello']);
    expect(some.lines.map((l) => l.id)).toEqual(['01-hello', '03-week']);
    expect(some.style).toBe(script.style);
    expect(some.title).toBe(script.title);
    expect(transcript(some)).toBe('Hello. <short pause> This is Week.');
  });

  it('keeps a line’s own pause, and none after the last', () => {
    expect(transcript(onlyLines(script, ['02-today', '03-week']))).toBe(
      'This is Today. <long pause> This is Week.',
    );
    expect(transcript(onlyLines(script, ['02-today']))).toBe('This is Today.');
  });

  it('refuses a line the script hasn’t got, or none at all', () => {
    expect(() => onlyLines(script, ['01-hello', '09-gone'])).toThrow(/"09-gone"/);
    expect(() => onlyLines(script, [])).toThrow(/at least one/);
  });

  it('leaves the script as it was', () => {
    onlyLines(script, ['01-hello']);
    expect(script.lines).toHaveLength(3);
  });
});
