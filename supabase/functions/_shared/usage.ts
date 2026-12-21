// Counts for the coach's usage panel: each Edge Function call, and each email sent, goes to
// note_usage (service role only). Counts only: the function's name or the email's kind, never
// anything about who or what. A count that can't be written is logged as a status and dropped,
// so it never fails the request it describes.

type Env = { get(key: string): string | undefined };
export type UsageKind = 'email' | 'function';
export type CountUsage = (kind: UsageKind, name: string) => Promise<void>;

const TIMEOUT_MS = 3_000;

export function makeUsageCounter(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  log: (m: string) => void = (m) => console.error(m),
): CountUsage {
  const url = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const key = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return async (kind, name) => {
    if (!url || !key) {
      log('usage: not configured');
      return;
    }
    try {
      const res = await fetchImpl(`${url}/rest/v1/rpc/note_usage`, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ kind, name }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (!res.ok) log(`usage: ${res.status}`);
    } catch {
      log('usage: unreachable');
    }
  };
}

/** Serves `handler`, counting every call that reaches it, refused or not (the plan counts them all). */
export function counted(
  name: string,
  count: CountUsage,
  handler: (req: Request) => Response | Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const counting = count('function', name);
    try {
      return await handler(req);
    } finally {
      await counting;
    }
  };
}

/** Wraps an email sender so each email accepted for sending is counted. */
export function countingSent<E>(
  kind: string,
  count: CountUsage,
  send: (email: E) => Promise<boolean>,
): (email: E) => Promise<boolean> {
  return async (email) => {
    const sent = await send(email);
    if (sent) await count('email', kind);
    return sent;
  };
}
