-- Video notes (the coach, 2026-12-26; DECISIONS 2026-12-28): a client sends a short video, to show a
-- doubt or where something hurts, as they send a voice note. A video note is a row of voice_notes
-- (the client's own recording to their coach) with a video type, so every rule voice notes have
-- holds as it is: the coach reads it only at AAL2, with health-data consent, within the link's
-- window, plays it only through a URL voice-note-url signs for at most 600 s, and marks it heard;
-- the client can always remove their own.
--
-- What differs:
-- - Its file is in its own private bucket, `video-notes` (3 MiB, video only), in the client's folder
--   as a voice note's is in `voice-notes` (2 MiB, audio only, as before). A bucket's limits hold on
--   every way into Storage, a signed upload URL included, where the policies see no size or type
--   (rls-auditor), so neither kind can pass for the other.
-- - Its own consent, `video_notes` (a video of the body is not what agreeing to voice notes said):
--   to send one, for the coach to see it, and a withdrawal removes every one recorded before it
--   (the hourly purge), as with voice notes.
-- - It stands alone: never tied to a feeling, so the purge never takes a point away (points count a
--   feeling with a note).
-- - Free plan (the £0 rule): at most 30 seconds and 3 MiB a file (the recorder asks for about
--   600 kbps), 3 kept from a day and 10 from 30 days per client, and each goes 30 days after it was
--   sent (the hourly purge, and hidden from then on even if the purge is late). So a client holds at
--   most ten, about 30 MiB at the very most.

-- ---------------------------------------------------------------------------------------------
-- The consent.
-- ---------------------------------------------------------------------------------------------
alter table public.consents drop constraint consents_kind_check,
  add constraint consents_kind_check check (kind in ('health_data', 'voice_notes', 'reminders', 'video_notes'));

-- The consent a recording of this type needs.
create function app.note_consent(mime text) returns text
language sql immutable
set search_path = ''
as $$ select case when mime like 'video/%' then 'video_notes' else 'voice_notes' end $$;
comment on function app.note_consent(text) is 'The consent a note of this type needs (video_notes or voice_notes).';
grant execute on function app.note_consent(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The rows.
-- ---------------------------------------------------------------------------------------------
alter table public.voice_notes
  drop constraint voice_notes_mime_type_check,
  drop constraint voice_notes_duration_sec_check,
  drop constraint voice_notes_check,
  drop constraint voice_notes_check1,
  add constraint voice_notes_mime_type_check
    check (mime_type ~ '^(audio|video)/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$'),
  add constraint voice_notes_duration_sec_check
    check (duration_sec between 1 and case when mime_type like 'video/%' then 30 else 120 end),
  add constraint voice_notes_m4a_check check ((storage_path like '%.m4a') = (mime_type like 'audio/mp4%')),
  add constraint voice_notes_mp4_check check ((storage_path like '%.mp4') = (mime_type like 'video/mp4%')),
  add constraint voice_notes_path_check check (storage_path ~ ('^' || client_id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(m4a|mp4|webm)$')),
  add constraint voice_notes_video_alone_check check (feedback_id is null or mime_type not like 'video/%');
comment on table public.voice_notes is
  'Voice notes (2 minutes at most) and video notes (30 seconds) to the coach. Heard only via mark_voice_note_heard.';

-- The caps, each kind counted on its own (queued per client, as before). They count the notes kept:
-- one the client removed leaves room, as with voice notes, which keeps storage bounded.
create or replace function app.voice_notes_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.client_id, new.storage_path, new.duration_sec, new.mime_type, new.client_generated_id, new.created_at)
       is distinct from (old.client_id, old.storage_path, old.duration_sec, old.mime_type, old.client_generated_id, old.created_at)
       or (new.feedback_id is distinct from old.feedback_id and new.feedback_id is not null) then
      raise exception 'a voice note doesn''t change' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.feedback_id is not null and not exists (
    select 1 from public.feedback f where f.id = new.feedback_id and f.client_id = new.client_id) then
    raise exception 'that feedback isn''t yours' using errcode = '23514';
  end if;
  if current_user not in ('authenticated', 'service_role') then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('voice_notes:' || new.client_id::text, 0));
  if new.mime_type like 'video/%' then
    -- Free-tier storage (£0): 3 videos a day and 10 in 30 days (each goes after 30 days).
    if (select count(*) from public.voice_notes v
         where v.client_id = new.client_id and v.mime_type like 'video/%'
           and v.created_at > now() - interval '1 day') >= 3
       or (select count(*) from public.voice_notes v
            where v.client_id = new.client_id and v.mime_type like 'video/%'
              and v.created_at > now() - interval '30 days') >= 10 then
      raise exception 'that''s enough videos for now' using errcode = '23514';
    end if;
  elsif (select count(*) from public.voice_notes v
          where v.client_id = new.client_id and v.mime_type not like 'video/%'
            and v.created_at > now() - interval '1 day') >= 20 then
    -- Free-tier storage (£0): at most 20 voice notes a day per client.
    raise exception 'that''s enough voice notes for today' using errcode = '23514';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- Consent, expiry and the bucket, by the note's kind.
-- ---------------------------------------------------------------------------------------------
-- A video note 30 days after it was sent: on its way out (the purge), and hidden meanwhile.
create function app.note_expired(recorded timestamptz, mime text) returns boolean
language sql stable
set search_path = ''
as $$ select mime like 'video/%' and recorded <= now() - interval '30 days' $$;
comment on function app.note_expired(timestamptz, text) is 'A video note 30 days after it was sent (purge rule).';
grant execute on function app.note_expired(timestamptz, text) to authenticated, service_role;

-- The bucket a note's file is in.
create function app.note_bucket(mime text) returns text
language sql immutable
set search_path = ''
as $$ select case when mime like 'video/%' then 'video-notes' else 'voice-notes' end $$;
comment on function app.note_bucket(text) is 'The bucket a note of this type keeps its file in.';
grant execute on function app.note_bucket(text) to authenticated, service_role;

-- Recorded at or before the client's latest withdrawal of this kind of consent: on its way out.
create function app.note_withdrawn(client uuid, recorded timestamptz, kind text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(recorded <= (select max(c.withdrawn_at) from public.consents c
                                where c.user_id = client and c.kind = note_withdrawn.kind and not c.granted),
                  false)
$$;
comment on function app.note_withdrawn(uuid, timestamptz, text) is
  'A note recorded at or before its client''s latest withdrawal of its kind of consent (purge rule).';
-- It answers about anyone (as voice_note_withdrawn): signed-in callers reach it only through the
-- helpers below, each tied to the caller or to what the calling coach may read.
revoke all on function app.note_withdrawn(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function app.note_withdrawn(uuid, timestamptz, text) to service_role;

-- The caller may send a note of this type: may log, and has its consent.
create function app.i_can_send_note(mime text) returns boolean
language sql stable security definer
set search_path = ''
as $$ select app.i_can_log() and app.has_consent((select auth.uid()), app.note_consent(mime)) $$;
comment on function app.i_can_send_note(text) is 'rpc: policy helper (caller may send a note of this type)';

-- The calling coach may hear or see this note: they may read the client's health data then, the
-- note's consent holds, and it isn't on its way out.
create function app.coach_hears_note(client uuid, recorded timestamptz, mime text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.coach_reads_health(client, recorded) and app.has_consent(client, app.note_consent(mime))
     and not app.note_withdrawn(client, recorded, app.note_consent(mime))
     and not app.note_expired(recorded, mime)
$$;
comment on function app.coach_hears_note(uuid, timestamptz, text) is
  'rpc: policy helper (coach may hear or see this note)';

-- The caller's own note recorded then, of this type, isn't on its way out (its file may still go up).
create function app.my_note_kept(recorded timestamptz, mime text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and not app.note_withdrawn(auth.uid(), recorded, app.note_consent(mime))
     and not app.note_expired(recorded, mime)
$$;
comment on function app.my_note_kept(timestamptz, text) is
  'rpc: policy helper (the caller''s note recorded then isn''t due for deletion)';

revoke all on function app.i_can_send_note(text), app.coach_hears_note(uuid, timestamptz, text),
  app.my_note_kept(timestamptz, text) from public, anon;
grant execute on function app.i_can_send_note(text), app.coach_hears_note(uuid, timestamptz, text),
  app.my_note_kept(timestamptz, text) to authenticated;

alter policy voice_notes_insert_self on public.voice_notes
  with check (client_id = (select auth.uid()) and app.i_can_send_note(mime_type));
-- The coach's read names the time the note was recorded, as every coach read of health data does.
alter policy voice_notes_select_coach on public.voice_notes
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at)
         and app.coach_hears_note(client_id, created_at, mime_type));

create or replace function public.mark_voice_note_heard(note_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  owner uuid;
  recorded timestamptz;
  kind text;
begin
  select v.client_id, v.created_at, v.mime_type into owner, recorded, kind from public.voice_notes v where v.id = note_id;
  if owner is null or not app.coach_hears_note(owner, recorded, kind) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.voice_notes set heard_by_coach_at = now() where id = note_id and heard_by_coach_at is null;
end
$$;

create or replace function public.voice_note_to_play(note_id bigint) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  owner uuid;
  recorded timestamptz;
  kind text;
  path text;
begin
  -- Anyone but a coach at AAL2 is refused before the note is looked up, so how long the answer
  -- takes says nothing about which notes exist.
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select v.client_id, v.created_at, v.mime_type, v.storage_path into owner, recorded, kind, path
    from public.voice_notes v where v.id = note_id;
  if owner is null or not app.coach_hears_note(owner, recorded, kind) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = app.note_bucket(kind) and o.name = path) then
    return null;
  end if;
  return path;
end
$$;

-- What voice-note-url signs: the note's bucket and file, on voice_note_to_play's terms (which stays,
-- answering as before, for the voice-note-url still deployed until the release's functions step).
create function public.note_file_to_play(note_id bigint) returns table (bucket text, path text)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  file text := public.voice_note_to_play(note_id);
begin
  if file is not null then
    return query select app.note_bucket(v.mime_type), v.storage_path
                   from public.voice_notes v where v.id = note_id;
  end if;
end
$$;
comment on function public.note_file_to_play(bigint) is
  'rpc: the bucket and file of a note the calling coach may hear or see (none before its upload lands); voice-note-url signs it';
revoke all on function public.note_file_to_play(bigint) from public, anon;
grant execute on function public.note_file_to_play(bigint) to authenticated;

-- An ended link's coach reads the video-note consent events too: they decide what that coach may
-- still see of their own time, as the voice-note ones do.
create or replace function app.coach_reads_consent(client uuid, kind text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_consent.client
       and (cc.status in ('active', 'paused')
            or (cc.status = 'ended' and coach_reads_consent.kind in ('health_data', 'voice_notes', 'video_notes'))))
$$;

-- ---------------------------------------------------------------------------------------------
-- The files.
-- ---------------------------------------------------------------------------------------------
-- A voice note's file stays as it was (2 MiB, audio, by the bucket), now only for a voice note's row.
-- The checks on the metadata a copy or upload carries stay (see 20270121000000_practice_guides.sql).
alter policy voice_notes_objects_insert_self on storage.objects
  with check (bucket_id = 'voice-notes' and app.voice_note_owner(objects.name) = (select auth.uid())
              and coalesce(case when objects.metadata ->> 'size' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'size')::bigint end, 0) <= 2097152
              and coalesce(objects.metadata ->> 'mimetype', 'audio/mp4') ~ '^audio/(mp4|webm)(;|$)'
              and coalesce(case when objects.metadata ->> 'contentLength' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'contentLength')::bigint end, 0) <= 2097152
              and exists (select 1 from public.voice_notes v
                           where v.storage_path = objects.name and v.client_id = (select auth.uid())
                             and v.mime_type not like 'video/%'
                             and v.heard_by_coach_at is null and v.created_at > now() - interval '1 hour'
                             and app.i_can_send_note(v.mime_type) and app.my_note_kept(v.created_at, v.mime_type)));

-- A video note's file: its own private bucket, 3 MiB of video at most whatever way it goes up.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('video-notes', 'video-notes', false, 3145728, array['video/mp4', 'video/webm']);

-- Only for the caller's own video row, sent within the hour, not yet seen, while they may send one
-- (as a voice note's). The client reads and removes their own folder (Download my data, Delete);
-- the coach reads no file directly (voice-note-url signs one); nobody rewrites a file.
create policy video_notes_objects_insert_self on storage.objects for insert to authenticated
  with check (bucket_id = 'video-notes' and app.voice_note_owner(objects.name) = (select auth.uid())
              and coalesce(case when objects.metadata ->> 'size' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'size')::bigint end, 0) <= 3145728
              and coalesce(objects.metadata ->> 'mimetype', 'video/mp4') ~ '^video/(mp4|webm)(;|$)'
              and coalesce(case when objects.metadata ->> 'contentLength' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'contentLength')::bigint end, 0) <= 3145728
              and exists (select 1 from public.voice_notes v
                           where v.storage_path = objects.name and v.client_id = (select auth.uid())
                             and v.mime_type like 'video/%'
                             and v.heard_by_coach_at is null and v.created_at > now() - interval '1 hour'
                             and app.i_can_send_note(v.mime_type) and app.my_note_kept(v.created_at, v.mime_type)));
create policy video_notes_objects_select_self on storage.objects for select to authenticated
  using (bucket_id = 'video-notes' and app.voice_note_owner(name) = (select auth.uid()));
create policy video_notes_objects_delete_self on storage.objects for delete to authenticated
  using (bucket_id = 'video-notes' and app.voice_note_owner(name) = (select auth.uid()));

-- A note's row stays while its file does, in whichever bucket (the client removes the file, then
-- the row; a row gone first would leave a file nothing finds again).
create or replace function app.my_voice_note_file_exists(path text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from storage.objects o
                  where o.bucket_id in ('voice-notes', 'video-notes') and o.name = my_voice_note_file_exists.path
                    and app.voice_note_owner(o.name) = (select auth.uid()))
$$;

-- An account goes only after its files in both buckets (delete-account and retention remove them
-- through the Storage API first).
create or replace function app.profiles_keep_files() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from storage.objects o
              where o.bucket_id in ('voice-notes', 'video-notes') and o.name like old.id::text || '/%') then
    raise exception 'remove this person''s voice- and video-note files (Storage API) before the account'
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
              where o.bucket_id in ('voice-notes', 'video-notes') and o.name like target::text || '/%') then
    return false;
  end if;
  delete from auth.users u where u.id = target;
  return true;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- What the hourly purge removes: notes recorded before a withdrawal of their kind of consent, and
