import { useMutation, useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { queryClient } from '@/app/queryClient';
import type { Session, SessionSource, SessionStatus } from '@/shared/sessions';

/** A session as the coach sees it, with their private note on it (never read by the client). */
export interface CoachSession extends Session {
  note: string | null;
}

export const SESSION_NOTE_MAX = 4000;

/** Why a write didn't land: the database's guard said no (`rule`), RLS hid the row, or the network. */
export class SessionWriteFailed extends Error {
  constructor(
    what: string,
    readonly reason: 'rule' | 'refused' | 'network',
  ) {
    super(`Sessions: couldn't ${what} (${reason})`);
    this.name = 'SessionWriteFailed';
  }
}

class SessionsFailed extends Error {
  constructor() {
    super("Sessions: couldn't load");
    this.name = 'SessionsFailed';
  }
}

// Off the ['coach'] key, as private notes are: sessions change here, or (later) through the sync.
// A status change on this page cancels sessions too, so it refreshes this key (manage.ts).
/** Every client's sessions, as one prefix: the roster's pulse refreshes them (roster/data.ts). */
export const SESSIONS_ROOT = ['coach-sessions'] as const;
export const sessionsKey = (clientId: string) => [...SESSIONS_ROOT, clientId] as const;

type NoteEmbed = { body: string } | { body: string }[] | null;
interface Row {
  id: string;
  starts_at: string;
  ends_at: string;
  status: SessionStatus;
  source: SessionSource;
  meeting_url: string | null;
  session_notes: NoteEmbed;
}

const noteOf = (n: NoteEmbed): string | null => (Array.isArray(n) ? (n[0]?.body ?? null) : (n?.body ?? null));

export function useClientSessions(clientId: string) {
  return useQuery({
    queryKey: sessionsKey(clientId),
    queryFn: async (): Promise<CoachSession[]> => {
      const sb = await supabase();
      const res = await sb
        .from('sessions')
        .select('id, starts_at, ends_at, status, source, meeting_url, session_notes(body)')
        .eq('client_id', clientId)
        .order('starts_at', { ascending: false })
        .overrideTypes<Row[], { merge: false }>();
      if (res.error) throw new SessionsFailed();
      return res.data.map((r) => ({
        id: r.id,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        status: r.status,
        source: r.source,
        meetingUrl: r.meeting_url,
        note: noteOf(r.session_notes),
      }));
    },
    networkMode: 'online',
  });
}

const reasonOf = (error: { code?: string } | null): 'rule' | 'refused' | 'network' =>
  error?.code === '23514' ? 'rule' : error?.code ? 'refused' : 'network';

async function myId(): Promise<string> {
  const sb = await supabase();
  const { data } = await sb.auth.getSession();
  const me = data.session?.user.id;
  if (!me) throw new SessionWriteFailed('save (signed out)', 'refused');
  return me;
}

/**
 * Adds a session by hand (RLS and the guard check it is the coach's own, at AAL2, while coaching is
 * open). Nothing is queued: offline it fails at once. `writeId` stays the same for the life of the
 * form, so a save whose answer was lost lands once: a duplicate key means the first save landed,
 * and the draft as it is now is written over it.
 */
export function useAddSession(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (s: {
      startsAt: string;
      endsAt: string;
      meetingUrl: string | null;
      writeId: string;
    }) => {
      const coach = await myId();
      const sb = await supabase();
      const { error } = await sb.from('sessions').insert({
        coach_id: coach,
        client_id: clientId,
        client_generated_id: s.writeId,
        starts_at: s.startsAt,
        ends_at: s.endsAt,
        meeting_url: s.meetingUrl,
      });
      if (!error) return;
      if (error.code !== '23505') throw new SessionWriteFailed('add', reasonOf(error));
      const again = await sb
        .from('sessions')
        .update({ starts_at: s.startsAt, ends_at: s.endsAt, meeting_url: s.meetingUrl })
        .eq('coach_id', coach)
        .eq('client_generated_id', s.writeId)
        .select('id');
      if (again.error || again.data.length === 0)
        throw new SessionWriteFailed('add', reasonOf(again.error ?? { code: 'none' }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey(clientId) }),
  });
}

export type SessionChange =
  | { kind: 'move'; startsAt: string; endsAt: string; meetingUrl: string | null }
  | { kind: 'cancel' }
  | { kind: 'complete' };

/** Moves, cancels or completes a session. Nothing changed (RLS hid it) is a refusal too. */
export function useChangeSession(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ id, change }: { id: string; change: SessionChange }) => {
      const sb = await supabase();
      const values =
        change.kind === 'move'
          ? { starts_at: change.startsAt, ends_at: change.endsAt, meeting_url: change.meetingUrl }
          : { status: change.kind === 'cancel' ? 'cancelled' : 'completed' };
      const { data, error } = await sb.from('sessions').update(values).eq('id', id).select('id');
      if (error || data.length === 0)
        throw new SessionWriteFailed(change.kind, reasonOf(error ?? { code: 'none' }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey(clientId) }),
  });
}

/**
 * Saves the coach's note on a session: changes the note if there is one, else adds it (a note added
 * meanwhile, a duplicate key, is then changed). Empty text deletes it. One coach writes these, so
 * the last save wins.
 */
export function useSaveSessionNote(clientId: string) {
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ sessionId, body }: { sessionId: string; body: string }) => {
      const sb = await supabase();
      if (body === '') {
        // Nothing deleted means RLS hid the note (coaching closed meanwhile): a refusal.
        const { error, data } = await sb
          .from('session_notes')
          .delete()
          .eq('session_id', sessionId)
          .select('session_id');
        if (error || data.length === 0)
          throw new SessionWriteFailed('delete the note', reasonOf(error ?? { code: 'none' }));
        return;
      }
      const change = async () => {
        const { data, error } = await sb
          .from('session_notes')
          .update({ body })
          .eq('session_id', sessionId)
          .select('session_id');
        if (error) throw new SessionWriteFailed('save the note', reasonOf(error));
        return data.length > 0;
      };
      if (await change()) return;
      const coach = await myId();
      const { error } = await sb
        .from('session_notes')
        .insert({ session_id: sessionId, coach_id: coach, client_id: clientId, body });
      if (!error) return;
      if (error.code === '23505' && (await change())) return;
      throw new SessionWriteFailed('save the note', reasonOf(error));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey(clientId) }),
  });
}
