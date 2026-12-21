-- The roster's next session stays live: a change to a session pulses its coach's roster topic,
-- once per statement, never another coach, and not for a deleted link's session. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Coach X with A (active) and B (active); coach Y with D (active).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000041c0', 'x@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041c1', 'y@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041a1', 'a@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041a2', 'b@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041a3', 'd@spulse.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000041c0', 'coach', 'X', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041c1', 'coach', 'Y', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041a3', 'client', 'D', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a1', 'active', now() - interval '10 days', current_date - 9),
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a2', 'active', now() - interval '10 days', current_date - 9),
  ('00000000-0000-4000-8000-0000000041c1', '00000000-0000-4000-8000-0000000041a3', 'active', now() - interval '10 days', current_date - 9);

create function pg_temp.sent(topic text) returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = sent.topic
$$;
-- Messages a statement adds on X's topic and on Y's, run as the coach `who` at AAL2 (null: postgres).
create function pg_temp.pulses(stmt text, who uuid default null) returns bigint[]
language plpgsql as $$
declare
  x bigint := pg_temp.sent('roster:00000000-0000-4000-8000-0000000041c0');
  y bigint := pg_temp.sent('roster:00000000-0000-4000-8000-0000000041c1');
begin
  if who is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    set local role authenticated;
  end if;
  execute stmt;
  reset role;
  return array[pg_temp.sent('roster:00000000-0000-4000-8000-0000000041c0') - x,
               pg_temp.sent('roster:00000000-0000-4000-8000-0000000041c1') - y];
end $$;

select is(pg_temp.pulses($$ insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a1', '00000000-0000-4000-8000-0000000041d1',
   now() + interval '1 day', now() + interval '1 day 50 minutes') $$, '00000000-0000-4000-8000-0000000041c0'),
  array[1, 0]::bigint[], 'the coach adding a session pulses their own roster, not another coach''s');
select is((select payload - 'id' from realtime.messages where topic = 'roster:00000000-0000-4000-8000-0000000041c0'
            order by inserted_at desc, id limit 1), '{}'::jsonb, 'the pulse carries nothing');
select is(pg_temp.pulses($$ update public.sessions set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
  where client_generated_id = '00000000-0000-4000-8000-0000000041d1' $$, '00000000-0000-4000-8000-0000000041c0'),
  array[1, 0]::bigint[], 'moving it pulses');
select is(pg_temp.pulses($$ update public.sessions set meeting_url = meeting_url
  where client_generated_id = '00000000-0000-4000-8000-0000000041d1' $$, '00000000-0000-4000-8000-0000000041c0'),
  array[0, 0]::bigint[], 'an update that changes nothing sends nothing');

insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a2', '00000000-0000-4000-8000-0000000041d2',
   now() + interval '2 days', now() + interval '2 days 50 minutes'),
  ('00000000-0000-4000-8000-0000000041c1', '00000000-0000-4000-8000-0000000041a3', '00000000-0000-4000-8000-0000000041d3',
   now() + interval '2 days', now() + interval '2 days 50 minutes');
select is(pg_temp.pulses($$ update public.sessions set status = 'cancelled'
  where coach_id = '00000000-0000-4000-8000-0000000041c0' $$),
  array[1, 0]::bigint[], 'two of a coach''s clients'' sessions in one statement: one pulse');
select is(pg_temp.pulses($$ update public.sessions set status = 'cancelled' $$),
  array[0, 1]::bigint[], 'a bulk change pulses each coach whose sessions changed, once');
select is(pg_temp.pulses($$ update public.sessions set meeting_url = 'https://meet.example.test/both'
  where client_generated_id in ('00000000-0000-4000-8000-0000000041d1', '00000000-0000-4000-8000-0000000041d3') $$),
  array[1, 1]::bigint[], 'one statement changing both coaches'' sessions: one pulse each');

-- Ending a link cancels its sessions to come: that change pulses as well as the link's.
insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c1', '00000000-0000-4000-8000-0000000041a3', '00000000-0000-4000-8000-0000000041d4',
   now() + interval '3 days', now() + interval '3 days 50 minutes');
select is(pg_temp.pulses($$ select public.set_client_status('00000000-0000-4000-8000-0000000041a3', 'ended') $$,
  '00000000-0000-4000-8000-0000000041c1'), array[0, 2]::bigint[],
  'ending a link: one pulse for the link, one for the sessions it cancelled');
