-- Video notes (DECISIONS 2026-12-28): rows of voice_notes with a video type, their own consent,
-- their own caps, their files in the voice-notes bucket, and gone after 30 days. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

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
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000060c0', '00000000-0000-4000-8000-0000000060a3', 'ended', current_date - 60, current_date - 7);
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
                   values ('voice-notes', pg_temp.path('a2', '10', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 3145728}') $$,
  'a video note''s file: video, up to 3 MiB');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a2', '15', 'mp4'), '{"mimetype": "video/mp4", "contentLength": 3145729}') $$,
  '42501', null, 'not over 3 MiB');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a2', '15', 'mp4'), '{"mimetype": "audio/mp4"}') $$,
  '42501', null, 'nor audio under a video note');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', pg_temp.path('a2', '15', 'mp4'), '{"size": 52428800, "mimetype": "video/mp4"}') $$,
  '42501', null, 'nor a 50 MiB copy');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('voice-notes', pg_temp.path('a2', '16', 'webm'), '{"mimetype": "video/webm;codecs=vp8,opus"}') $$,
  'a WebM video, with its codecs');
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
reset role;
select is((select file_size_limit from storage.buckets where id = 'voice-notes'), 3145728::bigint,
  'the bucket takes files of up to 3 MiB');
select set_eq($$ select unnest(allowed_mime_types) from storage.buckets where id = 'voice-notes' $$,
  array['audio/mp4', 'audio/webm', 'video/mp4', 'video/webm'], 'audio and video, MP4 or WebM');

-- ------------------------------------------------------------------------------------- the coach
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal2');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 3::bigint,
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
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060c0', 'aal1');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 0::bigint,
  'not at AAL1');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000060d0', 'aal2');
select is((select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000060a2'), 0::bigint,
  'another coach sees none');
select throws_ok($$ select public.voice_note_to_play((select max(id) from public.voice_notes)) $$, '42501', null,
  'nor plays one');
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

-- ------------------------------------------------------------------------------------- the purge
select set_eq($$ select storage_path from public.voice_notes_to_purge(1000)
                  where client_id = '00000000-0000-4000-8000-0000000060a1' $$,
  array[pg_temp.path('a1', '62', 'mp4')], 'due: videos recorded before the video withdrawal, not voice notes');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  ('00000000-0000-4000-8000-0000000060a2', pg_temp.path('a2', '50', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '30 days'),
  ('00000000-0000-4000-8000-0000000060a2', pg_temp.path('a2', '51', 'mp4'), 10, 'video/mp4', gen_random_uuid(),
   now() - interval '29 days 23 hours');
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

select * from finish();
rollback;
