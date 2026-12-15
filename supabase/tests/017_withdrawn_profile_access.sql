-- A coach reads a profile through an invited, active, paused or ended link; through a withdrawn
-- link only while no other coach has the person. invite_client refusals carry only the reason.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- Coach C, second coach C2. Clients, all linked to C:
--   I invited, A active, P paused, E ended                  (C reads all four)
--   W  withdrawn, no other link                             (C reads)
--   W2 withdrawn by C and by C2                             (C reads)
--   M  withdrawn by C, then active with C2                  (C must not read; C2 reads)
--   O  withdrawn by C, open invite from C2                  (C must not read)
--   F  withdrawn by C, ended with C2                        (C must not read)
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002c9', 'coach2@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b1', 'invited@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b2', 'active@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b3', 'paused@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b4', 'ended@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b5', 'withdrawn@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b6', 'both@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b7', 'moved@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b8', 'open@wpa.example.test'),
  ('00000000-0000-4000-8000-0000000002b9', 'former@wpa.example.test');
insert into public.profiles (id, role, full_name, locale, timezone) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach', 'Coach', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002c9', 'coach', 'Coach Two', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b1', 'client', 'Ivy', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b2', 'client', 'Ana', 'es', 'Europe/Madrid'),
  ('00000000-0000-4000-8000-0000000002b3', 'client', 'Pia', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b4', 'client', 'Eli', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b5', 'client', 'Wil', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b6', 'client', 'Bo', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b7', 'client', 'Mo', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b8', 'client', 'Oz', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b9', 'client', 'Fen', 'en', 'Europe/London');
-- As the table owner, so the lifecycle guard for API roles does not apply to the set-up.
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b1', 'invited', now(), null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b2', 'active', now() - interval '30 days', '2026-11-16', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b3', 'paused', now() - interval '30 days', '2026-11-16', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b4', 'ended', now() - interval '90 days', '2026-09-14', '2026-11-30'),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b5', 'withdrawn', now() - interval '9 days', null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b6', 'withdrawn', now() - interval '9 days', null, null),
  ('00000000-0000-4000-8000-0000000002c9', '00000000-0000-4000-8000-0000000002b6', 'withdrawn', now() - interval '8 days', null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b7', 'withdrawn', now() - interval '40 days', null, null),
  ('00000000-0000-4000-8000-0000000002c9', '00000000-0000-4000-8000-0000000002b7', 'active', now() - interval '30 days', '2026-11-16', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b8', 'withdrawn', now() - interval '9 days', null, null),
  ('00000000-0000-4000-8000-0000000002c9', '00000000-0000-4000-8000-0000000002b8', 'invited', now(), null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b9', 'withdrawn', now() - interval '200 days', null, null),
  ('00000000-0000-4000-8000-0000000002c9', '00000000-0000-4000-8000-0000000002b9', 'ended', now() - interval '190 days', '2026-06-01', '2026-09-30');

create function pg_temp.login(uid uuid, aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
create function pg_temp.sees(client uuid) returns boolean language sql as $$
  select exists (select 1 from public.profiles where id = client)
$$;
create function pg_temp.inv(email text) returns jsonb language sql as $$
  select public.invite_client(email, 'Someone', 'en', 'Europe/London')
$$;
-- Helpers run as the owner; these two are called while acting as someone else.
grant execute on function pg_temp.sees(uuid), pg_temp.inv(text) to public;

-- ---------------------------------------------------------------- coach C
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002c0');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b1'), 'an invited link reads the profile');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b2'), 'an active link reads the profile');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b3'), 'a paused link reads the profile');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b4'), 'an ended link reads the profile (read-only until retention)');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b5'),
  'a withdrawn invite reads the profile while nobody else has the person');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b6'),
  'a withdrawn invite still reads it when the other coach withdrew too');
select ok(not pg_temp.sees('00000000-0000-4000-8000-0000000002b7'),
  'a coach whose invite was withdrawn cannot read the profile of a client now active with another coach');
select ok(not pg_temp.sees('00000000-0000-4000-8000-0000000002b8'),
  'nor of someone another coach has invited');
select ok(not pg_temp.sees('00000000-0000-4000-8000-0000000002b9'),
  'nor of someone who has since been another coach''s client');

-- The RPC is callable by coaches directly, so its refusals are the real boundary: reason only.
select is(pg_temp.inv('open@wpa.example.test'), '{"result":"linked_elsewhere"}'::jsonb,
  'a refusal returns only the reason, never the stored name or locale');
select is(pg_temp.inv('coach2@wpa.example.test'), '{"result":"not_client"}'::jsonb,
  'a coach refusal returns only the reason');
select is(pg_temp.inv('ended@wpa.example.test'), '{"result":"ended"}'::jsonb,
  'an ended refusal returns only the reason');
select is(pg_temp.inv('active@wpa.example.test'), '{"result":"active"}'::jsonb,
  'an active refusal returns only the reason');
select is(pg_temp.inv('moved@wpa.example.test'), '{"result":"linked_elsewhere"}'::jsonb,
  'someone active with another coach is refused with the reason only');

-- ---------------------------------------------------------------- coach C2 and the client
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002c9');
select ok(pg_temp.sees('00000000-0000-4000-8000-0000000002b7'), 'the coach the person works with still reads the profile');
select ok(not pg_temp.sees('00000000-0000-4000-8000-0000000002b5'), 'a coach with no link reads nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002c0', 'aal1');
select ok(not pg_temp.sees('00000000-0000-4000-8000-0000000002b5'), 'a coach at AAL1 reads no client profile');

-- ---------------------------------------------------------------- the helper itself
reset role;
select is((select array_to_string(p.proconfig, ',') from pg_proc p
            where p.oid = 'app.coach_can_see_profile(uuid)'::regprocedure),
  'search_path=""', 'the helper pins an empty search_path');
select ok(not has_function_privilege('anon', 'app.coach_can_see_profile(uuid)', 'execute'),
  'anon cannot call the helper');
select pg_temp.login('00000000-0000-4000-8000-0000000002c0');
select is(app.coach_can_see_profile(null), false, 'no client means no access');
reset role;

select * from finish();
rollback;
