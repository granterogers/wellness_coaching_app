-- Rest days, feedback, voice notes (rows and the voice-notes bucket) and reflections (brief §6, §8):
-- who logs and reads what, the weekly rest allowance, and mark_voice_note_heard. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(100);

-- Coach C, second coach C2. A and B active with consent, N active without, E ended (consent), U
-- unlinked.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000004c0', 'coach@log.example.test'),
  ('00000000-0000-4000-8000-0000000004c9', 'coach2@log.example.test'),
  ('00000000-0000-4000-8000-0000000004b1', 'a@log.example.test'),
  ('00000000-0000-4000-8000-0000000004b2', 'b@log.example.test'),
  ('00000000-0000-4000-8000-0000000004b3', 'n@log.example.test'),
  ('00000000-0000-4000-8000-0000000004b4', 'e@log.example.test'),
  ('00000000-0000-4000-8000-0000000004b6', 'u@log.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000004c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000004c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000004b1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000004b2', 'client', 'Bea'),
  ('00000000-0000-4000-8000-0000000004b3', 'client', 'Noa'),
  ('00000000-0000-4000-8000-0000000004b4', 'client', 'Eli'),
  ('00000000-0000-4000-8000-0000000004b6', 'client', 'Uma');
insert into public.client_settings (client_id, rest_days_per_week)
select id, 1 from public.profiles where role = 'client' and id::text like '00000000-0000-4000-8000-0000000004%';
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b1', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b2', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b3', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b4', 'ended', current_date - 120, current_date - 5);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000004b1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000004b2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000004b4', 'health_data', true, '2026-12'),
  -- Only A agrees to voice notes (an optional, separate consent).
  ('00000000-0000-4000-8000-0000000004b1', 'voice_notes', true, '2026-12');
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000004f1', '00000000-0000-4000-8000-0000000004c0', 'meditation', 'Sit', 'Sentarse', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000004e1', '00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b1', 'Now', current_date - 20, current_date + 60, 'active'),
  ('00000000-0000-4000-8000-0000000004e2', '00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b2', 'Now', current_date - 20, current_date + 60, 'active'),
  ('00000000-0000-4000-8000-0000000004e6', '00000000-0000-4000-8000-0000000004c0', '00000000-0000-4000-8000-0000000004b1', 'Then', current_date - 80, current_date - 30, 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000004d1', '00000000-0000-4000-8000-0000000004e1', '00000000-0000-4000-8000-0000000004f1', 'daily', current_date - 20),
  ('00000000-0000-4000-8000-0000000004d2', '00000000-0000-4000-8000-0000000004e2', '00000000-0000-4000-8000-0000000004f1', 'daily', current_date - 20),
  ('00000000-0000-4000-8000-0000000004d6', '00000000-0000-4000-8000-0000000004e6', '00000000-0000-4000-8000-0000000004f1', 'daily', current_date - 80);
-- k1, k3 A's ticks now; k2 B's; k6 A's from the ended programme.
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (9001, '00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004d1', current_date - 1, 'UTC', 'done', now() - interval '1 day', gen_random_uuid()),
  (9002, '00000000-0000-4000-8000-0000000004b2', '00000000-0000-4000-8000-0000000004d2', current_date - 1, 'UTC', 'done', now() - interval '1 day', gen_random_uuid()),
  (9003, '00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004d1', current_date - 2, 'UTC', 'done', now() - interval '2 days', gen_random_uuid()),
  (9006, '00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004d6', current_date - 40, 'UTC', 'done', now() - interval '40 days', gen_random_uuid());
-- B's feedback, for the cross-client checks.
insert into public.feedback (id, completion_id, client_id, mood, client_generated_id)
overriding system value values (8002, 9002, '00000000-0000-4000-8000-0000000004b2', 3, gen_random_uuid());
-- A voice note B recorded before voice-note consent existed in this form (owner-inserted).
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
values ('00000000-0000-4000-8000-0000000004b2',
        '00000000-0000-4000-8000-0000000004b2/f5860224-9102-44d5-86e7-829304152637.m4a', 12, 'audio/mp4', gen_random_uuid());

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
create function pg_temp.affected(statement text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;
-- Two days of one ISO week, neither in the future and both within the past week.
create function pg_temp.rest_day(n int) returns date language sql as $$
  select (case when extract(isodow from current_date) = 1 then current_date - 7 else current_date - 1 end) + n
$$;
grant execute on function pg_temp.affected(text), pg_temp.rest_day(int) to public;

-- ---------------------------------------------------------------- rest days
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select lives_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', pg_temp.rest_day(0)) $$, 'a client takes a rest day');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', pg_temp.rest_day(1)) $$,
  '23514', 'the rest days for that week are used', 'not beyond the weekly allowance');
