-- Practice demo videos (the coach's request, 2026-12-29; DECISIONS 2026-12-29 "Practice demo
-- videos"): each practice in the coach's library may carry a short video showing how it is done,
-- which a client watches from the practice's sheet.
--
--   file      the private practice-video bucket, {coach id}/{uuid}.mp4: an H.264 + AAC MP4 the
--             coach's browser makes from the clip they choose (at most 720 px on the short side,
--             about 1 Mbps, so a minute is about 8 MB), at most 30 MiB and 3 minutes
--   practice  practices.video_path names it, written through the practice's own save as
--             audio_path is (the column's check keeps it in the coach's own folder); a file is
--             one practice's at most, and a practice names a new one only if it landed in the last
--             10 minutes (the purge takes an unnamed file at 15, so an older one may be going)
--   who adds  the coach at AAL2, in their own folder; reads and removes their own; nobody
--             rewrites one (a new video is a new file)
--   client    reads no file directly: practice-audio-url asks practice_video_to_play, with the
--             client's own JWT, for the file of a practice they may read, and signs it for at most
--             600 s, as for a recording. The app downloads it once and keeps it on the device.
--   room      at most 500 MiB of video in a coach's folder, and no new video or recording once
--             every bucket together would pass 850 MiB, whoever writes it (a signed upload lands
--             past RLS, never past a trigger): the Free plan has 1 GB of storage across all buckets
--             and restricts the project past it; practice_video_space says how much of each is used
--             (every bucket's figure in whole MiB). Clients' own files (voice and video notes,
--             photos) are never refused by it: each is small and capped per client, and a client
--             must never be turned away by the coach's use of the room
--   cleanup   the app removes the file a save replaced or a deleted practice named; the hourly
--             purge removes any file no practice names once it is 15 minutes old
--             (public.practice_video_files_orphaned), so a deleted practice, or a coach account
--             offboarded (its practices go with it), takes its videos with it within the hour
--
-- A practice is the coach's content, not a client's data: nothing here is health data, and the
-- practices' RLS decides who reads the column, as for the rest of the row.

alter table public.practices
  add column video_path text check (
    video_path is null
    or (video_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
        and split_part(video_path, '/', 1) = coach_id::text)),
  -- A supplement is taken, not demonstrated.
  add constraint practices_supplement_video check (type <> 'supplement' or video_path is null);
-- One practice per file: removing a practice's video never takes another practice's.
create unique index practices_video_path on public.practices (video_path) where video_path is not null;
comment on column public.practices.video_path is
  'A demo video in the practice-video bucket, in the coach''s own folder; null for none.';

grant insert (video_path), update (video_path) on public.practices to authenticated;

-- ---------------------------------------------------------------------------------------------
-- practice-video: MP4 only (H.264 and AAC play in every browser the app supports, older iPhones
-- included), 30 MiB a file. Private.
-- ---------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('practice-video', 'practice-video', false, 31457280, array['video/mp4']);

-- The coach's room for demo videos, in bytes.
create function app.practice_video_cap() returns bigint
language sql immutable
set search_path = ''
as $$ select 524288000::bigint $$;
comment on function app.practice_video_cap() is 'The most demo video a coach may keep: 500 MiB.';
revoke all on function app.practice_video_cap() from public, anon;
grant execute on function app.practice_video_cap() to authenticated, service_role;

-- The most every bucket together may hold before a new demo video or recording is refused: 850 MiB
-- of the Free plan's 1 GB (past which Supabase restricts the project), leaving the rest for clients'
-- voice and video notes and photos, which this never refuses (each is small and capped per client:
-- at most 2 or 3 MiB a note, ten notes in 30 days, one photo).
create function app.storage_cap() returns bigint
language sql immutable
set search_path = ''
as $$ select 891289600::bigint $$;
comment on function app.storage_cap() is 'The most all buckets may hold before a new demo video or recording is refused: 850 MiB.';
revoke all on function app.storage_cap() from public, anon;
grant execute on function app.storage_cap() to authenticated, service_role;

-- A file's size as Storage records it (metadata.size once it has landed; contentLength, the declared
-- length, while an upload is being checked); 0 when neither is a number.
create function app.object_bytes(metadata jsonb) returns bigint
language sql immutable
set search_path = ''
as $$
  select greatest(
    coalesce(case when metadata ->> 'size' ~ '^[0-9]{1,18}$' then (metadata ->> 'size')::bigint end, 0),
    coalesce(case when metadata ->> 'contentLength' ~ '^[0-9]{1,18}$' then (metadata ->> 'contentLength')::bigint end, 0))
$$;
comment on function app.object_bytes(jsonb) is 'A storage object''s size from its metadata (size, else declared length); 0 if unknown.';
revoke all on function app.object_bytes(jsonb) from public, anon;
grant execute on function app.object_bytes(jsonb) to authenticated, service_role;

