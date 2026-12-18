-- The roster's live signal (brief §10): an empty broadcast on roster:<coach> when something the
-- coach may read changes, once per statement, and only that coach (at AAL2) may receive it.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);

-- Coach X: A (active, both consents), P (paused), B (active, health consent withdrawn),
-- C (invited), E (ended), V (active, no voice-note consent), W (active, voice-note consent withdrawn
-- an hour ago and given again since). Coach Y: none of them.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000032c0', 'x@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032c1', 'y@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a1', 'a@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a2', 'b@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a3', 'c@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a4', 'p@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a5', 'e@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a6', 'v@pulse.example.test'),
  ('00000000-0000-4000-8000-0000000032a7', 'w@pulse.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000032c0', 'coach', 'X', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032c1', 'coach', 'Y', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a3', 'client', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a4', 'client', 'P', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a5', 'client', 'E', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a6', 'client', 'V', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000032a7', 'client', 'W', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
select '00000000-0000-4000-8000-0000000032c0', c, s, now() - interval '10 days', case when s = 'invited' then null else current_date - 9 end
  from (values ('00000000-0000-4000-8000-0000000032a1'::uuid, 'active'), ('00000000-0000-4000-8000-0000000032a2', 'active'),
               ('00000000-0000-4000-8000-0000000032a3', 'invited'), ('00000000-0000-4000-8000-0000000032a4', 'paused'),
               ('00000000-0000-4000-8000-0000000032a6', 'active'), ('00000000-0000-4000-8000-0000000032a7', 'active')) v(c, s);
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a5', 'ended', now() - interval '10 days',
   current_date - 9, current_date - 1, now() - interval '1 day');
insert into public.consents (user_id, kind, granted, granted_at, policy_version)
select c, k, true, now() - interval '2 hours', '2026-12' from unnest(array[
  '00000000-0000-4000-8000-0000000032a1', '00000000-0000-4000-8000-0000000032a2', '00000000-0000-4000-8000-0000000032a4',
  '00000000-0000-4000-8000-0000000032a5', '00000000-0000-4000-8000-0000000032a6', '00000000-0000-4000-8000-0000000032a7']::uuid[]) c,
  unnest(array['health_data', 'voice_notes']) k
 where not (c = '00000000-0000-4000-8000-0000000032a6' and k = 'voice_notes');
insert into public.consents (user_id, kind, granted, withdrawn_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a2', 'health_data', false, now(), '2026-12'),
  ('00000000-0000-4000-8000-0000000032a7', 'voice_notes', false, now() - interval '1 hour', '2026-12');
insert into public.consents (user_id, kind, granted, granted_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a7', 'voice_notes', true, now() - interval '30 minutes', '2026-12');
-- The consents trigger stamps each row with now(); backdate W's withdrawal and new grant (triggers
-- off), so a note recorded now falls after the withdrawal.
set local session_replication_role = replica;
update public.consents set withdrawn_at = now() - interval '1 hour'
 where user_id = '00000000-0000-4000-8000-0000000032a7' and kind = 'voice_notes' and not granted;
update public.consents set granted_at = now() - interval '30 minutes'
 where user_id = '00000000-0000-4000-8000-0000000032a7' and kind = 'voice_notes' and granted
   and id = (select max(id) from public.consents where user_id = '00000000-0000-4000-8000-0000000032a7' and kind = 'voice_notes');
set local session_replication_role = origin;
-- W's note from before the withdrawal (as a purge would find it), and A's programme for a tick.
insert into public.voice_notes (id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
overriding system value values
  (3270, '00000000-0000-4000-8000-0000000032a7',
   '00000000-0000-4000-8000-0000000032a7/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid(),
   now() - interval '2 hours');
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000032f1', '00000000-0000-4000-8000-0000000032c0', 'meditation', 'Sit', 'Sentarse', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000032b1', '00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a1',
   'Steady', current_date - 9, current_date + 60, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000032e1', '00000000-0000-4000-8000-0000000032b1', '00000000-0000-4000-8000-0000000032f1',
   'daily', 'morning', 1, current_date - 9);

-- Messages on a topic so far, and those added by a statement run as `who` (null: as postgres).
create function pg_temp.sent(topic text) returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = sent.topic
$$;
create function pg_temp.pulses(stmt text, who uuid default null,
                               topic text default 'roster:00000000-0000-4000-8000-0000000032c0') returns bigint
language plpgsql as $$
declare before bigint := pg_temp.sent(topic);
begin
  if who is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated', 'aal', 'aal1')::text, true);
    set local role authenticated;
  end if;
  execute stmt;
  reset role;
  return pg_temp.sent(topic) - before;
end $$;
create function pg_temp.last_pulse() returns realtime.messages language sql as $$
  select * from realtime.messages where topic = 'roster:00000000-0000-4000-8000-0000000032c0' order by inserted_at desc, id limit 1
$$;

-- A client's own writes, through their own RLS, reach their coach (the trigger runs as its owner).
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date) $$, '00000000-0000-4000-8000-0000000032a1'), 1::bigint,
  'a client''s own rest day pulses their coach');