select is(pg_temp.affected('delete from public.rest_days'), 1::bigint, 'a rest day can be undone');
select lives_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', pg_temp.rest_day(1)) $$, 'which frees the allowance');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', pg_temp.rest_day(1)) $$,
  '23505', null, 'a replayed rest day is a duplicate, not a used allowance');
select lives_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', pg_temp.rest_day(1)) on conflict do nothing $$,
  'an ignore-duplicates replay succeeds');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', current_date + 3) $$, '23514', null, 'not in the future');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', current_date - 10) $$, '23514', null, 'nor more than a week back');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b2', current_date) $$, '42501', null, 'not for someone else');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b3');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b3', current_date) $$, '42501', null, 'not without health-data consent');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b4');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b4', current_date) $$, '42501', null, 'not once coaching has ended');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b4', current_date + 30) $$, '42501', null,
  'RLS answers first, whatever the date');

-- ---------------------------------------------------------------- feedback
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select lives_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  values (9001, '00000000-0000-4000-8000-0000000004b1', 4, gen_random_uuid()) $$, 'a client says how a practice felt');
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  values (9001, '00000000-0000-4000-8000-0000000004b1', 2, gen_random_uuid()) $$, '23505', null, 'once per tick');
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  values (9003, '00000000-0000-4000-8000-0000000004b1', 6, gen_random_uuid()) $$, '23514', null, 'moods are 1–5');
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  values (9002, '00000000-0000-4000-8000-0000000004b1', 3, gen_random_uuid()) $$, '23514', null,
  'not on someone else''s tick');
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  values (9006, '00000000-0000-4000-8000-0000000004b1', 3, gen_random_uuid()) $$, '23514', null,
  'not on a tick in an ended programme');
select lives_ok($$ update public.feedback set note = 'Easier today.' where completion_id = 9001 $$, 'a note is added later');
select throws_ok($$ update public.feedback set completion_id = 9003 where completion_id = 9001 $$, '42501', null,
  'a feedback stays with its tick');
select is((select count(*) from public.feedback), 1::bigint, 'a client reads only their own feedback');
select is(pg_temp.affected('delete from public.feedback where id = 8002'), 0::bigint, 'and removes no one else''s');

-- ---------------------------------------------------------------- voice notes (rows)
select lives_ok($$ insert into public.voice_notes (feedback_id, client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ((select id from public.feedback where completion_id = 9001), '00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a', 42, 'audio/mp4', gen_random_uuid()) $$,
  'a client sends a voice note with their feedback');
select lives_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/8e1f3b5d-2a4c-4d6e-9f70-1b2c3d4e5f60.webm', 30, 'audio/webm;codecs=opus', gen_random_uuid()) $$,
  'or on its own, as WebM/Opus');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b2/9f204c6e-3b5d-4e7f-a081-2c3d4e5f6071.m4a', 30, 'audio/mp4', gen_random_uuid()) $$,
  '23514', null, 'the file lives in the client''s own folder');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/a0315d7f-4c6e-4f80-b192-3d4e5f607182.m4a', 121, 'audio/mp4', gen_random_uuid()) $$,
  '23514', null, 'two minutes at most');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/b1426e80-5d7f-4091-c2a3-4e5f60718293.m4a', 20, 'audio/mpeg', gen_random_uuid()) $$,
  '23514', null, 'MP4 or WebM audio only');
select throws_ok($$ insert into public.voice_notes (feedback_id, client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values (8002, '00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/c2537f91-6e80-41a2-d3b4-5f6071829304.m4a', 20, 'audio/mp4', gen_random_uuid()) $$,
  '23514', null, 'not attached to someone else''s feedback');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/06971335-a213-45e6-97f8-930415263748.m4a', 20, 'audio/webm', gen_random_uuid()) $$,
  '23514', null, 'the extension matches the type');
select throws_ok($$ update public.voice_notes set heard_by_coach_at = now() $$, '42501', null,
  'a client cannot mark their own note heard');
