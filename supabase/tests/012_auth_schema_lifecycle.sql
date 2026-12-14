-- Link lifecycle and its edges (reviewer follow-up for the auth schema): dates only where a
-- status allows them, activation touches only the caller's own invite and uses their local date,
-- paused clients stay readable, withdrawing and re-inviting never unlocks anything, status
-- guards, consent edges and idempotent consent inserts. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- Coach C. Clients: K (UTC+14) and P (UTC−11) invited; X invited (must stay untouched by others'
-- sign-ins); A active and consented with a screening; S invited, consented, with a screening;
-- N a client with no consent rows at all.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach@life.example.test'),
  ('00000000-0000-4000-8000-00000000000a', 'a@life.example.test'),
  ('00000000-0000-4000-8000-00000000000b', 'k@life.example.test'),
  ('00000000-0000-4000-8000-00000000000d', 'p@life.example.test'),
  ('00000000-0000-4000-8000-00000000000e', 'x@life.example.test'),
  ('00000000-0000-4000-8000-00000000000f', 's@life.example.test'),
  ('00000000-0000-4000-8000-000000000010', 'n@life.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach', 'Coach', 'Europe/London'),
  ('00000000-0000-4000-8000-00000000000a', 'client', 'Ana', 'Europe/London'),
  ('00000000-0000-4000-8000-00000000000b', 'client', 'Kai', 'Pacific/Kiritimati'),
  ('00000000-0000-4000-8000-00000000000d', 'client', 'Pita', 'Pacific/Pago_Pago'),
  ('00000000-0000-4000-8000-00000000000e', 'client', 'Xan', 'Europe/London'),
  ('00000000-0000-4000-8000-00000000000f', 'client', 'Sam', 'Europe/London'),
  ('00000000-0000-4000-8000-000000000010', 'client', 'Noa', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-00000000000a', 'active', '2026-11-02'),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-00000000000b', 'invited', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-00000000000d', 'invited', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-00000000000e', 'invited', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-00000000000f', 'invited', null);
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-00000000000a'), ('00000000-0000-4000-8000-00000000000f');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-00000000000a', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-00000000000f', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-00000000000a', false, false, false, '2026-12'),
  ('00000000-0000-4000-8000-00000000000f', true, false, false, '2026-12');

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;

-- ---------------------------------------------------------------- dates follow the status
select throws_ok($$ update public.coach_clients set started_on = '2026-12-01'
  where client_id = '00000000-0000-4000-8000-00000000000f' $$, '23514', null,
  'an open invite cannot carry a start date');
select throws_ok($$ update public.coach_clients set ends_on = '2026-12-01'
  where client_id = '00000000-0000-4000-8000-00000000000f' $$, '23514', null,
  'an open invite cannot carry an end date');
select throws_ok($$ update public.coach_clients set status = 'withdrawn', started_on = '2026-12-01'
  where client_id = '00000000-0000-4000-8000-00000000000e' $$, '23514', null,
  'a withdrawn invite cannot carry a start date');
select throws_ok($$ update public.coach_clients set status = 'ended'
  where client_id = '00000000-0000-4000-8000-00000000000a' $$, '23514', null,
  'an ended link must have an end date');
select throws_ok($$ update public.coach_clients set ends_on = '2026-12-31'
  where client_id = '00000000-0000-4000-8000-00000000000a' $$, '23514', null,
  'an active link cannot carry an end date');
select throws_ok($$ update public.coach_clients set status = 'active'
  where client_id = '00000000-0000-4000-8000-00000000000e' $$, '23514', null,
  'an active link must have a start date');
select throws_ok($$ update public.coach_clients set status = 'deleted'
  where client_id = '00000000-0000-4000-8000-00000000000e' $$, '23514', null,
  'unknown statuses are refused');

