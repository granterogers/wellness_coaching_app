-- Health-data consent and screenings need a coach link that is not withdrawn (rls-auditor L2 on
-- PR #14). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Coach C. I invited, A active, P paused, E ended, W withdrawn, U a client profile with no link.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b1', 'invited@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b2', 'active@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b3', 'paused@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b4', 'ended@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b5', 'withdrawn@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b6', 'unlinked@lhr.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach', 'Coach', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b1', 'client', 'Ivy', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b2', 'client', 'Ana', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b3', 'client', 'Pia', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b4', 'client', 'Eli', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b5', 'client', 'Wil', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b6', 'client', 'Uma', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b1', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b2', 'active', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b3', 'paused', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b4', 'ended', '2026-09-01', '2026-11-30'),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b5', 'withdrawn', null, null);
-- W consented while the invite was open, before it was withdrawn.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000002b5', 'health_data', true, '2026-12');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
$$;
create function pg_temp.grant_health(uid uuid) returns void language sql as $$
  insert into public.consents (user_id, kind, granted, policy_version) values (uid, 'health_data', true, '2026-12');
$$;
create function pg_temp.screen(uid uuid) returns void language sql as $$
  insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values (uid, false, false, false, '2026-12');
$$;
grant execute on function pg_temp.grant_health(uuid), pg_temp.screen(uuid) to public;

-- ---------------------------------------------------------------- linked clients may record
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b1');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b1') $$,
  'an invited client can grant health-data consent (onboarding)');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b1') $$,
  'an invited client can record a screening');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b2');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b2') $$,
  'an active client can grant health-data consent');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b2') $$,
  'an active client can record a screening');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b3');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b3') $$,
  'a paused client can grant health-data consent');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b4');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b4') $$,
  'an ended client can grant health-data consent');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b4') $$,
  'an ended client can record a screening');

-- ---------------------------------------------------------------- withdrawn and unlinked may not
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b5');
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b5') $$, '42501', null,
  'a withdrawn invitee cannot grant health-data consent');
select throws_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b5') $$, '42501', null,
  'a withdrawn invitee cannot record a screening, even with consent given before the withdrawal');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b5', 'health_data', false, '2026-12') $$,
  'a withdrawn invitee can still withdraw consent');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b5', 'reminders', true, '2026-12') $$,
  'reminder consent holds no health information and is unaffected');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b6');
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b6') $$, '42501', null,
  'a client with no link cannot grant health-data consent');
select throws_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b1', 'health_data', true, '2026-12') $$, '42501', null,
  'nobody can grant consent for someone else');

-- ---------------------------------------------------------------- re-invited: open again
reset role;
update public.coach_clients set status = 'invited'
 where client_id = '00000000-0000-4000-8000-0000000002b5';
select pg_temp.login('00000000-0000-4000-8000-0000000002b5');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b5') $$,
  'once re-invited, the client can grant health-data consent again');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b5') $$,
  'once re-invited, the client can record a screening');

-- ---------------------------------------------------------------- the helper itself
reset role;
select is(
  (select proconfig from pg_catalog.pg_proc where oid = 'app.i_am_linked()'::regprocedure),
  array['search_path=""'], 'app.i_am_linked pins an empty search_path');

select * from finish();
rollback;
