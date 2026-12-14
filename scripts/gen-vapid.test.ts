import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { generateVapid } from './gen-vapid.ts';

describe('gen-vapid', () => {
  it('outputs a 65-byte uncompressed P-256 public key and a matching JWK pair that signs', async () => {
    const k = await generateVapid();
    const raw = Buffer.from(k.publicKeyBase64Url, 'base64url');
    expect(raw.length).toBe(65);
    expect(raw[0]).toBe(0x04);
    expect(k.jwk.privateKey.d).toBeTruthy();
    expect(Buffer.from(k.jwk.publicKey.x ?? '', 'base64url')).toEqual(raw.subarray(1, 33));
    const subtle = webcrypto.subtle;
    const priv = await subtle.importKey(
      'jwk',
      k.jwk.privateKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    const pub = await subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const data = new TextEncoder().encode('vapid');
    const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, data);
    expect(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, data)).toBe(true);
  });
});
