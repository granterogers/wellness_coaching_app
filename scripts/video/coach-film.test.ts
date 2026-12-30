import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseScripts } from '../voice/gemini.ts';
import { moment, type Word } from './narration.ts';

// The coach film's glows and clicks wait for phrases of each scene's line (`d.when`), so a line
// edited in scripts.json must still hold every phrase its scene waits for, or the render stops
// halfway. Read from the source, as films.test.ts does for the client film, so no browser is needed.

const HERE = import.meta.dirname;
const script = parseScripts(JSON.parse(readFileSync(join(HERE, '../voice/scripts.json'), 'utf8')))[
  'coach-guide'
];
const source = readFileSync(join(HERE, 'coach-film.ts'), 'utf8');
const film = source.slice(source.indexOf('export const coachFilm: Film'));

/** Each scene's id and the phrases it waits for, in order. */
const scenes = film
  .split(/\n {4}\{\n {6}id: /)
  .slice(1)
  .map((block) => ({
    id: /^'([^']+)'/.exec(block)?.[1] ?? '',
    says: /say: say\('([^']+)'\)/.exec(block)?.[1],
    phrases: [...block.matchAll(/d\.when\('([^']+)'/g)].map((m) => m[1] as string),
  }));

const words = (text: string): Word[] =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => ({ text: w, start: i, end: i + 0.5 }));

describe('the coach film', () => {
  it('has a scene for every line of the coach guide, in order, each reading its own line', () => {
    expect(scenes.length).toBeGreaterThan(20);
    expect(scenes.map((s) => s.id)).toEqual(script?.lines.map((l) => l.id));
    for (const s of scenes) expect(s.says).toBe(s.id);
  });

  it('waits only for phrases its lines hold', () => {
    for (const s of scenes) {
      const line = script?.lines.find((l) => l.id === s.id);
      expect(line, s.id).toBeDefined();
      for (const phrase of s.phrases) {
        expect(() => moment(words(line?.text ?? ''), phrase), `${s.id}: "${phrase}"`).not.toThrow();
      }
    }
  });

  it('waits for each scene’s phrases in the order they are said', () => {
    for (const s of scenes) {
      const line = words(script?.lines.find((l) => l.id === s.id)?.text ?? '');
      const at = s.phrases.map((p) => moment(line, p));
      expect(at, s.id).toEqual([...at].sort((a, b) => a - b));
    }
  });

  it('names no real person, email address or booking link in its words', () => {
    for (const l of script?.lines ?? []) expect(l.text, l.id).not.toMatch(/@|https?:|calendly\.com/i);
  });
});
