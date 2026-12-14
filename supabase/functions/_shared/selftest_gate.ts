// Two independent gates for the push self-test function (rls-auditor #5): the explicit flag AND a
// local Supabase URL. A hosted project's URL is https://<ref>.supabase.co, so even a leaked flag
// cannot turn the self-test into an open relay there.
const LOCAL_HOSTS = ['kong', '127.0.0.1', 'localhost', 'host.docker.internal'];

export function selftestAllowed(env: { get(key: string): string | undefined }): boolean {
  if (env.get('ENABLE_SELFTEST') !== 'true') return false;
  try {
    const url = new URL(env.get('SUPABASE_URL') ?? '');
    return url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}
