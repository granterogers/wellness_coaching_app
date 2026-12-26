import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { guideOf, type Practice, type PracticeRow } from '@/shared/library';
import { isPracticeType } from '@/shared/practice';

// Off the ['coach'] key: the roster's pulses refresh everything under it, and the library changes
// only when the coach writes here.
export const LIBRARY_KEY = ['coach-library'] as const;

const COLUMNS =
  'id, type, title_en, title_es, instructions_en, instructions_es, duration_min, media_url, is_template, ' +
  'archived_at, illustration, daypart, timer, breath_pattern, benefits_en, benefits_es, research, audio_path, ' +
  'programme_items(programmes(status))';

type Row = {
  id: string;
  type: string;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  duration_min: number;
  media_url: string | null;
  is_template: boolean;
  archived_at: string | null;
  illustration?: unknown;
  daypart?: unknown;
  timer?: unknown;
  breath_pattern?: unknown;
  benefits_en?: unknown;
  benefits_es?: unknown;
  research?: unknown;
  audio_path?: unknown;
  programme_items: { programmes: { status: string } | null }[];
};

export class LibraryFailed extends Error {
  constructor(
    what: string,
    /** The database refused it for a reason the page can name. */
    readonly reason: 'inUse' | 'used' | 'network' | 'upload' | null = null,
  ) {
    super(`Practice library: couldn't ${what}`);
    this.name = 'LibraryFailed';
  }
}

function practiceOf(r: Row): Practice | null {
  if (!isPracticeType(r.type)) return null;
  return {
    id: r.id,
    type: r.type,
    titleEn: r.title_en,
    titleEs: r.title_es,
    instructionsEn: r.instructions_en,
    instructionsEs: r.instructions_es,
    durationMin: r.duration_min,
    mediaUrl: r.media_url,
    isTemplate: r.is_template,
    archivedAt: r.archived_at,
    ...guideOf(r),
    inUse: r.programme_items.some((i) => i.programmes !== null && i.programmes.status !== 'draft'),
    used: r.programme_items.length > 0,
  };
}

/** The coach's own practices, current and archived, with whether programmes use them. */
export function usePractices() {
  return useQuery({
    queryKey: LIBRARY_KEY,
    queryFn: async (): Promise<Practice[]> => {
      const coach = localUserId();
      if (coach === null) throw new LibraryFailed('load (signed out)');
      const sb = await supabase();
      const res = await sb
        .from('practices')
        .select(COLUMNS)
        .eq('coach_id', coach)
        .overrideTypes<Row[], { merge: false }>();
      if (res.error) throw new LibraryFailed('load');
      return res.data.map(practiceOf).filter((p): p is Practice => p !== null);
    },
    networkMode: 'online',
  });
}

/**
 * Adds a practice or changes one. Nothing is queued: offline it fails at once, so what the library
 * shows is what was kept. A new practice carries an id made on the device (`id`, kept by the form
 * while it is open), so a save sent again after a lost answer lands once: the duplicate key means
 * the first one landed, and this one writes the same row over it.
 *
 * A type or length change on a practice a started programme uses is refused by the database
 * (`practices_guard`, 23514); `changesFixed` says the save changes either, so only then is a 23514
 * named as that (any other failed check is a plain failure).
 */
export const AUDIO_BUCKET = 'practice-audio';

/** A recording chosen in the form, with the path it goes to (made once, so a retry lands on it). */
export type NewRecording = { file: File; path: string; contentType: string };

/**
 * The recording goes up first, then the practice names it; only once that is kept does the old file
 * go (a replaced or removed one), and if the save fails the new file goes instead, so the bucket
 * holds the recordings practices name, and nothing a save left behind. Removing is best effort: a
 * file left over costs storage, never a client's access (only a practice's own path is signed).
 */
export function useSavePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      id,
      isNew,
      row,
      changesFixed,
      recording = null,
      storedAudio = [],
    }: {
      id: string;
      isNew: boolean;
      row: PracticeRow;
      changesFixed: boolean;
      /** A new file for this save, or null. */
      recording?: NewRecording | null;
      /**
       * The recordings this practice may still hold a file for: the one the form opened with, and
       * the one the library reads now (a save whose answer was lost may have changed it). Each that
       * the kept save no longer names is removed.
       */
      storedAudio?: readonly (string | null)[];
    }): Promise<void> => {
      const sb = await supabase();
      const bucket = sb.storage.from(AUDIO_BUCKET);
      if (recording) {
        const up = await bucket.upload(recording.path, recording.file, {
          contentType: recording.contentType,
          upsert: false,
        });
        if (up.error && !isDuplicate(up.error)) throw new LibraryFailed('upload', 'upload');
        row = { ...row, audio_path: recording.path };
      }
      try {
        await write(sb, { id, isNew, row, changesFixed });
      } catch (e) {
        if (recording && (await notNamed(sb, id, recording.path, e)))
          await bucket.remove([recording.path]).catch(() => undefined);
        throw e;
      }
      const gone = [...new Set(storedAudio)].filter((p): p is string => p !== null && p !== row.audio_path);
      if (gone.length > 0) await bucket.remove(gone).catch(() => undefined);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}

