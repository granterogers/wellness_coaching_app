import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseScripts } from '../voice/gemini.ts';
import { moment, type Word } from './narration.ts';

// The client film's glows and taps wait for phrases of each scene's line (`d.when`), so a line
// edited in scripts.json must still hold every phrase its scene waits for, or the render stops
// halfway. Read from the source, so no browser is needed.

const HERE = import.meta.dirname;
const script = parseScripts(JSON.parse(readFileSync(join(HERE, '../voice/scripts.json'), 'utf8')))[
  'client-guide'
];
const source = readFileSync(join(HERE, 'films.ts'), 'utf8');
const client = source.slice(source.indexOf('const client: Film'), source.indexOf('export const films'));

/** Each scene's id and the phrases it waits for, in order. */
const scenes = client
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

describe('the client film', () => {
  it('has a scene for every line of the client guide, in order, each reading its own line', () => {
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
});
