// Test-only function: proves @negrel/webpush runs inside Supabase Edge Runtime (Phase 1 spike).
// Refuses unless ENABLE_SELFTEST=true (set only by supabase/functions/test.env in CI).
// Never deployed: the release workflow deploys an explicit list of functions.
import { exportVapidKeys, generateVapidKeys } from 'jsr:@negrel/webpush@0.5.0';
import { buildPushPayload, sendPush } from '../_shared/webpush.ts';

Deno.serve(async (req) => {
  if (Deno.env.get('ENABLE_SELFTEST') !== 'true') return new Response('Not found', { status: 404 });
  const { endpoint, keys } = (await req.json()) as {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  const started = performance.now();
  const vapid = await exportVapidKeys(await generateVapidKeys({ extractable: true }));
  const payload = buildPushPayload({
    title: 'Hola',
    body: 'Tu práctica te espera.',
    url: 'https://app.grantrogerswellness.com/today',
    lang: 'es',
    tag: 'daily-reminder',
    badgeCount: 1,
  });
  const result = await sendPush({ endpoint, keys }, payload, vapid, 'mailto:selftest@example.com');
  return Response.json({ result, payload, ms: Math.round(performance.now() - started) });
});
