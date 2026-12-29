import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fileProblem,
  initialOf,
  PHOTO_MAX_BYTES,
  PHOTO_SIDE,
  photoOwner,
  photoPath,
  photoSide,
  SOURCE_MAX_BYTES,
  squareCrop,
} from './photo';

const ME = '11111111-1111-4111-8111-000000000102';
const FILE = 'a1b2c3d4-0001-4000-8000-000000000001';
/** The database's check (app.photo_owner in 20270125000000_profile_photos.sql), copied to keep both in step. */
const DB_PATH =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;

describe('squareCrop', () => {
  it('takes the centred square of a landscape or portrait picture', () => {
    expect(squareCrop(4032, 3024)).toEqual({ x: 504, y: 0, side: 3024 });
    expect(squareCrop(3024, 4032)).toEqual({ x: 0, y: 504, side: 3024 });
    expect(squareCrop(512, 512)).toEqual({ x: 0, y: 0, side: 512 });
  });

  it('never leaves the picture, and is as large as it can be', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20000 }), fc.integer({ min: 1, max: 20000 }), (w, h) => {
        const c = squareCrop(w, h);
        expect(c.side).toBe(Math.min(w, h));
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.x + c.side).toBeLessThanOrEqual(w);
        expect(c.y + c.side).toBeLessThanOrEqual(h);
        // Centred: the margins either side differ by a pixel at most.
        expect(Math.abs(w - c.side - 2 * c.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(h - c.side - 2 * c.y)).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('reads a fractional or empty size as whole pixels, never negative', () => {
    expect(squareCrop(100.7, 50.2)).toEqual({ x: 25, y: 0, side: 50 });
    expect(squareCrop(0, 300)).toEqual({ x: 0, y: 150, side: 0 });
    expect(squareCrop(-5, 10)).toEqual({ x: 0, y: 5, side: 0 });
  });
});

describe('photoSide', () => {
  it('stores at most 512 a side, and never scales a small picture up', () => {
    expect(photoSide(squareCrop(4032, 3024))).toBe(PHOTO_SIDE);
    expect(photoSide(squareCrop(300, 400))).toBe(300);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20000 }), fc.integer({ min: 1, max: 20000 }), (w, h) => {
        const side = photoSide(squareCrop(w, h));
        expect(side).toBeLessThanOrEqual(PHOTO_SIDE);
        expect(side).toBeLessThanOrEqual(Math.min(w, h));
        expect(side).toBeGreaterThan(0);
      }),
    );
  });

  it('a 512 × 512 JPEG fits the bucket many times over even uncompressed at 2 bits a pixel', () => {
    expect((PHOTO_SIDE * PHOTO_SIDE * 2) / 8).toBeLessThan(PHOTO_MAX_BYTES);
  });
});

describe('photo paths', () => {
  it('a new photo goes in the person’s own folder, named as the database accepts', () => {
    expect(photoPath(ME, FILE)).toBe(`${ME}/${FILE}.jpg`);
    expect(photoPath(ME.toUpperCase(), FILE.toUpperCase())).toMatch(DB_PATH);
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), (user, id) => {
        const path = photoPath(user, id);
        expect(path).toMatch(DB_PATH);
        expect(photoOwner(path)).toBe(user.toLowerCase());
      }),
    );
  });

  it('only names the app makes have an owner', () => {
    expect(photoOwner(`${ME}/${FILE}.jpg`)).toBe(ME);
    expect(photoOwner(`${ME}/me.jpg`)).toBeNull();
    expect(photoOwner(`${ME}/${FILE}.png`)).toBeNull();
    expect(photoOwner(`${ME}/x/${FILE}.jpg`)).toBeNull();
    expect(photoOwner(`../${ME}/${FILE}.jpg`)).toBeNull();
    expect(photoOwner('')).toBeNull();
  });
});

describe('fileProblem', () => {
  it('takes any picture, from the camera or the library, typed or not', () => {
    expect(fileProblem({ type: 'image/jpeg', size: 3_000_000 })).toBeNull();
    expect(fileProblem({ type: 'image/heic', size: 2_000_000 })).toBeNull();
    expect(fileProblem({ type: '', size: 2_000_000 })).toBeNull();
  });

  it('says what is wrong with anything else', () => {
    expect(fileProblem({ type: 'application/pdf', size: 1000 })).toBe('not-image');
    expect(fileProblem({ type: 'video/mp4', size: 1000 })).toBe('not-image');
    expect(fileProblem({ type: 'image/png', size: SOURCE_MAX_BYTES + 1 })).toBe('too-big');
    expect(fileProblem({ type: 'image/png', size: SOURCE_MAX_BYTES })).toBeNull();
  });
});

describe('initialOf', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is the first letter of the name, as a capital', () => {
    expect(initialOf('Ana López')).toBe('A');
    expect(initialOf('  lucía')).toBe('L');
    expect(initialOf('Ñuño', 'es')).toBe('Ñ');
  });

  it('keeps a letter and its accent together, whichever way it was typed', () => {
    // "é" typed as e + a combining acute accent.
    expect(initialOf('e\u0301mile')).toBe('E\u0301');
  });

  it('is empty for no name', () => {
    expect(initialOf('')).toBe('');
    expect(initialOf('   ')).toBe('');
    expect(initialOf(null)).toBe('');
    expect(initialOf(undefined)).toBe('');
  });

  it('is one visible character for any name', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (name) => {
        const initial = initialOf(name);
        if (name.trim() === '') expect(initial).toBe('');
        else expect(initial.length).toBeGreaterThan(0);
      }),
    );
  });

  it('still gives a letter where the browser can’t split text into characters', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    expect(initialOf('ana')).toBe('A');
    expect(initialOf('😀 smile')).toBe('😀');
  });
});
