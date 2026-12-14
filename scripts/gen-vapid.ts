/**
 * Generates a VAPID key pair (P-256 ECDSA):
 *  - base64url raw public key → VITE_VAPID_PUBLIC_KEY (PushManager applicationServerKey), printed
 *  - JWK pair → VAPID_KEYS_JWK secret for Edge Functions (jsr:@negrel/webpush importVapidKeys),
 *    written to a 0600 file outside the repo and never printed, so the private key stays out of
 *    terminal scrollback and CI logs. Refuses to run in CI.
 * Run: pnpm tsx scripts/gen-vapid.ts [out-dir]   (default: a new temp directory)
 * Then: supabase secrets set --env-file <file>; delete the file.
 */
import { webcrypto } from 'node:crypto';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function generateVapid(): Promise<{
  publicKeyBase64Url: string;
  jwk: { publicKey: JsonWebKey; privateKey: JsonWebKey };
}> {
  const subtle = webcrypto.subtle;
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = Buffer.from(await subtle.exportKey('raw', pair.publicKey));
  return {
    publicKeyBase64Url: raw.toString('base64url'),
    jwk: {
      publicKey: await subtle.exportKey('jwk', pair.publicKey),
      privateKey: await subtle.exportKey('jwk', pair.privateKey),
    },
  };
}

const REPO_ROOT = realpathSync(resolve(fileURLToPath(import.meta.url), '..', '..'));

/** Writes the private JWK pair to `<dir>/vapid.env` (mode 0600) and returns what is safe to print. */
export async function saveVapid(dir: string): Promise<{ publicLine: string; file: string }> {
  const abs = realpathSync(resolve(dir));
  const rel = relative(REPO_ROOT, abs);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error('Refusing to write the private key inside the repository');
  }
  const k = await generateVapid();
  const file = join(abs, 'vapid.env');
  writeFileSync(file, `VAPID_KEYS_JWK='${JSON.stringify(k.jwk)}'\n`, { mode: 0o600, flag: 'wx' });
  return { publicLine: `VITE_VAPID_PUBLIC_KEY=${k.publicKeyBase64Url}`, file };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.CI) {
    console.error('gen-vapid refuses to run in CI (the private key would reach the logs).');
    process.exit(1);
  }
  const { publicLine, file } = await saveVapid(process.argv[2] ?? mkdtempSync(join(tmpdir(), 'vapid-')));
  console.log(publicLine);
  console.log(`Private JWK pair written to ${file} (0600). Set it with supabase secrets, then delete it.`);
}