-- A coach writes only in their own folder, only MP4 under the app's own names. The Storage API's
-- copy runs only this insert policy, not the bucket's size and type limits, and it can give the copy
-- any content type it is asked for (checked through the real API, DECISIONS 2026-12-29), so the type
-- here is only a label: what keeps a client's photo or voice note out is the folder, as only the
-- coach reads their own files, and a copy is made only from a file the caller may read. The size is
-- checked too (a copy carries its source's; an upload its declared length).
create policy practice_video_objects_insert_coach on storage.objects for insert to authenticated
  with check (bucket_id = 'practice-video' and (select app.is_coach())
              and (storage.foldername(objects.name))[1] = (select auth.uid())::text
              and objects.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
              and coalesce(objects.metadata ->> 'mimetype', 'video/mp4') ~ '^video/mp4(;|$)'
              and app.object_bytes(objects.metadata) <= 31457280);
create policy practice_video_objects_select_coach on storage.objects for select to authenticated
  using (bucket_id = 'practice-video' and (select app.is_coach())
         and (storage.foldername(objects.name))[1] = (select auth.uid())::text);
create policy practice_video_objects_delete_coach on storage.objects for delete to authenticated
  using (bucket_id = 'practice-video' and (select app.is_coach())
         and (storage.foldername(objects.name))[1] = (select auth.uid())::text);

-- At most 500 MiB in a folder, and 850 MiB across every bucket, however a video arrives (an upload,
-- a copy, a signed upload URL that lands later past RLS). Videos and recordings (up to 30 and 50 MiB,
-- the coach's own large files) are counted one at a time, under one advisory lock, so two uploads
-- can't both take the last of the room (practice_audio_capped, below, takes the same lock). Clients'
-- files aren't held by it and are never refused by it: a note is at most 2 or 3 MiB and ten in 30
-- days, a photo one per client, so together they stay inside the 150 MiB left of the 1 GB. A file
-- of unknown size counts as its declared length, or 0: the bucket's own limit still holds it to
-- 30 MiB. A file already there under the same name isn't counted twice: the upload then fails on
-- Storage's own unique name (23505, "already exists"), which the app reads as a retry that landed.
--
-- Only an insert is counted: nobody rewrites a video (note_files_never_rewritten refuses every update
-- in this bucket), so a file's size never grows after it landed. An unfinished resumable (TUS) or
-- multipart upload holds no row until it completes, so it counts only once it lands, when it is
-- checked like any other; the app sends one request per file and never starts one.
create function app.practice_video_capped() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  folder text := pg_catalog.split_part(new.name, '/', 1);
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice-video', 0));
  if coalesce((select sum(app.object_bytes(o.metadata)) from storage.objects o
                where o.bucket_id = 'practice-video' and pg_catalog.split_part(o.name, '/', 1) = folder
                  and o.id is distinct from new.id and o.name is distinct from new.name), 0)
     + app.object_bytes(new.metadata) > app.practice_video_cap() then
    raise exception 'no room for this video: remove one you no longer use' using errcode = '42501';
  end if;
  if coalesce((select sum(app.object_bytes(o.metadata)) from storage.objects o
                where o.id is distinct from new.id
                  and not (o.bucket_id = 'practice-video' and o.name = new.name)), 0)
     + app.object_bytes(new.metadata) > app.storage_cap() then
    raise exception 'the app''s storage is nearly full: remove a video you no longer use' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app.practice_video_capped() from public, anon, authenticated;
create trigger practice_video_capped before insert on storage.objects
  for each row when (new.bucket_id = 'practice-video')
  execute function app.practice_video_capped();

-- A coach's recordings (up to 50 MiB each, with no total of their own) count against the same
-- 850 MiB across every bucket, under the same lock as videos, so neither can take the project past
-- the Free plan's 1 GB. A file already there under the same name isn't counted twice (the upload
-- then fails on Storage's unique name, as for videos). Only an insert: no recording is rewritten.
create function app.practice_audio_capped() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('practice-video', 0));
  if coalesce((select sum(app.object_bytes(o.metadata)) from storage.objects o
                where o.id is distinct from new.id
                  and not (o.bucket_id = 'practice-audio' and o.name = new.name)), 0)
     + app.object_bytes(new.metadata) > app.storage_cap() then
    raise exception 'the app''s storage is nearly full: remove a recording or video you no longer use'
      using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app.practice_audio_capped() from public, anon, authenticated;
create trigger practice_audio_capped before insert on storage.objects
  for each row when (new.bucket_id = 'practice-audio')
  execute function app.practice_audio_capped();

-- Nobody rewrites a demo video either (a signed upload URL made with upsert would let its holder
-- write the same file again for two hours, as Storage's own superuser, after clients kept a copy).
drop trigger note_files_never_rewritten on storage.objects;
create trigger note_files_never_rewritten before update on storage.objects
  for each row when (old.bucket_id in ('voice-notes', 'video-notes', 'practice-audio', 'profile-photos', 'practice-video')
                     or new.bucket_id in ('voice-notes', 'video-notes', 'practice-audio', 'profile-photos', 'practice-video'))
  execute function app.note_files_never_rewritten();

-- A practice names a new video only once its file is in the practice's own folder and landed in the
-- last 10 minutes: the purge removes a file no practice names once it is 15 minutes old, so naming
-- an older one could race its removal and leave the practice naming nothing. Keeping the name it has
-- is always allowed, and so is none. As set_my_photo for a profile photo. (Practice recordings have
-- no purge, so their path needs no such check.)
create function app.practices_video_arrived() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- A name of the wrong shape, or in another folder, is left to the column's check (23514).
  if new.video_path is not null
     and (tg_op = 'INSERT' or new.video_path is distinct from old.video_path)
     and new.video_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$'
     and pg_catalog.split_part(new.video_path, '/', 1) = new.coach_id::text
     and not exists (select 1 from storage.objects o
                      where o.bucket_id = 'practice-video' and o.name = new.video_path
                        and o.created_at > now() - interval '10 minutes') then
    raise exception 'that video hasn''t arrived, or waited too long: add it again' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function app.practices_video_arrived() from public, anon, authenticated;
create trigger practices_video_arrived before insert or update of video_path on public.practices
  for each row execute function app.practices_video_arrived();

-- ---------------------------------------------------------------------------------------------
-- The file a practice's demo video is in, for a caller who may read the practice (its coach at
-- AAL2; a client with it in a programme they may read: app.client_practices, the practices
-- policy's own set); null while there is none, or its upload hasn't landed. Anyone else, and a
-- practice that doesn't exist, get the same refusal. As practice_audio_to_play.
-- ---------------------------------------------------------------------------------------------
create function public.practice_video_to_play(practice uuid) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  path text;
begin
  select p.video_path into path from public.practices p
   where p.id = practice
     and ((p.coach_id = (select auth.uid()) and app.is_coach()) or p.id in (select app.client_practices()));
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if path is null
     or not exists (select 1 from storage.objects o where o.bucket_id = 'practice-video' and o.name = path) then
    return null;
  end if;
  return path;
end
$$;
comment on function public.practice_video_to_play(uuid) is
  'rpc: the storage path of a practice''s demo video, for a caller who may read the practice (null if none); practice-audio-url signs it';
revoke all on function public.practice_video_to_play(uuid) from public, anon;
grant execute on function public.practice_video_to_play(uuid) to authenticated;

-- How much of the calling coach's room for demo videos is used, and the room (the editor and the
-- usage panel show "x MB of 500 MB"); and how much every bucket together holds, against the 850 MiB
-- past which no new video or recording is taken (the usage panel shows it). Bytes only: no file is
-- named, and every bucket's figure is rounded up to whole MiB (app.whole_mib, as usage_summary), so a
-- coach never sees another coach's client's single upload to the byte.
create function public.practice_video_space(out used_bytes bigint, out cap_bytes bigint,
                                            out all_used_bytes bigint, out all_cap_bytes bigint)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app.is_coach() then
    raise exception 'only a coach has room for videos' using errcode = '42501';
  end if;
  select coalesce(sum(app.object_bytes(o.metadata)) filter (
                    where o.bucket_id = 'practice-video'
                      and pg_catalog.split_part(o.name, '/', 1) = (select auth.uid())::text), 0)::bigint,
         app.practice_video_cap(),
         app.whole_mib(coalesce(sum(app.object_bytes(o.metadata)), 0)::bigint),
         app.whole_mib(app.storage_cap())
    into used_bytes, cap_bytes, all_used_bytes, all_cap_bytes
    from storage.objects o;
end
$$;
comment on function public.practice_video_space() is
  'rpc: the calling coach (AAL2): bytes of demo video in their folder and the most they may keep; bytes in every bucket (whole MiB, rounded up) and the most before no new video or recording is taken';
revoke all on function public.practice_video_space() from public, anon;
grant execute on function public.practice_video_space() to authenticated;

-- Demo videos no practice names, 15 minutes after they landed: one a save replaced or a deleted
-- practice named whose file the app didn't manage to remove, an upload whose save never came, and
-- every video of a coach account offboarded (its practices go with it). purge-voice-notes removes
-- them each hour.
create function public.practice_video_files_orphaned(max_rows integer default 200)
returns table (path text)
language sql stable
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'practice-video'
     and o.created_at < now() - interval '15 minutes'
     and not exists (select 1 from public.practices p where p.video_path = o.name)
   order by o.created_at, o.name
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.practice_video_files_orphaned(integer) is
  'Demo videos no practice names, 15 minutes after they landed (purge-voice-notes removes them).';
revoke all on function public.practice_video_files_orphaned(integer) from public, anon, authenticated;
grant execute on function public.practice_video_files_orphaned(integer) to service_role;
