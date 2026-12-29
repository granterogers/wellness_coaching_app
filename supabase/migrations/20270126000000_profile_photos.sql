-- Profile photos (the coach's request, 2026-12-29; DECISIONS 2026-12-29 "Profile photos"): a client
-- may add a photo of themselves in Me; with none, the app shows their initial.
--
--   file      the private profile-photos bucket, {user id}/{uuid}.jpg: a 512 × 512 JPEG the app makes
--             on the device (centred square, no EXIF, so no location), at most 512 KiB
--   current   profiles.avatar_path (the column the schema kept for it), written only by
--             set_my_photo, which checks the file is in the caller's own folder and has landed
--   who adds  a client while their coaching is open (app.i_am_linked); anyone may clear theirs
--   who sees  the person themselves (their own folder), and a coach at AAL2 who has had the person
--             accept: an active, paused or ended link (never an invite, which the person hasn't
--             accepted, nor a withdrawn one, and nothing once the link is deleted), and only the
--             current photo. Not health data: consent doesn't hide it. The app reads files with
--             the reader's own session (Storage's authenticated download) and makes no link to
--             one; Storage would still sign a link for anyone who may read the file, as for every
--             bucket (the reader's own choice, like saving the picture).
--   nobody    rewrites a file: a new photo is a new file
--   cleanup   the app removes the photo it replaced; the hourly purge removes any file no profile
--             names once it is 15 minutes old (public.note_files_orphaned); delete-account and the
--             retention job empty the person's folder before the account goes
--
-- The app's file is a JPEG of about 30–80 KB, so a folder never needs more than the current photo
-- and the one replacing it; at most four files are kept in a folder at once (a cleanup that failed
-- leaves room), whoever writes them, so a client can't fill the project's storage.

-- ---------------------------------------------------------------------------------------------
-- The file's owner, by its name: {uuid}/{uuid}.jpg and nothing else; null for any other name.
-- ---------------------------------------------------------------------------------------------
create function app.photo_owner(object_name text) returns uuid
language sql immutable
set search_path = ''
as $$
  select case when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
              then left(object_name, 36)::uuid end
$$;
comment on function app.photo_owner(text) is
  'The person whose profile photo this is, by its name ({uuid}/{uuid}.jpg); null for any other name.';
revoke all on function app.photo_owner(text) from public;
grant execute on function app.photo_owner(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- profiles.avatar_path: now only ever one of the app's photo names, in the person's own folder,
-- and written only through set_my_photo (no app ever wrote it, so nothing is lost by the reset).
-- ---------------------------------------------------------------------------------------------
-- (It references id as well as avatar_path, so Postgres named it profiles_check.)
alter table public.profiles drop constraint profiles_check;
update public.profiles set avatar_path = null
 where avatar_path is not null and app.photo_owner(avatar_path) is distinct from id;
alter table public.profiles add constraint profiles_avatar_path_check
  check (avatar_path is null or app.photo_owner(avatar_path) is not distinct from id);
revoke update (avatar_path) on public.profiles from authenticated;
-- Each file is one person's current photo at most; the coach's storage policy looks it up by name.
create unique index profiles_avatar_path on public.profiles (avatar_path) where avatar_path is not null;
comment on column public.profiles.avatar_path is
  'The person''s current photo in the profile-photos bucket ({id}/{uuid}.jpg); null for their initial. Set by set_my_photo.';

-- ---------------------------------------------------------------------------------------------
-- The bucket and its policies.
-- ---------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 524288, array['image/jpeg']);

-- A coach at AAL2 whose link the person accepted (active, paused or ended) reads their current
-- photo, and no other file of theirs. Not an invite: anyone can invite an email address, so an
-- invite alone shows nothing of the person (their name and status only, as the profile's rule says).
create function app.coach_sees_photo(object_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p
                  where p.avatar_path = object_name
                    and app.coach_link_status(p.id) in ('active', 'paused', 'ended'))
$$;
comment on function app.coach_sees_photo(text) is
  'rpc: policy helper (the calling coach, at AAL2, has a link this person accepted, and this is their current photo)';
revoke all on function app.coach_sees_photo(text) from public;
grant execute on function app.coach_sees_photo(text) to authenticated;

-- Only a client whose coaching is open adds a photo (so a coach, who may read clients' photos,
-- keeps no copy of one in a folder of their own, and a token whose account is gone adds nothing).
-- The Storage API's copy runs only the insert policy, not the bucket's size and type limits, so the
-- policy checks the metadata too (as voice notes do): a copy's is its source's, an upload's its
-- type and declared length.
create policy profile_photos_objects_insert_self on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and app.photo_owner(objects.name) = (select auth.uid())
              and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'client')
              and (select app.i_am_linked())
              and coalesce(case when objects.metadata ->> 'size' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'size')::bigint end, 0) <= 524288
              and coalesce(objects.metadata ->> 'mimetype', 'image/jpeg') ~ '^image/jpeg(;|$)'
              and coalesce(case when objects.metadata ->> 'contentLength' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'contentLength')::bigint end, 0) <= 524288);
