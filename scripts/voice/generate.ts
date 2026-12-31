/**
 * Speaks one script from scripts/voice/scripts.json with Gemini text-to-speech and writes the WAV,
 * its transcript and a label beside it. Run by the "voice" workflow (GitHub Actions), which holds the
 * key; locally it needs GEMINI_VOICE_KEY in the environment.
 *
 *   node scripts/voice/generate.ts --script client-guide --voice Sulafat --model gemini-3.8-flash-tts --out voice-out
 *
 * `--lines 16-week,16-progress` speaks only those lines (new or changed ones), still in one request.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DEFAULT_VOICE,
  expectedSeconds,
  LABEL,
  MODELS,
  onlyLines,
  parseScripts,
  PRIMARY_MODEL,
  redact,
  seconds,
  synthesize,
  transcript,
  type Layout,
  type Model,
} from './gemini.ts';

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i > -1 ? process.argv[i + 1] : undefined;
  if (value !== undefined && value !== '') return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`--${name} is needed.`);
}

async function main(): Promise<void> {
  const here = import.meta.dirname;
  const scripts = parseScripts(JSON.parse(readFileSync(join(here, 'scripts.json'), 'utf8')));
  const id = arg('script');
  const whole = scripts[id];
  if (!whole) throw new Error(`No script "${id}". Scripts: ${Object.keys(scripts).join(', ')}.`);
  const only = arg('lines', ' ').trim();
  const script = only === '' ? whole : onlyLines(whole, only.split(/[\s,]+/).filter(Boolean));
  const model = arg('model', PRIMARY_MODEL);
  if (!(MODELS as readonly string[]).includes(model))
    throw new Error(`Model is one of ${MODELS.join(', ')}.`);
  const voice = arg('voice', DEFAULT_VOICE);
  const layoutArg = arg('layout', 'single');
  if (!['auto', 'turns', 'single'].includes(layoutArg)) throw new Error('Layout is auto, turns or single.');
  const layout = layoutArg === 'auto' ? undefined : (layoutArg as Layout);
  const out = resolve(arg('out', 'voice-out'));
  const key = process.env.GEMINI_VOICE_KEY ?? '';

  const result = await synthesize(
    script,
    { key, model: model as Model, voice, ...(layout ? { layout } : {}) },
    {
      fetch,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      log: (line) => {
        console.log(redact(line, key));
      },
    },
  );

  mkdirSync(out, { recursive: true });
  const name = `${id}-${voice}-${result.model}`;
  writeFileSync(join(out, `${name}.wav`), result.wav);
  writeFileSync(join(out, `${name}.txt`), `${transcript(script)}\n`);
  const length = seconds(result.wav);
  const expected = expectedSeconds(script);
  const label = [
    LABEL,
    '',
    `Script: ${script.title} (${id})${only === '' ? '' : `, only the lines ${script.lines.map((l) => l.id).join(', ')}`}`,
    `Made with Google Gemini text-to-speech: model ${result.model}, voice ${voice}, ${result.layout} layout.`,
    `Length: ${length.toFixed(1)} s (about ${expected.toFixed(0)} s expected).`,
    `Made on ${new Date().toISOString().slice(0, 10)}.`,
    '',
    'Wherever this audio is used, credit it as "Voice: AI".',
    '',
  ].join('\n');
  writeFileSync(join(out, 'VOICE-AI.txt'), label);
  console.log(`${join(out, `${name}.wav`)}: ${length.toFixed(1)} s, ${String(result.requests)} request(s).`);
  if (length > expected * 1.5 + 4) {
    // Shown on the run's page; the model has been reported carrying on past the text.
    console.log(
      `::warning::The audio runs ${length.toFixed(0)} s for about ${expected.toFixed(0)} s of words: listen for speech that isn't in the script, especially at the end.`,
    );
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    appendFileSync(
      summary,
      `### ${script.title}\n\n${LABEL} · ${result.model} · ${voice} · ${length.toFixed(1)} s · ${String(result.requests)} request(s)\n\nDownload it from **Artifacts** below.\n`,
    );
  }
}

main().catch((error: unknown) => {
  const key = process.env.GEMINI_VOICE_KEY ?? '';
  console.error(redact(error instanceof Error ? error.message : String(error), key));
  process.exit(1);
});
