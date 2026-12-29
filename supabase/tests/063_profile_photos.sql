-- Profile photos (DECISIONS 2026-12-29): the profile-photos bucket, its policies, the cap on a
-- folder, set_my_photo (a client, a new photo only while coaching is open, a fresh file), who reads
-- which photo (the person; a coach whose link they accepted, at AAL2, only the current photo; never
-- an invite's or a withdrawn invite's coach, nor after the link is deleted), the roster's path, the
-- purge's list, the account kept while a photo remains, and no photo copied into the
-- practice-audio, voice-notes or video-notes buckets. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(74);
set local storage.allow_delete_query = 'true';

-- Coach C coaches A and B (active) and P (paused); E's link with C ended a week ago; C invited I.
-- Coach D withdrew an invite to W, who has no other coach (D still sees W's profile, as the
-- profile's rule says).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000062c0', 'c@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062d0', 'd@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a1', 'a@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a2', 'b@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a3', 'e@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a4', 'w@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a5', 'i@photo.example.test'),
  ('00000000-0000-4000-8000-0000000062a6', 'p@photo.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000062c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000062d0', 'coach', 'Other'),
  ('00000000-0000-4000-8000-0000000062a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000062a2', 'client', 'Ben'),
  ('00000000-0000-4000-8000-0000000062a3', 'client', 'Eve'),
  ('00000000-0000-4000-8000-0000000062a4', 'client', 'Wil'),
  ('00000000-0000-4000-8000-0000000062a5', 'client', 'Ivy'),
  ('00000000-0000-4000-8000-0000000062a6', 'client', 'Pia');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062a1', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062a2', 'active', current_date - 30),
  ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062a6', 'paused', current_date - 30);
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062a3', 'ended', current_date - 60,
   current_date - 7, now() - interval '7 days');
insert into public.coach_clients (coach_id, client_id, status) values
  ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062a5', 'invited'),
  ('00000000-0000-4000-8000-0000000062d0', '00000000-0000-4000-8000-0000000062a4', 'withdrawn');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "anon"}', true), set_config('role', 'anon', true);
$$;
-- A photo's path: the person's folder (a1 … a5) and a fixed file uuid ending in `n`.
create function pg_temp.path(who text, n text) returns text language sql immutable as $$
  select '00000000-0000-4000-8000-0000000062' || who || '/00000000-0000-4000-8000-0000000062' || n || '.jpg'
$$;
grant execute on function pg_temp.path(text, text) to public;
-- Rows a statement reached, run as the current role.
create function pg_temp.n(stmt text) returns bigint language plpgsql as $$
declare k bigint;
begin
  execute stmt;
  get diagnostics k = row_count;
  return k;
end $$;
grant execute on function pg_temp.n(text) to public;
-- The photo files the current role can see, by their number.
create function pg_temp.photos() returns text language sql stable as $$
  select coalesce(string_agg(left(right(name, 6), 2), ' ' order by right(name, 6)), '')
    from storage.objects where bucket_id = 'profile-photos'
$$;
grant execute on function pg_temp.photos() to public;
-- set_my_photo as the current role: the photo it replaced (its number), none, or the refusal.
create function pg_temp.set_photo(p text) returns text language plpgsql as $$
declare got text;
begin
  got := public.set_my_photo(p);
  return coalesce(left(right(got, 6), 2), 'none');
exception when others then
  return 'refused ' || sqlstate;
end $$;
grant execute on function pg_temp.set_photo(text) to public;

-- ------------------------------------------------------------------------------------- shapes
select is(app.photo_owner(pg_temp.path('a1', '01')), '00000000-0000-4000-8000-0000000062a1'::uuid,
  'a photo belongs to the person whose folder it is in');
select is(app.photo_owner('00000000-0000-4000-8000-0000000062a1/me.jpg'), null::uuid, 'only names the app makes');
select is(app.photo_owner('00000000-0000-4000-8000-0000000062a1/00000000-0000-4000-8000-000000006201.png'), null::uuid,
  'and only JPEGs');
select is(app.photo_owner('00000000-0000-4000-8000-0000000062a1/x/00000000-0000-4000-8000-000000006201.jpg'), null::uuid,
  'never in a folder inside the folder');
select is((select row(public, file_size_limit, allowed_mime_types)::text from storage.buckets where id = 'profile-photos'),
  '(f,524288,{image/jpeg})', 'the bucket is private, 512 KiB a file, JPEG only');
select throws_ok($$ update public.profiles set avatar_path = pg_temp.path('a2', '01')
                    where id = '00000000-0000-4000-8000-0000000062a1' $$,
  '23514', null, 'a profile names a photo in its own folder only');
