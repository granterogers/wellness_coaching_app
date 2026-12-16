-- The roster's live signal (brief §10): an empty broadcast on roster:<coach> when something the
-- coach may read changes, and only that coach (at AAL2) may receive it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Coach X: A (active, consents), B (active, health consent withdrawn), C (invited), E (ended),
-- V (active, health consent but no voice-note consent). Coach Y: none of them.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000032c0', 'x@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032c1', 'y@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a1', 'a@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a2', 'b@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a3', 'c@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a5', 'e@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a6', 'v@pulse.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000032c0', 'coach', 'X', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032c1', 'coach', 'Y', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a3', 'client', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a5', 'client', 'E', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a6', 'client', 'V', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a1', 'active', now() - interval '10 days', current_date - 9),
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a2', 'active', now() - interval '10 days', current_date - 9),
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a3', 'invited', now() - interval '1 day', null),
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a6', 'active', now() - interval '10 days', current_date - 9);
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a5', 'ended', now() - interval '10 days',
   current_date - 9, current_date - 1, now() - interval '1 day');
insert into public.consents (user_id, kind, granted, granted_at, policy_version)
select c, k, true, now(), '2026-12' from unnest(array[
  '00000000-0000-4000-8000-0000000032a1', '00000000-0000-4000-8000-0000000032a2', '00000000-0000-4000-8000-0000000032a5',
  '00000000-0000-4000-8000-0000000032a6']::uuid[]) c, unnest(array['health_data', 'voice_notes']) k
 where not (c = '00000000-0000-4000-8000-0000000032a6' and k = 'voice_notes');
insert into public.consents (user_id, kind, granted, withdrawn_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a2', 'health_data', false, now(), '2026-12');

-- Messages on a topic so far, and those added by the statement given (as postgres).
create function pg_temp.sent(topic text) returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = sent.topic
$$;
create function pg_temp.pulses(stmt text, topic text default 'roster:00000000-0000-4000-8000-0000000032c0') returns bigint
language plpgsql as $$
declare before bigint := pg_temp.sent(topic);
begin
  execute stmt;
  return pg_temp.sent(topic) - before;
end $$;

-- Writes are made as postgres with the guards replicated away where they would refuse a dated row:
-- the trigger is what's tested, and it runs whoever writes.
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date) $$), 1::bigint, 'a rest day by a coached client pulses their coach');
select is((select payload - 'id' from realtime.messages where topic = 'roster:00000000-0000-4000-8000-0000000032c0'
            order by inserted_at desc limit 1), '{}'::jsonb, 'the pulse carries nothing (no client, no row)');
select is((select array[event, extension, private::text] from realtime.messages
            where topic = 'roster:00000000-0000-4000-8000-0000000032c0' order by inserted_at desc limit 1),
  array['roster', 'broadcast', 'true'], 'it is a private broadcast named roster');
select is(pg_temp.pulses($$ insert into public.reflections (client_id, week_start, mood) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - (extract(isodow from current_date)::int - 1), 4) $$), 1::bigint,
  'a reflection pulses');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000032a1', '00000000-0000-4000-8000-0000000032a1/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4',
   gen_random_uuid()) $$), 1::bigint, 'a voice note pulses');
select is(pg_temp.pulses($$ delete from public.rest_days where client_id = '00000000-0000-4000-8000-0000000032a1' $$), 1::bigint,
  'taking a rest day back pulses too');

-- Nobody else hears it.
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a2', current_date) $$), 0::bigint, 'consent withdrawn: no pulse for health rows');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000032a6', '00000000-0000-4000-8000-0000000032a6/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4',
   gen_random_uuid()) $$), 0::bigint, 'no voice-note consent: no pulse for a voice note');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a5', current_date) $$), 0::bigint, 'an ended link: no pulse');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a3', current_date) $$), 0::bigint, 'an invite: no pulse for health rows');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - 1) $$, 'roster:00000000-0000-4000-8000-0000000032c1'), 0::bigint,
  'another coach: no pulse');

-- Consent and the link itself reach the coach of an open link or invite.
select is(pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, granted_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a3', 'health_data', true, now(), '2026-12') $$), 1::bigint,
  'an invited client giving consent pulses their coach');
select is(pg_temp.pulses($$ update public.coach_clients set status = 'paused'
  where client_id = '00000000-0000-4000-8000-0000000032a1' $$), 1::bigint, 'a change to the link pulses its coach');

-- Receiving: only the coach, at AAL2, on their own topic.
create function pg_temp.receives(uid uuid, aal text, topic text) returns boolean language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('realtime.topic', topic, true);
  set local role authenticated;
  select count(*) into n from realtime.messages;
  reset role;
  return n > 0;
end $$;
select is(array[pg_temp.receives('00000000-0000-4000-8000-0000000032c0', 'aal2', 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives('00000000-0000-4000-8000-0000000032c0', 'aal1', 'roster:00000000-0000-4000-8000-0000000032c0')],
  array[true, false], 'the coach receives on their own topic at AAL2, and not at AAL1');
select is(array[pg_temp.receives('00000000-0000-4000-8000-0000000032c1', 'aal2', 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives('00000000-0000-4000-8000-0000000032a1', 'aal2', 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives('00000000-0000-4000-8000-0000000032a1', 'aal2', 'roster:00000000-0000-4000-8000-0000000032a1')],
  array[false, false, false], 'another coach, a client, or a client on their own id receive nothing');

-- Sending: nobody through the API.
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000032c0', 'role', 'authenticated',
  'aal', 'aal2')::text, true);
select set_config('realtime.topic', 'roster:00000000-0000-4000-8000-0000000032c0', true);
set local role authenticated;
select throws_ok($$ insert into realtime.messages (topic, extension, event, payload, private)
  values ('roster:00000000-0000-4000-8000-0000000032c0', 'broadcast', 'roster', '{}', true) $$, '42501', null,
  'not even the coach can send on the roster topic');
reset role;

select * from finish();
rollback;