select throws_ok($$ select public.mark_voice_note_heard((select min(id) from public.voice_notes)) $$, '42501', null,
  'nor through the coach''s function');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b2');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b2',
          '00000000-0000-4000-8000-0000000004b2/17a82446-b324-46f7-a809-041526374859.m4a', 20, 'audio/mp4', gen_random_uuid()) $$,
  '42501', null, 'no voice notes without voice-note consent');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b3');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b3',
          '00000000-0000-4000-8000-0000000004b3/d3648002-7f91-42b3-e4c5-607182930415.m4a', 20, 'audio/mp4', gen_random_uuid()) $$,
  '42501', null, 'no voice notes without health-data consent');

-- ---------------------------------------------------------------- voice notes (storage)
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select lives_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a') $$,
  'a client uploads to their own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b2/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a') $$,
  '42501', null, 'not to someone else''s folder');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/notes/evil.mp3') $$,
  '42501', null, 'only {uuid}.m4a or .webm names');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/28b93557-c435-4708-b91a-152637485960.m4a') $$,
  '42501', null, 'a file needs its voice note row first');
select is(pg_temp.affected($$ update storage.objects set name = name || 'x' where bucket_id = 'voice-notes' $$), 0::bigint,
  'a file is never renamed or overwritten');
select is((select count(*) from storage.objects where bucket_id = 'voice-notes'), 1::bigint,
  'a client sees their own files');
select is(pg_temp.affected($$ delete from public.voice_notes
  where storage_path = '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a' $$), 0::bigint,
  'a voice note row goes only after its file');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b2');
select is((select count(*) from storage.objects where bucket_id = 'voice-notes'), 0::bigint,
  'another client sees none of them');
set local storage.allow_delete_query = 'true';
select is(pg_temp.affected($$ delete from storage.objects where bucket_id = 'voice-notes' $$), 0::bigint,
  'and deletes none of them');
set local storage.allow_delete_query = 'false';
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b3');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b3/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a') $$,
  '42501', null, 'no uploads without health-data consent');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal2');
select is((select count(*) from storage.objects where bucket_id = 'voice-notes'), 0::bigint,
  'the coach reads no file straight from storage (voice-note-url signs one)');
select is((select public.voice_note_to_play(v.id) from public.voice_notes v where v.storage_path = '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a'),
  '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a', 'they get a consenting client''s file to play through voice_note_to_play');
select is((select count(*) from public.voice_notes v where v.client_id = '00000000-0000-4000-8000-0000000004b1'
            and v.storage_path <> '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a' and public.voice_note_to_play(v.id) is not null), 0::bigint,
  'and nothing for a note whose upload hasn''t landed');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/e4759113-8001-43c4-f5d6-718293041526.m4a') $$,
  '42501', null, 'the coach cannot upload into a client''s folder');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c9', 'aal2');
select is((select count(*) from storage.objects where bucket_id = 'voice-notes'), 0::bigint,
  'another coach reads none of them');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal1');
select is((select count(*) from storage.objects where bucket_id = 'voice-notes'), 0::bigint,
  'nor does the coach without TOTP');

-- ---------------------------------------------------------------- reflections
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select lives_ok($$ insert into public.reflections (client_id, week_start, mood, text)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date, 4, 'A steadier week.') $$,
  'a client writes this week''s reflection');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date, 'Again') $$,
  '23505', null, 'one per week');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date + 1, 'Tuesday') $$,
  '23514', null, 'a week starts on Monday');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date + 14, 'Later') $$,
  '23514', null, 'not for a week that hasn''t started');
select throws_ok($$ insert into public.reflections (client_id, week_start)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date - 7) $$,
  '23514', null, 'a reflection says something');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b1', '2019-01-07', 'Long ago') $$,
  '23514', null, 'a reflection is for this week or last');
select lives_ok($$ update public.reflections set text = 'A steadier week, mostly.' $$, 'a reflection can be edited');
select throws_ok($$ update public.reflections set week_start = week_start - 7 $$, '42501', null,
  'but stays with its week');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b2');
select is((select count(*) from public.reflections), 0::bigint, 'another client reads none of it');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b3');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b3', date_trunc('week', current_date)::date, 'Hi') $$,
  '42501', null, 'no reflection without health-data consent');

-- ---------------------------------------------------------------- the coach
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal2');
select is((select count(*) from public.rest_days), 1::bigint, 'the coach reads rest days');
select is((select count(*) from public.feedback), 2::bigint, 'and feedback');
select is((select count(*) from public.voice_notes), 2::bigint, 'and the voice notes of a client who agreed to them');
select is((select count(*) from public.reflections), 1::bigint, 'and reflections');
select throws_ok($$ insert into public.reflections (client_id, week_start, text)
  values ('00000000-0000-4000-8000-0000000004b1', date_trunc('week', current_date)::date - 7, 'Hi') $$,
  '42501', null, 'but writes none of them');
