-- Phase 4: what the client logs beyond ticks: rest days, how a practice felt (feedback), voice
-- notes (rows and the private voice-notes bucket) and weekly reflections (brief §6, §8, §15).
--
-- All of it is health data. The client logs only while linked (invited, active or paused) and with
-- current health-data consent (withdrawal pauses logging), and always reads their own. The coach
-- reads it past the invite with consent (withdrawal hides it). The coach writes none of it, except
-- marking a voice note heard through mark_voice_note_heard.

-- The caller may log: an open coach link and current health-data consent.
create function app.i_can_log() returns boolean
language sql stable
set search_path = ''
as $$ select app.i_have_health_consent() and app.i_am_linked() $$;
grant execute on function app.i_can_log() to authenticated, service_role;

-- Voice notes have their own optional consent (brief §8, §15): the latest voice_notes consent.
create function app.has_consent(person uuid, consent_kind text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select c.granted from public.consents c
     where c.user_id = has_consent.person and c.kind = has_consent.consent_kind
     order by c.id desc limit 1), false)
$$;
comment on function app.has_consent(uuid, text) is
  'Latest consent of a kind for any user. Not granted to authenticated: reached only through the definer helpers below.';
revoke all on function app.has_consent(uuid, text) from public;
grant execute on function app.has_consent(uuid, text) to service_role;

-- The caller may send voice notes: may log, and has voice-note consent.
create function app.i_can_send_voice_notes() returns boolean
language sql stable security definer
set search_path = ''
as $$ select app.i_can_log() and app.has_consent((select auth.uid()), 'voice_notes') $$;
comment on function app.i_can_send_voice_notes() is 'rpc: policy helper (caller may send voice notes)';

