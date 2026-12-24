// Test tokens minted with the local stack's JWT secret (from `supabase status -o env`).
const JWT_SECRET = Deno.env.get('SUPABASE_JWT_SECRET') ?? '';

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

export async function jwt(sub: string, aal: 'aal1' | 'aal2'): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(
    JSON.stringify({
      sub,
      aal,
      role: 'authenticated',
      aud: 'authenticated',
      iat: now,
      exp: now + 600,
      session_id: crypto.randomUUID(),
    }),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${body}`)),
  );
  return `${head}.${body}.${b64url(sig)}`;
}
