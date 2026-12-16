-- A coach whose link has ended reads only what the client recorded while they were coaching: not
-- after the link's last day in the client's zone, and not after another coach invited the client.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Coach E coached client K from 2025-01-06 to 2025-06-30; coach N has coached K since 2025-08-01.
-- Coach E's link with client L ended today, and coach N invited L an hour ago.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000025e0', 'e@window.example.test'),
  ('00000000-0000-4000-8000-0000000025c0', 'n@window.example.test'),
  ('00000000-0000-4000-8000-0000000025a1', 'k@window.example.test'),
  ('00000000-0000-4000-8000-0000000025b2', 'l@window.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000025e0', 'coach', 'E'),
  ('00000000-0000-4000-8000-0000000025c0', 'coach', 'N'),
  ('00000000-0000-4000-8000-0000000025a1', 'client', 'K'),
  ('00000000-0000-4000-8000-0000000025b2', 'client', 'L');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000025e0', '00000000-0000-4000-8000-0000000025a1', 'ended', '2025-01-01', '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-0000000025c0', '00000000-0000-4000-8000-0000000025a1', 'active', '2025-07-15', '2025-08-01', null),
  ('00000000-0000-4000-8000-0000000025e0', '00000000-0000-4000-8000-0000000025b2', 'ended', now() - interval '30 days', current_date - 30, current_date),
  ('00000000-0000-4000-8000-0000000025c0', '00000000-0000-4000-8000-0000000025b2', 'invited', now() - interval '1 hour', null, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000025a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000025a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000025b2', 'health_data', true, '2026-12');

-- K's rows, dated. 2025-06-30 is a Monday in British Summer Time: the link's last moment is
-- 2025-06-30 23:00 UTC.
insert into public.screenings (id, client_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version, created_at)
overriding system value values
  (2511, '00000000-0000-4000-8000-0000000025a1', null, false, false, false, '2026-12', '2025-03-01 09:00Z'),
  (2512, '00000000-0000-4000-8000-0000000025a1', 2511, true, false, false, '2026-12', '2025-09-01 09:00Z');
insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000025a1', '2025-03-03', 4, '2025-03-05 08:00Z', '2025-03-05 08:00Z'),
  ('00000000-0000-4000-8000-0000000025a1', '2025-06-30', 3, '2025-06-30 22:30Z', '2025-06-30 22:30Z'),
  ('00000000-0000-4000-8000-0000000025a1', '2025-07-07', 2, '2025-06-30 23:30Z', '2025-06-30 23:30Z'),
  ('00000000-0000-4000-8000-0000000025a1', '2025-03-10', 5, '2025-03-12 08:00Z', '2025-03-12 08:00Z');
-- K edits an old week's reflection while with N.
update public.reflections set text = 'Looking back', updated_at = now()
 where client_id = '00000000-0000-4000-8000-0000000025a1' and week_start = '2025-03-10';
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-0000000025a1', '2025-04-01', '2025-04-01 07:00Z'),
  ('00000000-0000-4000-8000-0000000025a1', '2025-10-01', '2025-10-01 07:00Z');
insert into public.voice_notes (id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
overriding system value values
  (2501, '00000000-0000-4000-8000-0000000025a1', '00000000-0000-4000-8000-0000000025a1/00000000-0000-4000-8000-000000002501.m4a',
   5, 'audio/mp4', gen_random_uuid(), '2025-05-01 08:00Z'),
  (2502, '00000000-0000-4000-8000-0000000025a1', '00000000-0000-4000-8000-0000000025a1/00000000-0000-4000-8000-000000002502.m4a',
   5, 'audio/mp4', gen_random_uuid(), '2025-10-01 08:00Z');
-- L's: a reflection two hours ago (before N's invite), a rest day half an hour ago (after it).
insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000025b2', date_trunc('week', now() - interval '2 hours')::date, 3,
   now() - interval '2 hours', now() - interval '2 hours');
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-0000000025b2', current_date, now() - interval '30 minutes');

create function pg_temp.as_coach(coach uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', coach, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;

-- Coach E (ended): what K recorded during the coaching, nothing after.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal2');
select is((select array_agg(created_at order by created_at) from public.screenings where client_id = '00000000-0000-4000-8000-0000000025a1'),
  array['2025-03-01 09:00Z'::timestamptz], 'a former coach reads the screening from their time, not the later one');
select is((select array_agg(week_start order by week_start) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025a1'),
  array['2025-03-03', '2025-06-30']::date[],
  'reflections: up to the last moment of the link''s last day, in the client''s zone; not one edited later');
select is((select array_agg(local_date order by local_date) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025a1'), array['2025-04-01']::date[],
  'rest days: only those taken during the coaching');
select is((select array_agg(id order by id) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000025a1'), array[2501::bigint],
  'voice notes: only those recorded during the coaching');
select lives_ok($$ select public.mark_voice_note_heard(2501) $$, 'they may mark a note from their time heard');
select throws_ok($$ select public.mark_voice_note_heard(2502) $$, '42501', null, 'but not a later one');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000025a1', 2511) $$,
  'they may mark the screening from their time seen');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000025a1', 2512) $$, '42501', null,
  'but not the later one');
reset role;

select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal2');
select ok(app.coach_reads_health('00000000-0000-4000-8000-0000000025a1', '2025-06-30 22:59:59.999999Z')
      and not app.coach_reads_health('00000000-0000-4000-8000-0000000025a1', '2025-06-30 23:00Z'),
  'the window closes at midnight of the last day in the client''s zone (BST: 23:00 UTC)');
select is((select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025b2'), 1::bigint,
  'a link ended today: the reflection from before the next coach''s invite is still theirs');
select is((select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025b2'), 0::bigint,
  'but not a rest day after the invite, though it is still the last day');
reset role;

select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal1');
select ok(not app.coach_reads_health('00000000-0000-4000-8000-0000000025a1', '2025-03-01 09:00Z'),
  'without 2FA a coach reads nothing');
reset role;

-- Coach N (active): everything, history included.
select pg_temp.as_coach('00000000-0000-4000-8000-0000000025c0', 'aal2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000025a1') + (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025a1')
          + (select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025a1') + (select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000025a1'),
  10::bigint, 'the current coach reads all of it, from before their time too');
reset role;

-- Withdrawn health-data consent hides even the former coach's own period.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000025a1', 'health_data', false, '2026-12');
select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000025a1') + (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025a1')
          + (select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025a1') + (select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000025a1'),
  0::bigint, 'after health-data consent is withdrawn, a former coach reads nothing');
reset role;

select ok(has_function_privilege('authenticated', 'app.coach_reads_health(uuid, timestamptz)', 'execute')
      and not has_function_privilege('anon', 'app.coach_reads_health(uuid, timestamptz)', 'execute'),
  'the helper is for signed-in callers only');
select ok(not app.coach_reads_health('00000000-0000-4000-8000-0000000025a1', '2025-03-01 09:00Z'),
  'and answers only for the caller (as postgres, no coach: false)');

select * from finish();
rollback;
