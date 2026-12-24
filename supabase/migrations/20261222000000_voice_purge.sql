-- Voice notes go within 24 hours of voice-note consent being withdrawn (brief §15; Me promises it).
-- An hourly pg_cron job calls the purge-voice-notes Edge Function, which removes the files through
-- the Storage API (SQL can't delete storage objects) and then the rows. Every note recorded before
-- the client's latest withdrawal goes, even if they agree again later: agreeing again covers new
-- notes only.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- pg_net comes with grants on its `net` schema to the API roles, made by Supabase's own admin
-- role, which this migration can't take back. They're out of reach while the API exposes only
-- `public` (config `api.schemas`): never expose `net` (rls-auditor L4).

-- Whether a client's voice note was recorded at or before their latest voice-note withdrawal.
-- Such a note is on its way out: agreeing again doesn't bring it back, so nobody reaches it (the
-- coach's reads, mark heard, a late upload of its file) while it waits for the hourly purge, or if
-- the purge is failing. The purge picks its notes by the same rule.
create function app.voice_note_withdrawn(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(recorded <= (select max(c.withdrawn_at) from public.consents c
                                where c.user_id = client and c.kind = 'voice_notes' and not c.granted),
                  false)
$$;
comment on function app.voice_note_withdrawn(uuid, timestamptz) is
  'Voice note recorded at or before its client''s latest voice-note withdrawal (purge rule).';
-- It answers about anyone, so signed-in callers reach it only through the two helpers below, each
-- tied to the caller (rls-auditor: otherwise anyone could find when anyone withdrew).
revoke all on function app.voice_note_withdrawn(uuid, timestamptz) from public, anon, authenticated;
grant execute on function app.voice_note_withdrawn(uuid, timestamptz) to service_role;

-- The coach may hear this note: they may hear the client's notes, and it isn't on its way out.
create function app.coach_hears_voice_note(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$ select app.coach_reads_voice_notes(client) and not app.voice_note_withdrawn(client, recorded) $$;
comment on function app.coach_hears_voice_note(uuid, timestamptz) is
  'rpc: policy helper (coach may hear this voice note)';
-- The caller's own note recorded then isn't on its way out (so its file may still go up).
create function app.my_voice_note_kept(recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$ select auth.uid() is not null and not app.voice_note_withdrawn(auth.uid(), recorded) $$;
comment on function app.my_voice_note_kept(timestamptz) is
  'rpc: policy helper (the caller''s voice note recorded then isn''t due for deletion)';
revoke all on function app.coach_hears_voice_note(uuid, timestamptz), app.my_voice_note_kept(timestamptz)
  from public, anon;
grant execute on function app.coach_hears_voice_note(uuid, timestamptz), app.my_voice_note_kept(timestamptz)
  to authenticated;

alter policy voice_notes_select_coach on public.voice_notes
  using ((select app.is_coach()) and app.coach_hears_voice_note(client_id, created_at));
-- The coach's file reads go through the row (voice_notes_objects_select_coach), so they follow.
alter policy voice_notes_objects_insert_self on storage.objects
  with check (bucket_id = 'voice-notes' and app.voice_note_owner(name) = (select auth.uid())
              and (select app.i_can_send_voice_notes())
              and exists (select 1 from public.voice_notes v
                           where v.storage_path = name and v.client_id = (select auth.uid())
                             and v.heard_by_coach_at is null and v.created_at > now() - interval '1 hour'
                             and app.my_voice_note_kept(v.created_at)));

create or replace function public.mark_voice_note_heard(note_id bigint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  owner uuid;
  recorded timestamptz;
begin
  select v.client_id, v.created_at into owner, recorded from public.voice_notes v where v.id = note_id;
  if owner is null or not app.is_coach() or not app.coach_reads_voice_notes(owner)
     or app.voice_note_withdrawn(owner, recorded) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.voice_notes set heard_by_coach_at = now() where id = note_id and heard_by_coach_at is null;
end
$$;

-- The notes to remove, oldest first, at most `max_rows` (1–1000). Invoker rights: only the
-- service role may call it, and it reads every client's notes and consents by its own grants.
create function public.voice_notes_to_purge(max_rows integer default 200)
returns table (id bigint, client_id uuid, storage_path text)
language sql stable
set search_path = ''
as $$
  select v.id, v.client_id, v.storage_path
    from public.voice_notes v
   where app.voice_note_withdrawn(v.client_id, v.created_at)
   order by v.id
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.voice_notes_to_purge(integer) is
  'Voice notes recorded before their client''s latest voice-note consent withdrawal (purge-voice-notes).';
revoke all on function public.voice_notes_to_purge(integer) from public, anon, authenticated;
grant execute on function public.voice_notes_to_purge(integer) to service_role;

-- Hourly, at a quiet minute. The function's address and the shared secret live in Vault
-- (`project_url`, `cron_secret`; set at deploy, docs/SETUP.md). Without them the request isn't made,
-- so a project that hasn't been set up yet does nothing (the release smoke checks they're there).
-- Invoker rights: pg_cron runs it as postgres, its owner, the only role allowed to call it.
create function app.call_purge_voice_notes() returns void
language plpgsql
set search_path = ''
as $$
declare
  base text;
  secret text;
begin
  select s.decrypted_secret into base from vault.decrypted_secrets s where s.name = 'project_url';
  select s.decrypted_secret into secret from vault.decrypted_secrets s where s.name = 'cron_secret';
  if base is null or secret is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/purge-voice-notes',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end
$$;
comment on function app.call_purge_voice_notes() is
  'pg_cron: asks purge-voice-notes to remove voice notes after a consent withdrawal.';
revoke all on function app.call_purge_voice_notes() from public, anon, authenticated, service_role;

select cron.schedule('purge-voice-notes', '23 * * * *', 'select app.call_purge_voice_notes()');
