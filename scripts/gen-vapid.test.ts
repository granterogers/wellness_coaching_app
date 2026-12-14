import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateVapid, saveVapid } from './gen-vapid.ts';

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

describe('saveVapid', () => {
  it('writes the private pair to a 0600 file and returns only the public key to print', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vapid-test-'));
    const { publicLine, file } = await saveVapid(dir);
    expect(publicLine).toMatch(/^VITE_VAPID_PUBLIC_KEY=[A-Za-z0-9_-]{87}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const jwk = JSON.parse(/^VAPID_KEYS_JWK='(.*)'\n$/.exec(readFileSync(file, 'utf8'))?.[1] ?? '{}') as {
      privateKey: { d?: string };
    };
    expect(jwk.privateKey.d).toBeTruthy();
    expect(publicLine).not.toContain(jwk.privateKey.d);
    await expect(saveVapid(dir)).rejects.toThrow(); // never overwrites an existing key file
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses to write inside the repository', async () => {
    await expect(saveVapid(join(process.cwd(), 'scripts'))).rejects.toThrow('inside the repository');
  });

  it('refuses a symlink that points into the repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vapid-link-'));
    const link = join(dir, 'repo');
    symlinkSync(process.cwd(), link);
    await expect(saveVapid(link)).rejects.toThrow('inside the repository');
    rmSync(dir, { recursive: true, force: true });
  });
});
