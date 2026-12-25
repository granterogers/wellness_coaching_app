import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  audioFrom,
  BACKUP_MODEL,
  classify,
  ENDPOINT,
  expectedSeconds,
  labelledWav,
  MODELS,
  parseScripts,
  pcmOf,
  PRIMARY_MODEL,
  redact,
  requestBody,
  MAX_WAIT_MS,
  RETRY_WAIT_MS,
  seconds,
  synthesize,
  transcript,
  VOICES,
  type Deps,
  type Script,
} from './gemini.ts';

const HERE = import.meta.dirname;
const KEY = 'AIzaTEST-not-a-real-key-123456';

const script: Script = {
  title: 'Test',
  style: 'Warm and quick.',
  lines: [
    { id: 'one', text: 'Hello there.', note: 'Bright.' },
    { id: 'two', text: 'Second line.', note: 'Softer.', pause: 'long' },
    { id: 'three', text: 'The end.', note: 'Smile.' },
  ],
};

/** Raw 24 kHz 16-bit mono PCM: `n` samples. */
const pcm = (n: number) => Buffer.alloc(n * 2, 1);

function wav(data: Buffer, declared = data.length): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24_000, 24);
  head.writeUInt32LE(48_000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(declared, 40);
  return Buffer.concat([head, data]);
}

const reply = (audio: Buffer) =>
  JSON.stringify({
    steps: [
      { type: 'thought', content: [{ type: 'text', text: 'hmm' }] },
      { type: 'model_output', content: [{ type: 'audio', data: audio.toString('base64') }] },
    ],
  });

const error429 = (details: unknown[], message = 'Resource has been exhausted.') =>
  JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message, details } });
const DAILY = [
  {
    '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
    violations: [
      { quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaMetric: 'generate_requests' },
    ],
  },
];
const PER_MINUTE = [
  {
    '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
    violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }],
  },
  { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' },
];

type Call = {
  url: string;
  model: string;
  layout: 'turns' | 'single';
  key: string | null;
  body: Record<string, unknown>;
};

/** A fake API answering each request in turn. */
function fakeApi(answers: { status: number; body: string }[]) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const sleep = vi.fn((ms: number) =>
    ms >= 0 ? Promise.resolve() : Promise.reject(new Error('negative wait')),
  );
  const fetchFake = vi.fn((url: string, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as Record<string, unknown> & {
      model: string;
      input: { content: unknown[] }[];
    };
    const headers = init?.headers as Record<string, string>;
    calls.push({
      url,
      model: body.model,
      layout: (body.input[0]?.content.length ?? 0) > 1 ? 'turns' : 'single',
      key: headers['x-goog-api-key'] ?? null,
      body,
    });
    const answer = answers[calls.length - 1];
    if (!answer) throw new Error('more requests than answers');
    return Promise.resolve(new Response(answer.body, { status: answer.status }));
  });
  const deps: Deps = { fetch: fetchFake as unknown as typeof fetch, sleep, log: (l) => logs.push(l) };
  return { calls, logs, sleep, deps };
}

const ok = { status: 200, body: reply(wav(pcm(24_000))) };

