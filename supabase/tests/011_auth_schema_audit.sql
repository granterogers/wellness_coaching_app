-- rls-auditor follow-up for the auth schema: consent before health data, no consent oracle,
-- invite = profile + status only, IANA zones, avatar paths, sequence privileges, withdrawing an
-- invite, a second unlinked coach, ended links, and write/delete/anon negatives. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(63);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach2@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000a1', 'a@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'b@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000f6', 'f@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000e5', 'u@audit.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000000a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000000b2', 'client', 'Ben'),
  ('00000000-0000-4000-8000-0000000000f6', 'client', 'Fin'),
  ('00000000-0000-4000-8000-0000000000e5', 'client', 'Uma');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a1', 'active', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000b2', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000f6', 'ended', '2026-01-05', '2026-06-30');
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-0000000000a1'), ('00000000-0000-4000-8000-0000000000b2'),
  ('00000000-0000-4000-8000-0000000000f6');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000b2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000f6', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000e5', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-0000000000b2', true, false, false, '2026-12'),
  ('00000000-0000-4000-8000-0000000000f6', false, false, false, '2026-12');
-- An ended link's coach reads only what was recorded while they coached: date that row inside the link.
set local session_replication_role = replica; -- screenings are append-only: dated as postgres
update public.screenings set created_at = '2026-03-02 09:00Z' where client_id = '00000000-0000-4000-8000-0000000000f6';
set local session_replication_role = origin;

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  select set_config('role', 'authenticated', true);
$$;

-- ---------------------------------------------------------------- schema-level
select ok(not has_sequence_privilege('anon', 'public.consents_id_seq', 'select')
      and not has_sequence_privilege('authenticated', 'public.consents_id_seq', 'update')
      and not has_sequence_privilege('authenticated', 'public.consents_id_seq', 'usage'),
  'anon and authenticated have no privileges on consents_id_seq');
select ok(not has_function_privilege('authenticated', 'app.has_health_consent(uuid)', 'execute'),
  'the any-user consent lookup is not callable by authenticated');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000e5') $$, '23514', null,
  'a link must join a coach to a client');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000c9') $$, '23514', null,
  'a coach cannot be linked as a client');
select throws_ok($$ update public.coach_clients set client_id = '00000000-0000-4000-8000-0000000000c9'
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, '23514', null,
  'a link cannot be re-pointed at a coach');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id, status)
  values ('00000000-0000-4000-8000-0000000000c9', '00000000-0000-4000-8000-0000000000e5', 'active') $$, '23514', null,
  'an active link needs a start date');
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000d7', 'tz1@audit.example.test'),
  ('00000000-0000-4000-8000-0000000000d8', 'tz2@audit.example.test');
select throws_ok($$ insert into public.profiles (id, role, full_name, timezone)
  values ('00000000-0000-4000-8000-0000000000d7', 'client', 'Tz', 'XYZ-14') $$, '23514', null,
  'a new profile with a POSIX zone string is rejected (invite path)');
select lives_ok($$ insert into public.profiles (id, role, full_name, timezone)
  values ('00000000-0000-4000-8000-0000000000d8', 'client', 'Tz', 'UTC') $$, 'a new profile in UTC is accepted');

-- ---------------------------------------------------------------- client A (AAL2, still not a coach)
select pg_temp.login('00000000-0000-4000-8000-0000000000a1', 'aal2');
select ok(not app.is_coach(), 'a client at AAL2 is not a coach');
select is((select count(*) from public.coach_clients), 1::bigint, 'a client at AAL2 sees only their own link');
select throws_ok($$ select app.has_health_consent('00000000-0000-4000-8000-0000000000e5') $$, '42501', null,
  'a client cannot probe another user''s health-data consent');
select throws_ok($$ update public.profiles set timezone = 'XYZ-14' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'a POSIX zone string is rejected');
select throws_ok($$ update public.profiles set timezone = 'posix/Europe/London' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'a tzdata-internal zone name is rejected');
select lives_ok($$ update public.profiles set timezone = 'America/Argentina/Buenos_Aires' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  'a three-part IANA zone is accepted');
select throws_ok($$ update public.profiles set avatar_path = '00000000-0000-4000-8000-0000000000b2/x.jpg'
  where id = '00000000-0000-4000-8000-0000000000a1' $$, '42501', null, 'avatar_path never points at another person''s folder');
select throws_ok($$ update public.profiles set avatar_path = '00000000-0000-4000-8000-0000000000a1/../b2/x.jpg'
  where id = '00000000-0000-4000-8000-0000000000a1' $$, '42501', null, 'avatar_path cannot climb out of the folder');
select throws_ok($$ update public.profiles set avatar_path = '00000000-0000-4000-8000-0000000000a1/me.jpg'
  where id = '00000000-0000-4000-8000-0000000000a1' $$, '42501', null, 'nor is it written directly: set_my_photo checks the file (062)');
