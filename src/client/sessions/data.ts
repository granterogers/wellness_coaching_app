import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { bookingUrl } from '@/shared/booking';
import type { Session, SessionSource, SessionStatus } from '@/shared/sessions';

export interface SessionsData {
  /** The client's own zone (their profile), which the screen's times are in. */
  timeZone: string;
  sessions: Session[];
  /** Where to book with the coach (their Calendly link, the client's details filled in), if they have one. */
  bookUrl: string | null;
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
  const [profile, rows, link, auth] = await Promise.all([
    sb
      .from('profiles')
      .select('timezone, full_name')
      .eq('id', userId)
      .maybeSingle<{ timezone: string; full_name: string | null }>(),
    sb
      .from('sessions')
      .select('id, starts_at, ends_at, status, source, meeting_url, rescheduled_from')
      .eq('client_id', userId)
      .order('starts_at', { ascending: false })
      .overrideTypes<Row[], { merge: false }>(),
    // The coach's link while coaching is open (null otherwise, or before they set one).
    sb.rpc('my_booking_link'),
    sb.auth.getSession(),
  ]);
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  if (rows.error) throw new LoadFailed('sessions');
  // A link that fails to load only hides the Book button: the sessions still show.
  const coachLink = link.error ? null : (link.data as string | null);
  return {
    timeZone: profile.data.timezone,
    bookUrl: coachLink
      ? bookingUrl(coachLink, {
          name: profile.data.full_name ?? '',
          email: auth.data.session?.user.email ?? null,
          clientId: userId,
        })
      : null,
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
  return useQuery(sessionsQuery());
}

function sessionsQuery() {
  const userId = localUserId();
  return {
    queryKey: clientKey('sessions'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadSessions(userId);
    },
    enabled: userId !== null,
  };
}

/** The sessions, fetched ahead, as `prefetchWeek` does for the week. */
export function prefetchSessions(): Promise<void> {
  const query = sessionsQuery();
  if (!query.enabled) return Promise.resolve();
  return queryClient.query(query).then(
    () => undefined,
    () => undefined,
  );
}