-- The calling coach may hear a client's voice notes: health data plus voice-note consent.
create function app.coach_reads_voice_notes(client uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$ select app.coach_reads_health(client) and app.has_consent(client, 'voice_notes') $$;
comment on function app.coach_reads_voice_notes(uuid) is 'rpc: policy helper (coach may hear voice notes)';

revoke all on function app.i_can_send_voice_notes(), app.coach_reads_voice_notes(uuid) from public;
grant execute on function app.i_can_send_voice_notes(), app.coach_reads_voice_notes(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

-- Rest is per day, not per practice. The weekly allowance (client_settings.rest_days_per_week,
-- set by the coach) holds per ISO week, Monday first.
create table public.rest_days (
  client_id uuid not null references public.profiles (id) on delete cascade,
  local_date date not null,
  created_at timestamptz not null default now(),
  primary key (client_id, local_date)
);
comment on table public.rest_days is 'A client''s rest days, within the weekly allowance.';

create table public.feedback (
  id bigint generated always as identity primary key,
  -- Undoing a tick removes how it felt.
  completion_id bigint not null unique references public.completions (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- Heavy · Flat · Steady · Light · Radiant.
  mood smallint not null check (mood between 1 and 5),
  note text check (note is null or char_length(note) between 1 and 1000),
  client_generated_id uuid not null,
  created_at timestamptz not null default now(),
  unique (client_id, client_generated_id)
);
create index feedback_client_id_idx on public.feedback (client_id);
comment on table public.feedback is 'How a ticked practice felt: one per completion.';

create table public.voice_notes (
  id bigint generated always as identity primary key,
  -- A voice note can stand alone, or belong to a feedback (kept if the feedback goes).
  feedback_id bigint references public.feedback (id) on delete set null,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- {client_id}/{uuid}.{m4a|webm}, in the voice-notes bucket.
  storage_path text not null unique,
  duration_sec smallint not null check (duration_sec between 1 and 120),
  -- The real recorded type (brief §8): AAC in MP4 where supported, else Opus in WebM.
  mime_type text not null check (mime_type ~ '^audio/(mp4|webm)(;\s*codecs=[A-Za-z0-9.,"\s-]{1,40})?$'),
  heard_by_coach_at timestamptz,
  client_generated_id uuid not null,
  created_at timestamptz not null default now(),
  unique (client_id, client_generated_id),
  check ((storage_path like '%.m4a') = (mime_type like 'audio/mp4%')),
  check (storage_path ~ ('^' || client_id::text
    || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(m4a|webm)$'))
);
create index voice_notes_client_id_idx on public.voice_notes (client_id);
create index voice_notes_feedback_id_idx on public.voice_notes (feedback_id);
comment on table public.voice_notes is 'Voice notes to the coach (2-minute cap). Heard only via mark_voice_note_heard.';

create table public.reflections (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- The Monday of the ISO week reflected on.
  week_start date not null check (extract(isodow from week_start) = 1),
  mood smallint check (mood between 1 and 5),
  text text check (text is null or char_length(text) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, week_start),
  check (mood is not null or text is not null)
);
comment on table public.reflections is 'The weekly reflection (from Friday), one per ISO week.';

-- ---------------------------------------------------------------------------------------------
-- Triggers (SECURITY INVOKER: current_user names the API role, and they read only what the
-- caller can read). Owner contexts (migrations, seed, tests) may set up any state the
-- constraints allow.
-- ---------------------------------------------------------------------------------------------

-- Rest days: not in the future (the latest date anywhere, as for ticks) nor more than a week back,
-- and within the weekly allowance. Concurrent requests for one client queue on a lock, so two
-- devices can't both take the last rest day of a week.
create function app.rest_days_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowance smallint;
  taken int;
begin
  if current_user not in ('authenticated', 'service_role') then
    return new;
  end if;
  if current_user = 'authenticated' and (new.client_id is distinct from (select auth.uid()) or not app.i_can_log()) then
    return new; -- RLS refuses it.
  end if;
  -- A replay of a day already taken is a duplicate (23505, or nothing with ON CONFLICT DO NOTHING),
  -- not a used allowance or a date out of range.
  if exists (select 1 from public.rest_days r where r.client_id = new.client_id and r.local_date = new.local_date) then
    return new;
  end if;
  if new.local_date > app.latest_today() or new.local_date < current_date - 7 then
    raise exception 'a rest day is for today or the past week' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rest_days:' || new.client_id::text, 0));
  if exists (select 1 from public.rest_days r where r.client_id = new.client_id and r.local_date = new.local_date) then
    return new;
  end if;
  select s.rest_days_per_week into allowance from public.client_settings s where s.client_id = new.client_id;
  -- ISO weeks by arithmetic, not date_trunc, which depends on the session's TimeZone.
  select count(*) into taken from public.rest_days r
   where r.client_id = new.client_id
     and r.local_date - (extract(isodow from r.local_date)::int - 1)
       = new.local_date - (extract(isodow from new.local_date)::int - 1);
  if taken >= coalesce(allowance, 2) then
    raise exception 'the rest days for that week are used' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger rest_days_guard before insert on public.rest_days
  for each row execute function app.rest_days_guard();

-- Feedback: on the client's own tick, in an active programme; identity columns never change.
create function app.feedback_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.completion_id, new.client_id, new.client_generated_id)
       is distinct from (old.completion_id, old.client_id, old.client_generated_id) then
      raise exception 'only a feedback''s mood and note change' using errcode = '23514';
    end if;
    return new;
  end if;
  if current_user in ('authenticated', 'service_role') and not exists (
    select 1 from public.completions c
      join public.programme_items i on i.id = c.programme_item_id
      join public.programmes p on p.id = i.programme_id
     where c.id = new.completion_id and c.client_id = new.client_id and p.status = 'active') then
    raise exception 'that tick isn''t yours to describe' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger feedback_guard before insert or update on public.feedback
  for each row execute function app.feedback_guard();

-- Voice notes: a feedback they belong to is the client's own; nothing changes afterwards except
-- heard_by_coach_at (set once, by mark_voice_note_heard as the owner) and the feedback link being
-- cleared when its feedback goes.
create function app.voice_notes_guard() returns trigger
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
  -- Free-tier storage (£0): at most 20 voice notes a day per client (queued per client, so parallel
  -- inserts can't pass it).
  if current_user in ('authenticated', 'service_role') then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('voice_notes:' || new.client_id::text, 0));
  end if;
  if current_user in ('authenticated', 'service_role') and (
    select count(*) from public.voice_notes v
     where v.client_id = new.client_id and v.created_at > now() - interval '1 day') >= 20 then
    raise exception 'that''s enough voice notes for today' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger voice_notes_guard before insert or update on public.voice_notes
  for each row execute function app.voice_notes_guard();

-- Reflections: for this week or an earlier one; the week never changes.
create function app.reflections_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.client_id, new.week_start) is distinct from (old.client_id, old.week_start) then
      raise exception 'a reflection stays with its week' using errcode = '23514';
    end if;
    new.updated_at := now();
    return new;
  end if;
  if current_user in ('authenticated', 'service_role')
     and (new.week_start > app.latest_today() or new.week_start < current_date - 13) then
    raise exception 'a reflection is for this week or last' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger reflections_guard before insert or update on public.reflections
  for each row execute function app.reflections_guard();

-- The first folder of an object name as a client id, or null when it isn't a uuid.
create function app.voice_note_owner(object_name text) returns uuid
language sql immutable
set search_path = ''
as $$
  select case when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
              then left(object_name, 36)::uuid end
$$;
grant execute on function app.voice_note_owner(text) to authenticated, service_role;

-- The caller still has the file at this path in their own folder. SECURITY DEFINER so the
-- voice_notes delete policy can ask without recursing through the storage policies (which read
-- voice_notes); it answers only for the caller's own folder.
create function app.my_voice_note_file_exists(path text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from storage.objects o
                  where o.bucket_id = 'voice-notes' and o.name = my_voice_note_file_exists.path
                    and app.voice_note_owner(o.name) = (select auth.uid()))
$$;
comment on function app.my_voice_note_file_exists(text) is 'rpc: policy helper (caller''s own voice-note file exists)';
revoke all on function app.my_voice_note_file_exists(text) from public;
grant execute on function app.my_voice_note_file_exists(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Privileges (row privileges only; no TRUNCATE, see 20261215000000)
-- ---------------------------------------------------------------------------------------------

revoke all on public.rest_days, public.feedback, public.voice_notes, public.reflections from anon, authenticated;
grant select, delete on public.rest_days, public.feedback, public.voice_notes, public.reflections to authenticated;
grant insert (client_id, local_date) on public.rest_days to authenticated;
grant insert (completion_id, client_id, mood, note, client_generated_id) on public.feedback to authenticated;
grant update (mood, note) on public.feedback to authenticated;
grant insert (feedback_id, client_id, storage_path, duration_sec, mime_type, client_generated_id)
  on public.voice_notes to authenticated;
grant insert (client_id, week_start, mood, text) on public.reflections to authenticated;
grant update (mood, text) on public.reflections to authenticated;
revoke all on sequence public.feedback_id_seq, public.voice_notes_id_seq, public.reflections_id_seq
  from anon, authenticated, service_role;
grant select, insert, update, delete on public.rest_days, public.feedback, public.voice_notes, public.reflections
  to service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------

alter table public.rest_days enable row level security;
alter table public.feedback enable row level security;
alter table public.voice_notes enable row level security;
alter table public.reflections enable row level security;

create policy rest_days_select_self on public.rest_days for select to authenticated
  using (client_id = (select auth.uid()));
create policy rest_days_insert_self on public.rest_days for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_can_log()));
create policy rest_days_delete_self on public.rest_days for delete to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log()));
create policy rest_days_select_coach on public.rest_days for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_health(client_id));

