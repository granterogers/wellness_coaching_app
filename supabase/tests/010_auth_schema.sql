-- RLS, column privileges and RPCs for profiles, coach_clients, client_settings, consents and
-- screenings (brief §5, §6). Positive and negative cases for every table. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

-- People: coach C; clients A (active, consented), B (invited), D (active, consent withdrawn);
-- U (a client with no link to C).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach@rls.example.test'),
  ('00000000-0000-4000-8000-0000000000a1', 'a@rls.example.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'b@rls.example.test'),
  ('00000000-0000-4000-8000-0000000000d4', 'd@rls.example.test'),
  ('00000000-0000-4000-8000-0000000000e5', 'u@rls.example.test');
insert into public.profiles (id, role, full_name, locale, timezone) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach', 'Coach', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000000a1', 'client', 'Ana', 'es', 'Europe/Madrid'),
  ('00000000-0000-4000-8000-0000000000b2', 'client', 'Ben', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000000d4', 'client', 'Dev', 'en', 'Asia/Kolkata'),
  ('00000000-0000-4000-8000-0000000000e5', 'client', 'Uma', 'en', 'Atlantic/Cape_Verde');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a1', 'active', '2026-11-02'),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000b2', 'invited', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000d4', 'active', '2026-11-02');
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-0000000000a1'), ('00000000-0000-4000-8000-0000000000b2'),
  ('00000000-0000-4000-8000-0000000000d4'), ('00000000-0000-4000-8000-0000000000e5');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000d4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000d4', 'health_data', false, '2026-12'),
  ('00000000-0000-4000-8000-0000000000e5', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12'),
  ('00000000-0000-4000-8000-0000000000d4', true, false, false, '2026-12'),
  ('00000000-0000-4000-8000-0000000000e5', false, false, false, '2026-12');

-- Switch identity. Call only as postgres (`reset role` first): the baseline revokes EXECUTE on new
-- functions, so the authenticated role cannot call this helper.
create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  select set_config('role', 'authenticated', true);
$$;

-- ---------------------------------------------------------------- client A
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');

select is((select count(*) from public.profiles), 2::bigint, 'client sees exactly their own and their coach''s profile');
select is((select count(*) from public.profiles where id in ('00000000-0000-4000-8000-0000000000b2',
  '00000000-0000-4000-8000-0000000000e5')), 0::bigint, 'client cannot see other clients'' profiles');
select lives_ok($$ update public.profiles set full_name = 'Ana María' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  'client can update their own name');
select throws_ok($$ update public.profiles set role = 'coach' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '42501', null, 'client cannot change their role');
select throws_ok($$ update public.profiles set timezone = 'Mars/Olympus' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'an unknown time zone is rejected');
update public.profiles set full_name = 'Hacked' where id = '00000000-0000-4000-8000-0000000000b2';
select throws_ok($$ insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000000a1', 'client', 'x') $$,
  '42501', null, 'client cannot insert profiles');

select is((select count(*) from public.coach_clients), 1::bigint, 'client sees only their own coach link');
select throws_ok($$ update public.coach_clients set status = 'ended' $$, '42501', null, 'client cannot update their link');

select is((select count(*) from public.client_settings), 1::bigint, 'client sees only their own settings');
select lives_ok($$ update public.client_settings set theme = 'dark' where client_id = '00000000-0000-4000-8000-0000000000a1' $$,
  'client can change their theme');
select throws_ok($$ update public.client_settings set rest_days_per_week = 7 $$, '42501', null,
  'client cannot change their own rest-day allowance');

select throws_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', 'health_data', true, '2026-12') $$, '42501', null,
  'client cannot record consent for someone else');
select throws_ok($$ insert into public.consents (user_id, kind, granted, policy_version, granted_at)
  values ('00000000-0000-4000-8000-0000000000a1', 'reminders', true, '2026-12', '2020-01-01') $$, '42501', null,
  'client cannot set consent timestamps');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', 'voice_notes', true, '2026-12') $$, 'client can grant a consent');
select throws_ok($$ update public.consents set granted = false $$, '42501', null, 'consents cannot be updated');
select throws_ok($$ delete from public.consents $$, '42501', null, 'consents cannot be deleted');
select is((select count(*) from public.consents where user_id <> '00000000-0000-4000-8000-0000000000a1'), 0::bigint,
  'client cannot read other people''s consents');

select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', false, false, false, '2026-12') $$, '42501', null,
  'client cannot insert a screening for someone else');
select throws_ok($$ update public.screenings set details = 'x' $$, '42501', null, 'screenings cannot be updated');
select is((select count(*) from public.screenings), 1::bigint, 'client reads only their own screening');

select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000d4', 'ended') $$, '42501', null,
  'a client cannot change link status');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 7::smallint) $$, '42501', null,
  'a client cannot set their rest-day allowance through the RPC');

reset role;
select is((select full_name from public.profiles where id = '00000000-0000-4000-8000-0000000000b2'), 'Ben',
  'client update of another profile changed nothing');
select ok((select granted_at > now() - interval '1 minute' and withdrawn_at is null from public.consents
  where user_id = '00000000-0000-4000-8000-0000000000a1' and kind = 'voice_notes'), 'consent time is stamped by the server');
select results_eq($$ select kind, granted from public.current_consents
  where user_id = '00000000-0000-4000-8000-0000000000d4' $$, $$ values ('health_data', false) $$,
  'current_consents shows the latest event (withdrawal wins)');

-- ---------------------------------------------------------------- coach without TOTP
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal1');
select is((select count(*) from public.profiles), 1::bigint, 'coach at AAL1 sees only their own profile');
select is((select count(*) from public.coach_clients), 0::bigint, 'coach at AAL1 sees no client links');
select is((select count(*) from public.screenings), 0::bigint, 'coach at AAL1 sees no screenings');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a1', 'paused') $$, '42501', null,
  'coach at AAL1 cannot change link status');

-- ---------------------------------------------------------------- coach with TOTP
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.profiles), 4::bigint, 'coach sees own and linked profiles (invited included)');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000e5'), 0::bigint,
  'coach cannot see an unlinked person');
select is((select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'coach sees nothing but profile and status for an invited client');
select results_eq($$ select client_id from public.screenings $$,
  $$ values ('00000000-0000-4000-8000-0000000000a1'::uuid) $$,
  'coach reads screenings only for linked clients with health consent');
select is((select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000000d4'), 2::bigint,
  'coach sees a linked client''s consent history, withdrawal included');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000b2', 'active') $$, '22023', null,
  'an invite becomes active only when the client signs in');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a1', 'paused') $$,
  'coach can pause a client');
select lives_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 3::smallint) $$,
  'coach can set the rest-day allowance');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000e5', 3::smallint) $$, '42501', null,
  'coach cannot touch an unlinked client');

-- ---------------------------------------------------------------- withdrawal hides health data
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', 'health_data', false, '2026-12');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.screenings), 0::bigint, 'after withdrawal the coach no longer sees the screening');

-- ---------------------------------------------------------------- invited client signs in
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000b2');
select public.activate_my_membership();
reset role;
select ok((select status = 'active' and started_on is not null from public.coach_clients
  where client_id = '00000000-0000-4000-8000-0000000000b2'), 'first sign-in activates the invite');

-- ---------------------------------------------------------------- anon
set local role anon;
select throws_ok($$ select 1 from public.profiles $$, '42501', null, 'anon cannot read profiles');
reset role;

select * from finish();
rollback;
