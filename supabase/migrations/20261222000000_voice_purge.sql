-- Voice notes go within 24 hours of voice-note consent being withdrawn (brief §15; Me promises it).
-- An hourly pg_cron job calls the purge-voice-notes Edge Function, which removes the files through
-- the Storage API (SQL can't delete storage objects) and then the rows. Every note recorded before
-- the client's latest withdrawal goes, even if they agree again later: agreeing again covers new
-- notes only.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- The notes to remove, oldest first, at most `max_rows` (1–1000). Invoker rights: only the
-- service role may call it, and it reads every client's notes and consents by its own grants.
create function public.voice_notes_to_purge(max_rows integer default 200)
returns table (id bigint, client_id uuid, storage_path text)
language sql stable
set search_path = ''
as $$
  select v.id, v.client_id, v.storage_path
    from public.voice_notes v
   where v.created_at <= (
           select max(c.withdrawn_at) from public.consents c
            where c.user_id = v.client_id and c.kind = 'voice_notes' and not c.granted)
   order by v.id
   limit greatest(1, least(coalesce(max_rows, 200), 1000))
$$;
comment on function public.voice_notes_to_purge(integer) is
  'Voice notes recorded before their client''s latest voice-note consent withdrawal (purge-voice-notes).';
revoke all on function public.voice_notes_to_purge(integer) from public, anon, authenticated;
grant execute on function public.voice_notes_to_purge(integer) to service_role;

-- Hourly, at a quiet minute. The function's address and the shared secret live in Vault
-- (`project_url`, `cron_secret`; set at deploy, docs/SETUP.md). Without them the request isn't made,
-- so a project that hasn't been set up yet does nothing rather than fail every hour.
create function app.call_purge_voice_notes() returns void
language plpgsql
security definer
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
