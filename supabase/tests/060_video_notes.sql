-- Video notes (DECISIONS 2026-12-28): rows of voice_notes with a video type, their own consent,
-- their own caps, their files in their own video-notes bucket, never tied to a feeling, and gone
-- (and hidden) after 30 days. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(96);

-- Coach C coaches A (health data, voice and video notes agreed), V and W (health data and video
-- notes only); E's link with C ended a week ago. Coach D coaches nobody here.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000060c0', 'coach@video.example.test'),
  ('00000000-0000-4000-8000-0000000060d0', 'other@video.example.test'),
  ('00000000-0000-4000-8000-0000000060a1', 'a@video.example.test'),
  ('00000000-0000-4000-8000-0000000060a2', 'v@video.example.test'),
  ('00000000-0000-4000-8000-0000000060a3', 'e@video.example.test'),
  ('00000000-0000-4000-8000-0000000060a4', 'w@video.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000060c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000060d0', 'coach', 'Other'),
  ('00000000-0000-4000-8000-0000000060a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000060a2', 'client', 'Val'),
  ('00000000-0000-4000-8000-0000000060a3', 'client', 'Eve'),
  ('00000000-0000-4000-8000-0000000060a4', 'client', 'Wil');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a1', 'active', current_date - 60),
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a2', 'active', current_date - 60),
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a4', 'active', current_date - 60);
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a3', 'ended', current_date - 60, current_date - 7,
   now() - interval '7 days');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a2', 'video_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a3', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a3', 'video_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000060a4', 'video_notes', true, '2026-12');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
-- A note's path: the client's folder, a fixed uuid ending in `n`, and the extension.
create function pg_temp.path(client text, n text, ext text) returns text language sql immutable as $$
  select '00000000-0000-4000-8000-0000000060' || client || '/00000000-0000-4000-8000-0000000060'
         || lpad(n, 2, '0') || '.' || ext
$$;
grant execute on function pg_temp.path(text, text, text) to public;
-- A note, inserted as the current role.
create function pg_temp.note(client text, n text, ext text, mime text, secs int default 10) returns void
language sql as $$
  insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
  values (('00000000-0000-4000-8000-0000000060' || client)::uuid, pg_temp.path(client, n, ext), secs, mime,
          gen_random_uuid())
$$;
grant execute on function pg_temp.note(text, text, text, text, int) to public;

-- ------------------------------------------------------------------------------------- shapes
select lives_ok($$ select pg_temp.note('a1', '01', 'mp4', 'video/mp4', 30) $$, 'a 30-second MP4 video note');
select lives_ok($$ select pg_temp.note('a1', '02', 'webm', 'video/webm;codecs=vp8,opus') $$, 'a WebM one, with its codecs');
select throws_ok($$ select pg_temp.note('a1', '03', 'mp4', 'video/mp4', 31) $$, '23514', null,
  'a video note is at most 30 seconds');
select lives_ok($$ select pg_temp.note('a1', '04', 'm4a', 'audio/mp4', 120) $$, 'a voice note still runs to two minutes');
select throws_ok($$ select pg_temp.note('a1', '05', 'm4a', 'video/mp4') $$, '23514', null,
  'an MP4 video isn''t named .m4a');
select throws_ok($$ select pg_temp.note('a1', '06', 'mp4', 'audio/mp4') $$, '23514', null,
  'nor an M4A voice note .mp4');
select throws_ok($$ select pg_temp.note('a1', '07', 'mov', 'video/quicktime') $$, '23514', null,
  'QuickTime isn''t taken');
select throws_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
                    values ('00000000-0000-4000-8000-0000000060a1', 'video_call', true, '2026-12') $$,
  '23514', null, 'video_notes is a consent kind; others still aren''t');
