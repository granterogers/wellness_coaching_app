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
    or (audio_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|ogg|webm)$'
        and split_part(audio_path, '/', 1) = coach_id::text)),
  -- The pacer needs its four counts, and only the pacer has them: in and out at least a second,
  -- holds may be none, nothing over 20 seconds.
  add constraint practices_breath_shape check (
    (timer is not distinct from 'breath') = (breath_pattern is not null)
    and (breath_pattern is null or (
      array_ndims(breath_pattern) = 1 and cardinality(breath_pattern) = 4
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
-- practice-audio: the coach's recordings. 50 MiB a file (the Free plan's upload limit; 30 minutes
-- of speech at 128 kbps is under 30 MiB). Private: a client gets a signed URL with their own
-- session, so these policies decide who can.
--
--   coach (AAL2)  uploads and removes files in their own folder; reads their own
--   client        reads a file that a practice they can read names (the practices' RLS decides)
--   nobody        updates a file: a new recording is a new file, and the old one is removed
-- ---------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('practice-audio', 'practice-audio', false, 52428800,
        array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/webm']);

create policy practice_audio_objects_insert_coach on storage.objects for insert to authenticated
  with check (bucket_id = 'practice-audio' and (select app.is_coach())
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|ogg|webm)$');
create policy practice_audio_objects_select_coach on storage.objects for select to authenticated
  using (bucket_id = 'practice-audio' and (select app.is_coach())
         and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy practice_audio_objects_delete_coach on storage.objects for delete to authenticated
  using (bucket_id = 'practice-audio' and (select app.is_coach())
         and (storage.foldername(name))[1] = (select auth.uid())::text);
-- Under the caller's own RLS on practices: only a practice they may read can open its file.
create policy practice_audio_objects_select_client on storage.objects for select to authenticated
  using (bucket_id = 'practice-audio'
         and exists (select 1 from public.practices p where p.audio_path = name));
