/**
 * Renders a guide film: the real app (built with `pnpm build:e2e`, its back end answered with demo
 * data) recorded on the stage, with a narration per scene and original music under it.
 *
 *   pnpm video client          # artifacts/video/client-en.mp4 (+ .vtt captions)
 *   pnpm video coach
 *   pnpm video coach --only 07-,08-   # just those scenes (ids starting so), to check them quickly
 *
 * Narration: a recording of your own for a scene wins (artifacts/video/voice/<film>-<lang>/<scene>.wav,
 * any format ffmpeg reads with that name and a .wav, .m4a or .mp3 ending); otherwise a free offline
 * voice (Piper) reads the script. scripts/video/README.md says how to set either up.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { films, type Film, type Scene } from './films';
import { Director } from './director';
import { CUE_LENGTH, STAGE_SIZE, stageHtml } from './stage';
import { cues, whenSaid, type Word } from './narration.ts';
import { concatList, drift, MAX_DRIFT, shots, type Frame } from './timeline.ts';

/** The Python with numpy and piper-tts: the venv's the README sets up, or the system's. */
const PYTHON = process.env.PYTHON ?? 'python3';
const ROOT = resolve(import.meta.dirname, '..', '..');
const OUT = join(ROOT, 'artifacts', 'video');
/** The preview server's port: set VIDEO_PORT to film two at once. */
const PORT = Number(process.env.VIDEO_PORT ?? 4177);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535)
  throw new Error('VIDEO_PORT must be a port number.');
const ORIGIN = `http://localhost:${String(PORT)}`;
/** Breath before and after each line, in seconds. */
const LEAD = 0.5;
const TAIL = 0.9;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] ?? fallback) : fallback;
}

function duration(file: string): number {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file,
  ]);
  return Number(out.toString().trim());
}

/** The words of a script line, as the timings hold them. */
function sameWords(words: Word[], say: string): boolean {
  return words.map((w) => w.text).join(' ') === say.split(/\s+/).filter(Boolean).join(' ');
}

/**
 * The scene's narration as a WAV, and the AI clip's word times if that's what it is: the coach's own
 * recording if there is one; else the AI voice's clip from `pnpm video:narrate`, while its words
 * are still the scene's; else Piper's.
 */
function narration(
  film: Film,
  lang: string,
  scene: Scene,
  dir: string,
  ai: Record<string, Word[]>,
): { file: string; words?: Word[] } | null {
  if (!scene.say) return null;
  const wav = join(dir, `${scene.id}.wav`);
  const own = join(OUT, 'voice', `${film.name}-${lang}`);
  for (const ext of ['wav', 'm4a', 'mp3']) {
    const file = join(own, `${scene.id}.${ext}`);
    if (existsSync(file)) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-ac', '1', '-ar', '44100', wav]);
      return { file: wav };
    }
  }
  const clip = join(OUT, 'voice', `${film.name}-${lang}-ai`, `${scene.id}.wav`);
  const words = ai[scene.id];
  if (existsSync(clip) && words) {
    if (sameWords(words, scene.say)) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', clip, '-ac', '1', '-ar', '44100', wav]);
      return { file: wav, words: whenSaid(words) };
    }
    console.warn(
      `"${scene.id}" has changed since the AI voice read it: using Piper (run the voice workflow and video:narrate again).`,
    );
  }
  const model = process.env.PIPER_MODEL ?? join(OUT, 'voices', 'en_GB-cori-high.onnx');
  if (!existsSync(model)) {
    throw new Error(
      `No recording for "${scene.id}" and no Piper voice at ${model} (see scripts/video/README.md).`,
    );
  }
  const raw = join(dir, `${scene.id}.raw.wav`);
  execFileSync(
    PYTHON,
    ['-I', '-m', 'piper', '-m', model, '--length-scale', '1.1', '--sentence-silence', '0.5', '-f', raw],
    {
      input: scene.say,
    },
  );
  // A little warmth and air: a gentle low shelf, a soft high cut, a touch of room.
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    raw,
    '-af',
    'bass=g=2:f=180,lowpass=f=11000,aecho=0.8:0.5:40:0.12',
    '-ac',
    '1',
    '-ar',
    '44100',
    wav,
  ]);
  return { file: wav };
}

/**
 * What the stand-in camera films for a video note: a soft, slowly drifting blur in the app's own
 * tints (src/styles/tokens.css), like a phone's camera before it focuses, looped by Chromium.
 */