describe('scripts.json', () => {
  const file = parseScripts(JSON.parse(readFileSync(join(HERE, 'scripts.json'), 'utf8')));

  it('holds the guides, each line with text and an acting note', () => {
    expect(Object.keys(file)).toEqual(['client-guide', 'coach-guide']);
    for (const s of Object.values(file)) {
      expect(s.style).toContain('British woman in her thirties');
      expect(s.lines.length).toBeGreaterThan(5);
    }
  });

  it('names the coach only in the client guide’s first line', () => {
    const lines = file['client-guide']?.lines ?? [];
    expect(lines[0]?.text).toContain('Grant');
    expect(lines.slice(1).filter((l) => l.text.includes('Grant'))).toEqual([]);
  });

  it('keeps each script within one request’s input', () => {
    // 8,192 input tokens; a token is roughly four characters of English.
    for (const s of Object.values(file)) {
      const body = JSON.stringify(requestBody(s, PRIMARY_MODEL, 'Sulafat', 'turns'));
      expect(body.length / 4).toBeLessThan(8_192);
    }
  });

  it('matches the workflow’s choices: scripts, voices and models', () => {
    const yml = readFileSync(join(HERE, '../../.github/workflows/voice.yml'), 'utf8');
    /** The options listed under one workflow input, up to the next input. */
    const until = (input: string) => {
      const after = yml.split(`\n      ${input}:\n`)[1] ?? '';
      const own = after.split(/\n {6}[a-z]+:\n|\n\S/)[0] ?? '';
      return [...own.matchAll(/^ {10}- (\S+)$/gm)].map((m) => m[1]);
    };
    expect(until('script')).toEqual(Object.keys(file));
    expect([...until('voice')].sort()).toEqual([...VOICES].sort());
    expect(until('model')).toEqual([...MODELS]);
    expect(yml).toContain('default: Sulafat');
    expect(yml).toContain('GEMINI_VOICE_KEY: ${{ secrets.GEMINI_VOICE_KEY }}');
  });
});

describe('parseScripts', () => {
  const one = (line: Record<string, unknown>) => ({
    scripts: { s: { title: 'T', style: 'S', lines: [{ id: 'a', text: 'Hi.', note: 'n', ...line }] } },
  });

  it('accepts a good script and trims it', () => {
    expect(parseScripts(one({ text: '  Hi.  ' })).s?.lines[0]?.text).toBe('Hi.');
  });

  it.each([
    ['no note', { note: '' }, /acting note/],
    ['an email', { text: 'Write to ana@example.com today.' }, /public/],
    ['a web address', { text: 'See https://example.com' }, /public/],
    ['a phone number', { text: 'Call 07700 900123.' }, /public/],
    ['a tag in the text', { text: 'Hi <long pause> there.' }, /leave out/],
    ['a bad pause', { pause: 'medium' }, /pause is/],
    ['an email in a note', { note: 'Like ana@example.com would.' }, /public/],
    ['a bad id', { id: 'Not OK' }, /needs an id/],
  ])('refuses %s', (_, line, message) => {
    expect(() => parseScripts(one(line))).toThrow(message);
  });

  it('refuses a repeated line id and a file without scripts', () => {
    const twice = {
      scripts: {
        s: {
          title: 'T',
          style: 'S',
          lines: [
            { id: 'a', text: 'A.', note: 'n' },
            { id: 'a', text: 'B.', note: 'n' },
          ],
        },
      },
    };
    expect(() => parseScripts(twice)).toThrow(/used twice/);
    expect(() => parseScripts({})).toThrow(/scripts/);
    expect(() =>
      parseScripts({
        scripts: {
          s: { title: 'T', style: 'See www.example.com', lines: [{ id: 'a', text: 'A.', note: 'n' }] },
        },
      }),
    ).toThrow(/style or title/);
    expect(() => parseScripts({ scripts: { s: { title: 'T', style: '', lines: [] } } })).toThrow(/style/);
  });
});