select throws_ok($$ update public.profiles set avatar_path = '00000000-0000-4000-8000-0000000062a1/me.jpg'
                    where id = '00000000-0000-4000-8000-0000000062a1' $$,
  '23514', null, 'and only a name the app makes');

-- ------------------------------------------------------------------------------------- uploads
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select throws_ok($$ update public.profiles set avatar_path = null where id = '00000000-0000-4000-8000-0000000062a1' $$,
  '42501', null, 'a client writes avatar_path only through set_my_photo');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('profile-photos', pg_temp.path('a1', '01'), '{"mimetype": "image/jpeg", "contentLength": 48000}') $$,
  'a client uploads a photo to their own folder');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a2', '02')) $$,
  '42501', null, 'not to anyone else''s');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('profile-photos', '00000000-0000-4000-8000-0000000062a1/00000000-0000-4000-8000-000000006203.png') $$,
  '42501', null, 'only as the app names it');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('profile-photos', pg_temp.path('a1', '03'), '{"size": 1000, "mimetype": "audio/mp4"}') $$,
  '42501', null, 'a copy of a voice note isn''t a photo');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('profile-photos', pg_temp.path('a1', '03'), '{"size": 524289, "mimetype": "image/jpeg"}') $$,
  '42501', null, 'nor anything over 512 KiB copied in');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('profile-photos', pg_temp.path('a1', '03'), '{"mimetype": "image/jpeg", "contentLength": 524289}') $$,
  '42501', null, 'nor an upload declaring more');
select is(pg_temp.n($$ update storage.objects set name = name where bucket_id = 'profile-photos' $$), 0::bigint,
  'nobody rewrites a photo, its owner included');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a1', '01'))
                    on conflict (bucket_id, name) where archived_at is null do update set metadata = '{}' $$,
  '42501', null, 'nor overwrites one by upsert');
select lives_ok($$ insert into storage.objects (bucket_id, name) values
                     ('profile-photos', pg_temp.path('a1', '02')), ('profile-photos', pg_temp.path('a1', '03')),
                     ('profile-photos', pg_temp.path('a1', '04')) $$,
  'four files in a folder at once');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a1', '05')) $$,
  '42501', null, 'but not a fifth');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos'
                       and name in (pg_temp.path('a1', '03'), pg_temp.path('a1', '04')) $$),
  2::bigint, 'a client removes files of their own');
reset role;
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a1', '05')),
                     ('profile-photos', pg_temp.path('a1', '06')), ('profile-photos', pg_temp.path('a1', '07')) $$,
  '42501', null, 'the cap holds however a file arrives (past the policies too)');
select pg_temp.as_('00000000-0000-4000-8000-0000000062c0', 'aal2');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a2', '08')) $$,
  '42501', null, 'the coach uploads no one''s photo');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
   values ('profile-photos', '00000000-0000-4000-8000-0000000062c0/00000000-0000-4000-8000-0000000062f9.jpg',
           '{"mimetype": "image/jpeg", "size": 40000}') $$,
  '42501', null, 'nor keeps a copy of a client''s photo in a folder of their own (a copy is an insert with its source''s metadata)');
select is(pg_temp.set_photo(null), 'refused 42501', 'set_my_photo is for clients only');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062e9', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name)
   values ('profile-photos', '00000000-0000-4000-8000-0000000062e9/00000000-0000-4000-8000-0000000062f8.jpg') $$,
  '42501', null, 'a token whose account is gone uploads nothing');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062a3', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a3', '32')) $$,
  '42501', null, 'nor does a client whose coaching has ended');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062a5', 'aal1');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a5', '52')) $$,
  'an invited client does (their coaching is open)');
reset role;
select pg_temp.as_anon();
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a2', '08')) $$,
  '42501', null, 'nor does anyone signed out');
reset role;

-- ------------------------------------------------------------------------------------- set_my_photo
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select is(pg_temp.set_photo(pg_temp.path('a2', '09')), 'refused 22023', 'set_my_photo: never a photo in another folder');
select is(pg_temp.set_photo(pg_temp.path('a1', '09')), 'refused 22023', 'nor one that hasn''t landed');
select is(pg_temp.set_photo('00000000-0000-4000-8000-0000000062a1/me.jpg'), 'refused 22023', 'nor a name the app doesn''t make');
select is(pg_temp.set_photo(pg_temp.path('a1', '01')), 'none', 'a photo of their own: nothing replaced');
select is((select avatar_path from public.profiles where id = '00000000-0000-4000-8000-0000000062a1'),
  pg_temp.path('a1', '01'), 'it is their current photo');
