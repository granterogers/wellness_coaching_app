import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';

/** When the client's current calendar link was made, or null with the feed off. */
export const feedKey = () => clientKey('calendar-feed');

export function useCalendarFeed() {
  return useQuery({
    queryKey: feedKey(),
    queryFn: async (): Promise<{ since: string | null }> => {
      const sb = await supabase();
      const res = await sb.rpc('my_calendar_feed');
      if (res.error) throw new Error('calendar feed: not read');
      return { since: typeof res.data === 'string' ? res.data : null };
    },
    // A new link made on another device shows on the next visit, not while the client reads this one.
    staleTime: 60_000,
  });
}

/** The address a calendar app subscribes to, for a token. */
export function feedUrl(
  token: string,
  base = import.meta.env.VITE_SUPABASE_URL as string | undefined,
): string {
  return `${(base ?? '').replace(/\/+$/, '')}/functions/v1/ics/${token}.ics`;
}

/** The same address as a webcal link, which opens the device's calendar app to subscribe. */
export const webcalUrl = (url: string) => url.replace(/^https?:/, 'webcal:');

export type FeedResult = { ok: true; url: string | null } | { ok: false };

/** Turns the feed on, or replaces its link: the new link, shown once. */
export async function newFeedLink(): Promise<FeedResult> {
  try {
    const sb = await supabase();
    const res = await sb.rpc('create_my_calendar_feed');
    if (res.error || typeof res.data !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(res.data))
      return { ok: false };
    // Set here, not refetched: the link is shown at once, whatever the connection does next.
    queryClient.setQueryData(feedKey(), { since: new Date().toISOString() });
    return { ok: true, url: feedUrl(res.data) };
  } catch {
    return { ok: false };
  }
}

/** Turns the feed off: its link stops working. */
export async function turnOffFeed(): Promise<FeedResult> {
  try {
    const sb = await supabase();
    const res = await sb.rpc('revoke_my_calendar_feed');
    if (res.error) return { ok: false };
    queryClient.setQueryData(feedKey(), { since: null });
    return { ok: true, url: null };
  } catch {
    return { ok: false };
  }
}
