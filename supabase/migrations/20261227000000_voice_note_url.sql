-- Voice-note playback for the coach (brief §10, §15). The coach no longer reads voice-note files
-- straight from Storage: the `voice-note-url` Edge Function asks Postgres, with the coach's own JWT,
-- which file a note is (`voice_note_to_play`, the same checks as marking it heard: AAL2, a link
-- that lets them hear it then, voice-note consent, nothing from before the latest withdrawal), and
-- only then signs a URL for it, capped at 600 s. Storage signs for any lifetime, so the cap lives in
-- the function (DECISIONS 2026-12-15).

-- The file a note's audio is in, for a coach who may hear it; null while its upload hasn't landed.
create function public.voice_note_to_play(note_id bigint) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  owner uuid;
  recorded timestamptz;
  path text;
begin
  -- Anyone but a coach at AAL2 is refused before the note is looked up, so how long the answer
  -- takes says nothing about which notes exist.
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select v.client_id, v.created_at, v.storage_path into owner, recorded, path
    from public.voice_notes v where v.id = note_id;
  if owner is null or not app.coach_hears_voice_note(owner, recorded) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'voice-notes' and o.name = path) then
    return null;
  end if;
  return path;
end
$$;
comment on function public.voice_note_to_play(bigint) is
  'rpc: the storage path of a voice note the calling coach may hear (null until uploaded); voice-note-url signs it';
revoke all on function public.voice_note_to_play(bigint) from public, anon;
grant execute on function public.voice_note_to_play(bigint) to authenticated;

-- The coach's direct read goes: files are reached only through a URL the function signed.
drop policy voice_notes_objects_select_coach on storage.objects;
