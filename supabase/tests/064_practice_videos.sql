-- Practice demo videos (DECISIONS 2026-12-29): practices.video_path's shape, the practice-video
-- bucket (the coach at AAL2 uploads, reads and removes MP4 files in their own folder; nobody
-- rewrites one; nobody else reads any directly), the 600 MiB room per coach, practice_video_space,
-- practice_video_to_play for every kind of reader (practice-audio-url signs the file for 600 s),
-- and practice_video_files_orphaned (the purge's list). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(78);
set local storage.allow_delete_query = 'true';

-- Coach C, coach D. A active with C (a published programme), B active with C (a draft only), X
-- active with D, E ended with C (after a programme with v1), W a withdrawn invite of C's (a
-- programme published to them before the invite was withdrawn).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000064c0', 'c@video.example.test'),
  ('00000000-0000-4000-8000-0000000064d0', 'd@video.example.test'),
  ('00000000-0000-4000-8000-0000000064a1', 'a@video.example.test'),
  ('00000000-0000-4000-8000-0000000064a2', 'b@video.example.test'),
  ('00000000-0000-4000-8000-0000000064a3', 'x@video.example.test'),
  ('00000000-0000-4000-8000-0000000064a4', 'e@video.example.test'),
  ('00000000-0000-4000-8000-0000000064a5', 'w@video.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000064c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000064d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000064a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000064a2', 'client', 'B'),
  ('00000000-0000-4000-8000-0000000064a3', 'client', 'X'),
  ('00000000-0000-4000-8000-0000000064a4', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000064a5', 'client', 'W');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a1', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a2', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000064d0', '00000000-0000-4000-8000-0000000064a3', 'active', current_date - 30);
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a4', 'ended', current_date - 120, current_date - 5);
insert into public.coach_clients (coach_id, client_id, status) values
  ('00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a5', 'invited');

