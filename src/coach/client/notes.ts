import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';

/** A private note of the coach's about a client (never read by the client). */
export interface CoachNote {
  id: number;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export const NOTE_MAX = 4000;

class NotesFailed extends Error {
  constructor(what: string) {
    super(`Coach notes: couldn't ${what}`);
    this.name = 'NotesFailed';
  }
}

// Off the ['coach'] key: the roster's pulses refresh everything under it, and notes change only
// when the coach writes one here.
const notesKey = (clientId: string) => ['coach-notes', clientId] as const;

export function useCoachNotes(clientId: string) {
  return useQuery({
    queryKey: notesKey(clientId),
    queryFn: async (): Promise<CoachNote[]> => {
      const sb = await supabase();
      const res = await sb
        .from('coach_notes')
        .select('id, body, created_at, updated_at')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .overrideTypes<
          { id: number; body: string; created_at: string; updated_at: string }[],
          { merge: false }
        >();
      if (res.error) throw new NotesFailed('load');
      return res.data.map((r) => ({
        id: r.id,
        body: r.body,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },
    networkMode: 'online',
  });
}

/**
 * Adds a note in the coach's own name (RLS checks it is theirs, at AAL2, while coaching is open),
 * with the programme it was written during. Nothing is queued: offline it fails at once, so a
 * note shown is a note kept. `writeId` stays the same while the coach retries the same text, so a
 * save whose answer was lost lands once (the second is a duplicate key, which means saved).
 */
export function useAddNote(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (n: { body: string; programmeId: string | null; writeId: string }) => {
      const sb = await supabase();
      const { data } = await sb.auth.getSession();
      const me = data.session?.user.id;
      if (!me) throw new NotesFailed('save (signed out)');
      const { error } = await sb.from('coach_notes').insert({
        coach_id: me,
        client_generated_id: n.writeId,
        client_id: clientId,
        programme_id: n.programmeId,
        body: n.body,
      });
      if (error && error.code !== '23505') throw new NotesFailed('save');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notesKey(clientId) }),
  });
}

export function useDeleteNote(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (id: number) => {
      const sb = await supabase();
      const { error, count } = await sb.from('coach_notes').delete({ count: 'exact' }).eq('id', id);
      // RLS hides what can't be deleted (an ended link's), so nothing deleted is a refusal too.
      if (error || count === 0) throw new NotesFailed('delete');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notesKey(clientId) }),
  });
}