select is(pg_temp.affected('delete from public.voice_notes'), 0::bigint, 'nor deletes a voice note');
select throws_ok($$ insert into public.rest_days (client_id, local_date)
  values ('00000000-0000-4000-8000-0000000004b1', current_date) $$, '42501', null, 'nor takes a rest day for a client');
select throws_ok($$ select public.mark_voice_note_heard(
  (select id from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000004b2' limit 1)) $$,
  '42501', null, 'a voice note without voice-note consent stays unheard and unseen');
set local storage.allow_delete_query = 'true';
select is(pg_temp.affected($$ delete from storage.objects where bucket_id = 'voice-notes' $$), 0::bigint,
  'the coach deletes no client''s files');
set local storage.allow_delete_query = 'false';
select lives_ok($$ select public.mark_voice_note_heard((select min(id) from public.voice_notes)) $$,
  'the coach marks a voice note heard');
select isnt((select heard_by_coach_at from public.voice_notes order by id limit 1), null, '…and it is');
reset role;
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'voice-notes';
set local storage.allow_delete_query = 'false';
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a') $$,
  '42501', null, 'a heard note''s audio can''t be replaced');
reset role;
insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
values ('00000000-0000-4000-8000-0000000004b1',
        '00000000-0000-4000-8000-0000000004b1/4adb5779-e657-492a-9b3c-374859607182.m4a', 9, 'audio/mp4',
        gen_random_uuid(), now() - interval '2 hours');
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select throws_ok($$ insert into storage.objects (bucket_id, name)
  values ('voice-notes', '00000000-0000-4000-8000-0000000004b1/4adb5779-e657-492a-9b3c-374859607182.m4a') $$,
  '42501', null, 'nor uploaded more than an hour after its row');
reset role;
delete from public.voice_notes where duration_sec = 9;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select '00000000-0000-4000-8000-0000000004b1',
       '00000000-0000-4000-8000-0000000004b1/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid()
  from generate_series(1, 19);
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1', '00000000-0000-4000-8000-0000000004b1/' || gen_random_uuid() || '.m4a',
          5, 'audio/mp4', gen_random_uuid()) $$,
  '23514', null, 'twenty voice notes a day at most');
reset role;
delete from public.voice_notes where duration_sec = 5;
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal2');
create temp table heard on commit drop as select heard_by_coach_at as at from public.voice_notes order by id limit 1;
select public.mark_voice_note_heard((select min(id) from public.voice_notes));
select is((select heard_by_coach_at from public.voice_notes order by id limit 1), (select at from heard),
  'marking again changes nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c9', 'aal2');
select throws_ok($$ select public.mark_voice_note_heard(
  (select min(id) from public.voice_notes v where v.client_id = '00000000-0000-4000-8000-0000000004b1')) $$,
  '42501', null, 'another coach cannot mark it heard');
select is((select count(*) from public.feedback) + (select count(*) from public.rest_days)
  + (select count(*) from public.voice_notes) + (select count(*) from public.reflections), 0::bigint,
  'another coach reads none of it');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal1');
select throws_ok($$ select public.mark_voice_note_heard(1) $$, '42501', null, 'nor the coach without TOTP');
select is((select count(*) from public.feedback), 0::bigint, 'who reads nothing either');

-- ---------------------------------------------------------------- voice-note consent withdrawn
reset role;
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000004b1', 'voice_notes', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal2');
select is((select count(*) from public.voice_notes) + (select count(*) from storage.objects where bucket_id = 'voice-notes'),
  0::bigint, 'withdrawn voice-note consent hides voice notes and files from the coach');
select throws_ok($$ select public.mark_voice_note_heard((select max(id) from public.voice_notes)) $$, '42501', null,
  'and they can''t be marked heard');
select is((select count(*) from public.feedback), 2::bigint, 'other logs stay visible');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select throws_ok($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values ('00000000-0000-4000-8000-0000000004b1',
          '00000000-0000-4000-8000-0000000004b1/39ca4668-d546-4819-8a2b-263748596071.m4a', 20, 'audio/mp4', gen_random_uuid()) $$,
  '42501', null, 'and no new voice notes are sent');

-- ---------------------------------------------------------------- consent withdrawn
reset role;
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000004b1', 'health_data', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000004c0', 'aal2');
select is((select count(*) from public.feedback where client_id = '00000000-0000-4000-8000-0000000004b1')
  + (select count(*) from public.rest_days) + (select count(*) from public.voice_notes)
  + (select count(*) from public.reflections)
  + (select count(*) from storage.objects where bucket_id = 'voice-notes'), 0::bigint,
  'withdrawn consent hides everything the client logged');