-- video notes 30 days after they were sent.
-- ---------------------------------------------------------------------------------------------
create or replace function public.voice_notes_to_purge(max_rows integer default 200)
returns table (id bigint, client_id uuid, storage_path text)
language sql stable
set search_path = ''
as $$
  select v.id, v.client_id, v.storage_path
    from public.voice_notes v
   where app.note_withdrawn(v.client_id, v.created_at, app.note_consent(v.mime_type))
      or app.note_expired(v.created_at, v.mime_type)
   order by v.id
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.voice_notes_to_purge(integer) is
  'Notes recorded before their client''s latest withdrawal of their kind of consent, and video notes after 30 days (purge-voice-notes).';

-- Files no note names (rls-auditor 2026-12-28). Storage checks the insert policy when a signed
-- upload URL is made; the upload, up to two hours later, goes in past RLS. So a file can land
-- after its row, or its account, went. Every rightful file has its row before it lands, and a row
-- can't go while its file is there (the purge, delete-account and retention remove files first),
-- so a file no row of its kind names is never rightful: the purge removes it once it is 15
-- minutes old (a margin for a row and file written at once, not a window anything needs).
create function public.note_files_orphaned(max_rows integer default 200)
returns table (bucket text, path text)
language sql stable
set search_path = ''
as $$
  select o.bucket_id, o.name
    from storage.objects o
   where o.bucket_id in ('voice-notes', 'video-notes')
     and o.created_at < now() - interval '15 minutes'
     and not exists (select 1 from public.voice_notes v
                      where v.storage_path = o.name and app.note_bucket(v.mime_type) = o.bucket_id)
   order by o.created_at, o.name
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.note_files_orphaned(integer) is
  'Note files no row of their kind names, 15 minutes after they landed (purge-voice-notes removes them).';