select is((pg_temp.last_pulse()).payload - 'id', '{}'::jsonb, 'the pulse carries nothing (no client, no row)');
select is((select array[event, extension, private::text] from pg_temp.last_pulse()), array['roster', 'broadcast', 'true'],
  'it is a private broadcast named roster');
select is(pg_temp.pulses($$ insert into public.reflections (client_id, week_start, mood) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - (extract(isodow from current_date)::int - 1), 4) $$,
  '00000000-0000-4000-8000-0000000032a1'), 1::bigint, 'a reflection pulses');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000032a1', '00000000-0000-4000-8000-0000000032a1/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4',
   gen_random_uuid()) $$, '00000000-0000-4000-8000-0000000032a1'), 1::bigint, 'a voice note pulses');
select is(pg_temp.pulses($$ insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, client_generated_id)
  overriding system value values (3201, '00000000-0000-4000-8000-0000000032a1', '00000000-0000-4000-8000-0000000032e1', current_date,
  'Europe/London', 'done', gen_random_uuid()) $$), 1::bigint, 'a tick pulses');
select is(pg_temp.pulses($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id) values
  (3201, '00000000-0000-4000-8000-0000000032a1', 4, gen_random_uuid()) $$), 1::bigint, 'a feeling pulses');
select is(pg_temp.pulses($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-0000000032a1', false, false, false, '2026-12') $$), 1::bigint, 'a screening pulses');
select is(pg_temp.pulses($$ delete from public.rest_days where client_id = '00000000-0000-4000-8000-0000000032a1' $$,
  '00000000-0000-4000-8000-0000000032a1'), 1::bigint, 'taking a rest day back pulses too');

-- Once per statement, and nothing for an update that changes nothing.
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - 2), ('00000000-0000-4000-8000-0000000032a1', current_date - 3),
  ('00000000-0000-4000-8000-0000000032a4', current_date - 3) $$), 1::bigint,
  'several rows, for two of the coach''s clients, in one statement: one pulse');
select is(pg_temp.pulses($$ delete from public.rest_days $$), 1::bigint, 'a bulk delete: one pulse');
-- The reflection's touch trigger moves updated_at on every update; backdate it first (triggers off),
-- so an update to the same values still changes updated_at and only the exclusion keeps it quiet.
set local session_replication_role = replica;
update public.reflections set updated_at = now() - interval '1 day' where client_id = '00000000-0000-4000-8000-0000000032a1';
set local session_replication_role = origin;
select is(pg_temp.pulses($$ update public.reflections set mood = mood where client_id = '00000000-0000-4000-8000-0000000032a1' $$,
  '00000000-0000-4000-8000-0000000032a1'), 0::bigint, 'an update that changes nothing sends nothing');
select is(pg_temp.pulses($$ update public.reflections set mood = 2 where client_id = '00000000-0000-4000-8000-0000000032a1' $$,
  '00000000-0000-4000-8000-0000000032a1'), 1::bigint, 'an update that changes something pulses');

-- A paused link still hears; nobody else does.
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a4', current_date) $$), 1::bigint, 'a paused link: a pulse');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a2', current_date) $$), 0::bigint, 'health consent withdrawn: no pulse for health rows');
select is(array[pg_temp.pulses($$ update public.rest_days set local_date = current_date - 6
                                  where client_id = '00000000-0000-4000-8000-0000000032a2' $$),
                pg_temp.pulses($$ delete from public.rest_days where client_id = '00000000-0000-4000-8000-0000000032a2' $$)],
  array[0, 0]::bigint[], 'health consent withdrawn: no pulse for changing or deleting rows either');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000032a6', '00000000-0000-4000-8000-0000000032a6/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4',
   gen_random_uuid()) $$), 0::bigint, 'no voice-note consent: no pulse for a voice note');
