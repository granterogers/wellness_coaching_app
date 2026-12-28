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
/** From how many characters the note shows how many are left. */
export const NOTE_COUNT_FROM = 3600;

/** A note's length as the database counts it (characters, not UTF-16 units), once trimmed. */
export const noteLength = (text: string) => Array.from(text.trim()).length;

class NotesFailed extends Error {
  constructor(what: string) {
    super(`Coach notes: couldn't ${what}`);
    this.name = 'NotesFailed';
  }
}

// Under the ['coach'] key, so the roster's pulses refresh them with the rest of the client's page.
const notesKey = (clientId: string) => ['coach', 'notes', clientId] as const;

// The coach may have the client open in two tabs (or windows side by side): a note written or
// deleted in one is fetched again in the others at once. Coming back to a tab fetches them too
// (staleTime 0, so the focus refetch always runs).
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('grw-coach-notes');
(channel as { unref?: () => void } | null)?.unref?.(); // Node (tests) only: don't hold the process
if (channel)
  channel.onmessage = (event: MessageEvent) => {
    if (typeof event.data === 'string')
      void queryClient.invalidateQueries({ queryKey: notesKey(event.data) });
  };

function changed(clientId: string) {
  channel?.postMessage(clientId);
  return queryClient.invalidateQueries({ queryKey: notesKey(clientId) });
}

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
    staleTime: 0,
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
    onSettled: () => changed(clientId),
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
    onSettled: () => changed(clientId),
  });
}
