// Test-only function: proves @negrel/webpush runs inside Supabase Edge Runtime (Phase 1 spike).
// Refuses unless ENABLE_SELFTEST=true (set only by supabase/functions/test.env in CI) AND Supabase is
// local (see _shared/selftest_gate.ts). Never deployed: the release workflow must deploy an explicit
// list of functions that excludes this one.
import { exportVapidKeys, generateVapidKeys } from 'jsr:@negrel/webpush@0.5.0';
import { selftestAllowed } from '../_shared/selftest_gate.ts';
import { buildPushPayload, sendPush } from '../_shared/webpush.ts';

Deno.serve(async (req) => {
  if (!selftestAllowed(Deno.env)) return new Response('Not found', { status: 404 });
  const { endpoint, keys } = ((await req.json().catch(() => ({}))) ?? {}) as {
    endpoint?: string;
    keys?: { p256dh: string; auth: string };
  };
  // 400 on an empty body doubles as the readiness probe in CI.
  if (typeof endpoint !== 'string' || !keys) return new Response('Bad request', { status: 400 });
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
  // Double-gated local self-test: the CI receiver is a plain-http host on the Docker network.
  const result = await sendPush({ endpoint, keys }, payload, vapid, 'mailto:selftest@example.com', {
    allowEndpoint: () => true,
  });
  return Response.json({ result, payload, ms: Math.round(performance.now() - started) });
});