-- v1: C's squat, with a video; v2: C's lunge, only in B's draft; v3: D's, in X's programme.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min, video_path) values
  ('00000000-0000-4000-8000-0000000064f1', '00000000-0000-4000-8000-0000000064c0', 'strength', 'Squat', 'Sentadilla', 5,
   '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4'),
  ('00000000-0000-4000-8000-0000000064f2', '00000000-0000-4000-8000-0000000064c0', 'strength', 'Lunge', 'Zancada', 5,
   '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b2.mp4'),
  ('00000000-0000-4000-8000-0000000064f3', '00000000-0000-4000-8000-0000000064d0', 'mobility', 'Hips', 'Caderas', 5,
   '00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064b3.mp4');
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000064e1', '00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a1', 'Strong', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000064e2', '00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a2', 'Soon', current_date + 10, current_date + 80, 'draft'),
  ('00000000-0000-4000-8000-0000000064e3', '00000000-0000-4000-8000-0000000064d0', '00000000-0000-4000-8000-0000000064a3', 'Loose', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000064e4', '00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a4', 'Done', current_date - 100, current_date - 5, 'ended'),
  ('00000000-0000-4000-8000-0000000064e5', '00000000-0000-4000-8000-0000000064c0', '00000000-0000-4000-8000-0000000064a5', 'Never', current_date + 3, current_date + 80, 'active');
insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000064e1', '00000000-0000-4000-8000-0000000064f1', 'daily', 'morning', 1, current_date - 10),
  ('00000000-0000-4000-8000-0000000064e2', '00000000-0000-4000-8000-0000000064f2', 'daily', 'evening', 1, current_date + 10),
  ('00000000-0000-4000-8000-0000000064e3', '00000000-0000-4000-8000-0000000064f3', 'daily', 'evening', 1, current_date - 10),
  ('00000000-0000-4000-8000-0000000064e4', '00000000-0000-4000-8000-0000000064f1', 'daily', 'morning', 1, current_date - 100),
  ('00000000-0000-4000-8000-0000000064e5', '00000000-0000-4000-8000-0000000064f1', 'daily', 'morning', 1, current_date + 3);
update public.coach_clients set status = 'withdrawn'
 where coach_id = '00000000-0000-4000-8000-0000000064c0' and client_id = '00000000-0000-4000-8000-0000000064a5';
-- The files (b1 8 MB, b2 20 MB, b3 D's), and one of C's that no practice names (b4, 1 MB).
insert into storage.objects (bucket_id, name, metadata) values
  ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4', '{"size": 8000000, "mimetype": "video/mp4"}'),
  ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b2.mp4', '{"size": 20000000, "mimetype": "video/mp4"}'),
  ('practice-video', '00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064b3.mp4', '{"size": 5000000, "mimetype": "video/mp4"}'),
  ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b4.mp4', '{"size": 1000000, "mimetype": "video/mp4"}');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "anon"}', true), set_config('role', 'anon', true);
$$;
-- Rows a statement reached, run as the current role.
create function pg_temp.n(stmt text) returns bigint language plpgsql as $$
declare k bigint;
begin
  execute stmt;
  get diagnostics k = row_count;
  return k;
end $$;
grant execute on function pg_temp.n(text) to public;
-- The practice-video files the current role can see.
create function pg_temp.files() returns text language sql stable as $$
  select coalesce(string_agg(right(split_part(name, '/', 2), 7), ' ' order by name), '')
    from storage.objects where bucket_id = 'practice-video'
$$;
grant execute on function pg_temp.files() to public;
-- practice_video_to_play as the current role: the file's short name, null, or the refusal.
create function pg_temp.watch(practice text) returns text language plpgsql as $$
declare got text;
begin
  got := public.practice_video_to_play(('00000000-0000-4000-8000-0000000064' || practice)::uuid);
  return coalesce(right(split_part(got, '/', 2), 7), 'null');
exception when others then
  return 'refused ' || sqlstate;
end $$;
grant execute on function pg_temp.watch(text) to public;
-- practice_video_space as the current role: "used of cap", or the refusal.
create function pg_temp.space() returns text language plpgsql as $$
declare got text;
begin
  select s.used_bytes || ' of ' || s.cap_bytes into got from public.practice_video_space() s;
  return got;
exception when others then
  return 'refused ' || sqlstate;
end $$;
grant execute on function pg_temp.space() to public;
-- An upload of `name` in practice-video with this metadata, as the current role: ok or the refusal.
create function pg_temp.up(name text, metadata jsonb default null) returns text language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name, metadata) values ('practice-video', name, metadata);
  return 'ok';
exception when others then
  return 'refused ' || sqlstate;
end $$;
grant execute on function pg_temp.up(text, jsonb) to public;

-- ------------------------------------------------------------------------------------- shapes
create function pg_temp.p(path text, type text default 'strength') returns text language sql as $$
  select format('insert into public.practices (coach_id, type, title_en, title_es, duration_min, amount_en, amount_es, video_path)
                 values (''00000000-0000-4000-8000-0000000064c0'', %L, ''T'', ''T'', %s, %s, %L)',
                type, case when type = 'supplement' then 'null' else '5' end,
                case when type = 'supplement' then '''1'', ''1''' else 'null, null' end, path)
$$;
select lives_ok(pg_temp.p('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b9.mp4'),
  'a video in the coach''s own folder');
select throws_ok(pg_temp.p('00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064ba.mp4'),
  '23514', null, 'not in another coach''s folder');
select throws_ok(pg_temp.p('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064ba.mov'),
  '23514', null, 'an MP4, named as the app names it');
select throws_ok(pg_temp.p('00000000-0000-4000-8000-0000000064c0/../00000000-0000-4000-8000-0000000064ba.mp4'),
  '23514', null, 'no climbing out of the folder');
select throws_ok(pg_temp.p('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064bb.mp4', 'supplement'),
  '23514', null, 'a supplement has no demo video');
select throws_ok(pg_temp.p('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4'),
  '23505', null, 'a file is one practice''s at most');
select throws_ok($$ update public.practices
                      set video_path = '00000000-0000-4000-8000-0000000064a1/00000000-0000-4000-8000-0000000064bc.mp4'
                    where id = '00000000-0000-4000-8000-0000000064f1' $$,
  '23514', null, 'a practice can''t be pointed at a client''s folder');

