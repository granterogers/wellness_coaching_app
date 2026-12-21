// The service-role calls the Calendly functions make to Postgres (public.calendly_*). Each throws
// "<step> <status>" on failure, which is all that is logged.
import type { Apply, Booking, LinkRow } from './calendly.ts';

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
  const start = async (): Promise<LinkRow[]> => {
    const rows = await rpc('calendly_sync_start', {}, 'start');
    if (!Array.isArray(rows)) throw new Error('start 502');
    return rows
      .filter((r) => r && typeof r.booking_url === 'string')
      .map((r) => ({
        booking_url: r.booking_url,
        event_type_uri: typeof r.event_type_uri === 'string' ? r.event_type_uri : null,
      }));
  };
  const setEventType = async (bookingUrl: string, eventTypeUri: string): Promise<void> => {
    await rpc(
      'calendly_set_event_type',
      { booking_url: bookingUrl, event_type_uri: eventTypeUri },
      'set event type',
    );
  };
  return { apply, start, setEventType };
}
