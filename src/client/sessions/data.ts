import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey } from '@/app/queryClient';
import type { Session, SessionSource, SessionStatus } from '@/shared/sessions';

export interface SessionsData {
  /** The client's own zone (their profile), which the screen's times are in. */
  timeZone: string;
  sessions: Session[];
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Sessions: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

interface Row {
  id: string;
  starts_at: string;
  ends_at: string;
  status: SessionStatus;
  source: SessionSource;
  meeting_url: string | null;
  rescheduled_from: string | null;
}

/** The client's own sessions (RLS: theirs alone; never the coach's notes) and their zone. */
async function loadSessions(userId: string): Promise<SessionsData> {
  const sb = await supabase();
  const [profile, rows] = await Promise.all([
    sb.from('profiles').select('timezone').eq('id', userId).maybeSingle<{ timezone: string }>(),
    sb
      .from('sessions')
      .select('id, starts_at, ends_at, status, source, meeting_url, rescheduled_from')
      .eq('client_id', userId)
      .order('starts_at', { ascending: false })
      .overrideTypes<Row[], { merge: false }>(),
  ]);
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  if (rows.error) throw new LoadFailed('sessions');
  return {
    timeZone: profile.data.timezone,
    sessions: rows.data.map((r) => ({
      id: r.id,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      status: r.status,
      source: r.source,
      meetingUrl: r.meeting_url,
      rescheduledFrom: r.rescheduled_from,
    })),
  };
}

/** Saved for offline use (a client key): the next session and its link stay on hand. */
export function useSessions() {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('sessions'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadSessions(userId);
    },
    enabled: userId !== null,
  });
}