select is(app.note_consent('video/webm;codecs=vp9'), 'video_notes', 'a video needs video-note consent');
select is(app.note_consent('audio/mp4'), 'voice_notes', 'audio, voice-note consent');
select is(app.note_bucket('video/webm;codecs=vp9'), 'video-notes', 'a video''s file is in the video-notes bucket');
select is(app.note_bucket('audio/webm'), 'voice-notes', 'a voice note''s in voice-notes');
-- A video stands alone: never tied to a feeling (a feeling with a note earns points, and the purge
-- would take them back).
select throws_ok(format($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type,
                                                           client_generated_id, feedback_id)
                           values (%L, %L, 10, 'video/mp4', gen_random_uuid(), %s) $$,
                        f.client_id, f.client_id || '/00000000-0000-4000-8000-000000006099.mp4', f.id),
  '23514', 'new row for relation "voice_notes" violates check constraint "voice_notes_video_alone_check"',
  'a video note is never tied to a feeling')
  from (select id, client_id from public.feedback order by id limit 1) f;
delete from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1';

-- ------------------------------------------------------------------------------------- sending
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select lives_ok($$ select pg_temp.note('a2', '10', 'mp4', 'video/mp4') $$,
  'with video-note consent a client sends a video note');
select throws_ok($$ select pg_temp.note('a2', '11', 'm4a', 'audio/mp4') $$, '42501', null,
  'but not a voice note without voice-note consent');
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', false, '2026-12');
select pg_temp.as_('00000000-0000-4000-8000-0000000060a1', 'aal1');
select throws_ok($$ select pg_temp.note('a1', '12', 'mp4', 'video/mp4') $$, '42501', null,
  'voice-note consent alone sends no video');
select lives_ok($$ select pg_temp.note('a1', '13', 'm4a', 'audio/mp4') $$, 'it still sends a voice note');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060a3', 'aal1');
select throws_ok($$ select pg_temp.note('a3', '14', 'mp4', 'video/mp4') $$, '42501', null,
  'an ended client sends none');
reset role;

-- The caps: three a day and ten in 30 days, apart from voice notes'.
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select lives_ok($$ select pg_temp.note('a2', '15', 'mp4', 'video/mp4'); select pg_temp.note('a2', '16', 'webm', 'video/webm') $$,
  'a second and third video today');
select throws_ok($$ select pg_temp.note('a2', '17', 'mp4', 'video/mp4') $$, '23514', 'that''s enough videos for now',
  'not a fourth');
reset role;
-- W sent nine in the last 30 days, none today.
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
select '00000000-0000-4000-8000-0000000060a4', pg_temp.path('a4', (20 + g)::text, 'mp4'), 10, 'video/mp4',
       gen_random_uuid(), now() - interval '10 days'
  from generate_series(1, 9) g;
select pg_temp.as_('00000000-0000-4000-8000-0000000060a4', 'aal1');
select lives_ok($$ select pg_temp.note('a4', '30', 'mp4', 'video/mp4') $$, 'the tenth in 30 days');
select throws_ok($$ select pg_temp.note('a4', '31', 'mp4', 'video/mp4') $$, '23514', 'that''s enough videos for now',
  'not an eleventh, though today has room');
reset role;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
select '00000000-0000-4000-8000-0000000060a1', pg_temp.path('a1', (40 + g)::text, 'm4a'), 5, 'audio/mp4', gen_random_uuid()
  from generate_series(1, 19) g;
select pg_temp.as_('00000000-0000-4000-8000-0000000060a1', 'aal1');
select throws_ok($$ select pg_temp.note('a1', '60', 'm4a', 'audio/mp4') $$, '23514', 'that''s enough voice notes for today',
  'voice notes keep their own 20 a day');
reset role;
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1'
            and created_at > now() - interval '1 day'), 20::bigint, 'twenty voice notes today, the video cap untouched');
delete from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1';

