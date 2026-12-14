/**
 * Generates a VAPID key pair (P-256 ECDSA) and prints it in both formats:
 *  - base64url raw public key → VITE_VAPID_PUBLIC_KEY (PushManager applicationServerKey)
 *  - JWK pair → VAPID_KEYS_JWK secret for Edge Functions (jsr:@negrel/webpush importVapidKeys)
 * Run: pnpm tsx scripts/gen-vapid.ts. Store the private half only as a Supabase secret.
 */
import { webcrypto } from 'node:crypto';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const k = await generateVapid();
  console.log(`VITE_VAPID_PUBLIC_KEY=${k.publicKeyBase64Url}`);
  console.log(`VAPID_KEYS_JWK='${JSON.stringify(k.jwk)}'`);
}