-- ---------------------------------------------------------------- activation
select pg_temp.login('00000000-0000-4000-8000-00000000000b');
select public.activate_my_membership();
reset role;
select is((select status from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000b'), 'active',
  'signing in activates the caller''s invite');
select is((select status from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000e'), 'invited',
  'one client signing in leaves every other invite alone');
select is((select started_on from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000b'),
  (now() at time zone 'Pacific/Kiritimati')::date, 'the start date is the client''s local date (UTC+14)');
select pg_temp.login('00000000-0000-4000-8000-00000000000d');
select public.activate_my_membership();
reset role;
select is((select started_on from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000d'),
  (now() at time zone 'Pacific/Pago_Pago')::date, 'the start date is the client''s local date (UTC−11)');
select isnt((select started_on from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000b'),
  (select started_on from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000d'),
  'zones 25 hours apart give different start dates, so the server''s own date is not used');
update public.coach_clients set started_on = '2026-01-01' where client_id = '00000000-0000-4000-8000-00000000000b';
select pg_temp.login('00000000-0000-4000-8000-00000000000b');
select public.activate_my_membership();
reset role;
select is((select started_on from public.coach_clients where client_id = '00000000-0000-4000-8000-00000000000b'),
  '2026-01-01'::date, 'signing in again changes nothing (idempotent)');
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select public.activate_my_membership();
reset role;
select is((select count(*) from public.coach_clients
  where coach_id = '00000000-0000-4000-8000-0000000000c0' and status = 'invited'), 2::bigint,
  'the coach calling activation changes nothing');

-- ---------------------------------------------------------------- status guards
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'active') $$, '22023', null,
  'active → active is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'deleted') $$, '22023', null,
  'an unknown status is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'withdrawn') $$, '22023', null,
  'an accepted link cannot be withdrawn, only ended');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'invited') $$, '22023', null,
  'nothing goes back to invited through the RPC');

-- ---------------------------------------------------------------- paused clients stay readable
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'paused') $$,
  'coach pauses a client');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-00000000000a'), 1::bigint,
  'coach reads a paused client''s screening');
select is((select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-00000000000a'), 1::bigint,
  'coach reads a paused client''s settings');
select is((select count(*) from public.consents where user_id = '00000000-0000-4000-8000-00000000000a'), 1::bigint,
  'coach reads a paused client''s consents');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'active') $$,
  'coach resumes a paused client');
reset role;
select ok((select status = 'active' and ends_on is null from public.coach_clients
  where client_id = '00000000-0000-4000-8000-00000000000a'), 'a resumed client is active with no end date');

-- ---------------------------------------------------------------- ending never predates the start
update public.coach_clients set started_on = current_date + 3 where client_id = '00000000-0000-4000-8000-00000000000a';
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000a', 'ended') $$,
  'coach can end a client whose local date is before the start date (moved west)');
reset role;
select ok((select status = 'ended' and ends_on = started_on from public.coach_clients
  where client_id = '00000000-0000-4000-8000-00000000000a'), 'the end date is held at the start date');

-- ---------------------------------------------------------------- withdraw, then re-invite
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-00000000000f', 'withdrawn') $$,
  'coach withdraws an invite');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-00000000000f')
  + (select count(*) from public.consents where user_id = '00000000-0000-4000-8000-00000000000f')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-00000000000f'), 0::bigint,
  'a withdrawn invitee''s screening, consents and settings stay hidden');
reset role;
-- invite-client (service role) re-invites by moving the same row back to invited.
select throws_ok($$ update public.coach_clients set status = 'invited', started_on = '2026-12-01'
  where client_id = '00000000-0000-4000-8000-00000000000f' $$, '23514', null,
  'a re-invite cannot carry a start date');
select lives_ok($$ update public.coach_clients set status = 'invited'
  where client_id = '00000000-0000-4000-8000-00000000000f' $$, 're-inviting reopens the invite');
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-00000000000f')
  + (select count(*) from public.consents where user_id = '00000000-0000-4000-8000-00000000000f')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-00000000000f'), 0::bigint,
  'after withdraw and re-invite the coach still sees nothing but profile and status');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-00000000000f'), 1::bigint,
  'a re-invited client''s profile is visible to the coach');

-- ---------------------------------------------------------------- consent edges
reset role;
select pg_temp.login('00000000-0000-4000-8000-000000000010');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-000000000010', false, false, false, '2026-12') $$, '42501', null,
  'a client who never gave consent cannot record a screening');
insert into public.consents (user_id, client_generated_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-000000000010', '22222222-2222-4222-8222-222222222222', 'reminders', true, '2026-12');
select throws_ok($$ insert into public.consents (user_id, client_generated_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-000000000010', '22222222-2222-4222-8222-222222222222', 'reminders', true, '2026-12') $$,
  '23505', null, 'a retried consent insert is a duplicate, not a second event');
reset role;

-- Kai (active) withdraws health consent: the coach keeps profile, settings and the consent
-- history (the withdrawal itself is something the coach must see, brief §7), loses health data.
insert into public.client_settings (client_id) values ('00000000-0000-4000-8000-00000000000b');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-00000000000b', false, true, false, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-00000000000b', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-00000000000b', 'health_data', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-00000000000b'), 0::bigint,
  'after withdrawing consent the screening is hidden');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-00000000000b')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-00000000000b'), 2::bigint,
  'after withdrawing consent the coach still sees profile and settings');
select results_eq($$ select granted from public.current_consents
  where user_id = '00000000-0000-4000-8000-00000000000b' and kind = 'health_data' $$, $$ values (false) $$,
  'the coach sees that consent was withdrawn');
reset role;

select * from finish();
rollback;
