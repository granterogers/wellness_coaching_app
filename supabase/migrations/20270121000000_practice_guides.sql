-- Guided practices (the coach's request, 2026-12-25; DECISIONS 2026-12-26 "Guided practices"): a
-- practice holds the exercise itself, not only a description of it. To the coach's library this
-- adds, per practice:
--
--   illustration    one of the app's own line drawings, by name (the app draws it; unknown names
--                   draw nothing, so an older app never breaks on a newer drawing)
--   timer           'countdown' (the practice's minutes, with a bell) or 'breath' (a pacer)
--   breath_pattern  for the pacer: seconds in, hold, out, hold (box breathing is {4,4,4,4})
--   benefits_en/es  a short "why it helps", in both languages
--   research        up to eight studies behind it: [{"title": "...", "url": "https://..."}]
--   audio_path      a recording in the practice-audio bucket, such as a guided Yoga Nidra
--                   (played through practice-audio-url, below)
--   daypart         'day' (energising: best in the daytime) or 'night' (calming: best in the
--                   evening); null for any time. The client sees it on the card (the coach,
--                   2026-12-26: "when they are categorized, that should be obvious")
--
-- They are columns of public.practices, so the practices' RLS decides who reads them (the coach
-- their own library; a client the practices in their published programmes), the export and the
-- RLS fuzz carry them as they do the rest of the row, and nothing new is health data.

create function app.research_ok(r jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select pg_catalog.jsonb_typeof(r) = 'array' and pg_catalog.jsonb_array_length(r) <= 8
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(r) e(v)
        where pg_catalog.jsonb_typeof(v) <> 'object'
           or not (v ?& array['title', 'url'])
           or (v - 'title' - 'url') <> '{}'::jsonb
           or pg_catalog.jsonb_typeof(v -> 'title') <> 'string'
           or pg_catalog.jsonb_typeof(v -> 'url') <> 'string'
           or pg_catalog.char_length(v ->> 'title') not between 1 and 300
           or pg_catalog.char_length(v ->> 'url') > 500
           or (v ->> 'url') !~ '^https://[^\s]+$')
$$;
comment on function app.research_ok(jsonb) is
  'A practice''s research list: at most eight {title, url} objects, each url https.';
revoke all on function app.research_ok(jsonb) from public;
grant execute on function app.research_ok(jsonb) to authenticated, service_role;

alter table public.practices
  add column illustration text
    check (illustration is null or (char_length(illustration) <= 40 and illustration ~ '^[a-z0-9]+(-[a-z0-9]+)*$')),
  add column timer text check (timer in ('countdown', 'breath')),
  add column daypart text check (daypart in ('day', 'night')),
  add column breath_pattern smallint[],
  add column benefits_en text not null default '' check (char_length(benefits_en) <= 1500),
  add column benefits_es text not null default '' check (char_length(benefits_es) <= 1500),
  add column research jsonb not null default '[]'::jsonb check (app.research_ok(research)),
  -- {coach_id}/{uuid}.{ext}: always in the coach's own folder of the bucket.
  add column audio_path text check (
    audio_path is null
    or (audio_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a)$'
        and split_part(audio_path, '/', 1) = coach_id::text)),
  -- The pacer needs its four counts, and only the pacer has them: in and out at least a second,
  -- holds may be none, nothing over 20 seconds.
  add constraint practices_breath_shape check (
    (timer is not distinct from 'breath') = (breath_pattern is not null)
    and (breath_pattern is null or (
      array_ndims(breath_pattern) = 1 and array_lower(breath_pattern, 1) = 1
      and cardinality(breath_pattern) = 4
      and array_position(breath_pattern, null) is null
      and breath_pattern[1] between 1 and 20 and breath_pattern[2] between 0 and 20
      and breath_pattern[3] between 1 and 20 and breath_pattern[4] between 0 and 20))),
  -- A supplement is taken, not timed or listened to; it can still say why it helps.
  add constraint practices_supplement_guide check (type <> 'supplement' or (timer is null and audio_path is null));

comment on column public.practices.illustration is 'One of the app''s own line drawings, by name; null for none.';
comment on column public.practices.daypart is 'day or night: when the practice suits best; null for any time.';
comment on column public.practices.timer is 'countdown (the practice''s minutes) or breath (a pacer); null for none.';
comment on column public.practices.breath_pattern is 'The pacer''s seconds: in, hold, out, hold. Only with timer = breath.';
comment on column public.practices.benefits_en is 'Why it helps, in English (the coach''s words).';
comment on column public.practices.benefits_es is 'Why it helps, in Spanish (the coach''s words).';
comment on column public.practices.research is 'Studies behind it: at most eight {title, url}, each url https.';
comment on column public.practices.audio_path is 'A recording in the practice-audio bucket, in the coach''s own folder.';