-- ------------------------------------------------------------------------------------- the files
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('video-notes', pg_temp.path('a2', '10', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 3145728}') $$,
  'a video note''s file: in video-notes, video, up to 3 MiB');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', pg_temp.path('a2', '15', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 3145729}') $$,
  '42501', null, 'not over 3 MiB');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', pg_temp.path('a2', '15', 'mp4'), '{"mimetype": "audio/mp4"}') $$,
  '42501', null, 'nor audio under a video note');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', pg_temp.path('a2', '15', 'mp4'), '{"size": 52428800, "mimetype": "video/mp4"}') $$,
  '42501', null, 'nor a 50 MiB copy');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a2', '15', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'nor a video note''s file in voice-notes');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('video-notes', pg_temp.path('a2', '16', 'webm'), '{"mimetype": "video/webm;codecs=vp8,opus", "contentLength": 1000}') $$,
  'a WebM video, with its codecs');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', '00000000-0000-4000-8000-0000000060a4/00000000-0000-4000-8000-000000006030.mp4',
                            '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'nor a file in another client''s folder');
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', true, '2026-12');
select pg_temp.as_('00000000-0000-4000-8000-0000000060a1', 'aal1');
select pg_temp.note('a1', '61', 'm4a', 'audio/mp4');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a1', '61', 'm4a'), '{"mimetype": "audio/mp4", "contentLength": 2097153}') $$,
  '42501', null, 'a voice note''s file is still at most 2 MiB');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a1', '61', 'm4a'), '{"mimetype": "video/mp4"}') $$,
  '42501', null, 'and audio, not video');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', pg_temp.path('a1', '61', 'm4a'), '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'and never in video-notes');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('voice-notes', pg_temp.path('a1', '61', 'm4a'), '{"mimetype": "audio/mp4", "contentLength": 1000}') $$,
  'a voice note''s file goes up as before');
reset role;
-- A bucket's limits hold on every way in, a signed upload URL included (whose policy check sees no
-- size or type): so each bucket takes only its own kind, at its own size.
select results_eq($$ select id::text, public, file_size_limit, allowed_mime_types from storage.buckets
                      where id in ('voice-notes', 'video-notes') order by id $$,
  $$ values ('video-notes', false, 3145728::bigint, array['video/mp4', 'video/webm']),
            ('voice-notes', false, 2097152::bigint, array['audio/mp4', 'audio/webm']) $$,
  'two private buckets: video notes up to 3 MiB of video, voice notes 2 MiB of audio as before');
select set_eq($$ select policyname::text from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname like 'video_notes%' $$,
  array['video_notes_objects_insert_self', 'video_notes_objects_select_self', 'video_notes_objects_delete_self'],
  'the client adds, reads and removes their own video files; nobody rewrites one, the coach reads none directly');
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select is((select count(*) from storage.objects where bucket_id = 'video-notes'), 2::bigint, 'a client reads their own video files');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select count(*) from storage.objects where bucket_id = 'video-notes'), 0::bigint, 'the coach reads none straight from Storage');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060a4', 'aal1');
select is((select count(*) from storage.objects where bucket_id = 'video-notes'), 0::bigint, 'nor does another client');
reset role;
select throws_ok($$ delete from public.profiles where id = '00000000-0000-4000-8000-0000000060a2' $$, '42501', null,
  'an account goes only after its video files');
-- (The Storage API deletes through these same policies; SQL may, here, for the test.)
set local storage.allow_delete_query = 'true';
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select is_empty($$ delete from public.voice_notes where storage_path = pg_temp.path('a2', '16', 'webm') returning id $$,
  'a video note''s row stays while its file does');
select lives_ok($$ delete from storage.objects where bucket_id = 'video-notes' and name = pg_temp.path('a2', '16', 'webm') $$,
  'the client removes their own video file');
select isnt_empty($$ delete from public.voice_notes where storage_path = pg_temp.path('a2', '16', 'webm') returning id $$,
  'and then the row');
reset role;

-- ------------------------------------------------------------------------------------- the coach
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 2::bigint,
  'the coach sees a client''s video notes with video-note consent');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1'), 1::bigint,
  'and voice notes with voice-note consent');
select lives_ok($$ select public.mark_voice_note_heard((select min(id) from public.voice_notes
                                                         where client_id = '00000000-0000-4000-8000-0000000060a2')) $$,
  'marks a video note seen');
select is(public.voice_note_to_play((select id from public.voice_notes where storage_path = pg_temp.path('a2', '10', 'mp4'))),
  pg_temp.path('a2', '10', 'mp4'), 'and names its file to play');
