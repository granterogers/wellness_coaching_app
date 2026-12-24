// calendly-webhook (brief §11): Calendly's invitee.created and invitee.canceled deliveries. JWT
// verification is off for this function (config.jsonc): Calendly signs each delivery with the
// signing key sync-calendly gave it (CALENDLY_SIGNING_KEY), checked over the raw body. The
// service-role key passes the booking to public.calendly_apply, which decides. See
// ../_shared/calendly.ts.
import { handleWebhook } from '../_shared/calendly.ts';
import { calendlyRest } from '../_shared/calendly_rest.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SIGNING_KEY = env.get('CALENDLY_SIGNING_KEY') ?? '';
const apply = SUPABASE_URL && SERVICE_ROLE_KEY ? calendlyRest(SUPABASE_URL, SERVICE_ROLE_KEY).apply : null;

Deno.serve(
  counted('calendly-webhook', countUsage, (req) =>
    handleWebhook(req, { signingKey: SIGNING_KEY, apply, nowS: () => Math.floor(Date.now() / 1000) }),
  ),
);