function cameraClip(dir: string): string {
  const tokens = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
  const tint = (n: number) => {
    const hex = new RegExp(`--tint-${String(n)}: #([0-9a-f]{6})`).exec(tokens)?.[1];
    if (!hex) throw new Error(`tokens.css has no --tint-${String(n)}.`);
    return `0x${hex}`;
  };
  const file = join(dir, 'camera.y4m');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `gradients=s=360x480:c0=${tint(3)}:c1=${tint(6)}:c2=${tint(5)}:c3=${tint(4)}:n=4:speed=0.015:d=6:r=15,gblur=sigma=20,vignette=PI/5`,
    '-pix_fmt',
    'yuv420p',
    file,
  ]);
  return file;
}

/**
 * What the fake microphone hears: two soft tones in phrases with short pauses, like a voice guiding a
 * practice, so Record here's level meter moves and its take isn't silent (Chromium's own fake
 * microphone only beeps). Nothing is heard in the film: the narration is the soundtrack.
 */
function microphoneClip(dir: string): string {
  const file = join(dir, 'microphone.wav');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=196:d=8', '-f', 'lavfi', '-i', 'sine=f=294:d=8'],
    '-filter_complex',
    "[0][1]amix=inputs=2,tremolo=f=4:d=0.3,volume='if(lt(mod(t\\,1.9)\\,1.5)\\,1.6\\,0.01)':eval=frame",
    ...['-ac', '1', '-ar', '48000', file],
  ]);
  return file;
}