describe('the request', () => {
  it('puts a pause tag between lines, none after the last', () => {
    expect(transcript(script)).toBe('Hello there. <short pause> Second line. <long pause> The end.');
    const none: Script = {
      ...script,
      lines: [
        { id: 'a', text: 'A.', note: 'n', pause: 'none' },
        { id: 'b', text: 'B.', note: 'n' },
      ],
    };
    expect(transcript(none)).toBe('A. B.');
  });

  it('sends one text item per line, each with the style and its note', () => {
    expect(requestBody(script, PRIMARY_MODEL, 'Sulafat', 'turns')).toEqual({
      model: 'gemini-3.8-flash-tts',
      store: false,
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text: 'Hello there. <short pause>',
              annotations: [{ type: 'speech_metadata', style: 'Warm and quick. This line: Bright.' }],
            },
            {
              type: 'text',
              text: 'Second line. <long pause>',
              annotations: [{ type: 'speech_metadata', style: 'Warm and quick. This line: Softer.' }],
            },
            {
              type: 'text',
              text: 'The end.',
              annotations: [{ type: 'speech_metadata', style: 'Warm and quick. This line: Smile.' }],
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: 'Sulafat' }] },
    });
  });

  it('or the whole script as one text item, the notes in order in its style', () => {
    const body = requestBody(script, BACKUP_MODEL, 'Kore', 'single') as {
      model: string;
      input: { content: unknown[] }[];
      generation_config: unknown;
    };
    expect(body.model).toBe('gemini-3.8-flash-lite-tts');
    expect(body.input[0]?.content).toEqual([
      {
        type: 'text',
        text: 'Hello there. <short pause> Second line. <long pause> The end.',
        annotations: [
          { type: 'speech_metadata', style: 'Warm and quick. Line by line: 1. Bright. 2. Softer. 3. Smile.' },
        ],
      },
    ]);
    expect(body.generation_config).toEqual({ speech_config: [{ voice: 'Kore' }] });
  });

  it('expects about the words’ length at a quick pace', () => {
    // 6 words at 2.8 a second, a short and a long pause.
    expect(expectedSeconds(script)).toBeCloseTo(6 / 2.8 + 0.5 + 1.2, 5);
  });
});

describe('the reply', () => {
  it('finds the audio in the model’s output step', () => {
    const audio = wav(pcm(10));
    expect(audioFrom(JSON.parse(reply(audio)))).toEqual(audio);
  });

  it('says when there is no audio', () => {
    expect(() => audioFrom({})).toThrow(/no steps/);
    expect(() =>
      audioFrom({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'no' }] }] }),
    ).toThrow(/no audio/);
  });

  it('keeps one header on a WAV and labels it Voice: AI', () => {
    const out = labelledWav(wav(pcm(24_000)), { model: PRIMARY_MODEL, voice: 'Sulafat', title: 'Test' });
    expect(out.toString('ascii', 0, 4)).toBe('RIFF');
    expect(out.indexOf('RIFF', 4)).toBe(-1);
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
    expect(seconds(out)).toBeCloseTo(1, 5);
    const text = out.toString('utf8');
    expect(text).toContain('Voice: AI (Google Gemini text-to-speech, gemini-3.8-flash-tts, voice Sulafat)');
    expect(text).toContain('INAM');
    expect(pcmOf(out).data).toEqual(pcm(24_000));
  });

  it('refuses audio that isn’t WAV or PCM', () => {
    const step = (item: object) => ({
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: 'AAAA', ...item }] }],
    });
    expect(() => audioFrom(step({ mime_type: 'audio/mpeg' }))).toThrow(/audio\/mpeg/);
    expect(audioFrom(step({ mime_type: 'audio/wav' })).length).toBe(3);
    expect(audioFrom(step({ mime_type: 'audio/L16;codec=pcm;rate=24000' })).length).toBe(3);
    for (const head of ['ID3', 'OggS', 'fLaC']) {
      expect(() => pcmOf(Buffer.concat([Buffer.from(head, 'latin1'), Buffer.alloc(20)]))).toThrow(
        /compressed/,
      );
    }
  });

  it('wraps raw PCM as 24 kHz 16-bit mono', () => {
    const out = labelledWav(pcm(12_000), { model: BACKUP_MODEL, voice: 'Kore', title: 'T' });
    const p = pcmOf(out);
    expect([p.channels, p.rate, p.bits]).toEqual([1, 24_000, 16]);
    expect(seconds(out)).toBeCloseTo(0.5, 5);
  });

  it('reads a streamed WAV whose data length is unknown', () => {
    expect(pcmOf(wav(pcm(100), 0xffffffff)).data.length).toBe(200);
  });

  it('pads an odd data chunk so the label chunk stays aligned', () => {
    const odd = labelledWav(wav(Buffer.alloc(3, 1)), { model: PRIMARY_MODEL, voice: 'Puck', title: 'T' });
    expect(odd.toString('ascii', 44 + 4, 44 + 8)).toBe('LIST');
  });
});