create policy feedback_select_self on public.feedback for select to authenticated
  using (client_id = (select auth.uid()));
create policy feedback_insert_self on public.feedback for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_can_log()));
-- Changing or removing how a tick felt only while its programme is active, like the tick itself.
create policy feedback_update_self on public.feedback for update to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log())
         and exists (select 1 from public.completions c
                       join public.programme_items i on i.id = c.programme_item_id
                       join public.programmes p on p.id = i.programme_id
                      where c.id = feedback.completion_id and p.status = 'active'))
  with check (client_id = (select auth.uid()));
create policy feedback_delete_self on public.feedback for delete to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log())
         and exists (select 1 from public.completions c
                       join public.programme_items i on i.id = c.programme_item_id
                       join public.programmes p on p.id = i.programme_id
                      where c.id = feedback.completion_id and p.status = 'active'));
create policy feedback_select_coach on public.feedback for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_health(client_id));

-- No update policy: heard_by_coach_at moves only through mark_voice_note_heard.
create policy voice_notes_select_self on public.voice_notes for select to authenticated
  using (client_id = (select auth.uid()));
create policy voice_notes_insert_self on public.voice_notes for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_can_send_voice_notes()));
-- A client can always remove their own voice notes (withdrawing is as easy as giving): the file
-- first, then the row, so no file outlives its row (or the daily cap).
create policy voice_notes_delete_self on public.voice_notes for delete to authenticated
  using (client_id = (select auth.uid()) and not app.my_voice_note_file_exists(storage_path));
