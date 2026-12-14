// Test-only: a fake browser (subscription keys + RFC 8291 decryption) and a local push service.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { decodeBase64Url, encodeBase64Url } from 'jsr:@std/encoding@1/base64url';

export type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();

const concat = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8),
  );
}

export interface FakeUserAgent {
  keys: { p256dh: string; auth: string };
  decrypt(body: Bytes): Promise<string>;
}

export async function fakeUserAgent(): Promise<FakeUserAgent> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    keys: { p256dh: encodeBase64Url(uaPublic), auth: encodeBase64Url(auth) },
    async decrypt(body) {
      const salt = body.slice(0, 16);
      const idlen = body[20] ?? 0;
      const asPublicRaw = body.slice(21, 21 + idlen);
      const ciphertext = body.slice(21 + idlen);
      const asPublic = await crypto.subtle.importKey(
        'raw',
        asPublicRaw,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        [],
      );
      const ecdh = new Uint8Array(
        await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublic }, keys.privateKey, 256),
      );
      const ikm = await hkdf(auth, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublicRaw), 32);
      const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
      const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
      const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
      const padded = new Uint8Array(
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext),
      );
      let end = padded.length - 1;
      while (end >= 0 && padded[end] === 0) end--;
      assertEquals(padded[end], 2, 'last record delimiter');
      return new TextDecoder().decode(padded.slice(0, end));
    },
  };
}

export async function verifyVapid(header: string | null, origin: string, contact: string): Promise<void> {
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(header ?? '');
  assert(m, `Authorization header format: ${header}`);
  const [h, p, s] = (m[1] ?? '').split('.') as [string, string, string];
  const key = await crypto.subtle.importKey(
    'raw',
    decodeBase64Url(m[2] ?? ''),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    decodeBase64Url(s),
    enc.encode(`${h}.${p}`),
  );
  assert(ok, 'VAPID signature verifies');
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(p)));
  assertEquals(claims.aud, origin);
  assertEquals(claims.sub, contact);
  assert(claims.exp > Date.now() / 1000);
}

export interface Delivery {
  headers: Headers;
  body: Bytes;
}

/** Local push service: records deliveries and answers with `status`. */
export function pushService(opts: { status?: number; hostname?: string } = {}) {
  const received: Delivery[] = [];
  const server = Deno.serve(
    { port: 0, hostname: opts.hostname ?? '127.0.0.1', onListen() {} },
    async (req) => {
      received.push({ headers: req.headers, body: new Uint8Array(await req.arrayBuffer()) });
      return new Response(null, { status: opts.status ?? 201 });
    },
  );
  return { received, server, port: server.addr.port, origin: `http://127.0.0.1:${server.addr.port}` };
}
