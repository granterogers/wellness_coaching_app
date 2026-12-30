import { describe, expect, it } from 'vitest';
import { whenSaid } from './narration.ts';

// The AI voice's word timings, each word starting when it is said, so the subtitles light it then.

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
