/**
 * Profile photos (DECISIONS 2026-12-29): the pure parts. A photo is made on the device: the
 * centred square of the picture chosen, at most 512 × 512, as a JPEG (no EXIF, so no location),
 * stored as `{user id}/{uuid}.jpg` in the private profile-photos bucket. With none, the person's
 * initial shows.
 */

/** The bucket (supabase/migrations/20270125000000_profile_photos.sql). */
export const PHOTO_BUCKET = 'profile-photos';
/** The side of the square stored, in pixels. A smaller picture keeps its own size. */
export const PHOTO_SIDE = 512;
/** JPEG quality for the stored photo: about 30–80 KB for a face at 512. */
export const PHOTO_QUALITY = 0.85;
/** The bucket's limit, and the policy's: the made photo must fit. */
export const PHOTO_MAX_BYTES = 512 * 1024;
/** The largest picture the device is asked to open (a phone's camera makes far less). */
export const SOURCE_MAX_BYTES = 40 * 1024 * 1024;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(`^(${UUID})/${UUID}\\.jpg$`);

/** The centred square of a `width` × `height` picture: where it starts and its side. */
export interface Crop {
  x: number;
  y: number;
  side: number;
}

export function squareCrop(width: number, height: number): Crop {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const side = Math.min(w, h);
  return { x: Math.floor((w - side) / 2), y: Math.floor((h - side) / 2), side };
}

/** The stored photo's side: the crop's, at most PHOTO_SIDE (never scaled up). */
export function photoSide(crop: Crop): number {
  return Math.min(PHOTO_SIDE, crop.side);
}

/** Where a new photo goes: the person's own folder, a new name. */
export function photoPath(userId: string, id: string): string {
  return `${userId.toLowerCase()}/${id.toLowerCase()}.jpg`;
}

/** Whose photo a path is (its folder), or null when it isn't a name the app makes. */
export function photoOwner(path: string): string | null {
  return PATH.exec(path)?.[1] ?? null;
}

/** Why a chosen file can't become a photo, or null when it can be tried. */
export function fileProblem(file: { type: string; size: number }): 'not-image' | 'too-big' | null {
  // Some phones give no type for a picture from their library: let the decoder decide.
  if (file.type !== '' && !file.type.startsWith('image/')) return 'not-image';
  if (file.size > SOURCE_MAX_BYTES) return 'too-big';
  return null;
}

/**
 * The initial shown without a photo: the first letter of the name (a whole character, an accent
 * or a pair joined into one included), as a capital in the reader's language; empty for no name.
 */
export function initialOf(name: string | null | undefined, locale = 'en'): string {
  const trimmed = (name ?? '').trim();
  if (trimmed === '') return '';
  let first: string | undefined;
  if (typeof Intl.Segmenter === 'function') {
    first = new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(trimmed)[Symbol.iterator]().next()
      .value?.segment;
  }
  first ??= Array.from(trimmed)[0] ?? '';
  return first.toLocaleUpperCase(locale);
}
