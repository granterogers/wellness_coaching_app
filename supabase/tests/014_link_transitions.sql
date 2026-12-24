-- The link lifecycle holds for every role (service role included), a client has at most one open
-- link, withdrawn invitees see nothing of the coach, and the remaining status guards and access
-- edges on withdrawn and ended links. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- Coach C, second coach C2. Clients: A active, P paused, E ended, W withdrawn, I invited, O with
-- no link, R ended past retention; all consented, with a screening.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach2@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a1', 'a@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a2', 'p@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a3', 'e@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a4', 'w@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a5', 'i@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a6', 'o@tr.example.test'),
  ('00000000-0000-4000-8000-0000000000a7', 'r@tr.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000000a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000000a2', 'client', 'Pia'),
  ('00000000-0000-4000-8000-0000000000a3', 'client', 'Eli'),
  ('00000000-0000-4000-8000-0000000000a4', 'client', 'Wil'),
  ('00000000-0000-4000-8000-0000000000a5', 'client', 'Ivy'),
  ('00000000-0000-4000-8000-0000000000a6', 'client', 'Ola'),
  ('00000000-0000-4000-8000-0000000000a7', 'client', 'Rae');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a1', 'active', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a2', 'paused', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a3', 'ended', '2026-01-05', '2026-06-30'),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a4', 'withdrawn', null, null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a5', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a7', 'ended', '2024-01-08', '2024-06-28');
insert into public.client_settings (client_id)
  select id from public.profiles where role = 'client' and id::text like '00000000-0000-4000-8000-0000000000a%';
insert into public.consents (user_id, kind, granted, policy_version)
  select id, 'health_data', true, '2026-12' from public.profiles
   where role = 'client' and id::text like '00000000-0000-4000-8000-0000000000a%';
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  select id, false, false, false, '2026-12' from public.profiles
   where role = 'client' and id::text like '00000000-0000-4000-8000-0000000000a%';
-- An ended link's coach reads only what was recorded while they coached: date that row inside the link.
set local session_replication_role = replica; -- screenings are append-only: dated as postgres
update public.screenings set created_at = '2026-03-02 09:00Z' where client_id = '00000000-0000-4000-8000-0000000000a3';
set local session_replication_role = origin;

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- Server-side code (Edge Functions) with the service-role key.
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
$$;

-- ---------------------------------------------------------------- the lifecycle binds the service role too
select throws_ok($$ update public.coach_clients set status = 'invited', started_on = null, ends_on = null
  where client_id = '00000000-0000-4000-8000-0000000000a3' $$, '23514', null,
  'an ended link cannot be re-invited (its history and retention dates stay)');
select throws_ok($$ update public.coach_clients set status = 'active', ends_on = null
  where client_id = '00000000-0000-4000-8000-0000000000a3' $$, '23514', null, 'an ended link cannot be reopened');
select throws_ok($$ update public.coach_clients set status = 'active', started_on = '2026-12-01'
  where client_id = '00000000-0000-4000-8000-0000000000a4' $$, '23514', null,
  'a withdrawn invite cannot become active without a new invite');
select throws_ok($$ update public.coach_clients set status = 'invited', started_on = null
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, '23514', null, 'an active link cannot go back to invited');
select throws_ok($$ update public.coach_clients set status = 'withdrawn', started_on = null
  where client_id = '00000000-0000-4000-8000-0000000000a2' $$, '23514', null, 'a paused link cannot be withdrawn');
select is((select status from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a3'), 'ended',
  'the ended link is untouched');

-- ---------------------------------------------------------------- one open link per client
select throws_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c9', '00000000-0000-4000-8000-0000000000a1') $$, '23505', null,
  'a second coach cannot invite a client who already has an open link');
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
select public.activate_my_membership();
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c9', 'aal2');
select is((select count(*) from public.screenings) + (select count(*) from public.consents), 0::bigint,
  'a second coach never gains access through the client''s sign-in');
reset role;
select lives_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c9', '00000000-0000-4000-8000-0000000000a3') $$,
  'a client whose link ended can be invited by a coach again (a new link)');

