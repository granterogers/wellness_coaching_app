import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { loadPhoto, onPhotoDropped } from '@/adapters/photos';
import { initialOf } from '@/shared/photo';

/** A minute before a photo that couldn't be shown is asked for again; one that shows is kept. */
const NONE_STALE_MS = 60_000;

/** A photo's query key. */
export const photoKey = (path: string | null | undefined) => ['photo', path];

let wiredTo: QueryClient | null = null;
let unwire: () => void = () => undefined;
/** When the adapter lets go of a photo's URL, its query goes too (so nothing holds a dead URL). */
function wire(qc: QueryClient): void {
  if (wiredTo === qc) return;
  unwire();
  wiredTo = qc;
  unwire = onPhotoDropped((path) => {
    qc.removeQueries({ queryKey: photoKey(path), exact: true });
  });
}

/**
 * The photo at `path`, as a URL to show, null for none (or none this reader may see). Fetched only
 * while `enabled`. Kept in memory only (never `client` keys, so never written to disk here); the
 * person's own is kept on the device by the adapter.
 */
export function usePhoto(path: string | null | undefined, enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    wire(qc);
  }, [qc]);
  return useQuery({
    queryKey: photoKey(path),
    queryFn: () => loadPhoto(path as string),
    enabled: Boolean(path) && enabled,
    staleTime: (q) => (q.state.data === null ? NONE_STALE_MS : Infinity),
    retry: 1,
  });
}

/** True once `ref` is on screen, or at once where it can't be watched (or `lazy` is off). */
function useSeen(ref: RefObject<HTMLElement | null>, lazy: boolean): boolean {
  const [seen, setSeen] = useState(() => !lazy || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      // A screen's height ahead, so a photo is there by the time it scrolls into view.
      { rootMargin: '100% 0%' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
    };
  }, [ref, seen]);
  return seen;
}

export type AvatarSize = 'me' | 'detail' | 'roster';

/**
 * A person's photo, or their initial on a quiet tint while they have none (DECISIONS 2026-12-29).
 * Decoration: the name beside it says who it is, so it is hidden from assistive technology, and
 * the initial is drawn by CSS (no text node), so it adds no word or type size to the page. While
 * a photo is on its way, an empty disc holds its place (never the initial, then the photo).
 */
export function Avatar({
  name,
  photoPath,
  size,
  locale = 'en',
  lazy = false,
}: {
  name: string | null | undefined;
  photoPath: string | null | undefined;
  size: AvatarSize;
  locale?: string;
  /** Fetch the photo only once the avatar is near the screen (long lists). */
  lazy?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref, lazy);
  const photo = usePhoto(photoPath, seen);
  // A URL whose image failed to draw (revoked, or not a picture after all) shows the initial.
  const [broken, setBroken] = useState<string | null>(null);
  const url = photoPath ? photo.data : null;
  const src = url && url !== broken ? url : null;
  const waiting = !src && Boolean(photoPath) && (photo.fetchStatus === 'fetching' || !seen);
  const initial = src || waiting ? undefined : initialOf(name, locale);
  return (
    <span
      ref={ref}
      className={`avatar avatar-${size}`}
      data-initial={initial}
      data-photo={src ? '' : undefined}
      aria-hidden="true"
    >
      {src && (
        <img
          src={src}
          alt=""
          decoding="async"
          onError={() => {
            setBroken(src);
          }}
        />
      )}
    </span>
  );
}