select is(public.voice_note_to_play((select id from public.voice_notes where storage_path = pg_temp.path('a2', '15', 'mp4'))),
  null, 'nothing until its file is up');
select results_eq($$ select * from public.note_file_to_play((select id from public.voice_notes
                                                             where storage_path = pg_temp.path('a2', '10', 'mp4'))) $$,
  $$ values ('video-notes', pg_temp.path('a2', '10', 'mp4')) $$, 'voice-note-url signs a video in video-notes');
select results_eq($$ select * from public.note_file_to_play((select id from public.voice_notes
                                                             where storage_path = pg_temp.path('a1', '61', 'm4a'))) $$,
  $$ values ('voice-notes', pg_temp.path('a1', '61', 'm4a')) $$, 'and a voice note in voice-notes');
select is_empty($$ select * from public.note_file_to_play((select id from public.voice_notes
                                                           where storage_path = pg_temp.path('a2', '15', 'mp4'))) $$,
  'nothing before the upload lands');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal1');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 0::bigint,
  'not at AAL1');
select throws_ok($$ select * from public.note_file_to_play((select max(id) from public.voice_notes)) $$, '42501', null,
  'nor a file to play');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060d0', 'aal2');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 0::bigint,
  'another coach sees none');
select throws_ok($$ select public.voice_note_to_play((select max(id) from public.voice_notes)) $$, '42501', null,
  'nor plays one');
select throws_ok($$ select * from public.note_file_to_play((select max(id) from public.voice_notes)) $$, '42501', null,
  'by either door');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060a2', 'aal1');
select throws_ok($$ select * from public.note_file_to_play((select max(id) from public.voice_notes)) $$, '42501', null,
  'nor does a client');
reset role;
select ok(not has_function_privilege('anon', 'public.note_file_to_play(bigint)', 'execute'), 'anon may not ask');

-- An ended link: the coach sees a video from before it ended, none from after.
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a3', pg_temp.path('a3', '70', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '10 days'),
  ('00000000-0000-4000-8000-0000000060a3', pg_temp.path('a3', '71', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '2 days');
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select array_agg(storage_path) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a3'),
  array[pg_temp.path('a3', '70', 'mp4')], 'an ended link''s coach sees the video sent while coaching, not after');
reset role;

-- Thirty days on, a video is hidden, whether or not the purge has run (its file went up within the
-- row's first hour, so there is no upload left to refuse).
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a2', pg_temp.path('a2', '50', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '30 days'),
  ('00000000-0000-4000-8000-0000000060a2', pg_temp.path('a2', '51', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '29 days 23 hours');
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select count(*) from public.voice_notes where storage_path in (pg_temp.path('a2', '50', 'mp4'), pg_temp.path('a2', '51', 'mp4'))),
  1::bigint, 'the coach sees a video until 30 days after it was sent');
select throws_ok($$ select public.voice_note_to_play((select id from public.voice_notes v
                                                      where v.storage_path = pg_temp.path('a2', '50', 'mp4'))) $$,
  '42501', null, 'and plays none after');
reset role;
select ok(app.note_expired(now() - interval '30 days', 'video/webm') and not app.note_expired(now() - interval '29 days', 'video/webm')
      and not app.note_expired(now() - interval '1 year', 'audio/mp4'), 'only videos expire, at 30 days');

-- Withdrawing health-data consent hides a client's videos too.
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
values ('00000000-0000-4000-8000-0000000060a4', pg_temp.path('a4', '72', 'mp4'), 10, 'video/mp4', gen_random_uuid());
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a4', 'health_data', false, '2026-12');
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a4'), 0::bigint,
  'without health-data consent the coach sees no video');
reset role;

-- Withdrawing video-note consent: the coach sees none of the videos from before, voice notes stay.
-- (Every time here is the transaction's, so a note "now" was recorded at the withdrawal.)
select pg_temp.as_('00000000-0000-4000-8000-0000000060a1', 'aal1');
select pg_temp.note('a1', '62', 'mp4', 'video/mp4');
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', false, '2026-12');
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select array_agg(mime_type) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1'),
  array['audio/mp4'], 'after a video withdrawal the coach sees the voice note, not the video');