grant insert (illustration, timer, daypart, breath_pattern, benefits_en, benefits_es, research, audio_path),
  update (illustration, timer, daypart, breath_pattern, benefits_en, benefits_es, research, audio_path)
  on public.practices to authenticated;

-- ---------------------------------------------------------------------------------------------
-- practice-audio: the coach's recordings, MP3 or M4A (both play in every browser the app supports,
-- older iPhones included; Ogg and WebM don't). 50 MiB a file (the Free plan's upload limit; 30 minutes
-- of speech at 128 kbps is under 30 MiB). Private.
--
--   coach (AAL2)  uploads and removes files in their own folder; reads their own
--   client        reads no file directly: the practice-audio-url Edge Function asks
--                 practice_audio_to_play, with the client's own JWT, which file a practice they may
--                 read has, and signs it for at most 600 s (as voice-note-url does). Storage would
--                 sign for any lifetime with the caller's own session, and such a link would outlive
--                 the client's access (rls-auditor, 2026-12-26); a direct read would also let the
--                 Storage API copy a recording into another bucket.
--   nobody        updates a file: a new recording is a new file, and the old one is removed
-- ---------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('practice-audio', 'practice-audio', false, 52428800,
        array['audio/mpeg', 'audio/mp4', 'audio/x-m4a']);

create policy practice_audio_objects_insert_coach on storage.objects for insert to authenticated
  with check (bucket_id = 'practice-audio' and (select app.is_coach())
              and (storage.foldername(objects.name))[1] = (select auth.uid())::text
              and objects.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a)$');
create policy practice_audio_objects_select_coach on storage.objects for select to authenticated
  using (bucket_id = 'practice-audio' and (select app.is_coach())
         and (storage.foldername(objects.name))[1] = (select auth.uid())::text);
create policy practice_audio_objects_delete_coach on storage.objects for delete to authenticated
  using (bucket_id = 'practice-audio' and (select app.is_coach())
         and (storage.foldername(objects.name))[1] = (select auth.uid())::text);

-- The file a practice's recording is in, for a caller who may read the practice (its coach at
-- AAL2; a client with it in a programme they may read: app.client_practices, the practices
-- policy's own set); null while there is none, or its upload hasn't landed. Anyone else, and a
-- practice that doesn't exist, get the same refusal.
create function public.practice_audio_to_play(practice uuid) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  path text;
begin
  select p.audio_path into path from public.practices p
   where p.id = practice
     and ((p.coach_id = (select auth.uid()) and app.is_coach()) or p.id in (select app.client_practices()));
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if path is null
     or not exists (select 1 from storage.objects o where o.bucket_id = 'practice-audio' and o.name = path) then
    return null;
  end if;
  return path;
end
$$;
comment on function public.practice_audio_to_play(uuid) is
  'rpc: the storage path of a practice''s recording, for a caller who may read the practice (null if none); practice-audio-url signs it';
revoke all on function public.practice_audio_to_play(uuid) from public, anon;
grant execute on function public.practice_audio_to_play(uuid) to authenticated;

-- A voice note is a short recording made in the app (rls-auditor, 2026-12-26): the Storage API's
-- copy runs only this insert policy, not the bucket's size and type limits, so it also checks the
-- metadata the check carries: a copy's is its source's (size and type); an upload's is its type and
-- declared length (contentLength), and the upload itself is limited by the bucket as well.
alter policy voice_notes_objects_insert_self on storage.objects
  with check (bucket_id = 'voice-notes' and app.voice_note_owner(objects.name) = (select auth.uid())
              and (select app.i_can_send_voice_notes())
              and coalesce(case when objects.metadata ->> 'size' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'size')::bigint end, 0) <= 2097152
              and coalesce(objects.metadata ->> 'mimetype', 'audio/mp4') ~ '^audio/(mp4|webm)(;|$)'
              and coalesce(case when objects.metadata ->> 'contentLength' ~ '^[0-9]{1,18}$'
                                then (objects.metadata ->> 'contentLength')::bigint end, 0) <= 2097152
              and exists (select 1 from public.voice_notes v
                           where v.storage_path = objects.name and v.client_id = (select auth.uid())
                             and v.heard_by_coach_at is null and v.created_at > now() - interval '1 hour'
                             and app.my_voice_note_kept(v.created_at)));

-- practice-audio-url counts its calls for the coach's usage panel, as every function does.
alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('function', 'session-reminders'),
    ('function', 'retention'), ('function', 'practice-audio-url'),
    ('email', 'invite'), ('email', 'session'), ('email', 'retention')));
