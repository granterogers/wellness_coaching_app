import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { Practice, PracticeRow } from '@/shared/library';
import { isPracticeType } from '@/shared/practice';

// Off the ['coach'] key: the roster's pulses refresh everything under it, and the library changes
// only when the coach writes here.
export const LIBRARY_KEY = ['coach-library'] as const;

const COLUMNS =
  'id, type, title_en, title_es, instructions_en, instructions_es, duration_min, media_url, is_template, ' +
  'archived_at, programme_items(programmes(status))';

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
  programme_items: { programmes: { status: string } | null }[];
};

export class LibraryFailed extends Error {
  constructor(
    what: string,
    /** The database refused it for a reason the page can name. */
    readonly reason: 'inUse' | 'used' | 'network' | null = null,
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
export function useSavePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      id,
      isNew,
      row,
      changesFixed,
    }: {
      id: string;
      isNew: boolean;
      row: PracticeRow;
      changesFixed: boolean;
    }): Promise<void> => {
      const sb = await supabase();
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
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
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
    mutationFn: async (id: string) => {
      const sb = await supabase();
      const res = await sb.from('practices').delete({ count: 'exact' }).eq('id', id);
      if (res.error?.code === '23503') throw new LibraryFailed('delete', 'used');
      if (!res.error && res.count === 1) return;
      // Refused, lost on the way back, or nothing deleted: done if the practice is gone.
      const left = await sb.from('practices').select('id').eq('id', id);
      if (left.error || left.data.length > 0) throw new LibraryFailed('delete');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}
