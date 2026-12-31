/**
 * Voice-overs from Google's Gemini text-to-speech, on the free tier (DECISIONS 2026-12-25 "AI
 * voice-overs"). One script is one request: its lines in order, a pause tag between them, an
 * overall style and a short acting note per line. The reply's WAV is labelled "Voice: AI".
 *
 * Pure functions, plus `synthesize`, which takes its fetch and sleep so the tests can drive it.
 * Nothing here logs the key; `redact` scrubs it from any message that leaves this module.
 */

export const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const PRIMARY_MODEL = 'gemini-3.8-flash-tts';
/** Has its own daily limit, so it takes over when the primary's is used up. */
export const BACKUP_MODEL = 'gemini-3.8-flash-lite-tts';
export const MODELS = [PRIMARY_MODEL, BACKUP_MODEL] as const;
export type Model = (typeof MODELS)[number];

/** Gemini's 30 prebuilt voices (speech-generation docs, checked 2026-12-25). */
export const VOICES = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
] as const;
export const DEFAULT_VOICE = 'Sulafat';

/** The audio the API returns: 24 kHz, 16-bit, mono. */
export const SAMPLE_RATE = 24_000;
export const LABEL = 'Voice: AI';

/** On a 429 that isn't the daily limit: wait at least this long, at most this many times. */
export const RETRY_WAIT_MS = 60_000;
export const MAX_RETRIES = 2;
/** A wait Google names beyond this is taken as the day's limit, not something to sleep through. */
export const MAX_WAIT_MS = 120_000;

export type Pause = 'short' | 'long' | 'none';
export type Line = { id: string; text: string; note: string; pause?: Pause };
export type Script = { title: string; style: string; lines: Line[] };
/**
 * How the lines travel in the one request. `turns`: a text item per line, each with its own style
 * (the overall style and the line's note). `single`: one text item holding the whole script, the
 * notes listed in its style.
 */
export type Layout = 'turns' | 'single';

const ID = /^[a-z0-9][a-z0-9-]*$/;
/** Text that can't be public: an email address, a web address or a long run of digits. */
const PRIVATE = [/[^\s@]+@[^\s@]+\.[^\s@]+/, /https?:\/\/|www\./i, /\d[\d\s-]{7,}\d/];

function fail(message: string): never {
  throw new Error(message);
}

/** Reads and checks the scripts file: every script has a style and lines with text and a note. */
export function parseScripts(data: unknown): Record<string, Script> {
  if (typeof data !== 'object' || data === null || !('scripts' in data))
    fail('The file needs a "scripts" object.');
  const scripts: unknown = data.scripts;
  if (typeof scripts !== 'object' || scripts === null || Array.isArray(scripts))
    fail('"scripts" must be an object.');
  const out: Record<string, Script> = {};
  for (const [id, raw] of Object.entries(scripts)) {
    if (!ID.test(id)) fail(`Script id "${id}": use lower-case letters, digits and hyphens.`);
    const s = raw as Partial<Script>;
    if (typeof s.title !== 'string' || s.title.trim() === '') fail(`${id}: needs a title.`);
    if (typeof s.style !== 'string' || s.style.trim() === '') fail(`${id}: needs a style.`);
    if (!Array.isArray(s.lines) || s.lines.length === 0) fail(`${id}: needs lines.`);
    if (PRIVATE.some((p) => p.test(s.style ?? '') || p.test(s.title ?? ''))) {
      fail(
        `${id}: the style or title looks like an email, a web address or a number; only public text goes to Google.`,
      );
    }
    const seen = new Set<string>();
    const lines = s.lines.map((l: Partial<Line>, i) => {
      const where = `${id}, line ${String(i + 1)}`;
      if (typeof l.id !== 'string' || !ID.test(l.id)) fail(`${where}: needs an id (lower-case, hyphens).`);
      if (seen.has(l.id)) fail(`${where}: id "${l.id}" is used twice.`);
      seen.add(l.id);
      if (typeof l.text !== 'string' || l.text.trim() === '') fail(`${where}: needs text.`);
      if (typeof l.note !== 'string' || l.note.trim() === '') fail(`${where}: needs an acting note.`);
      const text = l.text;
      if (/[<>]/.test(text)) fail(`${where}: leave out < and >; pauses are added between lines.`);
      const note = l.note;
      if (PRIVATE.some((p) => p.test(text) || p.test(note))) {
        fail(
          `${where}: looks like an email, a web address or a number; only text that will be public goes to Google.`,
        );
      }
      if (l.pause !== undefined && !['short', 'long', 'none'].includes(l.pause))
        fail(`${where}: pause is short, long or none.`);
      return { id: l.id, text: l.text.trim(), note: l.note.trim(), ...(l.pause ? { pause: l.pause } : {}) };
    });
    out[id] = { title: s.title.trim(), style: s.style.trim(), lines };
  }
  return out;
}

