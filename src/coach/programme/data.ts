import { useMutation, useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import { CADENCES, TIMES_OF_DAY, type ScheduleItem, type ScheduleProgramme } from '@/shared/cadence';
import { editorItems, type ItemRow } from '@/shared/programme';
import {
  isSupplementTime,
  SUPPLEMENT_CADENCES,
  type SupplementCadence,
  type SupplementItemRow,
  type SupplementTime,
} from '@/shared/supplements';
import { asLocalDate, type LocalDate } from '@/shared/time';
import { LIBRARY_KEY } from '../library/data';
import { COACH_KEY } from '../roster/data';

// Off the ['coach'] key, like the library: the roster's pulses refresh everything under it, and a
// programme changes only when the coach writes here.
export const PROGRAMMES_KEY = ['coach-programmes'] as const;
export const programmesKey = (clientId: string) => [...PROGRAMMES_KEY, clientId] as const;

export type EditorProgramme = ScheduleProgramme & { title: string };

/**
 * A supplement in a programme (DECISIONS 2026-12-23): an item with an amount (in each language) and
 * its own times.
 */
export type EditorSupplement = Omit<ScheduleItem, 'cadence' | 'timeOfDay' | 'timesPerWeek'> & {
  cadence: SupplementCadence;
  timeOfDay: SupplementTime;
  amountEn: string;
  amountEs: string;
};

export interface ClientProgrammes {
  programmes: EditorProgramme[];
  /** The practices: what counts. */
  items: ScheduleItem[];
  /** The supplements, apart: they never count, and have their own list. */
  supplements: EditorSupplement[];
}

const COLUMNS =
  'id, title, starts_on, ends_on, status, programme_items(id, practice_id, cadence, days_of_week, ' +
  'times_per_week, time_of_day, sort_order, valid_from, valid_to, amount_en, amount_es, ' +
  'practices(type))';

type Row = {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string;
  status: string;
  programme_items: {
    id: string;
    practice_id: string;
    cadence: string;
    days_of_week: number[] | null;
    times_per_week: number | null;
    time_of_day: string;
    sort_order: number;
    valid_from: string;
    valid_to: string | null;
    amount_en?: string | null;
    amount_es?: string | null;
    practices?: { type: string } | null;
  }[];
};

export class ProgrammeFailed extends Error {
  constructor(
    what: string,
    /**
     * network: no answer came back (it may have saved); refused: the database said no (it changed
     * meanwhile, or a rule); auth: the sign-in has run out.
     */
    readonly reason: FailReason = null,
  ) {
    super(`Programme editor: couldn't ${what}`);
    this.name = 'ProgrammeFailed';
  }
}

export type FailReason = 'network' | 'refused' | 'auth' | null;

function reasonOf(error: { code?: string } | null): FailReason {
  if (error === null) return null;
  if (!error.code) return 'network';
  // The sign-in has expired or isn't valid: nothing was refused about the programme.
  if (error.code.startsWith('PGRST30')) return 'auth';
  return ['23514', '42501', '23505', '23503', 'P0001'].includes(error.code) ? 'refused' : null;
}

const STATUSES = ['draft', 'active', 'ended'] as const;
const isOneOf = <T extends string>(list: readonly T[], v: string): v is T =>
  (list as readonly string[]).includes(v);

/** The client's programmes, the coach's own, every status, with every version of their items. */
export async function loadProgrammes(clientId: string): Promise<ClientProgrammes> {
  const coach = localUserId();
  if (coach === null) throw new ProgrammeFailed('load (signed out)');
  const sb = await supabase();
  const res = await sb
    .from('programmes')
    .select(COLUMNS)
    .eq('coach_id', coach)
    .eq('client_id', clientId)
    .order('starts_on')
    .overrideTypes<Row[], { merge: false }>();
  if (res.error) throw new ProgrammeFailed('load', reasonOf(res.error));
  const programmes: EditorProgramme[] = [];
  const items: ScheduleItem[] = [];
  const supplements: EditorSupplement[] = [];
  for (const p of res.data) {
    if (!isOneOf(STATUSES, p.status)) continue;
    programmes.push({
      id: p.id,
      title: p.title,
      status: p.status,
      startsOn: asLocalDate(p.starts_on),
      endsOn: asLocalDate(p.ends_on),
    });
    for (const i of p.programme_items) {
      if (i.practices?.type === 'supplement') {
        if (!isOneOf(SUPPLEMENT_CADENCES, i.cadence) || !isSupplementTime(i.time_of_day)) continue;
        supplements.push({
          id: i.id,
          programmeId: p.id,
          practiceId: i.practice_id,
          cadence: i.cadence,
          daysOfWeek: i.days_of_week,
          timeOfDay: i.time_of_day,
          amountEn: i.amount_en ?? '',
          amountEs: i.amount_es ?? '',
          sortOrder: i.sort_order,
          validFrom: asLocalDate(i.valid_from),
          validTo: i.valid_to === null ? null : asLocalDate(i.valid_to),
        });
        continue;
      }
      if (!isOneOf(CADENCES, i.cadence) || !isOneOf(TIMES_OF_DAY, i.time_of_day)) continue;
      items.push({
        id: i.id,
        programmeId: p.id,
        practiceId: i.practice_id,
        cadence: i.cadence,
        daysOfWeek: i.days_of_week,
        timesPerWeek: i.times_per_week,
        timeOfDay: i.time_of_day,
        sortOrder: i.sort_order,
        validFrom: asLocalDate(i.valid_from),
        validTo: i.valid_to === null ? null : asLocalDate(i.valid_to),
      });
    }
  }
  return { programmes, items, supplements };
}

export function useProgrammes(clientId: string) {
  return useQuery({
    queryKey: programmesKey(clientId),
    queryFn: () => loadProgrammes(clientId),
    networkMode: 'online',
  });
}

/**
 * After any write, success or not: the editor shows what the database holds, and the pages that
 * read programmes (the roster, the client's page, the library's "in use") catch up.
 */
function settle(clientId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: programmesKey(clientId) }),
    queryClient.invalidateQueries({ queryKey: COACH_KEY }),
    queryClient.invalidateQueries({ queryKey: LIBRARY_KEY }),
  ]);
}