-- ---------------------------------------------------------------- RPC guards on every status
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a4', 'withdrawn') $$, '22023', null,
  'withdrawn → withdrawn is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a2', 'paused') $$, '22023', null,
  'paused → paused is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a3', 'paused') $$, '22023', null,
  'ended → paused is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a3', 'withdrawn') $$, '22023', null,
  'ended → withdrawn is refused');
select throws_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000000a5', 'paused') $$, '22023', null,
  'an open invite cannot be paused');
select throws_ok($$ select public.set_rest_allowance('00000000-0000-4000-8000-0000000000a4', 3::smallint) $$, '42501', null,
  'a withdrawn invitee''s allowance cannot be set');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a4',
  (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a4')) $$, '42501', null,
  'a withdrawn invitee''s health information cannot be marked seen');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a3',
  (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a3')) $$,
  'an ended client''s health information can still be marked seen (read-only history)');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a4')
  + (select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000000a4')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000000a4'), 0::bigint,
  'a withdrawn invitee''s data stays hidden');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a3'), 1::bigint,
  'an ended client''s history stays readable');

-- ---------------------------------------------------------------- what each client sees of the coach
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a4');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000c0'), 0::bigint,
  'a withdrawn invitee no longer sees the coach''s profile');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a5');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000c0'), 1::bigint,
  'an invited client sees who invited them');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000000c9'), 0::bigint,
  'a client does not see a coach they have no link with');
reset role;

-- ---------------------------------------------------------------- server code cannot shortcut the lifecycle
select pg_temp.svc();
select throws_ok($$ update public.coach_clients set client_id = '00000000-0000-4000-8000-0000000000a6'
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, '23514', null,
  'a link cannot be re-pointed to someone who was never invited');
select throws_ok($$ update public.coach_clients set coach_id = '00000000-0000-4000-8000-0000000000c9'
  where client_id = '00000000-0000-4000-8000-0000000000a3' $$, '23514', null,
  'an ended link cannot be handed to another coach');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a6', 'ended', '2026-01-01', '2026-01-02') $$,
  '23514', null, 'a link cannot be created already ended');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id, status, started_on)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a6', 'active', '2026-01-01') $$,
  '23514', null, 'a link cannot be created already active');
select throws_ok($$ update public.coach_clients set status = 'active', started_on = current_date
  where client_id = '00000000-0000-4000-8000-0000000000a5' $$, '23514', null,
  'only the client accepts an invite');
select throws_ok($$ update public.coach_clients set started_on = '2025-01-01'
  where client_id = '00000000-0000-4000-8000-0000000000a2' $$, '23514', null, 'a start date does not change');
select throws_ok($$ update public.coach_clients set ends_on = '2026-12-31'
  where client_id = '00000000-0000-4000-8000-0000000000a3' $$, '23514', null,
  'an ended link''s dates (the retention clock) do not change');
select throws_ok($$ delete from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a3' $$,
  '42501', null, 'an ended link stays until retention');
select throws_ok($$ delete from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a2' $$,
  '42501', null, 'an accepted link is ended, not deleted');
select lives_ok($$ insert into public.coach_clients (coach_id, client_id)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a6') $$,
  'server code creates an invite');
select lives_ok($$ update public.coach_clients set status = 'invited'
  where client_id = '00000000-0000-4000-8000-0000000000a4' $$, 'server code re-invites a withdrawn invitee');
select lives_ok($$ delete from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a6' $$,
  'server code can delete an open invite');
select lives_ok($$ delete from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a7' $$,
  'server code can delete an ended link past retention');
reset role;
select is((select count(*) from public.coach_clients
  where client_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2',
                      '00000000-0000-4000-8000-0000000000a3')
    and coach_id = '00000000-0000-4000-8000-0000000000c0'), 3::bigint,
  'the active, paused and ended links are all still there');

-- ---------------------------------------------------------------- consent write ids are per user
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
insert into public.consents (user_id, client_generated_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '44444444-4444-4444-8444-444444444444', 'reminders', true, '2026-12');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a2');
select lives_ok($$ insert into public.consents (user_id, client_generated_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000000a2', '44444444-4444-4444-8444-444444444444', 'reminders', true, '2026-12') $$,
  'another user''s consent write id never collides with yours');
reset role;

select * from finish();
rollback;