select is(pg_temp.pulses($$ delete from public.voice_notes where id = 3270 $$), 0::bigint,
  'a voice note from before a withdrawal (hidden from the coach): no pulse, even after consent is given again');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000032a7', '00000000-0000-4000-8000-0000000032a7/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4',
   gen_random_uuid()) $$), 1::bigint, 'a voice note recorded after consent was given again pulses');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a5', current_date) $$), 0::bigint, 'an ended link: no pulse');
select is(pg_temp.pulses($$ update public.rest_days set local_date = current_date - 5
  where client_id = '00000000-0000-4000-8000-0000000032a5' $$), 0::bigint, 'an ended link: no pulse for a change either');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a3', current_date) $$), 0::bigint, 'an invite: no pulse for health rows');
select is(pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, granted_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a3', 'health_data', true, now(), '2026-12') $$), 0::bigint,
  'an invite: no pulse for consent either (the coach reads an invite''s profile and status only)');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - 1) $$, null, 'roster:00000000-0000-4000-8000-0000000032c1'), 0::bigint,
  'another coach: no pulse');

-- Consent and the link itself reach the coach of an open link.
select is(pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, withdrawn_at, policy_version) values
  ('00000000-0000-4000-8000-0000000032a1', 'reminders', false, now(), '2026-12') $$),
  1::bigint, 'a coached client''s consent change pulses their coach');
select is(pg_temp.pulses($$ update public.profiles set timezone = 'Europe/Madrid'
  where id = '00000000-0000-4000-8000-0000000032a1' $$), 1::bigint, 'a coached client''s profile change pulses their coach');
select is(pg_temp.pulses($$ update public.profiles set full_name = 'Cee'
  where id = '00000000-0000-4000-8000-0000000032a3' $$), 1::bigint, 'an invite''s profile change pulses its coach');
select is(pg_temp.pulses($$ update public.coach_clients set status = 'paused'
  where client_id = '00000000-0000-4000-8000-0000000032a1' $$), 1::bigint, 'a change to the link pulses its coach');

-- G: an invite coach X withdrew, now coached by Y. X reads nothing of G's any more, so hears nothing.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000032a8', 'g@pulse.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000032a8', 'client', 'G', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-0000000032c0', '00000000-0000-4000-8000-0000000032a8', 'withdrawn', now() - interval '20 days');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000032c1', '00000000-0000-4000-8000-0000000032a8', 'active', now() - interval '5 days',
   current_date - 4);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000032a8', 'health_data', true, '2026-12');
select is(array[pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
                                  ('00000000-0000-4000-8000-0000000032a8', current_date) $$),
                pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, policy_version) values
                                  ('00000000-0000-4000-8000-0000000032a8', 'reminders', true, '2026-12') $$),
                pg_temp.pulses($$ update public.profiles set full_name = 'Gee' where id = '00000000-0000-4000-8000-0000000032a8' $$),
                pg_temp.pulses($$ update public.coach_clients set status = 'paused'
                                  where coach_id = '00000000-0000-4000-8000-0000000032c1'
                                    and client_id = '00000000-0000-4000-8000-0000000032a8' $$)],
  array[0, 0, 0, 0]::bigint[], 'a coach who withdrew an invite hears nothing about the person once another coach has them');
select is(pg_temp.pulses($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a8', current_date - 1) $$, null, 'roster:00000000-0000-4000-8000-0000000032c1'),
  1::bigint, 'control: their new coach does');

-- One statement over two coaches' clients: one pulse to each.
create function pg_temp.pulses_each(stmt text, topics text[]) returns bigint[] language plpgsql as $$
declare before bigint[] := array(select pg_temp.sent(t) from unnest(topics) t);
begin
  execute stmt;
  return array(select pg_temp.sent(topics[i]) - before[i] from generate_subscripts(topics, 1) i order by i);
end $$;
select is(pg_temp.pulses_each($$ insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000032a1', current_date - 7), ('00000000-0000-4000-8000-0000000032a4', current_date - 7),
  ('00000000-0000-4000-8000-0000000032a8', current_date - 7) $$,
  array['roster:00000000-0000-4000-8000-0000000032c0', 'roster:00000000-0000-4000-8000-0000000032c1']),
  array[1, 1]::bigint[], 'one statement over two coaches'' clients: one pulse to each coach');

-- An ended link's coach reads the client's consents and profile, so hears those (a withdrawal hides
-- the client's data from that roster), and still no health rows (above).
select is(array[pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, policy_version) values
                                  ('00000000-0000-4000-8000-0000000032a5', 'health_data', false, '2026-12') $$,
                                '00000000-0000-4000-8000-0000000032a5'),
                pg_temp.pulses($$ update public.profiles set full_name = 'Eve' where id = '00000000-0000-4000-8000-0000000032a5' $$,
                                '00000000-0000-4000-8000-0000000032a5')],
  array[1, 1]::bigint[], 'an ended link''s coach hears a consent withdrawal and a profile change');
