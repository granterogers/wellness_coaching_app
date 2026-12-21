-- The roster's next session stays live: a change to a session pulses its coach's roster topic,
-- once per statement, never another coach, and not for a deleted link's session. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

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

select * from finish();
rollback;