revoke all on function public.note_files_orphaned(integer) from public, anon, authenticated;
grant execute on function public.note_files_orphaned(integer) to service_role;

-- A signed upload URL made with upsert, before its file exists, is checked against the insert
-- policy only, then lets its holder write the file again and again for two hours, as Storage's
-- own superuser (rls-auditor 2026-12-28). So a note's file could change after the coach heard it,
-- and a practice recording after clients cached it. Nobody rewrites one of these files: a new
-- version of an existing object is refused here, whoever writes it. Storage's other updates of an
-- object (its last access, its tokens) keep its version and pass.
create function app.note_files_never_rewritten() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.version is distinct from old.version or new.name is distinct from old.name
     or new.bucket_id is distinct from old.bucket_id then
    raise exception 'this file can''t be replaced' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function app.note_files_never_rewritten() from public, anon, authenticated;
create trigger note_files_never_rewritten before update on storage.objects
  for each row when (old.bucket_id in ('voice-notes', 'video-notes', 'practice-audio')
                     or new.bucket_id in ('voice-notes', 'video-notes', 'practice-audio'))
  execute function app.note_files_never_rewritten();

-- Deleting a row with no file frees its place under the caps, while a signed upload URL made
-- against it may still be live (up to three hours after the row was written). Looping on that
-- would give any number of live URLs (rls-auditor 2026-12-28). The app deletes such a row only to
-- renew one too old for its file, or after a refusal: rare. So a client may delete at most 10
-- rows under three hours old in a day (then HTTP 429: the app keeps the note and tries later); the
-- ledger keeps nothing but who and when, and goes with the account. Its foreign key share-locks
-- the profile from inside the client's delete, so that delete and the same client's account
-- deletion at the same instant can deadlock (40P01, rls-auditor): one fails, a retry goes through.
create table app.note_unsent (
  client_id uuid not null references public.profiles (id) on delete cascade,
  deleted_at timestamptz not null default now()
);
create index note_unsent_client on app.note_unsent (client_id, deleted_at);
alter table app.note_unsent enable row level security;
create policy note_unsent_no_api on app.note_unsent as restrictive for all to authenticated
  using (false) with check (false);