create policy profile_photos_objects_select_self on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos' and app.photo_owner(name) = (select auth.uid()));
create policy profile_photos_objects_select_coach on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos' and (select app.is_coach()) and app.coach_sees_photo(name));
-- The person removes any file of their own, the current photo included (delete-account removes
-- them with the caller's own session before the account goes). A photo whose file goes stops being
-- their photo (profile_photos_forgotten, below), so avatar_path never names a file that's gone.
create policy profile_photos_objects_delete_self on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and app.photo_owner(name) = (select auth.uid()));

-- However a photo's file goes (the person, delete-account, retention, the purge, the dashboard),
-- the profile that named it names none: their initial shows.
create function app.profile_photos_forgotten() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.profiles set avatar_path = null where avatar_path = old.name;
  return null;
end
$$;
revoke all on function app.profile_photos_forgotten() from public, anon, authenticated;
create trigger profile_photos_forgotten after delete on storage.objects
  for each row when (old.bucket_id = 'profile-photos') execute function app.profile_photos_forgotten();

-- At most four files in a folder at once, however they arrive: a signed upload URL is checked
-- against the insert policy when it is made, and its upload lands later past RLS, but never past a
-- trigger. Folders are counted one at a time (an advisory lock), so two uploads can't both take
-- the last place.
create function app.profile_photos_capped() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  folder text := pg_catalog.split_part(new.name, '/', 1);
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('profile-photos:' || folder, 0));
  if (select count(*) from storage.objects o
       where o.bucket_id = 'profile-photos' and pg_catalog.split_part(o.name, '/', 1) = folder) >= 4 then
    raise exception 'too many photo files: try again in a little while' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app.profile_photos_capped() from public, anon, authenticated;
create trigger profile_photos_capped before insert on storage.objects
  for each row when (new.bucket_id = 'profile-photos')
  execute function app.profile_photos_capped();

-- Nobody rewrites a photo either (a signed upload URL made with upsert would let its holder write
-- the same file again for two hours, as Storage's own superuser).
drop trigger note_files_never_rewritten on storage.objects;
create trigger note_files_never_rewritten before update on storage.objects
  for each row when (old.bucket_id in ('voice-notes', 'video-notes', 'practice-audio', 'profile-photos')
                     or new.bucket_id in ('voice-notes', 'video-notes', 'practice-audio', 'profile-photos'))
  execute function app.note_files_never_rewritten();

-- A coach may now read files a client owns (their photo): a recording is audio, so a copy of
-- anything else into practice-audio is refused, as for voice notes (the copy carries its source's
-- metadata).
alter policy practice_audio_objects_insert_coach on storage.objects
  with check (bucket_id = 'practice-audio' and (select app.is_coach())
              and (storage.foldername(objects.name))[1] = (select auth.uid())::text
              and objects.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a)$'
              and coalesce(objects.metadata ->> 'mimetype', 'audio/mpeg') ~ '^audio/(mpeg|mp4|x-m4a)(;|$)'
              and coalesce(case when objects.metadata ->> 'size' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'size')::bigint end, 0) <= 52428800);

