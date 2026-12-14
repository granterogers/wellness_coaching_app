// Spike + regression test: encrypt with @negrel/webpush, decrypt per RFC 8291/8188, verify VAPID,
// and enforce the 4,096-byte limit.
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { exportVapidKeys, generateVapidKeys } from 'jsr:@negrel/webpush@0.5.0';
import { buildPushPayload, MAX_ENCRYPTED_BYTES, MAX_PLAINTEXT_BYTES, sendPush } from './webpush.ts';
import { fakeUserAgent, pushService, verifyVapid } from './testing/push_receiver.ts';

const CONTACT = 'mailto:test@example.com';
const content = {
  title: 'Time for your practice',
  body: 'Two practices are waiting for you today.',
  url: 'https://app.grantrogerswellness.com/today',
  lang: 'en' as const,
  tag: 'daily-reminder',
  badgeCount: 2,
};
const newVapid = async () => exportVapidKeys(await generateVapidKeys({ extractable: true }));

Deno.test('push payload decrypts to the classic + declarative JSON', async () => {
  const ua = await fakeUserAgent();
  const rx = pushService();
  try {
    const payload = buildPushPayload(content);
    const result = await sendPush(
      { endpoint: `${rx.origin}/push/abc`, keys: ua.keys },
      payload,
      await newVapid(),
      CONTACT,
    );
    assertEquals(result, { ok: true, gone: false, status: 201 });
    assertEquals(rx.received.length, 1);
    const { headers, body } = rx.received[0]!;
    assertEquals(headers.get('content-encoding'), 'aes128gcm');
    assert(body.length <= MAX_ENCRYPTED_BYTES);
    await verifyVapid(headers.get('authorization'), rx.origin, CONTACT);
    const json = JSON.parse(await ua.decrypt(body));
    assertEquals(json.web_push, 8030);
    assertEquals(json.notification, {
      title: content.title,
      body: content.body,
      navigate: content.url,
      lang: 'en',
      tag: 'daily-reminder',
    });
    assertEquals(json.app_badge, 2);
    assertEquals(
      [json.title, json.body, json.url, json.badge],
      [content.title, content.body, content.url, 2],
    );
  } finally {
    await rx.server.shutdown();
  }
});

Deno.test('the largest allowed payload still encrypts to ≤ 4,096 bytes', async () => {
  const ua = await fakeUserAgent();
  const rx = pushService();
  try {
    const overhead = buildPushPayload({ ...content, body: '' }).length;
    // The body appears twice (classic + declarative), so the filler is split across both copies.
    const filler = Math.floor((MAX_PLAINTEXT_BYTES - overhead) / 2);
    const payload = buildPushPayload({ ...content, body: 'x'.repeat(filler) });
    assert(payload.length >= MAX_PLAINTEXT_BYTES - 1, `payload is ${payload.length} bytes`);
    await sendPush({ endpoint: `${rx.origin}/p`, keys: ua.keys }, payload, await newVapid(), CONTACT);
    assert(
      rx.received[0]!.body.length <= MAX_ENCRYPTED_BYTES,
      `encrypted ${rx.received[0]!.body.length} bytes`,
    );
    assertEquals(await ua.decrypt(rx.received[0]!.body), payload);
  } finally {
    await rx.server.shutdown();
  }
});

Deno.test('oversized payloads are rejected before sending', () => {
  assertThrows(() => buildPushPayload({ ...content, body: 'x'.repeat(4000) }), RangeError);
});

Deno.test('404 and 410 mark the subscription as gone; 500 does not', async () => {
  const ua = await fakeUserAgent();
  const vapid = await newVapid();
  for (const [status, gone] of [
    [410, true],
    [404, true],
    [500, false],
  ] as const) {
    const rx = pushService({ status });
    try {
      const r = await sendPush(
        { endpoint: `${rx.origin}/p`, keys: ua.keys },
        buildPushPayload(content),
        vapid,
        CONTACT,
      );
      assertEquals(r, { ok: false, gone, status });
    } finally {
      await rx.server.shutdown();
    }
  }
});