async function serve(): Promise<ChildProcess> {
  const child = spawn('pnpm', ['exec', 'vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) {
      throw new Error(
        `The preview server stopped: is port ${String(PORT)} in use? Stop what runs there and retry.`,
      );
    }
    try {
      const res = await fetch(ORIGIN);
      if (res.ok) return child;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error('The preview server did not start (run pnpm build:e2e first).');
}

/** A line's words spread evenly over its narration, for a voice with no word timings (Piper). */
function evenWords(text: string, seconds: number): Word[] {
  const ws = text.split(/\s+/).filter(Boolean);
  const total = ws.reduce((n, w) => n + w.length + 1, 0);
  let t = 0;
  return ws.map((w) => {
    const d = (seconds * (w.length + 1)) / total;
    const word = { text: w, start: t, end: t + d * 0.9 };
    t += d;
    return word;
  });
}

async function record(
  page: Page,
  dir: string,
  size: { width: number; height: number },
  run: (mark: (id: string, t: number) => void) => Promise<void>,
) {
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  const marks: { id: string; t: number }[] = [];
  let n = 0;
  let last = 0;
  let stopped = false;
  cdp.on('Page.screencastFrame', (e) => {
    // A frame can still arrive once filming has stopped and its folder is gone: it isn't wanted.
    if (stopped) return;
    const file = join(dir, `${String(n++).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(e.data, 'base64'));
    last = e.metadata.timestamp ?? Date.now() / 1000;
    frames.push({ t: last, file });
    // A frame can arrive as the browser closes after a failed scene: its ack has nobody to reach.
    cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: size.width,
    maxHeight: size.height,
    everyNthFrame: 1,
  });
  const start = Date.now() / 1000;
  await run((id, t) => marks.push({ id, t }));
  const end = Date.now() / 1000;
  stopped = true;
  await cdp.send('Page.stopScreencast');
  return { frames, marks, start, end };
}

/**
 * Frames arrive only when something changes: each is held until the next one's stamp, as a 30 fps
 * film exactly as long as the recording (scripts/video/timeline.ts).
 */
function encodeVideo(frames: Frame[], start: number, end: number, file: string, dir: string) {
  const list = shots(frames, start, end);
  const txt = join(dir, 'frames.txt');
  writeFileSync(txt, concatList(list));
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    txt,
    '-vf',
    'fps=30,format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '18',
    '-movflags',
    '+faststart',
    file,
  ]);
  return list;
}

/**
 * Stops the render when any frame of the picture is more than MAX_DRIFT from its place on the
 * narration's clock, or the encoded picture is not as long as the recording; logs the worst.
 */
function checkSync(
  list: ReturnType<typeof shots>,
  frames: Frame[],
  start: number,
  end: number,
  marks: { id: string; t: number }[],
  video: string,
) {
  const encoded = Number(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=duration',
      '-of',
      'csv=p=0',
      video,
    ])
      .toString()
      .trim(),
  );
  if (!Number.isFinite(encoded)) throw new Error(`ffprobe gave no video duration for ${video}`);
  const found = drift(list, frames, start, end, marks, encoded);
  const worst = found.reduce((a, b) => (Math.abs(b.drift) > Math.abs(a.drift) ? b : a));
  console.log(`Picture against narration: worst ${worst.drift.toFixed(3)} s (${worst.scene}).`);
  const off = found.filter((d) => Math.abs(d.drift) > MAX_DRIFT);
  if (off.length > 0) {
    throw new Error(
      `The picture is off its narration by more than ${String(MAX_DRIFT)} s: ${off
        .map((d) => `${d.scene} ${d.drift.toFixed(2)} s`)
        .join(', ')}`,
    );
  }
}

function encodeAudio(lines: { file: string; at: number }[], seconds: number, dir: string, out: string) {
  const music = join(dir, 'music.wav');
  execFileSync(PYTHON, [
    '-I',
    join(ROOT, 'scripts/video/music.py'),
    '--seconds',
    seconds.toFixed(2),
    '--out',
    music,
  ]);
  const inputs = ['-i', music];
  const parts: string[] = [];
  lines.forEach((l, i) => {
    inputs.push('-i', l.file);
    const ms = Math.round(l.at * 1000);
    parts.push(
      `[${String(i + 1)}:a]adelay=${String(ms)}|${String(ms)},aformat=channel_layouts=stereo[v${String(i)}]`,
    );
  });
  const voices = lines.map((_, i) => `[v${String(i)}]`).join('');
  const graph = [
    ...parts,
    `${voices}amix=inputs=${String(lines.length)}:normalize=0,apad=whole_dur=${seconds.toFixed(2)},loudnorm=I=-16:TP=-2:LRA=7,aresample=48000[voice]`,
    '[voice]asplit=2[vkey][vmix]',
    // The music sits about 10 dB under the voice (it is made at about -9 LUFS) and dips further while
    // someone speaks.
    '[0:a]aresample=48000,volume=0.16[bed]',
    '[bed][vkey]sidechaincompress=threshold=0.015:ratio=4:attack=120:release=1200:makeup=1[ducked]',
    '[ducked][vmix]amix=inputs=2:normalize=0,alimiter=limit=0.9:level=disabled,aresample=48000[out]',
  ];
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    '-map',
    '[out]',
    '-t',
    seconds.toFixed(2),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    out,
  ]);
}

function vtt(cues: { at: number; end: number; text: string }[]): string {
  const ts = (s: number) => {
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const sec = (ms % 60_000) / 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0')}`;
  };
  return `WEBVTT\n\n${cues.map((c, i) => `${String(i + 1)}\n${ts(c.at)} --> ${ts(c.end)}\n${c.text}\n`).join('\n')}`;
}

async function main() {
  const name = process.argv[2] ?? 'client';
  const lang = arg('lang', 'en');
  // The scenes find the app's English labels, and the voice is English: Spanish comes with its own
  // scenes.
  if (lang !== 'en') throw new Error('Only English films exist so far (--lang en).');
  const film = films[name];
  if (!film) throw new Error(`Unknown film "${name}". Films: ${Object.keys(films).join(', ')}`);
  // `--only a,b`: just the scenes whose ids start with one of these, for a quick look at a few; the
  // film then lands beside the whole one, as <film>-<lang>-only.mp4.
  const only = arg('only', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const scenes =
    only.length > 0 ? film.scenes.filter((s) => only.some((o) => s.id.startsWith(o))) : film.scenes;
  if (scenes.length === 0) throw new Error(`No scene of "${film.name}" starts with ${only.join(' or ')}.`);
  const stem = `${film.name}-${lang}${only.length > 0 ? '-only' : ''}`;
  const work = join(OUT, 'work', stem);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'frames'), { recursive: true });
  mkdirSync(join(work, 'voice'), { recursive: true });

  // The AI voice's clips' word timings, from `pnpm video:narrate`.
  const timingsFile = join(OUT, 'voice', `${film.name}-${lang}-ai`, 'timings.json');
  const timings = existsSync(timingsFile)
    ? (JSON.parse(readFileSync(timingsFile, 'utf8')) as Record<string, Word[]>)
    : {};
  const lines = scenes.map((s) => {
    const voice = narration(film, lang, s, join(work, 'voice'), timings);
    const file = voice?.file ?? null;
    const seconds = file ? duration(file) : 0;
    const words = s.say ? (voice?.words ?? evenWords(s.say, seconds)) : [];
    return { scene: s, file, seconds, words, ai: voice?.words !== undefined };
  });
  const aiVoice = lines.some((l) => l.ai);
  const size = STAGE_SIZE[film.device];

  const server = await serve();
  let browser: Browser | undefined;
  try {
    // Chromium's own fake microphone and camera (each fed a stand-in), so a voice or video note, or a
    // recording made in the practice editor, records as on a phone or a computer
    // (nothing is uploaded: the demo data answers).
    browser = await chromium.launch({
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-video-capture=${cameraClip(work)}`,
        `--use-file-for-fake-audio-capture=${microphoneClip(work)}`,
      ],
    });
    const context = await browser.newContext({
      viewport: size,
      // The portrait frame is drawn at its own size; the landscape ones at twice, then scaled down.
      deviceScaleFactor: film.device === 'portrait' ? 1 : 2,
      hasTouch: film.device !== 'desktop',
      serviceWorkers: 'block',
      locale: 'en-GB',
      timezoneId: 'Europe/London',
      colorScheme: 'light',
    });
    const page = await context.newPage();
    await page.route(`${ORIGIN}/__stage`, (r) =>
      r.fulfill({ contentType: 'text/html', body: stageHtml(ROOT, film.device) }),
    );
    // Every back-end call the film makes must be answered by its demo data: an unanswered one shows
    // an error or a skeleton on screen, so the render fails instead of recording it.
    const unanswered = new Set<string>();
    page.on('requestfailed', (request) => {
      const url = new URL(request.url());
      if (url.port === '54321') unanswered.add(`${request.method()} ${url.pathname}`);
    });
    await film.setup(page, lang);
    await page.goto(`${ORIGIN}/__stage`);
    await page.evaluate(() => document.fonts.ready);
    const director = new Director(page, ORIGIN);
    director.aiVoice = aiVoice;

    const { frames, marks, start, end } = await record(page, join(work, 'frames'), size, async (mark) => {
      for (const { scene, seconds, words } of lines) {
        // The scene starts when the page gets to it: on a busy machine that can be a second or two
        // after this loop asks, and the narration and the director's cues start from then, as the
        // subtitles do (the page's own clock is the demo's, so it is read here, as the call returns).
        const subtitles = film.subtitles && words.length > 0 ? cues(words, CUE_LENGTH[film.device]) : null;
        const asked = Date.now();
        await page.evaluate(
          ([c, lead]) => {
            if (c) window.stage.subtitles(c, lead);
          },
          [subtitles, LEAD] as const,
        );
        const began = Date.now();
        mark(scene.id, began / 1000);
        director.beginScene(words, began + LEAD * 1000);
        if (began - asked > 250) {
          console.log(`${scene.id}: the page began ${String(began - asked)} ms after it was asked.`);
        }
        const speaking = (LEAD + seconds + TAIL) * 1000;
        try {
          await scene.act(director, { seconds });
        } catch (error) {
          console.error(`Scene ${scene.id} failed:`, error);
          await page.screenshot({ path: join(work, `failed-${scene.id}.png`) });
          throw error;
        }
        const left = speaking - (Date.now() - began);
        if (left > 0) await page.waitForTimeout(left);
      }
    });

    if (unanswered.size > 0) {
      throw new Error(`The demo data left calls unanswered: ${[...unanswered].join(', ')}`);
    }
    const seconds = end - start;
    const placed = lines.flatMap((l) => {
      const m = marks.find((x) => x.id === l.scene.id);
      return l.file && m
        ? [{ file: l.file, at: m.t - start + LEAD, seconds: l.seconds, words: l.words }]
        : [];
    });
    const video = join(work, 'video.mp4');
    const audio = join(work, 'audio.m4a');
    const list = encodeVideo(frames, start, end, video, work);
    checkSync(list, frames, start, end, marks, video);
    encodeAudio(placed, seconds, work, audio);
    const file = join(OUT, `${stem}.mp4`);
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      video,
      '-i',
      audio,
      '-c',
      'copy',
      '-shortest',
      '-movflags',
      '+faststart',
      file,
    ]);
    writeFileSync(
      join(OUT, `${stem}.vtt`),
      vtt(
        placed.flatMap((p) =>
          cues(p.words, 42).map((c) => ({
            at: p.at + c.start,
            end: p.at + c.end,
            text: c.words.map((w) => w.text).join(' '),
          })),
        ),
      ),
    );
    rmSync(join(work, 'frames'), { recursive: true, force: true });
    console.log(`${file} (${seconds.toFixed(1)} s, ${String(frames.length)} frames)`);
  } finally {
    await browser?.close();
    server.kill();
  }
}

await main();
