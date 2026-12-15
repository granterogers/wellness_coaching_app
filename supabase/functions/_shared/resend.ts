// Sends one email through Resend's REST API (https://resend.com/docs/api-reference/emails/send-email).
// RESEND_API_URL may point at a local mock, but only on a local Supabase stack, so a stray setting on
// a hosted project can never route client emails elsewhere. Logs status codes only, never addresses.

import type { OutgoingEmail } from './invite.ts';
import { isLocalSupabase } from './selftest_gate.ts';

type Env = { get(key: string): string | undefined };

export const RESEND_API = 'https://api.resend.com';
export const DEFAULT_FROM = 'Grant Rogers Wellness <hello@mail.grantrogerswellness.com>';

export function resendApiUrl(env: Env): string {
  const override = env.get('RESEND_API_URL');
  return override && isLocalSupabase(env) ? override.replace(/\/+$/, '') : RESEND_API;
}

export function makeResendSender(
  env: Env,
  fetchImpl: typeof fetch = fetch,
  log: (m: string) => void = (m) => console.error(m),
): (email: OutgoingEmail) => Promise<boolean> {
  return async (email) => {
    const key = env.get('RESEND_API_KEY');
    if (!key) {
      log('resend: RESEND_API_KEY is not set');
      return false;
    }
    const replyTo = env.get('EMAIL_REPLY_TO');
    try {
      const res = await fetchImpl(`${resendApiUrl(env)}/emails`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          'idempotency-key': email.idempotencyKey,
        },
        body: JSON.stringify({
          from: env.get('EMAIL_FROM') || DEFAULT_FROM,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
          ...(replyTo ? { reply_to: replyTo } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await res.body?.cancel();
      if (!res.ok) log(`resend: send failed (${res.status})`);
      return res.ok;
    } catch (e) {
      log(`resend: send failed (${e instanceof Error ? e.name : 'error'})`);
      return false;
    }
  };
}
