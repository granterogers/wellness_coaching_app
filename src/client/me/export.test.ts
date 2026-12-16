import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Download = { data: Blob | null; error: { status?: number; statusCode?: string } | null };
const rpc = vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>();
const download = vi.fn<(path: string) => Promise<Download>>();
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ rpc, storage: { from: () => ({ download }) } }),
}));

const { buildArchive, downloadMyData } = await import('./export');

const EXPORTED = {
  exported_at: '2026-12-16T10:00:00Z',
  profile: { full_name: 'Ana' },
  voice_notes: [
    { id: 1, storage_path: 'u1/aaa.m4a' },
    { id: 2, storage_path: 'u1/bbb.webm' },
  ],
};
const audio = (text: string) => new Blob([text], { type: 'audio/mp4' });

/** The ZIP handed to the browser to save, and the name it was given. */
let saved: { zip: Record<string, Uint8Array>; name: string } | null;
const createUrl = vi.fn<(blob: Blob) => string>(() => 'blob:zip');

beforeEach(() => {
  vi.clearAllMocks();
  saved = null;
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = createUrl.mock.calls[0]?.[0] as Blob;
    const name = this.download;
    void blob.arrayBuffer().then((b) => {
      saved = { zip: unzipSync(new Uint8Array(b)), name };
    });
  });
});

describe('buildArchive', () => {
  it('holds the data as readable JSON and each file under voice-notes/', async () => {
    const zip = unzipSync(await buildArchive({ a: 1 }, { 'u1/aaa.m4a': new Uint8Array([1, 2, 3]) }));
    expect(Object.keys(zip).sort()).toEqual(['my-data.json', 'voice-notes/aaa.m4a']);
    expect(strFromU8(zip['my-data.json'] as Uint8Array)).toBe('{\n  "a": 1\n}');
    expect([...(zip['voice-notes/aaa.m4a'] as Uint8Array)]).toEqual([1, 2, 3]);
  });
});

describe('downloadMyData', () => {
  it('saves the data and every voice note that has a file, named for the day', async () => {
    rpc.mockResolvedValue({ data: EXPORTED, error: null });
    download.mockImplementation((path) =>
      Promise.resolve(
        path === 'u1/aaa.m4a'
          ? { data: audio('first'), error: null }
          : // An upload that never landed.
            { data: null, error: { status: 400, statusCode: '404' } },
      ),
    );
    expect(await downloadMyData(new Date('2026-12-16T10:00:00Z'))).toBe('done');
    expect(rpc).toHaveBeenCalledWith('export_my_data');
    expect(download.mock.calls.map((c) => c[0])).toEqual(['u1/aaa.m4a', 'u1/bbb.webm']);
    await vi.waitFor(() => {
      expect(saved).not.toBeNull();
    });
    expect(saved?.name).toBe('gr-wellness-my-data-2026-12-16.zip');
    expect(Object.keys(saved?.zip ?? {}).sort()).toEqual(['my-data.json', 'voice-notes/aaa.m4a']);
    expect(JSON.parse(strFromU8(saved?.zip['my-data.json'] as Uint8Array))).toEqual(EXPORTED);
    expect(strFromU8(saved?.zip['voice-notes/aaa.m4a'] as Uint8Array)).toBe('first');
  });

  it('saves nothing when the data cannot be fetched', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    expect(await downloadMyData()).toBe('failed');
    expect(download).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('saves nothing when a file that exists cannot be fetched, rather than a download missing it', async () => {
    rpc.mockResolvedValue({ data: EXPORTED, error: null });
    download.mockResolvedValue({ data: null, error: { status: 500 } });
    expect(await downloadMyData()).toBe('failed');
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('works for someone with no voice notes', async () => {
    rpc.mockResolvedValue({ data: { profile: {}, voice_notes: [] }, error: null });
    expect(await downloadMyData()).toBe('done');
    expect(download).not.toHaveBeenCalled();
  });
});