revoke all on app.note_unsent from public, anon, authenticated, service_role;
comment on table app.note_unsent is
  'When a client deleted a voice or video note row under three hours old; at most 10 a day. No API role reaches it: written only by app.voice_notes_unsent.';

create function app.voice_notes_unsent() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- The client's own deletes only (the delete policy lets nobody else's through): the purge,
  -- retention and account deletion go as other roles. A definer's current_user is its owner, so
  -- the role the request took (PostgREST's SET ROLE) is read instead.
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated'
     or old.created_at < now() - interval '3 hours' then
    return old;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('voice_notes:' || old.client_id::text, 0));
  delete from app.note_unsent u where u.client_id = old.client_id and u.deleted_at < now() - interval '1 day';
  if (select count(*) from app.note_unsent u where u.client_id = old.client_id) >= 10 then
    -- HTTP 429 (PostgREST reads PTnnn as a status): the app keeps the note and tries again later.
    raise exception 'that note can''t go yet' using errcode = 'PT429';
  end if;
  insert into app.note_unsent (client_id) values (old.client_id);
  return old;
end
$$;
revoke all on function app.voice_notes_unsent() from public, anon, authenticated;
create trigger voice_notes_unsent before delete on public.voice_notes
  for each row execute function app.voice_notes_unsent();

