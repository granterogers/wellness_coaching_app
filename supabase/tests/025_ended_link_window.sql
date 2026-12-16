-- A coach whose link has ended reads only what the client recorded while they were coaching: before
-- the link's fixed end (ended_at), whatever happens later to the next invite or the client's zone.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

-- Coach E coached client K from 2025-01-06 to 2025-06-30; coach N has coached K since 2025-08-01.
-- Coach E's link with client L ended 90 minutes ago, and coach N invited L an hour ago.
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
  ('00000000-0000-4000-8000-0000000025c0', '00000000-0000-4000-8000-0000000025b2', 'invited', now() - interval '1 hour', null, null);
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000025e0', '00000000-0000-4000-8000-0000000025b2', 'ended', now() - interval '30 days',
   current_date - 30, current_date, now() - interval '90 minutes');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000025a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000025a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000025b2', 'health_data', true, '2026-12');

-- K's rows, dated. E's link, written as ended, ends at the end of its last day in K's zone:
-- 2025-06-30 is in British Summer Time, so 2025-06-30 23:00 UTC.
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
-- E's old programme for K, with ticks and feedback from E's time and after it (written as postgres:
-- a client can't, as the programme ended with the link).
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000025f0', '00000000-0000-4000-8000-0000000025e0', 'yoga', 'Flow', 'Flujo', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000025d0', '00000000-0000-4000-8000-0000000025e0', '00000000-0000-4000-8000-0000000025a1',
   'Spring', '2025-01-06', '2025-06-30', 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000025d1', '00000000-0000-4000-8000-0000000025d0', '00000000-0000-4000-8000-0000000025f0',
   'daily', '2025-01-06');
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (2521, '00000000-0000-4000-8000-0000000025a1', '00000000-0000-4000-8000-0000000025d1', '2025-03-03', 'UTC', 'done', '2025-03-03 08:00Z', gen_random_uuid()),
  (2522, '00000000-0000-4000-8000-0000000025a1', '00000000-0000-4000-8000-0000000025d1', '2025-03-04', 'UTC', 'done', '2025-03-04 08:00Z', gen_random_uuid());
insert into public.feedback (completion_id, client_id, mood, client_generated_id, created_at) values
  (2521, '00000000-0000-4000-8000-0000000025a1', 4, gen_random_uuid(), '2025-03-03 08:05Z'),
  (2522, '00000000-0000-4000-8000-0000000025a1', 2, gen_random_uuid(), '2025-08-04 08:05Z');
insert into storage.objects (bucket_id, name, owner_id)
select 'voice-notes', v.storage_path, v.client_id::text from public.voice_notes v
 where v.client_id = '00000000-0000-4000-8000-0000000025a1';
-- L's: a reflection two hours ago (before E's link ended), a rest day half an hour ago (after it).
insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000025b2', date_trunc('week', now() - interval '2 hours')::date, 3,
   now() - interval '2 hours', now() - interval '2 hours');
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-0000000025b2', current_date, now() - interval '30 minutes');

create function pg_temp.as_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('role', 'service_role', true);
$$;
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
select is((select array_agg(name order by name) from storage.objects where bucket_id = 'voice-notes'
            and name like '00000000-0000-4000-8000-0000000025a1/%'),
  array['00000000-0000-4000-8000-0000000025a1/00000000-0000-4000-8000-000000002501.m4a'],
  'and only those files');
select is((select array_agg(completion_id order by completion_id) from public.feedback
            where client_id = '00000000-0000-4000-8000-0000000025a1'), array[2521::bigint],
  'feedback: only what was written during the coaching');
select is((select array_agg(id) from public.current_screenings where client_id = '00000000-0000-4000-8000-0000000025a1'),
  array[2511::bigint], 'their "current" screening is the latest from their time');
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
  'a link written as ended closes at midnight of its last day in the client''s zone (BST: 23:00 UTC)');
select is((select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025b2'), 1::bigint,
  'a link ended today: the reflection from before it ended is still theirs');
select is((select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025b2'), 0::bigint,
  'but not a rest day after it ended, though it is still the same day');
reset role;

-- The end doesn't move: not when the next coach resends their invite, nor when K changes time zone.
update public.coach_clients set invited_at = now()
 where coach_id = '00000000-0000-4000-8000-0000000025c0' and client_id = '00000000-0000-4000-8000-0000000025b2';
update public.profiles set timezone = 'Etc/GMT+12' where id = '00000000-0000-4000-8000-0000000025b2';
update public.profiles set timezone = 'Pacific/Kiritimati' where id = '00000000-0000-4000-8000-0000000025a1';
select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal2');
select is((select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000025b2')
          || '/' || (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000025a1'),
  '0/2', 'a resent invite or a new time zone moves nothing in or out of the window');
reset role;

select pg_temp.as_coach('00000000-0000-4000-8000-0000000025e0', 'aal1');
select is((select count(*) from public.screenings) + (select count(*) from public.reflections)
          + (select count(*) from public.rest_days) + (select count(*) from public.voice_notes)
          + (select count(*) from public.feedback), 0::bigint, 'without 2FA a coach reads nothing');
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
select ok(to_regprocedure('app.coach_reads_voice_notes(uuid)') is null, 'no unwindowed voice-note helper is left');
select is((select array_agg(tablename::text order by tablename) from pg_policies
            where schemaname = 'public' and tablename in ('screenings', 'rest_days', 'feedback', 'reflections', 'voice_notes')
              and policyname like '%select_coach'
              and qual !~ 'coach_(reads_health|hears_voice_note)\(client_id, (created_at|updated_at)\)'),
  null, 'every coach policy on health data passes the time the row was recorded');

-- The end is stamped when a link ends, however it ends (here by server code, directly), and the
-- coach's live programme ends with it.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000025d9', '00000000-0000-4000-8000-0000000025c0', '00000000-0000-4000-8000-0000000025a1',
   'Now', current_date - 10, current_date + 20, 'active');
select pg_temp.as_service();
update public.coach_clients set status = 'ended', ends_on = current_date
 where coach_id = '00000000-0000-4000-8000-0000000025c0' and client_id = '00000000-0000-4000-8000-0000000025a1';
reset role;
select is((select ended_at from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000025c0' and client_id = '00000000-0000-4000-8000-0000000025a1'),
  now(), 'ending a link stamps when');
select is((select status from public.programmes where id = '00000000-0000-4000-8000-0000000025d9'), 'ended',
  'and ends the coach''s live programme');
select pg_temp.as_service();
update public.coach_clients set ended_at = now() + interval '1 day'
 where client_id = '00000000-0000-4000-8000-0000000025a1';
update public.coach_clients set ended_at = now()
 where coach_id = '00000000-0000-4000-8000-0000000025c0' and client_id = '00000000-0000-4000-8000-0000000025b2';
reset role;
select is((select array_agg(coalesce(ended_at::text, '-') order by coach_id, client_id) from public.coach_clients
            where client_id in ('00000000-0000-4000-8000-0000000025a1', '00000000-0000-4000-8000-0000000025b2')),
  array[now()::text, '-', '2025-06-30 23:00:00+00', (now() - interval '90 minutes')::text],
  'nobody else writes it: an end never moves, an open link has none');

select is((select count(*) from public.programmes p join public.coach_clients cc using (coach_id, client_id)
            where cc.status in ('ended', 'withdrawn') and p.status = 'active'), 0::bigint,
  'no ended or withdrawn link has a live programme');

select * from finish();
rollback;
