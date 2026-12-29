import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-000000000102';
const BEFORE = `${ME}/a1b2c3d4-0001-4000-8000-000000000009.jpg`;
const NEW_ID = 'a1b2c3d4-0001-4000-8000-000000000001';
const NEW = `${ME}/${NEW_ID}.jpg`;

type Answer = { data: unknown; error: unknown; status: number };
const upload = vi.fn<(path: string, body: Blob, options: unknown) => Promise<{ error: unknown }>>();
const remove = vi.fn<(paths: string[]) => Promise<{ error: unknown }>>(() =>
  Promise.resolve({ error: null }),
);
const rpcAnswer = vi.fn<(name: string, args: unknown) => Answer>();
const rpc = vi.fn((name: string, args: unknown) => ({
  abortSignal: () => Promise.resolve(rpcAnswer(name, args)),
}));
const from = vi.fn<(bucket: string) => { upload: typeof upload; remove: typeof remove }>(() => ({
  upload,
  remove,
}));
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ rpc, storage: { from } }),
}));
let me: string | null = ME;
vi.mock('@/adapters/auth', () => ({ localUserId: () => me }));
const rememberPhoto = vi.fn<(path: string, blob: Blob) => Promise<string>>((path) =>
  Promise.resolve(`blob:${path}`),
);
const forgetOwnPhoto = vi.fn(() => Promise.resolve());
const forgetOwnPhotosInMemory = vi.fn();
vi.mock('@/adapters/photos', () => ({
  rememberPhoto,
  forgetOwnPhoto,
  forgetOwnPhotosInMemory,
  onPhotoDropped: () => () => undefined,
}));

const { makePhoto, removePhoto, savePhoto } = await import('./photo');
const { clientKey, queryClient } = await import('@/app/queryClient');
const { photoKey } = await import('@/ui/Avatar');

/** A canvas that records what was drawn and gives JPEGs of the sizes asked for. */
function fakeCanvas(sizes: number[] = [40_000], type = 'image/jpeg') {
  const drawn: unknown[][] = [];
  const ctx = {
    fillRect: vi.fn(),
    drawImage: vi.fn((...args: unknown[]) => drawn.push(args)),
    fillStyle: '',
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  const qualities: number[] = [];
  let i = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, _type, quality) {
    qualities.push(quality as number);
    const size = sizes[Math.min(i++, sizes.length - 1)] ?? 0;
    cb(new Blob([new Uint8Array(size)], { type }));
  });
  return { ctx, drawn, qualities };
}

function bitmap(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() => Promise.resolve({ width, height, close })),
  );
  return close;
}

/** A browser that opens a picture at the size asked for (keeping its shape), as `w` × `h`. */
function resizingBitmap(w: number, h: number) {
  const opened = vi.fn((_file: Blob, o: { resizeWidth?: number; resizeHeight?: number }) => {
    const width = o.resizeWidth ?? Math.round(((o.resizeHeight ?? h) * w) / h);
    const height = o.resizeHeight ?? Math.round(((o.resizeWidth ?? w) * h) / w);
    return Promise.resolve({ width, height, close: vi.fn() });
  });
  vi.stubGlobal('createImageBitmap', opened);
  return opened;
}

/** jsdom's images have no decode(): one for the test. */
function imageDecode(decode: () => Promise<void>) {
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { value: decode, configurable: true });
}

const picture = (type = 'image/jpeg', size = 3_000_000) =>
  new File([new Uint8Array(size)], 'IMG_0001.JPG', { type });

beforeEach(() => {
  me = ME;
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(NEW_ID);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  upload.mockResolvedValue({ error: null });
  rpcAnswer.mockReturnValue({ data: BEFORE, error: null, status: 200 });
  queryClient.setQueryData(clientKey('me'), { fullName: 'Ana', photoPath: BEFORE });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  queryClient.clear();
});