select throws_ok($$ select public.mark_voice_note_heard(
  (select max(id) from public.voice_notes)) $$, '42501', null, 'including voice notes to mark');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select is((select count(*) from public.feedback) + (select count(*) from public.voice_notes), 3::bigint,
  'the client still reads their own');
select is(pg_temp.affected('delete from public.reflections'), 0::bigint, 'but changes nothing');

-- ---------------------------------------------------------------- undo and deletion
reset role;
delete from public.completions where id = 9001;
select is((select count(*) from public.feedback where completion_id = 9001), 0::bigint,
  'undoing a tick removes its feedback');
select is((select count(*) from public.voice_notes where feedback_id is null
            and client_id = '00000000-0000-4000-8000-0000000004b1'), 2::bigint,
  '…and keeps its voice note, on its own');
select throws_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000004b1' $$,
  '42501', null, 'an account with voice-note files is not deleted before them');
set local storage.allow_delete_query = 'true';
select pg_temp.login('00000000-0000-4000-8000-0000000004b1');
select is(pg_temp.affected($$ delete from storage.objects where bucket_id = 'voice-notes' $$), 1::bigint,
  'a client removes their own files, consent or not');
select is(pg_temp.affected('delete from public.voice_notes'), 2::bigint, '…and their voice notes');
reset role;
set local storage.allow_delete_query = 'false';
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000004b1' $$,
  'then deleting the account works');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000004b1')
  + (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000004b1')
  + (select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000004b1'), 0::bigint,
  '…and removes what they logged');

-- ---------------------------------------------------------------- shape
select policies_are('public', 'rest_days', array['rest_days_select_self', 'rest_days_insert_self',
  'rest_days_delete_self', 'rest_days_select_coach'], 'rest_days has exactly its policies');
select policies_are('public', 'feedback', array['feedback_select_self', 'feedback_insert_self', 'feedback_update_self',
  'feedback_delete_self', 'feedback_select_coach'], 'feedback has exactly its policies');
select policies_are('public', 'voice_notes', array['voice_notes_select_self', 'voice_notes_insert_self',
  'voice_notes_delete_self', 'voice_notes_select_coach'], 'voice_notes has exactly its policies (no update)');
select policies_are('public', 'reflections', array['reflections_select_self', 'reflections_insert_self',
  'reflections_update_self', 'reflections_delete_self', 'reflections_select_coach'], 'reflections has exactly its policies');
select policies_are('storage', 'objects', array['voice_notes_objects_insert_self', 'voice_notes_objects_select_self',
  'voice_notes_objects_delete_self',
  -- practice recordings (059): the coach's own folder; clients play through practice-audio-url
  'practice_audio_objects_insert_coach', 'practice_audio_objects_select_coach', 'practice_audio_objects_delete_coach',
  -- video notes (060): the client's own folder in video-notes; the coach watches through voice-note-url
  'video_notes_objects_insert_self', 'video_notes_objects_select_self', 'video_notes_objects_delete_self',
  -- profile photos (063): the person's own folder; their coach reads the current photo
  'profile_photos_objects_insert_self', 'profile_photos_objects_select_self', 'profile_photos_objects_delete_self',
  'profile_photos_objects_select_coach',
  -- practice demo videos (064): the coach's own folder; clients watch through practice-audio-url
  'practice_video_objects_insert_coach', 'practice_video_objects_select_coach', 'practice_video_objects_delete_coach'],
  'storage has only the voice-note, practice-recording, video-note, profile-photo and demo-video policies (no update; notes are played through signed URLs)');
select results_eq($$ select public, file_size_limit, allowed_mime_types, versioning_status::text from storage.buckets
  where id = 'voice-notes' $$,
  $$ values (false, 2097152::bigint, array['audio/mp4', 'audio/webm'], 'DISABLED') $$,
  'the voice-notes bucket is private, capped, audio-only and unversioned');
select ok((select rolbypassrls from pg_roles where rolname = 'postgres'),
  'the file guard''s owner sees every object (else profiles_keep_files would pass silently)');
select ok(not has_function_privilege('anon', 'public.mark_voice_note_heard(bigint)', 'execute')
  and not has_table_privilege('anon', 'public.voice_notes', 'select')
  and not has_table_privilege('anon', 'public.rest_days', 'select'), 'anon gets nothing');

select * from finish();
rollback;