select is(pg_temp.set_photo(pg_temp.path('a1', '02')), '01', 'a new photo says which one it replaced');
select is(pg_temp.set_photo(null), '02', 'removing it says so too');
select is((select avatar_path from public.profiles where id = '00000000-0000-4000-8000-0000000062a1'),
  null, 'and their initial shows again');
select is(pg_temp.set_photo(pg_temp.path('a1', '01')), 'none', 'a photo can be put back');
reset role;
-- A file the purge may already have listed (no profile names it, over 10 minutes old) isn't taken
-- up: the purge takes such files at 15 minutes.
insert into storage.objects (bucket_id, name, created_at)
values ('profile-photos', pg_temp.path('a2', '22'), now() - interval '11 minutes');
select pg_temp.as_('00000000-0000-4000-8000-0000000062a2', 'aal1');
select is(pg_temp.set_photo(pg_temp.path('a2', '22')), 'refused 22023', 'nor a file over 10 minutes old');
reset role;
update storage.objects set created_at = now() - interval '11 minutes'
 where bucket_id = 'profile-photos' and name = pg_temp.path('a1', '01');
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select is(pg_temp.set_photo(pg_temp.path('a1', '01')), '01', 'but keeping the current photo, however old, is fine');
reset role;
delete from storage.objects where bucket_id = 'profile-photos' and name = pg_temp.path('a2', '22');
select pg_temp.as_('00000000-0000-4000-8000-0000000062a2', 'aal1');
select is(pg_temp.set_photo(pg_temp.path('a1', '02')), 'refused 22023', 'another client can''t take it as theirs');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062e9', 'aal1');
select is(pg_temp.set_photo(null), 'refused 42501', 'a token whose account is gone changes nothing');
reset role;
select pg_temp.as_anon();
select is(pg_temp.set_photo(null), 'refused 42501', 'anon can''t call it');
reset role;

-- ------------------------------------------------------------------------------------- reads
-- A: current 01, an old 02 not yet removed. E (ended), I (invited), P (paused) and W (withdrawn by
-- D) have photos; B has none.
insert into storage.objects (bucket_id, name) values
  ('profile-photos', pg_temp.path('a3', '31')),
  ('profile-photos', pg_temp.path('a4', '41')),
  ('profile-photos', pg_temp.path('a5', '51')),
  ('profile-photos', pg_temp.path('a6', '61'));
update public.profiles set avatar_path = pg_temp.path(right(id::text, 2), right(id::text, 1) || '1')
 where id in ('00000000-0000-4000-8000-0000000062a3', '00000000-0000-4000-8000-0000000062a4',
              '00000000-0000-4000-8000-0000000062a5', '00000000-0000-4000-8000-0000000062a6');
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select is(pg_temp.photos(), '01 02', 'a client reads their own files');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062a2', 'aal2');
select is(pg_temp.photos(), '', 'another client reads none, at AAL2 too');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062c0', 'aal2');
select is(pg_temp.photos(), '01 31 61',
  'the coach reads the current photo of each person whose link they accepted: active, ended, paused (never an old file)');
select is((select string_agg(coalesce(left(right(avatar_path, 6), 2), '-'), ' ' order by full_name)
             from public.coach_client_summary where coach_id = '00000000-0000-4000-8000-0000000062c0'),
  '01 - 31 - 61', 'the roster names those photos (none for Ben, nor for Ivy, who hasn''t accepted the invite)');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062c0', 'aal1');
select is(pg_temp.photos(), '', 'not without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062d0', 'aal2');
select is(pg_temp.photos(), '', 'a withdrawn invite''s coach reads no photo');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000062a4'), 1::bigint,
  'control: though they still see that person''s profile');
select is((select avatar_path from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000062a4'),
  null, 'and the roster names no photo for them');
-- Anyone can invite an email address: an invite alone shows nothing of the person's photo.
select is(public.invite_client('e@photo.example.test', 'Eve', 'en', 'Europe/London') ->> 'result', 'invited',
  'D invites E (an ended client of C)');
select is(pg_temp.photos(), '', 'a coach the person never accepted reads no photo of theirs');
reset role;
select pg_temp.as_anon();
select is(pg_temp.photos(), '', 'anon reads none');
reset role;
delete from public.coach_clients
 where coach_id = '00000000-0000-4000-8000-0000000062c0' and client_id = '00000000-0000-4000-8000-0000000062a3';
select pg_temp.as_('00000000-0000-4000-8000-0000000062c0', 'aal2');
select is(pg_temp.photos(), '01 61', 'once a link is deleted, its coach reads that person''s photo no more');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos' $$), 0::bigint,
  'the coach removes no photo');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000062a2', 'aal1');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos' $$), 0::bigint,
  'nor does another client');