describe('makePhoto', () => {
  it('draws the centred square at 512 a side, on white, as a JPEG', async () => {
    const close = bitmap(4032, 3024);
    const { ctx, drawn, qualities } = fakeCanvas();
    const photo = await makePhoto(picture());
    expect(photo?.type).toBe('image/jpeg');
    expect(drawn).toEqual([[expect.anything(), 504, 0, 3024, 3024, 0, 0, 512, 512]]);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 512, 512);
    expect(ctx.fillStyle).toBe('white');
    expect(qualities).toEqual([0.85]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('tries once more, smaller, when the first JPEG is over the limit, then gives up', async () => {
    bitmap(800, 600);
    const second = fakeCanvas([600_000, 300_000]);
    expect((await makePhoto(picture()))?.size).toBe(300_000);
    expect(second.qualities).toEqual([0.85, 0.7]);
    vi.restoreAllMocks();
    bitmap(800, 600);
    fakeCanvas([600_000, 600_000]);
    expect(await makePhoto(picture())).toBeNull();
  });

  it('never sends what the browser made instead of a JPEG', async () => {
    bitmap(600, 600);
    fakeCanvas([40_000], 'image/png');
    expect(await makePhoto(picture())).toBeNull();
  });

  it('is null for a file that isn’t a picture', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad')));
    imageDecode(() => Promise.reject(new Error('bad')));
    const revoke = vi.fn<(url: string) => void>();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = revoke;
    expect(await makePhoto(picture())).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:x');
  });

  it('opens a picture through an image where the browser’s bitmaps can’t (HEIC on Safari)', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('unsupported')));
    imageDecode(() => Promise.resolve());
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(400);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { drawn } = fakeCanvas();
    expect(await makePhoto(picture('image/heic'))).not.toBeNull();
    // Never scaled up: a small picture keeps its size.
    expect(drawn[0]?.slice(1)).toEqual([0, 50, 300, 300, 0, 0, 300, 300]);
  });
});