select throws_ok($$ select public.mark_voice_note_heard((select id from public.voice_notes
                                                          where storage_path = pg_temp.path('a1', '62', 'mp4'))) $$,
  '42501', null, 'nor marks that video seen');
select is((select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000060a3' and kind = 'video_notes'),
  1::bigint, 'an ended link''s coach reads the video-note consent events');
reset role;
-- Agreeing again covers new videos only, and the one from before may not go up.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', true, '2026-12');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
values ('00000000-0000-4000-8000-0000000060a1', pg_temp.path('a1', '63', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
        now() + interval '1 second');
select pg_temp.as_('00000000-0000-4000-8000-0000000060a1', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', pg_temp.path('a1', '62', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'a video from before the withdrawal can''t go up after agreeing again');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select set_eq($$ select storage_path from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a1'
                  and mime_type like 'video/%' $$,
  array[pg_temp.path('a1', '63', 'mp4')], 'after agreeing again the coach sees the new video, not the earlier one');
reset role;

-- ------------------------------------------------------------------------------------- the roster's pulse
create function pg_temp.sent() returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = 'roster:00000000-0000-4000-8000-0000000060c0'
$$;
create function pg_temp.pulses(stmt text) returns bigint language plpgsql as $$
declare before bigint := pg_temp.sent();
begin
  execute stmt;
  return pg_temp.sent() - before;
end $$;
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
                            values ('00000000-0000-4000-8000-0000000060a2', pg_temp.path('a2', '80', 'webm'), 9, 'video/webm',
                                    gen_random_uuid()) $$),
  1::bigint, 'a video note pulses its coach, with video-note consent');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id)
values ('00000000-0000-4000-8000-0000000060a1', pg_temp.path('a1', '64', 'mp4'), 10, 'video/mp4', gen_random_uuid());
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'video_notes', false, '2026-12');
select is(pg_temp.pulses($$ insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
                            values ('00000000-0000-4000-8000-0000000060a1', pg_temp.path('a1', '81', 'webm'), 9, 'video/webm',
                                    gen_random_uuid(), now() + interval '2 seconds') $$),
  0::bigint, 'but not without it (voice-note consent is not enough)');
select is(pg_temp.pulses($$ delete from public.voice_notes where storage_path = pg_temp.path('a1', '62', 'mp4') $$),
  0::bigint, 'nor the purge of a video recorded before the withdrawal');
select is(pg_temp.pulses($$ insert into public.consents (user_id, kind, granted, policy_version)
                            values ('00000000-0000-4000-8000-0000000060a3', 'video_notes', false, '2026-12') $$),
  1::bigint, 'an ended link''s coach hears of a video-note consent change');

-- ------------------------------------------------------------------------------------- the purge
select set_eq($$ select storage_path from public.voice_notes_to_purge(1000)
                  where client_id = '00000000-0000-4000-8000-0000000060a1' $$,
  array[pg_temp.path('a1', '64', 'mp4')], 'due: videos recorded before the latest video withdrawal, not voice notes');
select set_eq($$ select storage_path from public.voice_notes_to_purge(1000)
                  where client_id = '00000000-0000-4000-8000-0000000060a2' $$,
  array[pg_temp.path('a2', '50', 'mp4')], 'due: a video note 30 days after it was sent, not before');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000060a1', 'voice_notes', false, '2026-12');
select ok((select bool_and(true) from public.voice_notes_to_purge(1000)
            where storage_path = pg_temp.path('a1', '61', 'm4a')), 'a voice withdrawal makes the voice note due');
select ok(not has_function_privilege('authenticated', 'app.note_withdrawn(uuid, timestamptz, text)', 'execute')
      and not has_function_privilege('anon', 'app.note_withdrawn(uuid, timestamptz, text)', 'execute'),
  'callers may not use the withdrawal rule directly');
