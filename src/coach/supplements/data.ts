import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { SupplementDay, SupplementRowOut } from '@/shared/supplements';
import { LibraryFailed, LIBRARY_KEY } from '../library/data';
import { COACH_KEY } from '../roster/data';

/**
 * The coach's supplements (DECISIONS 2026-12-23): practices of type `supplement`, kept apart from
 * the practice library's list. Under the library's key, so a library write refreshes them too.
 */
export const SUPPLEMENTS_KEY = [...LIBRARY_KEY, 'supplements'] as const;

export type Supplement = {
  id: string;
  titleEn: string;
  titleEs: string;
  /** The usual amount in each language, which a programme starts from. */
  amountEn: string;
  amountEs: string;
  noteEn: string;
  noteEs: string;
  archivedAt: string | null;
  /** A programme has it (so it is archived, not deleted). */
  used: boolean;
};

type Row = {
  id: string;
  type: string;
  title_en: string;
  title_es: string;
  instructions_en: string;
  instructions_es: string;
  amount_en: string | null;
  amount_es: string | null;
  archived_at: string | null;
  programme_items: { id: string }[] | null;
};

const COLUMNS =
  'id, type, title_en, title_es, instructions_en, instructions_es, amount_en, amount_es, archived_at, programme_items(id)';

export function useSupplements() {
  return useQuery({
    queryKey: SUPPLEMENTS_KEY,
    queryFn: async (): Promise<Supplement[]> => {
      const coach = localUserId();
      if (coach === null) throw new LibraryFailed('load supplements (signed out)');
      const sb = await supabase();
      const res = await sb
        .from('practices')
        .select(COLUMNS)
        .eq('coach_id', coach)
        .eq('type', 'supplement')
        .order('title_en')
        .overrideTypes<Row[], { merge: false }>();
      if (res.error) throw new LibraryFailed('load supplements');
      return res.data.flatMap((r) =>
        r.type === 'supplement' && typeof r.amount_en === 'string' && typeof r.amount_es === 'string'
          ? [
              {
                id: r.id,
                titleEn: r.title_en,
                titleEs: r.title_es,
                amountEn: r.amount_en,
                amountEs: r.amount_es,
                noteEn: r.instructions_en,
                noteEs: r.instructions_es,
                archivedAt: r.archived_at,
                used: (r.programme_items ?? []).length > 0,
              },
            ]
          : [],
      );
    },
    networkMode: 'online',
  });
}

export const supplementTitle = (s: Pick<Supplement, 'titleEn' | 'titleEs'>, language: string) =>
  language.startsWith('es') ? s.titleEs : s.titleEn;

/**
 * Adds a supplement or changes one, as the practice library does: nothing queued, a new one with an
 * id made on the device so a save sent again lands once.
 */
export function useSaveSupplement() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, isNew, row }: { id: string; isNew: boolean; row: SupplementRowOut }) => {
      const sb = await supabase();
      if (isNew) {
        const coach = localUserId();
        if (coach === null) throw new LibraryFailed('add a supplement (signed out)');
        const res = await sb.from('practices').insert({ ...row, id, coach_id: coach });
        if (!res.error) return;
        if (res.error.code !== '23505')
          throw new LibraryFailed('add a supplement', res.error.code ? null : 'network');
      }
      // The type never changes on an existing row (practices_kind_fixed), so it isn't sent.
      const change: Partial<SupplementRowOut> = { ...row };
      delete change.type;
      const res = await sb.from('practices').update(change, { count: 'exact' }).eq('id', id);
      if (res.error) throw new LibraryFailed('save a supplement', res.error.code ? null : 'network');
      if (res.count !== 1) throw new LibraryFailed('save a supplement');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  });
}

/**
 * A client's supplements day by day (supplement_days, at most 31 days): what the programme page's
 * "taken 5 of 7 days" counts. Under the coach's key, so the roster's pulses refresh it.
 */
export function useSupplementDays(clientId: string, from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: [...COACH_KEY, 'supplement-days', clientId, from, to],
    queryFn: async (): Promise<SupplementDay[]> => {
      const sb = await supabase();
      const res = await sb.rpc('supplement_days', { client: clientId, from_date: from, to_date: to });
      if (res.error) throw new Error('Supplements: couldn’t load the days');
      return (res.data ?? []) as SupplementDay[];
    },
    enabled,
    networkMode: 'online',
  });
}