/**
 * The script with only the lines named, in the script's order: for speaking just the lines that are
 * new or changed, in one request, the same style kept. An unknown id, or none, is refused.
 */
export function onlyLines(script: Script, ids: readonly string[]): Script {
  if (ids.length === 0) fail('Name at least one line.');
  const known = new Set(script.lines.map((l) => l.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) fail(`No line ${unknown.map((id) => `"${id}"`).join(', ')} in "${script.title}".`);
  const wanted = new Set(ids);
  return { ...script, lines: script.lines.filter((l) => wanted.has(l.id)) };
}

/** The pause tag after a line: its own, or a short one; none after the last. */
function pauseAfter(script: Script, i: number): string {
  if (i === script.lines.length - 1) return '';
  const pause = script.lines[i]?.pause ?? 'short';
  return pause === 'none' ? '' : ` <${pause} pause>`;
}

/** The whole script as one transcript, a pause tag between lines. */
export function transcript(script: Script): string {
  return script.lines.map((l, i) => `${l.text}${pauseAfter(script, i)}`).join(' ');
}

export function requestBody(script: Script, model: Model, voice: string, layout: Layout): object {
  const content =
    layout === 'turns'
      ? script.lines.map((l, i) => ({
          type: 'text',
          text: `${l.text}${pauseAfter(script, i)}`,
          annotations: [{ type: 'speech_metadata', style: `${script.style} This line: ${l.note}` }],
        }))
      : [
          {
            type: 'text',
            text: transcript(script),
            annotations: [
              {
                type: 'speech_metadata',
                style: `${script.style} Line by line: ${script.lines.map((l, i) => `${String(i + 1)}. ${l.note}`).join(' ')}`,
              },
            ],
          },
        ];
  return {
    model,
    store: false,
    input: [{ type: 'user_input', content }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice }] },
  };
}

/** The base64 audio in a reply: `steps[].content[]` where `type` is "audio" (a model output step first). */
export function audioFrom(reply: unknown): Buffer {
  const steps = (reply as { steps?: unknown }).steps;
  if (!Array.isArray(steps)) fail('The reply has no steps.');
  const all = steps as { type?: unknown; content?: unknown }[];
  const ordered = [
    ...all.filter((s) => s.type === 'model_output'),
    ...all.filter((s) => s.type !== 'model_output'),
  ];
  for (const step of ordered) {
    if (!Array.isArray(step.content)) continue;
    for (const item of step.content as { type?: unknown; data?: unknown; mime_type?: unknown }[]) {
      if (item.type === 'audio' && typeof item.data === 'string' && item.data.length > 0) {
        const mime = typeof item.mime_type === 'string' ? item.mime_type.toLowerCase() : '';
        if (mime !== '' && !/^audio\/(wav|wave|x-wav|l16|pcm)\b/.test(mime)) {
          fail(`The reply's audio is ${mime}, not WAV or PCM.`);
        }
        return Buffer.from(item.data, 'base64');
      }
    }
  }
  return fail('The reply holds no audio.');
}

type Pcm = { channels: number; rate: number; bits: number; data: Buffer };