select ok(to_regprocedure('app.coach_hears_voice_note(uuid, timestamptz)') is null
      and to_regprocedure('app.i_can_send_voice_notes()') is null
      and to_regprocedure('app.my_voice_note_kept(timestamptz)') is null
      and to_regprocedure('app.voice_note_withdrawn(uuid, timestamptz)') is null,
  'no voice-only helper is left to answer for a video');

-- ------------------------------------------- uploads by the row's kind, and files no note names
-- X: a fresh client of C, every consent given, so no cap or earlier test is in the way.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000060a5', 'x@video.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000060a5', 'client', 'Xan');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a5', 'active', current_date - 60);
insert into public.consents (user_id, kind, granted, policy_version, granted_at) values
  ('00000000-0000-4000-8000-0000000060a5', 'health_data', true, '2026-12', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000060a5', 'voice_notes', true, '2026-12', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000060a5', 'video_notes', true, '2026-12', now() - interval '2 days');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at, heard_by_coach_at) values
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '91', 'mp4'), 10, 'video/mp4', gen_random_uuid(), now(), now()),
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '92', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '61 minutes', null),
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '93', 'webm'), 10, 'video/webm', gen_random_uuid(), now(), null);
select pg_temp.as_('00000000-0000-4000-8000-0000000060a5', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata) values
  ('video-notes', pg_temp.path('a5', '91', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'no file for a video the coach has already seen');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata) values
  ('video-notes', pg_temp.path('a5', '92', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 1000}') $$,
  '42501', null, 'nor for one sent over an hour ago');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata) values
  ('voice-notes', pg_temp.path('a5', '93', 'webm'), '{"mimetype": "audio/webm", "contentLength": 1000}') $$,
  '42501', null, 'a video note''s file never goes in voice-notes, whatever type it claims');
reset role;

-- A signed upload URL is checked when it is made and used up to two hours later, past RLS: a file
-- can land after its row, or its account, went. The purge sweeps any file no row of its kind names,
-- 15 minutes after it landed.
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '94', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '5 hours'),
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '95', 'webm'), 10, 'video/webm', gen_random_uuid(),
   now() - interval '5 hours');
insert into storage.objects (bucket_id, name, metadata, created_at) values
  ('video-notes', pg_temp.path('a5', '80', 'mp4'), '{"mimetype": "video/mp4", "size": 1000}', now() - interval '4 hours'),
  ('voice-notes', pg_temp.path('a5', '81', 'm4a'), '{"mimetype": "audio/mp4", "size": 1000}', now() - interval '4 hours'),
  ('video-notes', pg_temp.path('a5', '82', 'mp4'), '{"mimetype": "video/mp4", "size": 1000}', now() - interval '10 minutes'),
  ('video-notes', pg_temp.path('a5', '94', 'mp4'), '{"mimetype": "video/mp4", "size": 1000}', now() - interval '4 hours'),
  ('voice-notes', pg_temp.path('a5', '95', 'webm'), '{"mimetype": "audio/webm", "size": 1000}', now() - interval '4 hours'),
  ('practice-audio', '00000000-0000-4000-8000-0000000060c0/00000000-0000-4000-8000-000000006083.m4a',
   '{"mimetype": "audio/mp4", "size": 1000}', now() - interval '4 hours');
select set_eq($$ select bucket || ' ' || path from public.note_files_orphaned(1000)
                  where path like '%0060a5/%' or path like '%0060c0/%' $$,
  array['video-notes ' || pg_temp.path('a5', '80', 'mp4'), 'voice-notes ' || pg_temp.path('a5', '81', 'm4a'),
        'voice-notes ' || pg_temp.path('a5', '95', 'webm')],
  'orphaned: a note file no row names, or a row of the other kind, 15 minutes on; not a fresher one, a kept one or a practice recording');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '96', 'm4a'), 10, 'audio/mp4', gen_random_uuid(),
   now() - interval '5 hours');
insert into storage.objects (bucket_id, name, metadata, created_at) values
  ('voice-notes', pg_temp.path('a5', '96', 'm4a'), '{"mimetype": "audio/mp4", "size": 1000}', now() - interval '4 hours');