-- ---------------------------------------------------------------------------------------------
-- Realtime: a video note pulses the roster as a voice note does, by its own consent.
-- ---------------------------------------------------------------------------------------------
create or replace function app.roster_pulse() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  changed jsonb[];
  coach uuid;
begin
  if tg_op = 'INSERT' then
    select coalesce(array_agg(to_jsonb(n)), '{}') into changed from new_rows n;
  elsif tg_op = 'DELETE' then
    select coalesce(array_agg(to_jsonb(o)), '{}') into changed from old_rows o;
  else
    -- Both versions of each row that really changed: an update to the same values is no change
    -- (updated_at aside, which a reflection's touch trigger moves on every update).
    select coalesce(array_agg(x), '{}') into changed from (
      (select to_jsonb(n) - 'updated_at' as x from new_rows n except select to_jsonb(o) - 'updated_at' from old_rows o)
      union
      (select to_jsonb(o) - 'updated_at' from old_rows o except select to_jsonb(n) - 'updated_at' from new_rows n)) d;
  end if;

  -- Distinct clients first (and, for voice notes, when each note was recorded), so the consent
  -- checks run once per client rather than once per row of a bulk write.
  for coach in
    select distinct (r ->> 'coach_id')::uuid from unnest(changed) r where tg_table_name = 'coach_clients'
    union
    select distinct cc.coach_id
      from (select distinct
                   (r ->> case tg_table_name when 'consents' then 'user_id' when 'profiles' then 'id'
                                             else 'client_id' end)::uuid as client,
                   case when tg_table_name = 'voice_notes' then (r ->> 'created_at')::timestamptz end as recorded,
                   case when tg_table_name = 'voice_notes' then r ->> 'mime_type' end as mime,
                   case when tg_table_name = 'consents' then r ->> 'kind' end as kind
              from unnest(changed) r
             where tg_table_name <> 'coach_clients') c
      join public.coach_clients cc
        on cc.client_id = c.client
       and (cc.status in ('active', 'paused')
            -- An ended link's coach reads the profile and the health-data, voice- and video-note consents
            -- (a withdrawal hides the client's data from that roster), and an invite's coach the
            -- profile.
            or (tg_table_name = 'profiles' and cc.status = 'ended')
            or (tg_table_name = 'consents' and cc.status = 'ended'
                and c.kind in ('health_data', 'voice_notes', 'video_notes'))
            or (tg_table_name = 'profiles' and cc.status = 'invited'))
     where tg_table_name in ('consents', 'profiles')
        or (app.has_health_consent(c.client)
            and (tg_table_name <> 'voice_notes'
                 or (app.has_consent(c.client, app.note_consent(c.mime))
                     and not app.note_withdrawn(c.client, c.recorded, app.note_consent(c.mime)))))
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- The voice-only helpers that the ones above replace answer on voice-note consent for any row, a
-- video's too: dropped, so nothing new picks one up (as 20261223 did with coach_reads_voice_notes).
drop function app.i_can_send_voice_notes();
drop function app.coach_hears_voice_note(uuid, timestamptz);
drop function app.my_voice_note_kept(timestamptz);
drop function app.voice_note_withdrawn(uuid, timestamptz);
