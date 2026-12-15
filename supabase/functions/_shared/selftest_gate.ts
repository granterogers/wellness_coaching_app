// Two independent gates for the push self-test function (rls-auditor #5): the explicit flag AND a
// local Supabase URL. A hosted project's URL is https://<ref>.supabase.co, so even a leaked flag
// cannot turn the self-test into an open relay there.
const LOCAL_HOSTS = ['kong', '127.0.0.1', 'localhost', 'host.docker.internal'];

type Env = { get(key: string): string | undefined };

/** Supabase is the local stack (CLI / CI), never a hosted project. */
export function isLocalSupabase(env: Env): boolean {
  try {
    const url = new URL(env.get('SUPABASE_URL') ?? '');
    return url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

export function selftestAllowed(env: Env): boolean {
  return env.get('ENABLE_SELFTEST') === 'true' && isLocalSupabase(env);
}