-- ------------------------------------------------------------------------------------- the rows
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.n($$ update public.practices set video_path = null where id = '00000000-0000-4000-8000-0000000064f2' $$),
  1::bigint, 'the coach (AAL2) takes a video off their practice');
select is(pg_temp.n($$ update public.practices
                         set video_path = '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b2.mp4'
                       where id = '00000000-0000-4000-8000-0000000064f2' $$),
  1::bigint, '…and puts one on');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal1');
select is(pg_temp.n($$ update public.practices set video_path = null where id = '00000000-0000-4000-8000-0000000064f2' $$),
  0::bigint, 'not without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064d0', 'aal2');
select is(pg_temp.n($$ update public.practices set video_path = null where id = '00000000-0000-4000-8000-0000000064f2' $$),
  0::bigint, 'another coach doesn''t change it');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal2');
select is(pg_temp.n($$ update public.practices set video_path = null where id = '00000000-0000-4000-8000-0000000064f1' $$),
  0::bigint, 'a client doesn''t change a practice they follow');
select is((select right(video_path, 7) from public.practices where id = '00000000-0000-4000-8000-0000000064f1'), '4b1.mp4',
  'the client reads which video a practice they follow has');
select is((select count(*) from public.practices where id = '00000000-0000-4000-8000-0000000064f2'), 0::bigint,
  'not one only in someone else''s draft');
reset role;

-- ------------------------------------------------------------------------------------- the bucket
select is((select public from storage.buckets where id = 'practice-video'), false, 'the bucket is private');
select is((select file_size_limit from storage.buckets where id = 'practice-video'), 31457280::bigint, '30 MiB a file');
select is((select allowed_mime_types from storage.buckets where id = 'practice-video'), array['video/mp4'], 'MP4 only');
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal1');
select is(pg_temp.files(), '', 'a client reads no video directly, even of a practice they follow');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal2');
select is(pg_temp.files(), '', '…at either AAL');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.files(), '4b1.mp4 4b2.mp4 4b4.mp4', 'the coach (AAL2) sees their own folder');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064d0', 'aal2');
select is(pg_temp.files(), '4b3.mp4', 'another coach sees only their own');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal1');
select is(pg_temp.files(), '', 'not without 2FA');
reset role;
select pg_temp.as_anon();
select is(pg_temp.files(), '', 'anon sees none');
reset role;