describe('classify', () => {
  it('tells the daily limit from a per-minute one', () => {
    expect(classify(429, error429(DAILY)).kind).toBe('daily');
    expect(classify(429, error429([], 'You exceeded your current quota: requests per day.')).kind).toBe(
      'daily',
    );
    expect(classify(429, error429(PER_MINUTE))).toMatchObject({ kind: 'rate', retryAfterMs: 41_000 });
    expect(classify(429, 'Too many requests')).toMatchObject({ kind: 'rate', message: 'Too many requests' });
  });

  it('names refusals', () => {
    expect(classify(400, JSON.stringify({ error: { message: 'Invalid value at input' } }))).toEqual({
      kind: 'bad-request',
      status: 400,
      message: 'Invalid value at input',
    });
    expect(classify(403, '{}').kind).toBe('auth');
    expect(classify(500, 'oops').kind).toBe('other');
  });

  it('redacts the key', () => {
    expect(redact(`bad key ${KEY} here`, KEY)).toBe('bad key [key] here');
    expect(redact('short', '')).toBe('short');
  });
});

describe('synthesize', () => {
  const run = (
    api: ReturnType<typeof fakeApi>,
    model = PRIMARY_MODEL as (typeof MODELS)[number],
    layout?: 'turns' | 'single',
  ) => synthesize(script, { key: KEY, model, voice: 'Sulafat', ...(layout ? { layout } : {}) }, api.deps);

  it('asks once, with the key in the header only', async () => {
    const api = fakeApi([ok]);
    const result = await run(api);
    expect(result).toMatchObject({ model: PRIMARY_MODEL, layout: 'turns', requests: 1 });
    expect(seconds(result.wav)).toBeCloseTo(1, 5);
    expect(api.calls[0]).toMatchObject({ url: ENDPOINT, key: KEY, model: PRIMARY_MODEL });
    expect(JSON.stringify(api.calls[0]?.body)).not.toContain(KEY);
    expect(api.logs.join('\n')).not.toContain(KEY);
  });

  it('waits a minute on a rate limit and tries again, at most twice', async () => {
    const api = fakeApi([{ status: 429, body: error429([]) }, { status: 429, body: error429([]) }, ok]);
    const result = await run(api);
    expect(result).toMatchObject({ model: PRIMARY_MODEL, requests: 3 });
    expect(api.sleep.mock.calls).toEqual([[RETRY_WAIT_MS], [RETRY_WAIT_MS]]);
  });

  it('waits longer when the API asks for longer', async () => {
    const longer = [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '90s' }];
    const api = fakeApi([{ status: 429, body: error429(longer) }, ok]);
    await run(api);
    expect(api.sleep.mock.calls).toEqual([[90_000]]);
  });

  it('moves to the Lite model once the main one’s daily limit is used up', async () => {
    const api = fakeApi([{ status: 429, body: error429(DAILY) }, ok]);
    const result = await run(api);
    expect(result).toMatchObject({ model: BACKUP_MODEL, requests: 2 });
    expect(api.calls.map((c) => c.model)).toEqual([PRIMARY_MODEL, BACKUP_MODEL]);
    expect(api.sleep).not.toHaveBeenCalled();
  });

  it('treats a rate limit that outlasts its retries as the day’s limit', async () => {
    const limited = { status: 429, body: error429([]) };
    const api = fakeApi([limited, limited, limited, ok]);
    const result = await run(api);
    expect(result.model).toBe(BACKUP_MODEL);
    expect(api.sleep).toHaveBeenCalledTimes(2);
  });

  it('takes a long named wait as the day’s limit rather than sleeping through it', async () => {
    const hour = [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' }];
    const api = fakeApi([{ status: 429, body: error429(hour) }, ok]);
    const result = await run(api);
    expect(result.model).toBe(BACKUP_MODEL);
    expect(api.sleep).not.toHaveBeenCalled();
    expect(MAX_WAIT_MS).toBeLessThan(15 * 60_000);
  });

  it('retries the backup model too, then stops', async () => {
    const limited = { status: 429, body: error429([]) };
    const api = fakeApi([{ status: 429, body: error429(DAILY) }, limited, limited, limited]);
    await expect(run(api)).rejects.toThrow(/daily limits/);
    expect(api.calls.map((c) => c.model)).toEqual([PRIMARY_MODEL, BACKUP_MODEL, BACKUP_MODEL, BACKUP_MODEL]);
    expect(api.sleep).toHaveBeenCalledTimes(2);
  });

  it('sends the backup model the layout that the main one accepted', async () => {
    const refused = { status: 400, body: JSON.stringify({ error: { message: 'Invalid content' } }) };
    const api = fakeApi([refused, { status: 429, body: error429(DAILY) }, ok]);
    const result = await run(api);
    expect(result).toMatchObject({ model: BACKUP_MODEL, layout: 'single' });
    expect(api.calls.map((c) => c.layout)).toEqual(['turns', 'single', 'single']);
  });

  it('stops when one text item is refused too', async () => {
    const refused = { status: 400, body: JSON.stringify({ error: { message: 'Invalid content' } }) };
    const api = fakeApi([refused, refused]);
    await expect(run(api)).rejects.toThrow('Google answered 400: Invalid content');
    expect(api.calls).toHaveLength(2);
  });

  it('stops when both daily limits are used up', async () => {
    const used = { status: 429, body: error429(DAILY) };
    const api = fakeApi([used, used]);
    await expect(run(api)).rejects.toThrow(/daily limits are used up.*midnight Pacific/);
    expect(api.calls).toHaveLength(2);
  });

  it('never falls back from the Lite model to the main one', async () => {
    const api = fakeApi([{ status: 429, body: error429(DAILY) }]);
    await expect(run(api, BACKUP_MODEL)).rejects.toThrow(/daily limits/);
    expect(api.calls.map((c) => c.model)).toEqual([BACKUP_MODEL]);
  });

  it('sends the script as one text item when a line per item is refused', async () => {
    const api = fakeApi([
      { status: 400, body: JSON.stringify({ error: { message: 'Invalid content' } }) },
      ok,
    ]);
    const result = await run(api);
    expect(result.layout).toBe('single');
    expect(api.calls.map((c) => c.layout)).toEqual(['turns', 'single']);
  });

  it('keeps a chosen layout, and says what was refused', async () => {
    const api = fakeApi([{ status: 400, body: JSON.stringify({ error: { message: 'Invalid content' } }) }]);
    await expect(run(api, PRIMARY_MODEL, 'turns')).rejects.toThrow('Google answered 400: Invalid content');
  });

  it('says when the key is refused, without repeating it', async () => {
    const api = fakeApi([
      { status: 403, body: JSON.stringify({ error: { message: `API key ${KEY} not valid` } }) },
    ]);
    const failure = run(api);
    await expect(failure).rejects.toThrow(/Check the GEMINI_VOICE_KEY secret/);
    await expect(failure).rejects.not.toThrow(KEY);
  });

  it('refuses to start without a key or with an unknown voice', async () => {
    const api = fakeApi([]);
    await expect(
      synthesize(script, { key: '', model: PRIMARY_MODEL, voice: 'Sulafat' }, api.deps),
    ).rejects.toThrow(/GEMINI_VOICE_KEY is empty/);
    await expect(
      synthesize(script, { key: KEY, model: PRIMARY_MODEL, voice: 'Nobody' }, api.deps),
    ).rejects.toThrow(/Unknown voice/);
    expect(api.calls).toHaveLength(0);
  });
});