select is((select status from public.sessions where client_generated_id = '00000000-0000-4000-8000-0000000041d4'),
  'cancelled', 'the session still to come was cancelled');

-- A deleted link's sessions are out of sight: changing one after that sends nothing.
delete from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000041a2';
select is(pg_temp.pulses($$ update public.sessions set meeting_url = 'https://meet.example.test/late'
  where client_generated_id = '00000000-0000-4000-8000-0000000041d2' $$),
  array[0, 0]::bigint[], 'a deleted link''s session changing sends nothing');
select isnt((select link_deleted_at from public.sessions
              where client_generated_id = '00000000-0000-4000-8000-0000000041d2' and meeting_url = 'https://meet.example.test/late'),
  null, '(that session is still there, detached, and the change landed)');

create function pg_temp.all_sent() returns bigint language sql as $$ select count(*) from realtime.messages $$;
create function pg_temp.total(stmt text, who uuid default null) returns bigint language plpgsql as $$
declare t bigint := pg_temp.all_sent();
begin
  perform pg_temp.pulses(stmt, who);
  return pg_temp.all_sent() - t;
end $$;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000041a4', 'w@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041a5', 'n@spulse.example.test'),
  ('00000000-0000-4000-8000-0000000041a6', 'e@spulse.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000041a4', 'client', 'W', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041a5', 'client', 'N', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000041a6', 'client', 'E', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a4', 'invited', now() - interval '3 days');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a6', 'active', now() - interval '10 days', current_date - 9);

-- 10. Only the coach's topic, a private broadcast named roster (the front end listens for that event).
select is(pg_temp.total($$ insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a6', '00000000-0000-4000-8000-0000000041e1',
   now() + interval '1 day', now() + interval '1 day 50 minutes') $$, '00000000-0000-4000-8000-0000000041c0'),
  1::bigint, 'one message in all, on no topic but the coach''s (not the client''s)');
select is((select array[event, extension, private::text] from realtime.messages
            where topic = 'roster:00000000-0000-4000-8000-0000000041c0' order by inserted_at desc, id limit 1),
  array['roster', 'broadcast', 'true'], 'it is a private broadcast named roster');

-- 12. A withdrawn invite's coach no longer reads its sessions: a later change sends them nothing.
insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a4', '00000000-0000-4000-8000-0000000041e2',
   now() - interval '2 days', now() - interval '2 days' + interval '50 minutes');
update public.coach_clients set status = 'withdrawn' where client_id = '00000000-0000-4000-8000-0000000041a4';
select is(pg_temp.pulses($$ update public.sessions set meeting_url = 'https://meet.example.test/w'
  where client_generated_id = '00000000-0000-4000-8000-0000000041e2' $$),
  array[0, 0]::bigint[], 'a withdrawn invite''s session changing sends nothing');

-- 13. A session of a pair with no link at all (e.g. a Calendly booking the sync files before the invite).
select is(pg_temp.pulses($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a5', now() + interval '1 day', now() + interval '1 day 1 hour') $$),
  array[0, 0]::bigint[], 'a session the coach can''t read (no link) sends nothing');

-- 14. A deleted link's sessions stay out of sight after a new invite to the same person.
insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a2', 'invited', now());
select is(pg_temp.pulses($$ update public.sessions set meeting_url = 'https://meet.example.test/again'
  where client_generated_id = '00000000-0000-4000-8000-0000000041d2' $$),
  array[0, 0]::bigint[], 'a deleted link''s session sends nothing, even once the person is invited again');

-- 15. Delete path: the trigger exists and pulses (sessions are deleted only by cascade, but the trigger must fire).
select is(pg_temp.pulses($$ delete from public.sessions where client_generated_id = '00000000-0000-4000-8000-0000000041e1' $$),
  array[1, 0]::bigint[], 'deleting a session the coach reads pulses');

-- 16-17. Account deletion: bounded, and only the coach's topic.
insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  select '00000000-0000-4000-8000-0000000041c0', '00000000-0000-4000-8000-0000000041a6', now() + i * interval '1 day', now() + i * interval '1 day' + interval '1 hour'
    from generate_series(1, 20) i;
select cmp_ok(pg_temp.total($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000041a6' $$),
  '<=', 2::bigint, 'a client deleting their account with 20 sessions sends at most two messages');
select is(pg_temp.pulses($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000041a5' $$),
  array[0, 0]::bigint[], 'deleting an account whose sessions no coach reads sends nothing');

select * from finish();
rollback;