-- ------------------------------------------------------------------------------------- watching
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal1');
select is(pg_temp.watch('f1'), '4b1.mp4', 'a client watches the video of a practice they follow');
select is(pg_temp.watch('f2'), 'refused 42501', 'not one only in someone else''s draft');
select is(pg_temp.watch('f3'), 'refused 42501', 'nor another coach''s');
select is(pg_temp.watch('ff'), 'refused 42501', 'a practice that doesn''t exist is refused the same way');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal2');
select is(pg_temp.watch('f1'), '4b1.mp4', '…at either AAL');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a2', 'aal1');
select is(pg_temp.watch('f2'), 'refused 42501', 'a client doesn''t watch one from their own draft');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a4', 'aal1');
select is(pg_temp.watch('f1'), '4b1.mp4', 'a client whose coaching ended still watches what they followed');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a5', 'aal1');
select is(pg_temp.watch('f1'), 'refused 42501', 'a withdrawn invite''s client watches nothing of that coach''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a3', 'aal1');
select is(pg_temp.watch('f3'), '4b3.mp4', 'another coach''s client watches their own practice''s');
select is(pg_temp.watch('f1'), 'refused 42501', '…and nothing of C''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.watch('f2'), '4b2.mp4', 'the coach watches their own, in no live programme too');
select is(pg_temp.watch('f3'), 'refused 42501', 'not another coach''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal1');
select is(pg_temp.watch('f2'), 'refused 42501', 'not without 2FA');
reset role;
select pg_temp.as_anon();
select is(pg_temp.watch('f1'), 'refused 42501', 'anon can''t ask');
reset role;
select ok(not has_function_privilege('anon', 'public.practice_video_to_play(uuid)', 'execute'),
  'anon has no grant on practice_video_to_play');
delete from storage.objects where bucket_id = 'practice-video' and name like '%64b1.mp4';
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal1');
select is(pg_temp.watch('f1'), 'null', 'none while the file hasn''t landed');
reset role;
update public.practices set video_path = null where id = '00000000-0000-4000-8000-0000000064f1';
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal1');
select is(pg_temp.watch('f1'), 'null', 'none once the coach takes it off');
reset role;
insert into storage.objects (bucket_id, name, metadata) values
  ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4', '{"size": 8000000, "mimetype": "video/mp4"}');
update public.practices set video_path = '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4'
 where id = '00000000-0000-4000-8000-0000000064f1';

-- ------------------------------------------------------------------------------------- uploads
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b5.mp4',
                     '{"mimetype": "video/mp4", "contentLength": 7340032}'), 'ok',
  'the coach uploads an MP4 to their own folder (the upload''s check: its type and declared length)');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b6.mp4',
                     '{"size": 7340032, "mimetype": "video/mp4"}'), 'ok',
  '…and its completion (its stored size and type)');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064b7.mp4'),
  'refused 42501', 'not to another coach''s folder');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/notes.txt'), 'refused 42501',
  'only MP4, named as the app names it');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b7.jpg'), 'refused 42501',
  'no poster or picture: videos only');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b7.mp4',
                     '{"size": 60000, "mimetype": "image/jpeg"}'), 'refused 42501',
  'a picture copied under a video''s name (a client''s photo) is refused by its type');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b7.mp4',
                     '{"size": 1000, "mimetype": "video/mp4x"}'), 'refused 42501',
  'a type that only starts like video/mp4 is refused');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b7.mp4',
                     '{"size": 31457281, "mimetype": "video/mp4"}'), 'refused 42501',
  'nothing over 30 MiB, copied');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b7.mp4',
                     '{"mimetype": "video/mp4", "contentLength": 31457281}'), 'refused 42501',
  '…or declared');
select is(pg_temp.n($$ update storage.objects set name = name where bucket_id = 'practice-video' $$), 0::bigint,
  'nobody rewrites a file, the coach included');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4',
                            '{"size": 1000, "mimetype": "video/mp4"}')
                    on conflict (bucket_id, name) where archived_at is null do update set metadata = '{}' $$,
  '42501', null, 'nor overwrites one by upsert');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-video' and name like '%64b4.mp4' $$),
  1::bigint, 'the coach removes a file of their own');
reset role;
select throws_ok($$ update storage.objects set version = 'v2' where bucket_id = 'practice-video' and name like '%64b2.mp4' $$,
  '42501', null, 'Storage itself (a signed upsert URL) can''t write a new version of a video either');
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal1');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b8.mp4'), 'refused 42501',
  'no upload without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal2');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064a1/00000000-0000-4000-8000-0000000064b8.mp4'), 'refused 42501',
  'a client uploads nothing');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-video' $$), 0::bigint,
  'a client removes nothing, not even a video they can watch');
reset role;
select pg_temp.as_anon();
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b8.mp4'), 'refused 42501',
  'anon uploads nothing');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064d0', 'aal2');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-video' and name like '00000000-0000-4000-8000-0000000064c0/%' $$),
  0::bigint, 'another coach removes none of them');
reset role;

-- ------------------------------------------------------------------------------------- the room
-- C now keeps b1 (8 MB), b2 (20 MB), b5 (7 MiB declared) and b6 (7 MiB).
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.space(), '42680064 of 629145600', 'the coach reads what their videos take, of 600 MiB');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064d0', 'aal2');
select is(pg_temp.space(), '5000000 of 629145600', 'another coach reads only their own');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal1');
select is(pg_temp.space(), 'refused 42501', 'not without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000064a1', 'aal2');
select is(pg_temp.space(), 'refused 42501', 'a client has no room for videos');
reset role;
select ok(not has_function_privilege('anon', 'public.practice_video_space()', 'execute'),
  'anon has no grant on practice_video_space');
-- Fill C's folder to 1 byte under the room (as Storage would, with files landing past RLS).
insert into storage.objects (bucket_id, name, metadata)
select 'practice-video', '00000000-0000-4000-8000-0000000064c0/' || gen_random_uuid() || '.mp4',
       jsonb_build_object('size', 31457280, 'mimetype', 'video/mp4')
  from generate_series(1, 18);