describe('savePhoto', () => {
  it('uploads into the client’s own folder, makes it their photo, and removes the one it replaced', async () => {
    bitmap(4032, 3024);
    fakeCanvas();
    expect(await savePhoto(picture())).toBe('saved');
    expect(from).toHaveBeenCalledWith('profile-photos');
    expect(upload).toHaveBeenCalledWith(NEW, expect.any(Blob), {
      contentType: 'image/jpeg',
      upsert: false,
      cacheControl: '0',
    });
    expect(rpc).toHaveBeenCalledWith('set_my_photo', { path: NEW });
    expect(rememberPhoto).toHaveBeenCalledWith(NEW, expect.any(Blob));
    expect(queryClient.getQueryData<{ photoPath: string }>(clientKey('me'))?.photoPath).toBe(NEW);
    // Its URL is ready before Me names it (no empty frame), and the old one is let go.
    expect(queryClient.getQueryData(photoKey(NEW))).toBe(`blob:${NEW}`);
    expect(forgetOwnPhotosInMemory).toHaveBeenCalledWith(NEW);
    await vi.waitFor(() => {
      expect(remove).toHaveBeenCalledWith([BEFORE]);
    });
  });

  it('says what is wrong with a file before trying', async () => {
    expect(await savePhoto(picture('application/pdf'))).toBe('not-image');
    expect(await savePhoto(picture('image/png', 41 * 1024 * 1024))).toBe('too-big');
    expect(upload).not.toHaveBeenCalled();
  });

  it('waits for a connection, and says so', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await savePhoto(picture())).toBe('offline');
    expect(upload).not.toHaveBeenCalled();
  });

  it('a refused upload changes nothing', async () => {
    bitmap(600, 600);
    fakeCanvas();
    upload.mockResolvedValue({ error: { statusCode: '403', status: 403 } });
    expect(await savePhoto(picture())).toBe('failed');
    expect(rpc).not.toHaveBeenCalled();
    // No answer, online: it didn't work (never "You're offline" when the device isn't).
    upload.mockResolvedValue({ error: { status: 0 } });
    expect(await savePhoto(picture())).toBe('failed');
  });

  it('an upload with no answer in 30 seconds counts as not saved, not offline', async () => {
    bitmap(600, 600);
    fakeCanvas();
    vi.useFakeTimers();
    try {
      upload.mockReturnValue(new Promise(() => undefined));
      const saving = savePhoto(picture());
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await saving).toBe('failed');
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a photo the database refuses is removed again, and the old one stays', async () => {
    bitmap(600, 600);
    fakeCanvas();
    rpcAnswer.mockReturnValue({ data: null, error: { code: '22023' }, status: 400 });
    expect(await savePhoto(picture())).toBe('failed');
    await vi.waitFor(() => {
      expect(remove).toHaveBeenCalledWith([NEW]);
    });
    expect(queryClient.getQueryData<{ photoPath: string }>(clientKey('me'))?.photoPath).toBe(BEFORE);
  });

  it('with no answer from the database, the file stays (it may be their photo now) and Me asks again', async () => {
    bitmap(600, 600);
    fakeCanvas();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    rpcAnswer.mockReturnValue({ data: null, error: { message: 'Failed to fetch' }, status: 0 });
    expect(await savePhoto(picture())).toBe('failed');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: clientKey('me') });
    rpcAnswer.mockImplementation(() => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      return { data: null, error: { message: 'Failed to fetch' }, status: 0 };
    });
    expect(await savePhoto(picture())).toBe('offline');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(remove).not.toHaveBeenCalled();
    expect(rememberPhoto).not.toHaveBeenCalled();
  });

  it('opens a large picture no wider than it needs, and a panorama by its height', async () => {
    fakeCanvas();
    const big = () => picture('image/jpeg', 9 * 1024 * 1024);
    const opened = resizingBitmap(8064, 6048);
    expect(await makePhoto(big())).not.toBeNull();
    expect(opened).toHaveBeenCalledOnce();
    expect(opened.mock.calls[0]?.[1]).toMatchObject({ imageOrientation: 'from-image', resizeWidth: 1536 });
    // A smaller file opens as it is (a small picture is never scaled up).
    const small = resizingBitmap(300, 400);
    expect(await makePhoto(picture())).not.toBeNull();
    expect(small.mock.calls[0]?.[1]).toEqual({ imageOrientation: 'from-image' });
    const wide = resizingBitmap(12000, 2000);
    const { drawn } = fakeCanvas();
    expect(await makePhoto(big())).not.toBeNull();
    expect(wide.mock.calls.map((c) => c[1])).toMatchObject([{ resizeWidth: 1536 }, { resizeHeight: 512 }]);
    // The centred square of the 3072 × 512 picture, at 512 a side.
    expect(drawn[0]?.slice(1)).toEqual([1280, 0, 512, 512, 0, 0, 512, 512]);
  });

  it('a first photo removes nothing', async () => {
    bitmap(600, 600);
    fakeCanvas();
    rpcAnswer.mockReturnValue({ data: null, error: null, status: 200 });
    expect(await savePhoto(picture())).toBe('saved');
    expect(remove).not.toHaveBeenCalled();
  });

  it('a file the device can’t open says so; signed out, nothing is tried', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('bad')));
    imageDecode(() => Promise.reject(new Error('bad')));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    expect(await savePhoto(picture())).toBe('not-image');
    me = null;
    expect(await savePhoto(picture())).toBe('failed');
    expect(upload).not.toHaveBeenCalled();
  });

  it('an upload that throws counts as not saved', async () => {
    bitmap(600, 600);
    fakeCanvas();
    upload.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await savePhoto(picture())).toBe('failed');
  });
});

describe('removePhoto', () => {
  it('clears the photo, forgets the device’s copy and removes the file', async () => {
    expect(await removePhoto()).toBe('removed');
    expect(rpc).toHaveBeenCalledWith('set_my_photo', { path: null });
    expect(forgetOwnPhoto).toHaveBeenCalledOnce();
    expect(queryClient.getQueryData<{ photoPath: string | null }>(clientKey('me'))?.photoPath).toBeNull();
    await vi.waitFor(() => {
      expect(remove).toHaveBeenCalledWith([BEFORE]);
    });
  });

  it('offline or refused, the photo stays', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await removePhoto()).toBe('offline');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    rpcAnswer.mockReturnValue({ data: null, error: { code: '42501' }, status: 403 });
    expect(await removePhoto()).toBe('failed');
    rpcAnswer.mockReturnValue({ data: null, error: { message: 'Failed to fetch' }, status: 0 });
    expect(await removePhoto()).toBe('failed');
    expect(forgetOwnPhoto).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<{ photoPath: string }>(clientKey('me'))?.photoPath).toBe(BEFORE);
  });
});