select is(pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, policy_version) values
                           ('00000000-0000-4000-8000-0000000032a5', 'reminders', false, '2026-12') $$,
                         '00000000-0000-4000-8000-0000000032a5'),
  0::bigint, 'but nothing of a reminders change, a kind of consent they don''t read');

-- Receiving: only the coach, at AAL2, on their own topic.
create function pg_temp.receives(claims jsonb, topic text, as_role text default 'authenticated') returns boolean language plpgsql as $$
declare n bigint;
begin
  -- As Realtime's own join check does: a message on the topic, then read it back as the caller. So
  -- a refusal means the policy refused, not that nothing was there.
  insert into realtime.messages (topic, extension, event, payload, private)
  values (topic, 'broadcast', 'probe', '{}', true);
  perform set_config('request.jwt.claims', claims::text, true);
  perform set_config('realtime.topic', topic, true);
  execute format('set local role %I', as_role);
  begin
    select count(*) into n from realtime.messages;
  exception when insufficient_privilege then n := 0;
  end;
  reset role;
  return n > 0;
end $$;
create function pg_temp.claims(uid text, aal text) returns jsonb language sql as $$
  select jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)
$$;
select is(array[pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000000032c0', 'aal2'), 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000000032c0', 'aal1'), 'roster:00000000-0000-4000-8000-0000000032c0')],
  array[true, false], 'the coach receives on their own topic at AAL2, and not at AAL1');
select is(array[pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000000032c1', 'aal2'), 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000000032a1', 'aal2'), 'roster:00000000-0000-4000-8000-0000000032c0'),
                pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000000032a1', 'aal2'), 'roster:00000000-0000-4000-8000-0000000032a1')],
  array[false, false, false], 'another coach, a client, or a client on their own id receive nothing');
select is(array[pg_temp.receives('{"role":"anon"}', 'roster:00000000-0000-4000-8000-0000000032c0', 'anon'),
                pg_temp.receives(pg_temp.claims('00000000-0000-4000-8000-0000003200dd', 'aal2'), 'roster:00000000-0000-4000-8000-0000003200dd')],
  array[false, false], 'anonymous callers, and a token whose account is gone, receive nothing');

-- Joined to their own topic, the coach reads no other topic's messages and nothing but broadcasts.
insert into realtime.messages (topic, extension, event, payload, private) values
  ('roster:00000000-0000-4000-8000-0000000032c1', 'broadcast', 'probe', '{}', true),
  ('roster:00000000-0000-4000-8000-0000000032c0', 'presence', 'probe', '{}', true);
select set_config('request.jwt.claims', pg_temp.claims('00000000-0000-4000-8000-0000000032c0', 'aal2')::text, true);
select set_config('realtime.topic', 'roster:00000000-0000-4000-8000-0000000032c0', true);
set local role authenticated;
select is((select count(*) from realtime.messages
            where topic <> 'roster:00000000-0000-4000-8000-0000000032c0' or extension <> 'broadcast'),
  0::bigint, 'joined to their own topic, the coach reads no other topic and no presence');
reset role;

-- Sending: nobody through the API.
select set_config('request.jwt.claims', pg_temp.claims('00000000-0000-4000-8000-0000000032c0', 'aal2')::text, true);
select set_config('realtime.topic', 'roster:00000000-0000-4000-8000-0000000032c0', true);
set local role authenticated;
select throws_ok($$ insert into realtime.messages (topic, extension, event, payload, private)
  values ('roster:00000000-0000-4000-8000-0000000032c0', 'broadcast', 'roster', '{}', true) $$, '42501', null,
  'not even the coach can send on the roster topic');
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$ insert into realtime.messages (topic, extension, event, payload, private)
  values ('roster:00000000-0000-4000-8000-0000000032c0', 'broadcast', 'roster', '{}', true) $$, '42501', null,
  'nor can an anonymous caller');
reset role;

-- The policy list is pinned: a new policy on realtime.messages fails here until it is reviewed.
select policies_are('realtime', 'messages', array['roster_receive_coach'], 'realtime.messages has only the roster policy');

select * from finish();
rollback;