/** The samples in a WAV, or the bytes themselves when they are raw 24 kHz 16-bit mono PCM. */
export function pcmOf(bytes: Buffer): Pcm {
  if (
    bytes.length < 12 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    const head = bytes.toString('latin1', 0, 4);
    if (head.startsWith('ID3') || head === 'OggS' || head === 'fLaC') {
      fail('The audio is compressed (MP3, Ogg or FLAC), not WAV or PCM.');
    }
    return { channels: 1, rate: SAMPLE_RATE, bits: 16, data: bytes };
  }
  let fmt: Omit<Pcm, 'data'> | undefined;
  let data: Buffer | undefined;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = bytes.toString('ascii', at, at + 4);
    const declared = bytes.readUInt32LE(at + 4);
    // A streamed WAV may declare an unknown length: take what is there.
    const size = Math.min(declared, bytes.length - at - 8);
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (id === 'fmt ') {
      if (body.readUInt16LE(0) !== 1) fail('The audio is not PCM.');
      fmt = { channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
    } else if (id === 'data') {
      data = body;
    }
    at += 8 + size + (size % 2);
  }
  if (!fmt || !data) fail('The WAV has no fmt or data chunk.');
  return { ...fmt, data };
}

function infoChunk(fields: Record<string, string>): Buffer {
  const parts = Object.entries(fields).map(([key, value]) => {
    const text = Buffer.from(`${value}\0`, 'utf8');
    const padded = text.length % 2 ? Buffer.concat([text, Buffer.alloc(1)]) : text;
    const head = Buffer.alloc(8);
    head.write(key, 0, 'ascii');
    head.writeUInt32LE(text.length, 4);
    return Buffer.concat([head, padded]);
  });
  const body = Buffer.concat([Buffer.from('INFO', 'ascii'), ...parts]);
  const head = Buffer.alloc(8);
  head.write('LIST', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/**
 * A clean WAV of the audio, labelled: the comment (ICMT) reads "Voice: AI", with the model and voice;
 * the software (ISFT) names Gemini. Rebuilt rather than patched, so a header from the API is never
 * doubled.
 */
export function labelledWav(bytes: Buffer, info: { model: string; voice: string; title: string }): Buffer {
  const pcm = pcmOf(bytes);
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(pcm.channels, 10);
  fmt.writeUInt32LE(pcm.rate, 12);
  fmt.writeUInt32LE((pcm.rate * pcm.channels * pcm.bits) / 8, 16);
  fmt.writeUInt16LE((pcm.channels * pcm.bits) / 8, 20);
  fmt.writeUInt16LE(pcm.bits, 22);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'ascii');
  dataHead.writeUInt32LE(pcm.data.length, 4);
  const data = pcm.data.length % 2 ? Buffer.concat([pcm.data, Buffer.alloc(1)]) : pcm.data;
  const list = infoChunk({
    INAM: info.title,
    ICMT: `${LABEL} (Google Gemini text-to-speech, ${info.model}, voice ${info.voice})`,
    ISFT: 'Google Gemini text-to-speech',
  });
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + fmt.length + dataHead.length + data.length + list.length, 4);
  riff.write('WAVE', 8, 'ascii');
  return Buffer.concat([riff, fmt, dataHead, data, list]);
}

export function seconds(wav: Buffer): number {
  const pcm = pcmOf(wav);
  return pcm.data.length / ((pcm.rate * pcm.channels * pcm.bits) / 8);
}

/**
 * A rough length for the script read at a quick, conversational pace (about 2.8 words a second, plus
 * its pauses), to spot a reply that runs on: the model has been reported adding speech of its own
 * after the text.
 */
export function expectedSeconds(script: Script): number {
  const words = script.lines.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0);
  const pauses = script.lines.reduce((s, l, i) => {
    if (i === script.lines.length - 1) return s;
    const p = l.pause ?? 'short';
    return s + (p === 'long' ? 1.2 : p === 'short' ? 0.5 : 0);
  }, 0);
  return words / 2.8 + pauses;
}

export type Failure = {
  kind: 'rate' | 'daily' | 'bad-request' | 'auth' | 'other';
  status: number;
  message: string;
  retryAfterMs?: number;
};