reset role;
-- W's coaching is not open (a withdrawn invite only): no new photo, but clearing one is fine.
insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a4', '42'));
select pg_temp.as_('00000000-0000-4000-8000-0000000062a4', 'aal1');
select is(pg_temp.set_photo(pg_temp.path('a4', '42')), 'refused 42501', 'no new photo once coaching isn''t open');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos' and name = pg_temp.path('a4', '41') $$),
  1::bigint, 'the file that is their photo can be removed directly');
select is((select avatar_path from public.profiles where id = '00000000-0000-4000-8000-0000000062a4'), null,
  'and then it is their photo no more (no path to a file that''s gone)');
select is(pg_temp.set_photo(null), 'none', 'clearing is always allowed');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos' $$), 1::bigint,
  'and any other file of theirs goes');
reset role;
select throws_ok($$ update storage.objects set version = gen_random_uuid()::text
                    where bucket_id = 'profile-photos' and name = pg_temp.path('a1', '01') $$,
  '42501', null, 'nobody rewrites a photo, Storage''s own superuser included (a signed upsert URL)');

-- ------------------------------------------------------------------------------------- lifecycle
update storage.objects set created_at = now() - interval '16 minutes'
 where bucket_id = 'profile-photos' and name in (pg_temp.path('a1', '01'), pg_temp.path('a1', '02'));
insert into storage.objects (bucket_id, name) values ('profile-photos', pg_temp.path('a2', '21'));
select is((select string_agg(left(right(o.path, 6), 2), ' ') from public.note_files_orphaned() o
            where o.bucket = 'profile-photos'),
  '02', 'the purge lists a photo no profile names once it is 15 minutes old (not a current one, nor a fresh one)');
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select is((public.export_my_data() -> 'profile' ->> 'avatar_path'), pg_temp.path('a1', '01'),
  'Download my data names the photo (the app adds its file)');
reset role;
select throws_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000062a1' $$, '42501', null,
  'an account stays while a photo of theirs remains');
-- As delete-account does: the client's own session removes every file, the current photo included.
select pg_temp.as_('00000000-0000-4000-8000-0000000062a1', 'aal1');
select is(pg_temp.n($$ delete from storage.objects where bucket_id = 'profile-photos'
                       and name like '00000000-0000-4000-8000-0000000062a1/%' $$),
  2::bigint, 'the client removes all their photo files, the current one included');
reset role;
select is((select avatar_path from public.profiles where id = '00000000-0000-4000-8000-0000000062a1'), null,
  'and their profile names no photo');
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000062a1' $$,
  'and the account goes once its files have');

-- ------------------------------------------------------------------------------------- copies
select pg_temp.as_('00000000-0000-4000-8000-0000000062c0', 'aal2');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000062c0/00000000-0000-4000-8000-0000000062f3.mp3',
                            '{"size": 52428801, "mimetype": "audio/mpeg"}') $$,
  '42501', null, 'nor is anything over 50 MiB copied in as one');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('practice-audio', '00000000-0000-4000-8000-0000000062c0/00000000-0000-4000-8000-0000000062f1.mp3',
                            '{"size": 40000, "mimetype": "image/jpeg"}') $$,
  '42501', null, 'a client''s photo can''t be copied in as a practice recording');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('practice-audio', '00000000-0000-4000-8000-0000000062c0/00000000-0000-4000-8000-0000000062f2.mp3',
                           '{"mimetype": "audio/mpeg", "contentLength": 4000000}') $$,
  'a recording still uploads');
reset role;
-- A photo can't become a voice or video note either: B may send both, and the rows wait for files.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000062a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000062a2', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000062a2', 'video_notes', true, '2026-12');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000062a2', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b1.m4a',
   10, 'audio/mp4', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000062a2', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b2.mp4',
   10, 'video/mp4', gen_random_uuid());
select pg_temp.as_('00000000-0000-4000-8000-0000000062a2', 'aal1');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('voice-notes', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b1.m4a',
                            '{"size": 40000, "mimetype": "image/jpeg"}') $$,
  '42501', null, 'a photo isn''t copied in as a voice note');
select throws_ok($$ insert into storage.objects (bucket_id, name, metadata)
                    values ('video-notes', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b2.mp4',
                            '{"size": 40000, "mimetype": "image/jpeg"}') $$,
  '42501', null, 'nor as a video note');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('voice-notes', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b1.m4a',
                           '{"size": 40000, "mimetype": "audio/mp4"}') $$,
  'control: the voice note''s own file lands');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata)
                   values ('video-notes', '00000000-0000-4000-8000-0000000062a2/00000000-0000-4000-8000-0000000062b2.mp4',
                           '{"size": 40000, "mimetype": "video/mp4"}') $$,
  'control: and the video note''s');
reset role;

select * from finish();
rollback;