export type ProgrammeDetails = { title: string; starts_on: string; ends_on: string };

/**
 * Writes a new draft, or a programme's title and dates. Nothing is queued: offline it fails at
 * once. A new draft carries an id made on the device, so a save sent again after a lost answer
 * lands once (the duplicate key means the first landed; the details are then written over it).
 */
export function useSaveProgramme(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      id,
      isNew,
      details,
      before,
    }: {
      id: string;
      isNew: boolean;
      details: ProgrammeDetails;
      /** The details as the editor shows them, for an existing programme. */
      before?: ProgrammeDetails;
    }) => {
      const sb = await supabase();
      if (isNew) {
        const coach = localUserId();
        if (coach === null) throw new ProgrammeFailed('add (signed out)');
        const res = await sb
          .from('programmes')
          .insert({ ...details, id, coach_id: coach, client_id: clientId });
        if (!res.error) return;
        if (res.error.code !== '23505') throw new ProgrammeFailed('add', reasonOf(res.error));
      }
      // Only what changed: a save that leaves the start alone doesn't take the link's lock
      // (programmes_lock_link) or move any practice.
      const changed = before
        ? Object.fromEntries(
            Object.entries(details).filter(([k, v]) => before[k as keyof ProgrammeDetails] !== v),
          )
        : details;
      if (Object.keys(changed).length === 0) return;
      const res = await sb.from('programmes').update(changed, { count: 'exact' }).eq('id', id);
      if (res.error) throw new ProgrammeFailed('save', reasonOf(res.error));
      if (res.count !== 1) throw new ProgrammeFailed('save', 'refused');
    },
    onSettled: () => settle(clientId),
  });
}

/** Deletes a draft. A failed or empty answer is checked: if the draft is gone, it is done. */
export function useDeleteDraft(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => {
      const sb = await supabase();
      const res = await sb.from('programmes').delete({ count: 'exact' }).eq('id', id);
      if (!res.error && res.count === 1) return;
      const left = await sb.from('programmes').select('id').eq('id', id);
      if (left.error) throw new ProgrammeFailed('delete', 'network');
      if (left.data.length > 0) throw new ProgrammeFailed('delete', reasonOf(res.error) ?? 'refused');
    },
    onSettled: () => settle(clientId),
  });
}

/** Starts a draft: it becomes the client's programme and the live one ends (start_programme). */
export function useStartProgramme(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => {
      const sb = await supabase();
      const res = await sb.rpc('start_programme', { programme: id });
      if (res.error) throw new ProgrammeFailed('start', reasonOf(res.error));
    },
    onSettled: () => settle(clientId),
  });
}

type AnyItemRow = ItemRow | SupplementItemRow;

function rpcArgs(item: string, newId: string, row: AnyItemRow) {
  return {
    // A supplement's amounts (a practice's change sends none, as before supplements).
    ...('amount_en' in row ? { amount_en: row.amount_en, amount_es: row.amount_es } : {}),
    item,
    new_id: newId,
    practice: row.practice_id,
    cadence: row.cadence,
    days_of_week: row.days_of_week,
    times_per_week: row.times_per_week,
    time_of_day: row.time_of_day,
  };
}

/**
 * Adds a practice to a programme, with an id made on the device. Sent again after a lost answer,
 * the duplicate key means the first landed; the form's values then go through the same change as
 * an edit (nothing if they are the same, a new version from tomorrow if it has started).
 */
export function useAddItem(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (v: {
      id: string;
      /** The new version's id, if a resend finds the item already started (kept per add). */
      reviseId: string;
      programmeId: string;
      row: AnyItemRow;
      sortOrder: number;
      validFrom: string;
    }) => {
      const sb = await supabase();
      const res = await sb.from('programme_items').insert({
        ...v.row,
        id: v.id,
        programme_id: v.programmeId,
        sort_order: v.sortOrder,
        valid_from: v.validFrom,
      });
      if (!res.error) return;
      if (res.error.code !== '23505') throw new ProgrammeFailed('add an item', reasonOf(res.error));
      const again = await sb.rpc('revise_programme_item', rpcArgs(v.id, v.reviseId, v.row));
      if (again.error) throw new ProgrammeFailed('add an item', reasonOf(again.error));
    },
    onSettled: () => settle(clientId),
  });
}

