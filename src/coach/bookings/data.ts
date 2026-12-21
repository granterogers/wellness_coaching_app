import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';

// Off the ['coach'] key: the roster's pulses are about clients, and the link isn't.
export const BOOKING_KEY = ['coach-booking-link'] as const;
export const UNMATCHED_KEY = ['coach-unmatched'] as const;

export type BookingLink = {
  /** The link clients book through, or null before one is set. */
  url: string | null;
  /** Whether the sync has found its event type (bookings arrive). */
  connected: boolean;
};

type UnmatchedRow = { name: string; email: string; starts_at: string; ends_at: string; cancelled: boolean };

export type Unmatched = { name: string; email: string; startsAt: string; endsAt: string; cancelled: boolean };

export class BookingsFailed extends Error {
  constructor(what: string) {
    super(`Bookings: couldn’t load ${what}`);
    this.name = 'BookingsFailed';
  }
}

/** The coach's own link (coach_booking_link: a coach at AAL2). */
export function useBookingLink() {
  return useQuery({
    queryKey: BOOKING_KEY,
    staleTime: 0,
    queryFn: async (): Promise<BookingLink> => {
      const sb = await supabase();
      const { data, error } = await sb
        .rpc('coach_booking_link')
        .maybeSingle<{ booking_url: string | null; connected: boolean | null }>();
      if (error) throw new BookingsFailed('the link');
      return { url: data?.booking_url ?? null, connected: data?.connected === true };
    },
  });
}

/** Bookings the sync couldn't match to a client (calendly_unmatched_bookings: the coach's own). */
export function useUnmatched() {
  return useQuery({
    queryKey: UNMATCHED_KEY,
    staleTime: 0,
    queryFn: async (): Promise<Unmatched[]> => {
      const sb = await supabase();
      const res = await sb.rpc('calendly_unmatched_bookings');
      if (res.error) throw new BookingsFailed('unmatched bookings');
      return (res.data as UnmatchedRow[])
        .map((r) => ({
          name: r.name,
          email: r.email,
          startsAt: r.starts_at,
          endsAt: r.ends_at,
          cancelled: r.cancelled,
        }))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    },
  });
}

export type SaveOutcome =
  { kind: 'saved'; url: string | null } | { kind: 'invalid' | 'taken' | 'signed-out' | 'offline' | 'error' };

/** Sets the link, or removes it (an empty one). Postgres decides: 22023 not Calendly's, 23505 taken. */
export async function saveBookingLink(url: string): Promise<SaveOutcome> {
  if (!navigator.onLine) return { kind: 'offline' };
  try {
    const sb = await supabase();
    const res = await sb.rpc('set_booking_link', { url });
    const error = res.error;
    if (!error) return { kind: 'saved', url: (res.data as string | null) ?? null };
    if (error.code === '22023') return { kind: 'invalid' };
    if (error.code === '23505') return { kind: 'taken' };
    if (error.code === '42501' || error.code === 'PGRST301') return { kind: 'signed-out' };
    return { kind: 'error' };
  } catch {
    return { kind: 'offline' };
  }
}