select throws_ok($$ delete from public.profiles $$, '42501', null, 'clients cannot delete profiles');
select throws_ok($$ delete from public.client_settings $$, '42501', null, 'clients cannot delete settings');
select throws_ok($$ delete from public.screenings $$, '42501', null, 'clients cannot delete screenings');
select throws_ok($$ delete from public.coach_clients $$, '42501', null, 'clients cannot delete links');
select throws_ok($$ insert into public.client_settings (client_id) values ('00000000-0000-4000-8000-0000000000a1') $$,
  '42501', null, 'clients cannot insert settings rows');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c9', '00000000-0000-4000-8000-0000000000a1') $$, '42501', null,
  'clients cannot link themselves to a coach');
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', 'health_data', false, '2026-12');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', true, true, true, '2026-12') $$, '42501', null,
  'a client without current health-data consent cannot record a screening');
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', 'health_data', true, '2026-12');
select lives_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12') $$,
  'with consent granted again, the client can record a screening');

-- ---------------------------------------------------------------- client B (invited)
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000b2');
select is((select count(*) from public.current_consents where user_id <> '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'a client sees no one else''s current consents');
select is((select count(*) from public.current_consents), 1::bigint, 'a client sees their own current consent');

-- ---------------------------------------------------------------- coach at AAL1
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal1');
select is((select count(*) from public.client_settings), 0::bigint, 'coach at AAL1 sees no settings');
select is((select count(*) from public.consents), 0::bigint, 'coach at AAL1 sees no consents');
select is((select count(*) from public.current_consents), 0::bigint, 'coach at AAL1 sees no current consents');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 3::smallint) $$, '42501', null,
  'coach at AAL1 cannot set the rest-day allowance');

-- ---------------------------------------------------------------- coach at AAL2
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'coach sees no consents for an invited client');
select is((select count(*) from public.current_consents where user_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'coach sees no current consents for an invited client');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'coach sees no screening for an invited client, even with consent');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000f6'), 1::bigint,
  'coach keeps read access to an ended client');
update public.profiles set full_name = 'Renamed' where id = '00000000-0000-4000-8000-0000000000a1';
select throws_ok($$ update public.client_settings set rest_days_per_week = 7 $$, '42501', null,
  'coach cannot write the allowance column directly');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000e5') $$, '42501', null,
  'coach cannot create links through the Data API (invite-client does)');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 8::smallint) $$, '22023', null,
  'the allowance must be 0 to 7');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', null) $$, '22023', null,
  'a null allowance is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a1', null) $$, '22023', null,
  'a null status is refused');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000f6', 3::smallint) $$, '42501', null,
  'an ended client''s allowance cannot change');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000f6', 'active') $$, '22023', null,
  'an ended link stays ended');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000b2', 3::smallint) $$, '42501', null,
  'an invited client''s allowance cannot be set');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000b2', 'ended') $$, '22023', null,
  'an invite is withdrawn, never ended');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000b2', 'withdrawn') $$,
  'coach can withdraw an invite');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'withdrawing an invite does not reveal the invitee''s screening');
select is((select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'withdrawing an invite does not reveal the invitee''s consents');
select is((select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'withdrawing an invite does not reveal the invitee''s settings');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000b2'), 1::bigint,
  'a withdrawn invite still shows its profile to the coach');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000b2', 'active') $$, '22023', null,
  'a withdrawn invite cannot be reopened');

-- ---------------------------------------------------------------- a withdrawn invite stays withdrawn
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000b2');
select public.activate_my_membership();
reset role;
select is((select status from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000b2'), 'withdrawn',
  'signing in does not revive a withdrawn invite');
select ok((select ends_on is null and started_on is null from public.coach_clients
  where client_id = '00000000-0000-4000-8000-0000000000b2'), 'a withdrawn invite has no dates');
delete from public.client_settings where client_id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select lives_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 4::smallint) $$,
  'setting the allowance creates a missing settings row');
reset role;
select is((select rest_days_per_week from public.client_settings where client_id = '00000000-0000-4000-8000-0000000000a1'),
  4::smallint, 'the created settings row holds the allowance');
select is((select full_name from public.profiles where id = '00000000-0000-4000-8000-0000000000a1'), 'Ana',
  'the coach cannot edit a client''s profile');

-- ---------------------------------------------------------------- second, unlinked coach
select pg_temp.login('00000000-0000-4000-8000-0000000000c9', 'aal2');
select is((select count(*) from public.profiles) + (select count(*) from public.coach_clients)
  + (select count(*) from public.consents) + (select count(*) from public.current_consents)
  + (select count(*) from public.screenings) + (select count(*) from public.client_settings), 1::bigint,
  'an unlinked coach at AAL2 sees only their own profile');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a1', 3::smallint) $$, '42501', null,
  'an unlinked coach cannot set another coach''s client''s allowance');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a1', 'paused') $$, '42501', null,
  'an unlinked coach cannot change another coach''s client');

-- ---------------------------------------------------------------- anon
reset role;
set local role anon;
select throws_ok($$ select 1 from public.coach_clients $$, '42501', null, 'anon cannot read links');
select throws_ok($$ select 1 from public.client_settings $$, '42501', null, 'anon cannot read settings');
select throws_ok($$ select 1 from public.consents $$, '42501', null, 'anon cannot read consents');
select throws_ok($$ select 1 from public.current_consents $$, '42501', null, 'anon cannot read current consents');
select throws_ok($$ select 1 from public.screenings $$, '42501', null, 'anon cannot read screenings');
reset role;

select * from finish();
rollback;