insert into storage.objects (bucket_id, name, metadata) values
  ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064bd.mp4',
   jsonb_build_object('size', 629145600 - 42680064 - 18 * 31457280 - 1, 'mimetype', 'video/mp4'));
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.space(), '629145599 of 629145600', 'one byte of room left');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064be.mp4',
                     '{"mimetype": "video/mp4", "contentLength": 2}'), 'refused 42501',
  'an upload that would go over the room is refused when it is checked');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064be.mp4',
                     '{"mimetype": "video/mp4", "contentLength": 1}'), 'ok', 'one that fits lands');
reset role;
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('practice-video', '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064bf.mp4',
                            '{"size": 1, "mimetype": "video/mp4"}') $$,
  '42501', 'no room for this video: remove one you no longer use',
  'a full folder takes nothing more, even past RLS (a signed upload landing)');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('practice-video', '00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064bf.mp4',
                           '{"size": 31457280, "mimetype": "video/mp4"}') $$,
  'another coach''s room is their own');
select pg_temp.as_('00000000-0000-4000-8000-0000000064c0', 'aal2');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'practice-video' and name like '%64bd.mp4' $$),
  1::bigint, 'removing a video…');
select is(pg_temp.up('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064bf.mp4',
                     '{"size": 7340032, "mimetype": "video/mp4"}'), 'ok', '…makes room again');
reset role;
select is((select count(*) from pg_trigger t where t.tgrelid = 'storage.objects'::regclass
            and t.tgname = 'practice_video_capped' and t.tgenabled = 'O'), 1::bigint,
  'the room is kept by a trigger, whoever writes');

-- ------------------------------------------------------------------------------------- the purge's list
update storage.objects set created_at = now() - interval '20 minutes' where bucket_id = 'practice-video';
insert into storage.objects (bucket_id, name, metadata) values
  ('practice-video', '00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064c1.mp4', '{"size": 10, "mimetype": "video/mp4"}');
select is((select count(*) from public.practice_video_files_orphaned(1000) o
            where o.path in ('00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b1.mp4',
                             '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b2.mp4',
                             '00000000-0000-4000-8000-0000000064d0/00000000-0000-4000-8000-0000000064b3.mp4')), 0::bigint,
  'the purge leaves every video a practice names');
select ok(exists (select 1 from public.practice_video_files_orphaned(1000) o
                   where o.path = '00000000-0000-4000-8000-0000000064c0/00000000-0000-4000-8000-0000000064b5.mp4'),
  'it lists a video no practice names, 15 minutes on');
select ok(not exists (select 1 from public.practice_video_files_orphaned(1000) o where o.path like '%64c1.mp4'),
  'not one that has just landed (its save may be on its way)');
delete from public.programme_items where practice_id = '00000000-0000-4000-8000-0000000064f2';
delete from public.practices where id = '00000000-0000-4000-8000-0000000064f2';
select ok(exists (select 1 from public.practice_video_files_orphaned(1000) o where o.path like '%64b2.mp4'),
  'a deleted practice''s video is listed');
delete from public.programme_items where practice_id = '00000000-0000-4000-8000-0000000064f3';
set local app.allow_coach_deletion = 'on'; -- the offboarding script's own switch
delete from auth.users where id = '00000000-0000-4000-8000-0000000064d0';
select ok(exists (select 1 from public.practice_video_files_orphaned(1000) o where o.path like '%64b3.mp4'),
  'so is every video of a coach account that went (its practices went with it)');
select is((select count(*) from public.practice_video_files_orphaned(2)), 2::bigint, 'in batches');
select ok(not has_function_privilege('authenticated', 'public.practice_video_files_orphaned(integer)', 'execute')
          and not has_function_privilege('anon', 'public.practice_video_files_orphaned(integer)', 'execute')
          and has_function_privilege('service_role', 'public.practice_video_files_orphaned(integer)', 'execute'),
  'only the server reads the purge''s list');

select * from finish();
rollback;