/**
 * Changes an item: in place until it starts, then a new version from tomorrow, which takes `newId`
 * (made on the device and kept while the form is open), so a change sent again lands once.
 */
export function useReviseItem(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, newId, row }: { id: string; newId: string; row: AnyItemRow }) => {
      const sb = await supabase();
      const res = await sb.rpc('revise_programme_item', rpcArgs(id, newId, row));
      if (res.error) throw new ProgrammeFailed('change an item', reasonOf(res.error));
      // The item that now holds the change: the same one, or its new version.
      return typeof res.data === 'string' ? res.data : id;
    },
    onSettled: () => settle(clientId),
  });
}

/**
 * Takes an item out: deleted before it starts, otherwise it stops after today. Sent again after a
 * lost answer, one that stops is already out (the database says so); one that was deleted is
 * checked: gone means done.
 */
export function useEndItem(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: string) => {
      const sb = await supabase();
      const res = await sb.rpc('end_programme_item', { item: id });
      if (!res.error) return;
      if (res.error.code === '42501') {
        const left = await sb.from('programme_items').select('id').eq('id', id);
        if (!left.error && left.data.length === 0) return;
      }
      throw new ProgrammeFailed('remove an item', reasonOf(res.error));
    },
    onSettled: () => settle(clientId),
  });
}

/**
 * Writes a new order: one update per item whose place changed. The list shows the new order at
 * once; if any update fails, the refetch puts back what the database holds. Moves go one at a time
 * (one scope per client), so a quick second press never mixes with the first, and the list is
 * refetched only after the last. A move queued behind one that failed isn't written: it was
 * worked out from an order the database never took.
 */
/** Per client: reorder failures so far (a move carries the count from when it was pressed). */
const reorders = new Map<string, { failures: number; error: Error | null; reloading: boolean }>();
const reorderState = (clientId: string) => {
  let state = reorders.get(clientId);
  if (!state) {
    state = { failures: 0, error: null, reloading: false };
    reorders.set(clientId, state);
  }
  return state;
};
/** What a move pressed now carries: it is written only if no move failed since. */
export const reorderTicket = (clientId: string) => reorderState(clientId).failures;

export function useReorder(clientId: string) {
  const mutationKey = ['programme-reorder', clientId];
  return useMutation({
    mutationKey,
    scope: { id: `programme-reorder-${clientId}` },
    networkMode: 'always',
    mutationFn: async ({
      updates,
      ticket,
    }: {
      programmeId: string;
      updates: { id: string; sortOrder: number }[];
      ticket: number;
    }) => {
      // Pressed before a move failed, or while the list reloads after one: it was worked out from
      // an order the database never took.
      const state = reorderState(clientId);
      if (state.reloading || ticket !== state.failures)
        throw state.error ?? new ProgrammeFailed('reorder', 'refused');
      const sb = await supabase();
      const results = await Promise.all(
        updates.map((u) =>
          sb.from('programme_items').update({ sort_order: u.sortOrder }, { count: 'exact' }).eq('id', u.id),
        ),
      );
      const failed = results.find((r) => r.error !== null || r.count !== 1);
      if (failed) throw new ProgrammeFailed('reorder', failed.error ? reasonOf(failed.error) : 'refused');
    },
    onMutate: async ({ updates }) => {
      await queryClient.cancelQueries({ queryKey: programmesKey(clientId) });
      const order = new Map(updates.map((u) => [u.id, u.sortOrder]));
      queryClient.setQueryData<ClientProgrammes>(
        programmesKey(clientId),
        (old) =>
          old && {
            ...old,
            items: old.items.map((i) => ({ ...i, sortOrder: order.get(i.id) ?? i.sortOrder })),
          },
      );
    },
    onError: (error, { ticket }) => {
      const state = reorderState(clientId);
      if (ticket === state.failures) {
        state.failures += 1;
        state.error = error;
      }
      state.reloading = true;
    },
    onSettled: async () => {
      if (queryClient.isMutating({ mutationKey }) > 1) return;
      try {
        await settle(clientId);
      } finally {
        reorderState(clientId).reloading = false;
      }
    },
  });
}

/**
 * Whether the editor shows `itemId` in the programmes held now. A write's promise settles once
 * its refetch has landed but before the page is drawn again, so this tells whether its row is
 * about to go.
 */
export function shownNow(clientId: string, programme: EditorProgramme, latest: LocalDate, itemId: string) {
  const data = queryClient.getQueryData<ClientProgrammes>(programmesKey(clientId));
  return (
    data !== undefined &&
    editorItems([...data.items, ...data.supplements], programme, latest).some((i) => i.id === itemId)
  );
}
