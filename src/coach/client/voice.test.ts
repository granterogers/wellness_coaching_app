import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const supabaseMock = vi.fn(() => Promise.resolve({ functions: { invoke } }));
vi.mock('@/adapters/supabase', () => ({ AUTH_STORAGE_KEY: 'grw-auth', supabase: () => supabaseMock() }));

const { downloadUrl, voiceNoteUrl } = await import('./voice');
const { canPlay } = await import('./voice');

const BASE = 'https://project.example.test';
const PATH = '/storage/v1/object/sign/voice-notes/a1/71.m4a?token=t';
const NOW = 1_000_000;
const httpError = (status: number, body: unknown) => ({
  data: null,
  error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VITE_SUPABASE_URL', `${BASE}/`);
  supabaseMock.mockImplementation(() => Promise.resolve({ functions: { invoke } }));
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('voiceNoteUrl', () => {
  it('asks the function for the note and joins the signed path to the project URL', async () => {
    invoke.mockResolvedValue({ data: { path: PATH, expires_in: 600 }, error: null });
    expect(await voiceNoteUrl(71, NOW)).toEqual({
      kind: 'url',
      url: `${BASE}${PATH}`,
      // Ten minutes, less the longest note and some slack: a note never outlives its URL.
      expiresAt: NOW + 600_000 - 180_000,
    });
    expect(invoke).toHaveBeenCalledWith('voice-note-url', { body: { note_id: 71 }, timeout: 15_000 });
  });

  it('never trusts a longer life than ten minutes; a shorter one is kept', async () => {
    invoke.mockResolvedValue({ data: { path: PATH, expires_in: 3600 }, error: null });
    expect(await voiceNoteUrl(71, NOW)).toMatchObject({ expiresAt: NOW + 420_000 });
    invoke.mockResolvedValue({ data: { path: PATH, expires_in: 300 }, error: null });
    expect(await voiceNoteUrl(71, NOW)).toMatchObject({ expiresAt: NOW + 120_000 });
    invoke.mockResolvedValue({ data: { path: PATH }, error: null });
    expect(await voiceNoteUrl(71, NOW)).toMatchObject({ expiresAt: NOW + 420_000 });
  });

  it('only a signed voice-note path: anything else is a failure', async () => {
    for (const path of [
      'https://elsewhere.example/x',
      '/storage/v1/object/public/voice-notes/x',
      42,
      undefined,
    ]) {
      invoke.mockResolvedValue({ data: { path }, error: null });
      expect(await voiceNoteUrl(71, NOW)).toEqual({ kind: 'failed' });
    }
  });

  it('a note not uploaded yet, and one no longer the coach’s to hear, say so', async () => {
    invoke.mockResolvedValue(httpError(404, { error: 'not_uploaded' }));
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'not-yet' });
    invoke.mockResolvedValue(httpError(403, { error: 'not_allowed' }));
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'gone' });
  });

  it('any other answer, a network failure or no back end is a failure to try again', async () => {
    invoke.mockResolvedValue(httpError(404, { error: 'something else' }));
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'failed' });
    invoke.mockResolvedValue(httpError(500, { error: 'try_again' }));
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'failed' });
    invoke.mockResolvedValue({ data: null, error: new FunctionsFetchError(new TypeError('offline')) });
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'failed' });
    supabaseMock.mockImplementation(() => Promise.reject(new Error('not configured')));
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'failed' });
  });

  it('without a project URL in the build, nothing to join: a failure', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    invoke.mockResolvedValue({ data: { path: PATH, expires_in: 600 }, error: null });
    expect(await voiceNoteUrl(71)).toEqual({ kind: 'failed' });
  });
});

describe('downloadUrl', () => {
  it('asks Storage to send the file as a download', () => {
    expect(downloadUrl(`${BASE}${PATH}`)).toBe(`${BASE}${PATH}&download=`);
  });
});

describe('canPlay', () => {
  const browser = (plays: Record<string, string>) => (type: string) => plays[type] ?? '';
  it('only a plain no rules a format out; maybe is worth a try', () => {
    expect(canPlay('audio/mp4', browser({ 'audio/mp4': 'maybe' }))).toBe(true);
    expect(canPlay('audio/webm;codecs=opus', browser({ 'audio/webm;codecs=opus': 'probably' }))).toBe(true);
    expect(canPlay('audio/webm;codecs=opus', browser({ 'audio/mp4': 'maybe' }))).toBe(false);
  });
  it('a no to the codecs is a no, whatever the container', () => {
    expect(canPlay('audio/webm;codecs=opus', browser({ 'audio/webm': 'maybe' }))).toBe(false);
  });
  it('asks a real audio element by default', () => {
    const spy = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
    expect(canPlay('audio/mp4')).toBe(false);
    expect(spy).toHaveBeenCalledWith('audio/mp4');
    spy.mockRestore();
  });
});

describe('video notes (DECISIONS 2026-12-28)', () => {
  it('a URL signed in video-notes is taken as a voice note’s is', async () => {
    const path = '/storage/v1/object/sign/video-notes/a1/72.mp4?token=t';
    invoke.mockResolvedValue({ data: { path, expires_in: 600 }, error: null });
    expect(await voiceNoteUrl(72, NOW)).toMatchObject({ kind: 'url', url: `${BASE}${path}` });
  });

  it('but no other bucket, nor a public or unsigned one', async () => {
    for (const path of [
      '/storage/v1/object/sign/practice-audio/a1/1.m4a?token=t',
      '/storage/v1/object/public/video-notes/a1/72.mp4',
      '/storage/v1/object/video-notes/a1/72.mp4',
      '/storage/v1/object/sign/video-notesx/a1/72.mp4?token=t',
    ]) {
      invoke.mockResolvedValue({ data: { path }, error: null });
      expect(await voiceNoteUrl(72, NOW)).toEqual({ kind: 'failed' });
    }
  });

  it('a video is asked of a video element, a voice note of an audio one', async () => {
    const { isVideo, videoKeptUntil } = await import('./voice');
    const asked: string[] = [];
    const spy = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(function (
      this: HTMLElement,
    ) {
      asked.push(this.tagName.toLowerCase());
      return 'maybe';
    });
    canPlay('video/mp4;codecs=avc1');
    canPlay('audio/mp4');
    spy.mockRestore();
    expect(asked).toEqual(['video', 'audio']);
    expect([isVideo('VIDEO/webm'), isVideo('audio/mp4')]).toEqual([true, false]);
    expect(videoKeptUntil('2026-12-01T10:00:00Z')?.toISOString()).toBe('2026-12-31T10:00:00.000Z');
    expect(videoKeptUntil('not a date')).toBeNull();
  });
});