create policy voice_notes_select_coach on public.voice_notes for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_voice_notes(client_id));

create policy reflections_select_self on public.reflections for select to authenticated
  using (client_id = (select auth.uid()));
create policy reflections_insert_self on public.reflections for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_can_log()));
create policy reflections_update_self on public.reflections for update to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log()))
  with check (client_id = (select auth.uid()));
create policy reflections_delete_self on public.reflections for delete to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log()));
create policy reflections_select_coach on public.reflections for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_health(client_id));

-- ---------------------------------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------------------------------

-- The coach (AAL2) marks a voice note heard (brief §6: RLS can't limit a write to one column).
-- Only a note they may read; the first time counts, later calls change nothing.
create function public.mark_voice_note_heard(note_id bigint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  select v.client_id into owner from public.voice_notes v where v.id = note_id;
  if owner is null or not app.is_coach() or not app.coach_reads_voice_notes(owner) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.voice_notes set heard_by_coach_at = now() where id = note_id and heard_by_coach_at is null;
end
$$;
comment on function public.mark_voice_note_heard(bigint) is 'rpc: coach marks a voice note heard';
revoke all on function public.mark_voice_note_heard(bigint) from public;
grant execute on function public.mark_voice_note_heard(bigint) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Storage: the private voice-notes bucket, {client_id}/{uuid}.{m4a|webm} (brief §6, §8).
-- 2 minutes at up to 64 kbps is under 1 MB; the cap leaves room for container overhead.
-- Clients upload and remove their own while they may log; the coach reads through the same
-- consent rule as the rows. Signed URLs (≤ 10 minutes) are made by the app with the caller's own
-- session, so these policies decide who can get one.
-- ---------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice-notes', 'voice-notes', false, 2097152, array['audio/mp4', 'audio/webm']);


-- Every file has its voice_notes row, made first (rls-auditor H1 on the logging PR): a client
-- uploads only to the path of their own unheard row from the last hour, and the coach reads a file
-- only through a row they may read (voice_notes RLS checks coaching and both consents). So no file
-- without a row is readable or even writable, and storage can't fill up with orphans.
create policy voice_notes_objects_insert_self on storage.objects for insert to authenticated
  with check (bucket_id = 'voice-notes' and app.voice_note_owner(name) = (select auth.uid())
              and (select app.i_can_send_voice_notes())
              and exists (select 1 from public.voice_notes v
                           where v.storage_path = name and v.client_id = (select auth.uid())
                             and v.heard_by_coach_at is null and v.created_at > now() - interval '1 hour'));
create policy voice_notes_objects_select_self on storage.objects for select to authenticated
  using (bucket_id = 'voice-notes' and app.voice_note_owner(name) = (select auth.uid()));
create policy voice_notes_objects_delete_self on storage.objects for delete to authenticated
  using (bucket_id = 'voice-notes' and app.voice_note_owner(name) = (select auth.uid()));
create policy voice_notes_objects_select_coach on storage.objects for select to authenticated
  using (bucket_id = 'voice-notes' and (select app.is_coach())
         and exists (select 1 from public.voice_notes v where v.storage_path = name));

-- An account goes only after its voice-note files (rls-auditor H3): storage rows have no foreign
-- key to the user and SQL can't delete them, so delete-account and retention remove the
-- {client_id}/ files through the Storage API first, and this stops anything that skips that step.
create function app.profiles_keep_files() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from storage.objects o
              where o.bucket_id = 'voice-notes' and o.name like old.id::text || '/%') then
    raise exception 'remove this person''s voice-note files (Storage API) before the account'
      using errcode = '42501';
  end if;
  return old;
end
$$;
revoke execute on function app.profiles_keep_files() from public;
create trigger profiles_keep_files before delete on public.profiles
  for each row execute function app.profiles_keep_files();
