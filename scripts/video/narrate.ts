/**
 * Splits a whole-script narration (a "voice" workflow artifact's WAV) into a clip per line for a
 * film, and times every word for its subtitles:
 *
 *   PYTHON=artifacts/video/venv/bin/python pnpm video:narrate client-guide path/to/narration.wav
 *   PYTHON=… pnpm video:narrate client-guide path/to/new-lines.wav 16-week,16-progress
 *
 * With line ids (a run of the voice workflow that spoke only those), only their clips are written
 * and their timings merged into the folder's timings.json; every other clip stays as it was.
 *
 * Writes artifacts/video/voice/<film>-en-ai/<line id>.wav and timings.json, which `pnpm video` then
 * uses for every scene with no recording of the coach's own (in voice/<film>-en/, never touched
 * here). Speech the script doesn't have is left out between lines, and named either way.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { onlyLines, parseScripts } from '../voice/gemini.ts';
import { align, type Heard } from './narration.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const PYTHON = process.env.PYTHON ?? 'python3';
/** Which film each script narrates. */
const FILMS: Record<string, string> = { 'client-guide': 'client', 'coach-guide': 'coach' };

function main(): void {
  const [id, wav, only] = process.argv.slice(2);
  if (!id || !wav) throw new Error('Usage: pnpm video:narrate <script id> <narration.wav> [line ids]');
  const film = FILMS[id];
  const whole = parseScripts(JSON.parse(readFileSync(join(ROOT, 'scripts/voice/scripts.json'), 'utf8')))[id];
  if (!film || !whole) throw new Error(`No film narrated by "${id}".`);
  const script = only ? onlyLines(whole, only.split(/[\s,]+/).filter(Boolean)) : whole;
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
  const timings = join(out, 'timings.json');
  const kept: Record<string, unknown> =
    only && existsSync(timings) ? (JSON.parse(readFileSync(timings, 'utf8')) as Record<string, unknown>) : {};
  const merged = { ...kept, ...Object.fromEntries(lines.map((l) => [l.id, l.words])) };
  // In the script's order, and only lines it still has.
  const ordered = Object.fromEntries(
    whole.lines.flatMap((l) => (l.id in merged ? [[l.id, merged[l.id]]] : [])),
  );
  writeFileSync(timings, `${JSON.stringify(ordered, null, 1)}\n`);
  console.log(`${String(lines.length)} clips and their word timings in ${out}`);
}

main();
