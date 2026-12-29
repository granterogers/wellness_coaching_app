import { localUserId } from '@/adapters/auth';
import { forgetOwnPhoto, rememberPhoto } from '@/adapters/photos';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import {
  fileProblem,
  PHOTO_BUCKET,
  PHOTO_MAX_BYTES,
  PHOTO_QUALITY,
  photoPath,
  photoSide,
  squareCrop,
} from '@/shared/photo';
import type { MeData } from './data';

/**
 * Adding, changing and removing the client's profile photo (DECISIONS 2026-12-29). Loaded only when
 * a photo is chosen or removed, so none of it is in the app's first load.
 *
 * The photo is made here, on the device: the centred square of the picture, at most 512 × 512,
 * drawn onto a canvas and saved as a JPEG. Drawing keeps only the pixels, so the camera's EXIF
 * (location included) never leaves the phone, and the upload is a few tens of KB. It goes into the
 * client's own folder under a new name; `set_my_photo` then makes it their photo (Postgres checks
 * the file is theirs and has landed) and names the one it replaced, whose file is removed here (or
 * by the hourly purge, if that fails).
 */
export type PhotoResult = 'saved' | 'removed' | 'not-image' | 'too-big' | 'offline' | 'failed';

/** A save with no answer by then counts as not done. */
export const PHOTO_TIMEOUT_MS = 30_000;
/** A second, smaller try when the first JPEG is over the limit (a very detailed picture). */
const FALLBACK_QUALITY = 0.7;

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

/** Opens the picture the right way up (EXIF orientation applied), or null when it isn't one. */
async function decode(file: Blob): Promise<Decoded | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => {
          bitmap.close();
        },
      };
    } catch {
      // Some browsers open more kinds of picture through an <img> (HEIC on Safari): try that.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
}

/** The photo to store: a JPEG square at most 512 a side, or null when the file can't make one. */
export async function makePhoto(file: Blob): Promise<Blob | null> {
  const picture = await decode(file);
  if (!picture) return null;
  try {
    const crop = squareCrop(picture.width, picture.height);
    const side = photoSide(crop);
    if (side === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // A transparent picture (a PNG) sits on white, not the black a JPEG would give it.
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture.source, crop.x, crop.y, crop.side, crop.side, 0, 0, side, side);
    for (const quality of [PHOTO_QUALITY, FALLBACK_QUALITY]) {
      const blob = await toJpeg(canvas, quality);
      // A browser that can't make a JPEG gives a PNG instead: never sent.
      if (!blob || blob.type !== 'image/jpeg') return null;
      if (blob.size <= PHOTO_MAX_BYTES) return blob;
    }
    return null;
  } finally {
    picture.close();
  }
}

/** Me shows the new photo (or none) at once, then reloads the server's view. */
function showPath(path: string | null): void {
  const key = clientKey('me');
  queryClient.setQueryData<MeData>(key, (d) => d && { ...d, photoPath: path });
  void queryClient.invalidateQueries({ queryKey: key });
}

/** Read afresh each time (it changes while a save is under way). */
const online = () => navigator.onLine;

const noAnswer = (error: unknown) =>
  !navigator.onLine ||
  (typeof error === 'object' && error !== null && 'status' in error && error.status === 0);

async function removeFile(path: string | null): Promise<void> {
  if (!path) return;
  const sb = await supabase();
  // Best effort: a file left behind is removed by the purge once nothing names it.
  await sb.storage
    .from(PHOTO_BUCKET)
    .remove([path])
    .catch(() => undefined);
}

/** Makes the picture into the client's photo and saves it. */
export async function savePhoto(file: File): Promise<PhotoResult> {
  const problem = fileProblem(file);
  if (problem) return problem;
  const userId = localUserId();
  if (!userId) return 'failed';
  if (!navigator.onLine) return 'offline';
  const photo = await makePhoto(file).catch(() => null);
  if (!photo) return 'not-image';
  const path = photoPath(userId, crypto.randomUUID());
  try {
    const sb = await supabase();
    const bucket = sb.storage.from(PHOTO_BUCKET);
    const uploaded = await bucket.upload(path, photo, {
      contentType: 'image/jpeg',
      upsert: false,
      cacheControl: '31536000',
    });
    if (uploaded.error) return noAnswer(uploaded.error) ? 'offline' : 'failed';
    const set = await sb.rpc('set_my_photo', { path }).abortSignal(AbortSignal.timeout(PHOTO_TIMEOUT_MS));
    if (set.error) {
      // Not made their photo: the file goes (or the purge takes it).
      void removeFile(path);
      return set.status === 0 ? 'offline' : 'failed';
    }
    await rememberPhoto(path, photo);
    showPath(path);
    const before = typeof set.data === 'string' && set.data !== path ? set.data : null;
    void removeFile(before);
    return 'saved';
  } catch {
    return online() ? 'failed' : 'offline';
  }
}

/** The client's initial shows again; the photo's file goes. */
export async function removePhoto(): Promise<PhotoResult> {
  if (!navigator.onLine) return 'offline';
  try {
    const sb = await supabase();
    const set = await sb
      .rpc('set_my_photo', { path: null })
      .abortSignal(AbortSignal.timeout(PHOTO_TIMEOUT_MS));
    if (set.error) return set.status === 0 ? 'offline' : 'failed';
    showPath(null);
    await forgetOwnPhoto();
    void removeFile(typeof set.data === 'string' ? set.data : null);
    return 'removed';
  } catch {
    return online() ? 'failed' : 'offline';
  }
}