-- ---------------------------------------------------------------------------------------------
-- set_my_photo: the caller's current photo, or null for none. Only a client sets one, and a new
-- photo only while their coaching is open (clearing it is always allowed). The file must be in
-- their own folder and have landed in the last 10 minutes: the purge takes a file no profile names
-- once it is 15 minutes old, so an older one could be on its way out (keeping the current photo is
-- always allowed). Returns the photo it replaced (the app removes that file; the purge removes it
-- otherwise), or null.
-- ---------------------------------------------------------------------------------------------
create function public.set_my_photo(path text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  before text;
begin
  select p.avatar_path into before from public.profiles p where p.id = me and p.role = 'client' for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if path is not null and path is distinct from before and not app.i_am_linked() then
    raise exception 'coaching with you isn''t open' using errcode = '42501';
  end if;
  if path is not null and path is distinct from before
     and (app.photo_owner(path) is distinct from me
          or not exists (select 1 from storage.objects o
                          where o.bucket_id = 'profile-photos' and o.name = path
                            and o.created_at > now() - interval '10 minutes')) then
    raise exception 'that photo isn''t in your folder, or hasn''t arrived' using errcode = '22023';
  end if;
  update public.profiles set avatar_path = path where id = me;
  return before;
end
$$;
comment on function public.set_my_photo(text) is
  'rpc: sets (or, with null, clears) the caller''s own profile photo, a file already in their folder; returns the one it replaced';
revoke all on function public.set_my_photo(text) from public, anon;
grant execute on function public.set_my_photo(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- An account goes only after its files in every bucket that holds a person's own: voice notes,
-- video notes and the profile photo (delete-account and retention remove them first).
-- ---------------------------------------------------------------------------------------------
create or replace function app.profiles_keep_files() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from storage.objects o
              where o.bucket_id in ('voice-notes', 'video-notes', 'profile-photos')
                and o.name like old.id::text || '/%') then
    raise exception 'remove this person''s voice-note, video-note and photo files (Storage API) before the account'
      using errcode = '42501';
  end if;
  return old;
end
$$;

create or replace function app.retention_delete(target uuid, at_time timestamptz) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from auth.users u where u.id = target for update;
  if not found then
    return false;
  end if;
  perform 1 from public.profiles p where p.id = target for update;
  if not app.retention_may_delete(target, at_time) then
    return false;
  end if;
  if exists (select 1 from storage.objects o
              where o.bucket_id in ('voice-notes', 'video-notes', 'profile-photos')
                and o.name like target::text || '/%') then
    return false;
  end if;
  delete from auth.users u where u.id = target;
  return true;
end
$$;

-- Files nothing names, 15 minutes after they landed: note files no row of their kind names (as
-- before), and photos no profile names (one replaced or removed whose file the app didn't manage
-- to remove, or an upload whose set_my_photo never came).
create or replace function public.note_files_orphaned(max_rows integer default 200)
returns table (bucket text, path text)
language sql stable
set search_path = ''
as $$
  select f.bucket, f.path from (
    select o.bucket_id as bucket, o.name as path, o.created_at
      from storage.objects o
     where o.bucket_id in ('voice-notes', 'video-notes')
       and o.created_at < now() - interval '15 minutes'
       and not exists (select 1 from public.voice_notes v
                        where v.storage_path = o.name and app.note_bucket(v.mime_type) = o.bucket_id)
    union all
    select o.bucket_id, o.name, o.created_at
      from storage.objects o
     where o.bucket_id = 'profile-photos'
       and o.created_at < now() - interval '15 minutes'
       and not exists (select 1 from public.profiles p where p.avatar_path = o.name)) f
   order by f.created_at, f.path
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.note_files_orphaned(integer) is
  'Note files no row of their kind names, and profile photos no profile names, 15 minutes after they landed (purge-voice-notes removes them).';

-- ---------------------------------------------------------------------------------------------
-- The roster and the client's page show the photo: the view gains the path (never for a
-- invite, which the person hasn't accepted, as coach_sees_photo). Unchanged otherwise.
-- ---------------------------------------------------------------------------------------------
create or replace view public.coach_client_summary with (security_invoker = true) as
select cc.coach_id,
       cc.client_id,
       p.full_name,
       p.locale,
       p.timezone,
       cc.status,
       cc.invited_at,
       cc.started_on,
       cc.ended_at,
       t.today,
       prog.id as programme_id,
       prog.title as programme_title,
       prog.starts_on as programme_starts_on,
       prog.ends_on as programme_ends_on,
       coalesce(hc.granted, false) as health_consent,
       app.coach_reads_health(cc.client_id) as sees_logs,
       act.last_active_at,
       coalesce(d.days, '[]'::jsonb) as days,
       coalesce((select count(*)::int from public.voice_notes v
                  where w.sees and v.client_id = cc.client_id and v.heard_by_coach_at is null), 0) as unheard_voice_notes,
       case when (select app.is_coach())
            then coalesce(scr.based_on_id is not null and scr.id > coalesce(hr.seen_screening_id, 0), false)
       end as health_updated,
       cc.member_since,
       case when cc.status in ('active', 'paused', 'ended') then p.avatar_path end as avatar_path
  from public.coach_clients cc
  join public.profiles p on p.id = cc.client_id
  cross join lateral (select (now() at time zone p.timezone)::date as today) t
  cross join lateral (select ((t.today - 28)::timestamp at time zone p.timezone) as since,
                             app.sees_logs(cc.client_id) as sees) w
  left join lateral (
    select pr.id, pr.title, pr.starts_on, pr.ends_on
      from public.programmes pr
     where pr.client_id = cc.client_id and pr.coach_id = cc.coach_id and pr.status = 'active'
     order by pr.starts_on desc, pr.id
     limit 1) prog on true
  left join public.current_consents hc on hc.user_id = cc.client_id and hc.kind = 'health_data'
  left join public.current_screenings scr on scr.client_id = cc.client_id
  left join public.coach_health_reviews hr on hr.coach_id = cc.coach_id and hr.client_id = cc.client_id
  left join lateral (
    select greatest(
             (select max(c.completed_at) from public.completions c
               where c.client_id = cc.client_id and c.completed_at >= w.since
                 and not app.is_supplement_item(c.programme_item_id)),
             (select max(f.created_at) from public.feedback f
               where f.client_id = cc.client_id and f.created_at >= w.since),
             (select max(v.created_at) from public.voice_notes v
               where v.client_id = cc.client_id and v.created_at >= w.since),
             (select max(r.created_at) from public.rest_days r
               where r.client_id = cc.client_id and r.created_at >= w.since),
             (select max(x.updated_at) from public.reflections x
               where x.client_id = cc.client_id and x.updated_at >= w.since))
           as last_active_at
     where w.sees) act on true
  left join lateral (
    select jsonb_agg(jsonb_build_object(
             'day', g.day,
             'due', coalesce(due.due, 0),
             'done', coalesce(due.done, 0),
             'rest', exists (select 1 from public.rest_days r where r.client_id = cc.client_id and r.local_date = g.day),
             'mood_sum', coalesce(m.mood_sum, 0),
             'mood_count', coalesce(m.mood_count, 0)) order by g.day) as days
      from (select (t.today - n) as day from pg_catalog.generate_series(0, 27) n) g
      left join (
        select di.day, count(*)::int as due, (count(*) filter (where di.status is not null))::int as done
          from app.due_items(cc.client_id, t.today - 27, t.today, true) di
         group by di.day) due on due.day = g.day
      left join (
        select c.scheduled_for as day, sum(f.mood)::int as mood_sum, count(*)::int as mood_count
          from public.completions c
          join public.feedback f on f.completion_id = c.id
         where c.client_id = cc.client_id and c.scheduled_for between t.today - 27 and t.today
         group by c.scheduled_for) m on m.day = g.day
     where cc.status <> 'invited' and cc.status <> 'withdrawn' and w.sees) d on true;
