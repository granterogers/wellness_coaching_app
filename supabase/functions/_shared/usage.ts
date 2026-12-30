// Counts for the coach's usage panel: each Edge Function call, and each email sent, goes to
// note_usage (service role only). Counts only: the function's name or the email's kind, never
// anything about who or what. A count that can't be written is logged as a status and dropped,
// so it never fails the request it describes; on Supabase's runtime it runs after the answer
// (EdgeRuntime.waitUntil), so it doesn't slow it either.

type Env = { get(key: string): string | undefined };
export type UsageKind = 'email' | 'function';
export type CountUsage = (kind: UsageKind, name: string) => Promise<void>;

const TIMEOUT_MS = 3_000;

/** Keeps a count running after the answer: Supabase's runtime has waitUntil; elsewhere, wait. */
export type Background = ((work: Promise<void>) => void) | null;
type Runtime = { waitUntil?: (p: Promise<unknown>) => void };
export function runtimeBackground(): Background {
  const rt = (globalThis as { EdgeRuntime?: Runtime }).EdgeRuntime;
  return typeof rt?.waitUntil === 'function' ? (p) => rt.waitUntil?.(p) : null;
}

export function makeUsageCounter(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  log: (m: string) => void = (m) => console.error(m),
  timeoutMs = TIMEOUT_MS,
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
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.body?.cancel();
      if (!res.ok) log(`usage: ${res.status}`);
    } catch {
      log('usage: unreachable');
    }
  };
}

/** A count that may fail, made safe to wait for or to leave running. */
function settle(count: CountUsage, kind: UsageKind, name: string): Promise<void> {
  try {
    return count(kind, name).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

/** Serves `handler`, counting every call that reaches it, refused or not (the plan counts them all). */
export function counted(
  name: string,
  count: CountUsage,
  handler: (req: Request) => Response | Promise<Response>,
  background: Background = runtimeBackground(),
): (req: Request) => Promise<Response> {
  return async (req) => {
    const counting = settle(count, 'function', name);
    if (background) background(counting);
    try {
      return await handler(req);
    } finally {
      if (!background) await counting;
    }
  };
}

/** Wraps an email sender so each email accepted for sending is counted. */
export function countingSent<E>(
  kind: string,
  count: CountUsage,
  send: (email: E) => Promise<boolean>,
  background: Background = runtimeBackground(),
): (email: E) => Promise<boolean> {
  return async (email) => {
    const sent = await send(email);
    if (sent) {
      const counting = settle(count, 'email', kind);
      if (background) background(counting);
      else await counting;
    }
    return sent;
  };
}

// ---------------------------------------------------------------------------------------------
// Downloads (DECISIONS 2026-12-30): the free plan includes 5 GB of egress a month, and the app can't
// read Supabase's own meter, so each file a function signs for download is counted by its size.
// note_download looks the size up in Storage and keeps only the day, the bucket and the bytes.
// ---------------------------------------------------------------------------------------------

export type CountDownload = (bucket: string, path: string) => Promise<void>;

/** Counts a signed file through note_download (service role); logs a status only, never the path. */
export function makeDownloadCounter(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  log: (m: string) => void = (m) => console.error(m),
  timeoutMs = TIMEOUT_MS,
): CountDownload {
  const url = (env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const key = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return async (bucket, path) => {
    if (!url || !key) {
      log('downloads: not configured');
      return;
    }
    try {
      const res = await fetchImpl(`${url}/rest/v1/rpc/note_download`, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ bucket, path }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.body?.cancel();
      if (!res.ok) log(`downloads: ${res.status}`);
    } catch {
      log('downloads: unreachable');
    }
  };
}

/**
 * The handlers' `onSigned`: the count runs after the answer where the runtime allows it
 * (EdgeRuntime.waitUntil), and otherwise on its own; it never throws into the handler.
 */
export function downloadCounted(
  count: CountDownload,
  background: Background = runtimeBackground(),
): (bucket: string, path: string) => void {
  return (bucket, path) => {
    let work: Promise<void>;
    try {
      work = count(bucket, path).catch(() => {});
    } catch {
      return;
    }
    if (background) background(work);
  };
}

/** Calls a handler's `onSigned`, if it has one, so that nothing it does can fail the answer. */
export function noteSigned<B extends string>(
  onSigned: ((bucket: B, path: string) => void) | undefined,
  bucket: B,
  path: string,
): void {
  try {
    onSigned?.(bucket, path);
  } catch {
    // A count is never worth a failed answer.
  }
}
