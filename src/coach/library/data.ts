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
    readonly reason: 'inUse' | 'used' | null = null,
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
 * Adds a practice (no id) or changes one. Nothing is queued: offline it fails at once, so what the
 * library shows is what was kept. A type or length change on a practice a started programme uses is
 * refused by the database (`practices_guard`, 23514), and named.
 */
export function useSavePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, row }: { id: string | null; row: PracticeRow }): Promise<string> => {
      const sb = await supabase();
      if (id === null) {
        const coach = localUserId();
        if (coach === null) throw new LibraryFailed('add (signed out)');
        const res = await sb
          .from('practices')
          .insert({ ...row, coach_id: coach })
          .select('id')
          .single<{ id: string }>();
        if (res.error) throw new LibraryFailed('add');
        return res.data.id;
      }
      const res = await sb.from('practices').update(row, { count: 'exact' }).eq('id', id);
      if (res.error) throw new LibraryFailed('save', res.error.code === '23514' ? 'inUse' : null);
      // RLS hides a practice that isn't the coach's: nothing changed is a refusal too.
      if (res.count === 0) throw new LibraryFailed('save');
      return id;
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
      if (res.error || res.count === 0) throw new LibraryFailed(archive ? 'archive' : 'restore');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}

/** Deletes a practice no programme has used; one in any programme is refused (23503) and named. */
export function useDeletePractice() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => {
      const sb = await supabase();
      const res = await sb.from('practices').delete({ count: 'exact' }).eq('id', id);
      if (res.error) throw new LibraryFailed('delete', res.error.code === '23503' ? 'used' : null);
      if (res.count === 0) throw new LibraryFailed('delete');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}
