// The service-role calls the Calendly functions make to Postgres (public.calendly_*). Each throws
// "<step> <status>" on failure, which is all that is logged.
import type { Apply, Booking, Known, LinkRow } from './calendly.ts';

const TIMEOUT_MS = 10_000;

export function calendlyRest(supabaseUrl: string, serviceKey: string) {
  const base = supabaseUrl.replace(/\/+$/, '');
  const rpc = async (name: string, body: unknown, step: string): Promise<unknown> => {
    const res = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${step} ${res.status}`);
    return json;
  };
  const apply: Apply = async (b: Booking) => {
    const out = await rpc('calendly_apply', { b }, 'apply');
    if (typeof out !== 'string') throw new Error('apply 502');
    return out;
  };
  const start = async (coach: string): Promise<LinkRow | null> => {
    const rows = await rpc('calendly_sync_start', { coach }, 'start');
    if (!Array.isArray(rows)) throw new Error('start 502');
    const r = rows[0];
    if (!r || typeof r.booking_url !== 'string') return null;
    const known: Record<string, Known> = {};
    for (const [uri, k] of Object.entries(r.known && typeof r.known === 'object' ? r.known : {})) {
      const v = k as Record<string, unknown>;
      if (typeof v.status === 'string' && typeof v.starts_at === 'string' && typeof v.ends_at === 'string') {
        known[uri] = {
          status: v.status,
          starts_at: v.starts_at,
          ends_at: v.ends_at,
          meeting_url: typeof v.meeting_url === 'string' ? v.meeting_url : null,
        };
      }
    }
    return {
      booking_url: r.booking_url,
      event_type_uri: typeof r.event_type_uri === 'string' ? r.event_type_uri : null,
      known,
      cancel: Array.isArray(r.cancel)
        ? r.cancel.filter((u: unknown): u is string => typeof u === 'string')
        : [],
    };
  };
  const setEventType = async (coach: string, eventTypeUri: string): Promise<void> => {
    await rpc('calendly_set_event_type', { coach, event_type_uri: eventTypeUri }, 'set event type');
  };
  return { apply, start, setEventType };
}