/** What an error reply means for us: wait a minute, move to the backup model, change layout, or stop. */
export function classify(status: number, body: string): Failure {
  let message = body.slice(0, 300);
  let details: unknown[] = [];
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown; details?: unknown } };
    if (typeof parsed.error?.message === 'string') message = parsed.error.message;
    if (Array.isArray(parsed.error?.details)) details = parsed.error.details;
  } catch {
    // not JSON: keep the start of the text
  }
  if (status === 429) {
    const text = JSON.stringify(details) + message;
    const daily = /per[\s_-]?day|PerDay|daily/i.test(text);
    const retry = details.find(
      (d): d is { retryDelay: string } => typeof (d as { retryDelay?: unknown }).retryDelay === 'string',
    );
    const secs = retry ? Number.parseFloat(retry.retryDelay) : Number.NaN;
    return {
      kind: daily ? 'daily' : 'rate',
      status,
      message,
      ...(Number.isFinite(secs) ? { retryAfterMs: Math.ceil(secs * 1000) } : {}),
    };
  }
  if (status === 400) return { kind: 'bad-request', status, message };
  if (status === 401 || status === 403) return { kind: 'auth', status, message };
  return { kind: 'other', status, message };
}

/** Removes the key from text that might be logged. */
export function redact(text: string, key: string): string {
  return key.length >= 8 ? text.split(key).join('[key]') : text;
}

export type Deps = {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
};

export type Result = { wav: Buffer; model: Model; layout: Layout; requests: number };

/**
 * Speaks a script in one request. A 429 under the daily limit waits a minute (or the delay the
 * API names, if longer) and tries again, at most twice. When the chosen model's daily limit is used
 * up (or it stays rate-limited after its retries), the primary model hands over to the backup;
 * when that's used up too, it stops. A layout the API refuses (400) is tried once more as one
 * text item, unless the layout was chosen.
 */
export async function synthesize(
  script: Script,
  options: { key: string; model: Model; voice: string; layout?: Layout },
  deps: Deps,
): Promise<Result> {
  const { key } = options;
  if (key.trim() === '')
    fail('GEMINI_VOICE_KEY is empty: add it as a GitHub Actions secret (scripts/voice/README.md).');
  if (!(VOICES as readonly string[]).includes(options.voice)) fail(`Unknown voice "${options.voice}".`);
  const models: Model[] = options.model === PRIMARY_MODEL ? [PRIMARY_MODEL, BACKUP_MODEL] : [options.model];
  let requests = 0;
  // A layout one model refused goes on to the backup as it was last sent.
  let layout: Layout = options.layout ?? 'turns';
  for (const model of models) {
    let retries = 0;
    for (;;) {
      requests += 1;
      deps.log(`Asking ${model} for "${script.title}" (${layout}, voice ${options.voice})…`);
      const res = await deps.fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(requestBody(script, model, options.voice, layout)),
        signal: AbortSignal.timeout(300_000),
      });
      const body = await res.text();
      if (res.ok) {
        const audio = audioFrom(JSON.parse(body));
        return {
          wav: labelledWav(audio, { model, voice: options.voice, title: script.title }),
          model,
          layout,
          requests,
        };
      }
      const f = classify(res.status, redact(body, key));
      const said = redact(f.message, key);
      if (f.kind === 'bad-request' && layout === 'turns' && options.layout === undefined) {
        deps.log(`${model} refused a text item per line (${said}); trying the script as one text item.`);
        layout = 'single';
        continue;
      }
      if (f.kind === 'rate' && (f.retryAfterMs ?? 0) <= MAX_WAIT_MS && retries < MAX_RETRIES) {
        retries += 1;
        const wait = Math.max(RETRY_WAIT_MS, f.retryAfterMs ?? 0);
        deps.log(
          `Rate limited (${said}). Waiting ${String(Math.round(wait / 1000))} s, retry ${String(retries)} of ${String(MAX_RETRIES)}.`,
        );
        await deps.sleep(wait);
        continue;
      }
      if (f.kind === 'daily' || f.kind === 'rate') {
        deps.log(`${model}: the daily limit looks used up (${said}).`);
        break;
      }
      if (f.kind === 'auth')
        fail(`Google refused the key (${String(f.status)}: ${said}). Check the GEMINI_VOICE_KEY secret.`);
      fail(`Google answered ${String(f.status)}: ${said}`);
    }
  }
  return fail(
    'The daily limits are used up. They reset at midnight Pacific time (8 am in the UK); run it again then.',
  );
}
