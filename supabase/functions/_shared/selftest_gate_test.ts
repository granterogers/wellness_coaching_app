import { assertEquals } from 'jsr:@std/assert@1';
import { selftestAllowed } from './selftest_gate.ts';

const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] });

Deno.test('self-test runs only with the flag on a local Supabase', () => {
  assertEquals(selftestAllowed(env({ ENABLE_SELFTEST: 'true', SUPABASE_URL: 'http://kong:8000' })), true);
  assertEquals(
    selftestAllowed(env({ ENABLE_SELFTEST: 'true', SUPABASE_URL: 'http://127.0.0.1:54321' })),
    true,
  );
});

Deno.test('self-test refuses on a hosted project even with the flag', () => {
  for (const SUPABASE_URL of [
    'https://abc.supabase.co',
    'http://abc.supabase.co',
    'https://kong',
    '',
    'not a url',
  ])
    assertEquals(selftestAllowed(env({ ENABLE_SELFTEST: 'true', SUPABASE_URL })), false, SUPABASE_URL);
});

Deno.test('self-test refuses without the flag', () => {
  for (const ENABLE_SELFTEST of ['', 'false', '1', 'TRUE'])
    assertEquals(selftestAllowed(env({ ENABLE_SELFTEST, SUPABASE_URL: 'http://kong:8000' })), false);
});