select ok(not exists (select 1 from public.note_files_orphaned(1000) where path = pg_temp.path('a5', '96', 'm4a')),
  'a kept voice note''s file is not orphaned');
select is((select count(*) from public.note_files_orphaned(0)), 1::bigint, 'the sweep lists at least one file a call');
select is((select count(*) from public.note_files_orphaned(2)), 2::bigint, 'and no more than asked');
select ok(has_function_privilege('service_role', 'public.note_files_orphaned(integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.note_files_orphaned(integer)', 'execute')
      and not has_function_privilege('anon', 'public.note_files_orphaned(integer)', 'execute'),
  'only the purge (service role) lists orphaned files');

-- A signed upsert URL made before the file existed lets Storage's superuser write it again: no
-- note file or practice recording is ever replaced, whoever writes, but Storage may still touch it.
select throws_ok($$ update storage.objects set version = gen_random_uuid()::text, metadata = '{"size": 2000}'
                     where bucket_id = 'voice-notes' and name = pg_temp.path('a5', '96', 'm4a') $$,
  '42501', 'this file can''t be replaced', 'a note file is never rewritten, not even through a signed upsert URL');
select throws_ok($$ update storage.objects set version = gen_random_uuid()::text
                     where bucket_id = 'practice-audio'
                       and name = '00000000-0000-4000-8000-0000000060c0/00000000-0000-4000-8000-000000006083.m4a' $$,
  '42501', 'this file can''t be replaced', 'nor a practice recording');
select lives_ok($$ update storage.objects set last_accessed_at = now()
                    where bucket_id = 'video-notes' and name = pg_temp.path('a5', '94', 'mp4') $$,
  'Storage can still note when a file was last read');

-- Deleting a row with no file frees its place while a URL made against it may live: 10 a day.
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
select '00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', (20 + n)::text, 'm4a'), 5, 'audio/mp4',
       gen_random_uuid(), now() - interval '10 minutes'
  from generate_series(0, 10) n;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a5', pg_temp.path('a5', '40', 'm4a'), 5, 'audio/mp4', gen_random_uuid(),
   now() - interval '4 hours');
select pg_temp.as_('00000000-0000-4000-8000-0000000060a5', 'aal1');
delete from public.voice_notes where storage_path in (
  select pg_temp.path('a5', (20 + n)::text, 'm4a') from generate_series(0, 9) n);
select is((select count(*) from public.voice_notes where storage_path in (
             select pg_temp.path('a5', (20 + n)::text, 'm4a') from generate_series(0, 9) n)),
  0::bigint, 'a client deletes up to 10 fresh rows with no file in a day');
select throws_ok($$ delete from public.voice_notes where storage_path = pg_temp.path('a5', '30', 'm4a') $$,
  'PT429', 'that note can''t go yet', 'and no 11th (429: the app tries later), so no endless supply of live upload URLs');
delete from public.voice_notes where storage_path = pg_temp.path('a5', '40', 'm4a');
select is((select count(*) from public.voice_notes where storage_path = pg_temp.path('a5', '40', 'm4a')),
  0::bigint, 'a row past every URL''s life goes without counting');
select throws_ok($$ select * from app.note_unsent $$, '42501', null, 'the ledger is nobody''s to read');
reset role;
set local role service_role;
delete from public.voice_notes where storage_path = pg_temp.path('a5', '30', 'm4a');
reset role;
select is((select count(*) from public.voice_notes where storage_path = pg_temp.path('a5', '30', 'm4a')),
  0::bigint, 'the purge still deletes a fresh row past a full ledger');
select is((select count(*) from app.note_unsent where client_id = '00000000-0000-4000-8000-0000000060a5'),
  10::bigint, 'and counts nothing against the client');
delete from storage.objects where name like '00000000-0000-4000-8000-0000000060a5/%';
delete from auth.users where id = '00000000-0000-4000-8000-0000000060a5';
select is((select count(*) from app.note_unsent where client_id = '00000000-0000-4000-8000-0000000060a5'),
  0::bigint, 'deleting the account deletes past a full ledger, and the ledger with it');

select * from finish();
rollback;