/** Storage's answer to an upload whose file is there already (an earlier try of the same save). */
function isDuplicate(error: { message: string }): boolean {
  const e = error as { message: string; statusCode?: unknown; error?: unknown };
  return (
    e.statusCode === '409' ||
    e.statusCode === 409 ||
    e.error === 'Duplicate' ||
    /already exists/i.test(e.message)
  );
}

/**
 * Whether a failed save's new file is named by no practice, so it can go. A refusal wrote nothing;
 * an answer that never came may have followed a write that committed, so the practice is read
 * first, and the file is kept unless it plainly names something else (a retry lands on it anyway).
 */
async function notNamed(
  sb: Awaited<ReturnType<typeof supabase>>,
  id: string,
  path: string,
  error: unknown,
): Promise<boolean> {
  if (!(error instanceof LibraryFailed) || error.reason !== 'network') return true;
  const now = await sb.from('practices').select('audio_path').eq('id', id);
  if (now.error) return false;
  const named = (now.data as { audio_path: unknown }[])[0]?.audio_path;
  return named !== path;
}

async function write(
  sb: Awaited<ReturnType<typeof supabase>>,
  { id, isNew, row, changesFixed }: { id: string; isNew: boolean; row: PracticeRow; changesFixed: boolean },
): Promise<void> {
  if (isNew) {
    const coach = localUserId();
    if (coach === null) throw new LibraryFailed('add (signed out)');
    const res = await sb.from('practices').insert({ ...row, id, coach_id: coach });
    if (!res.error) return;
    if (res.error.code !== '23505') throw new LibraryFailed('add', res.error.code ? null : 'network');
  }
  const res = await sb.from('practices').update(row, { count: 'exact' }).eq('id', id);
  if (res.error)
    throw new LibraryFailed(
      'save',
      // No code: the request never got an answer (offline, or the answer was lost).
      !res.error.code ? 'network' : res.error.code === '23514' && changesFixed ? 'inUse' : null,
    );
  // RLS hides a practice that isn't the coach's: nothing changed is a refusal too.
  if (res.count !== 1) throw new LibraryFailed('save');
}

/** A short-lived link to one of the coach's own recordings, to hear it in the editor. */
export async function recordingUrl(path: string): Promise<string | null> {
  const sb = await supabase();
  const res = await sb.storage.from(AUDIO_BUCKET).createSignedUrl(path, 600);
  return res.error ? null : res.data.signedUrl;
}

/** Archives a practice (no new programme can choose it) or brings it back. */
export function useArchivePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, archive }: { id: string; archive: boolean }) => {
      const sb = await supabase();
      const res = await sb
        .from('practices')
        .update({ archived_at: archive ? new Date().toISOString() : null }, { count: 'exact' })
        .eq('id', id);
      if (res.error || res.count !== 1) throw new LibraryFailed(archive ? 'archive' : 'restore');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}

/**
 * Deletes a practice no programme has used; one in any programme is refused (23503) and named.
 * A failed or empty answer is checked: if the practice is no longer there (the answer was lost
 * after the delete committed, or another tab deleted it), it is done.
 */
export function useDeletePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, audioPath = null }: { id: string; audioPath?: string | null }) => {
      const sb = await supabase();
      const res = await sb.from('practices').delete({ count: 'exact' }).eq('id', id);
      if (res.error?.code === '23503') throw new LibraryFailed('delete', 'used');
      if (res.error || res.count !== 1) {
        // Refused, lost on the way back, or nothing deleted: done if the practice is gone.
        const left = await sb.from('practices').select('id').eq('id', id);
        if (left.error || left.data.length > 0) throw new LibraryFailed('delete');
      }
      // Its recording goes with it (best effort, as on a save).
      if (audioPath)
        await sb.storage
          .from(AUDIO_BUCKET)
          .remove([audioPath])
          .catch(() => undefined);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}
