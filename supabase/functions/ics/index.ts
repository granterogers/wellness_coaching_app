// ics: a client's calendar feed at /functions/v1/ics/{token}.ics (see ../_shared/ics.ts). JWT
// verification is off for this function (config.jsonc): a calendar app sends none, and the token is
// the key. The service-role key makes one call, calendar_feed, which answers only for a token's hash.
import { handleIcs, restFeed } from '../_shared/ics.ts';
import { counted, makeUsageCounter } from '../_shared/usage.ts';

const env = Deno.env;
const countUsage = makeUsageCounter(env);
const SUPABASE_URL = env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const readFeed = SUPABASE_URL && SERVICE_ROLE_KEY ? restFeed(SUPABASE_URL, SERVICE_ROLE_KEY) : null;

Deno.serve(counted('ics', countUsage, (req) => handleIcs(req, { readFeed })));
