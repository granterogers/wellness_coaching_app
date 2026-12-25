/**
 * Splits a whole-script narration (a "voice" workflow artifact's WAV) into a clip per line for a
 * film, and times every word for its subtitles:
 *
 *   PYTHON=artifacts/video/venv/bin/python pnpm video:narrate client-guide path/to/narration.wav
 *
 * Writes artifacts/video/voice/<film>-en-ai/<line id>.wav and timings.json, which `pnpm video` then
 * uses for every scene with no recording of the coach's own (in voice/<film>-en/, never touched
 * here). Speech the script doesn't have is left out between lines, and named either way.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseScripts } from '../voice/gemini.ts';
import { align, type Heard } from './narration.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const PYTHON = process.env.PYTHON ?? 'python3';
/** Which film each script narrates. */
const FILMS: Record<string, string> = { 'client-guide': 'client', 'coach-guide': 'coach' };

function main(): void {
  const [id, wav] = process.argv.slice(2);
  if (!id || !wav) throw new Error('Usage: pnpm video:narrate <script id> <narration.wav>');
  const film = FILMS[id];
  const script = parseScripts(JSON.parse(readFileSync(join(ROOT, 'scripts/voice/scripts.json'), 'utf8')))[id];
  if (!film || !script) throw new Error(`No film narrated by "${id}".`);
  console.log('Listening for the words (a minute or two)…');
  const heard = JSON.parse(
    execFileSync(PYTHON, ['-I', join(ROOT, 'scripts/video/transcribe.py'), resolve(wav)], {
      maxBuffer: 64 * 1024 * 1024,
    }).toString(),
  ) as Heard[];
  const { lines, extras, matched } = align(script.lines, heard);
  console.log(`${String(Math.round(matched * 100))}% of the script's words heard.`);
  for (const e of extras) {
    const at = `${e.from.toFixed(1)}–${e.to.toFixed(1)} s, not in the script: “${e.text}”`;
    console.log(e.line ? `Kept inside "${e.line}" (listen to it): ${at}` : `Left out ${at}`);
  }
  const out = join(ROOT, 'artifacts', 'video', 'voice', `${film}-en-ai`);
  mkdirSync(out, { recursive: true });
  for (const l of lines) {
    const length = l.to - l.from;
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-ss',
      l.from.toFixed(3),
      '-t',
      length.toFixed(3),
      '-i',
      resolve(wav),
      '-af',
      `afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, length - 0.06).toFixed(3)}:d=0.06`,
      '-ac',
      '1',
      '-ar',
      '44100',
      join(out, `${l.id}.wav`),
    ]);
  }
  writeFileSync(
    join(out, 'timings.json'),
    `${JSON.stringify(Object.fromEntries(lines.map((l) => [l.id, l.words])), null, 1)}\n`,
  );
  console.log(`${String(lines.length)} clips and their word timings in ${out}`);
}

main();
