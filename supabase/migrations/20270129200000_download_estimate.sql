-- Downloads this month, estimated (DECISIONS 2026-12-30). The Free plan includes 5 GB of egress a
-- month, and the app can't read Supabase's own meter without a stored access token, so it counts
-- what it hands out: each time practice-audio-url or voice-note-url signs a file, the function asks
-- note_download to add that file's size (as Storage recorded it) to today's figure for its bucket.
-- Kept in app.usage_counts beside the calls and emails, as kind 'download': per UTC day and bucket,
-- the files signed (`count`) and their bytes (`bytes`). Never which file, which practice or who.

alter table app.usage_counts add column bytes bigint not null default 0 check (bytes >= 0);
comment on column app.usage_counts.bytes is
  'download rows: the bytes of the files signed that day (each file''s size as Storage recorded it)';

alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('function', 'session-reminders'),
    ('function', 'retention'), ('function', 'practice-audio-url'), ('function', 'coach-notify'),
    ('email', 'invite'), ('email', 'session'), ('email', 'retention'), ('email', 'coach'),
    ('download', 'practice-audio'), ('download', 'practice-video'), ('download', 'voice-notes'),
    ('download', 'video-notes')));
-- Only download rows carry bytes, and each carries some (note_usage can't count a download).
alter table app.usage_counts add constraint usage_counts_bytes_downloads check ((kind = 'download') = (bytes > 0));

-- A file just signed for someone to download: its size goes into today's figure for its bucket.
-- Edge Functions only (service role), after a successful sign. Only the buckets whose files are
-- signed are named; a file Storage doesn't know (or never sized, or empty) adds nothing. Returns the bytes
-- counted. The path is looked up and forgotten: nothing about it is kept.
create function public.note_download(bucket text, path text) returns bigint
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  today constant date := (now() at time zone 'UTC')::date;
  size bigint;
  first boolean;
begin
  if note_download.bucket is null
     or note_download.bucket not in ('practice-audio', 'practice-video', 'voice-notes', 'video-notes') then
    raise exception 'not a bucket whose files are signed' using errcode = '22023';
  end if;
  select (o.metadata ->> 'size')::bigint into size
    from storage.objects o
   where o.bucket_id = note_download.bucket and o.name = note_download.path
     and o.metadata ->> 'size' ~ '^[0-9]{1,18}$';
  if size is null or size = 0 then
    return 0;
  end if;
  insert into app.usage_counts as u (day, kind, name, count, bytes)
  values (today, 'download', note_download.bucket, 1, size)
  on conflict on constraint usage_counts_pkey
  do update set count = u.count + 1, bytes = u.bytes + excluded.bytes
  returning (xmax = 0) into first;
  if first then
    delete from app.usage_counts u where u.day < today - 400;
  end if;
  return size;
end $$;
comment on function public.note_download(text, text) is
  'service role: add a file just signed for download to today''s download estimate (its size only)';
revoke all on function public.note_download(text, text) from public, anon, authenticated;
grant execute on function public.note_download(text, text) to service_role;

-- This calendar month's downloads (UTC), rounded up to whole MiB as the other figures are, so no
-- single file shows to the byte.
create function app.downloads_this_month() returns bigint
language sql stable
set search_path = ''
as $$
  select app.whole_mib(coalesce(sum(u.bytes), 0)::bigint)
    from app.usage_counts u
   where u.kind = 'download'
     and u.day >= date_trunc('month', (now() at time zone 'UTC')::date)::date
$$;
revoke all on function app.downloads_this_month() from public, anon, authenticated, service_role;

-- The estimate for the coach's Usage page: this month's bytes (whole MiB), the files signed, and the
-- first day anything was counted (so the first month can say it began part-way). Project-wide, as
-- usage_summary: with one coach that is all theirs. A coach at AAL2 only.
create function public.download_summary()
returns table (downloads_month bigint, files_month bigint, counted_since date)
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not app.is_coach() then
    raise exception 'only a coach can read usage' using errcode = '42501';
  end if;
  return query
  select app.downloads_this_month(),
         coalesce((select sum(u.count) from app.usage_counts u
                    where u.kind = 'download'
                      and u.day >= date_trunc('month', (now() at time zone 'UTC')::date)::date), 0)::bigint,
         (select min(u.day) from app.usage_counts u where u.kind = 'download');
end $$;
comment on function public.download_summary() is
  'rpc: coach (AAL2) reads this month''s estimated downloads (whole MiB), files signed, and since when';
revoke all on function public.download_summary() from public, anon, authenticated;
grant execute on function public.download_summary() to authenticated;

-- The coach's daily summary carries the month's estimate too (as the claim finds it), so the email
-- can say so once it passes about 80% of the plan's 5 GB. Otherwise exactly as
-- 20270129100000_messages.sql left it (message alerts, unread figures); only `downloads_month` is new.
create or replace function app.coach_payload_now(coach uuid, kind text, payload jsonb, on_first_signin boolean,
                                                 on_setup_done boolean) returns jsonb
language sql stable
set search_path = ''
as $$
  with open_links as (
    select cc.client_id, app.has_health_consent(cc.client_id) as consent,
           app.unread_from(cc.coach_id, cc.client_id) as unread
      from public.coach_clients cc
     where cc.coach_id = coach_payload_now.coach and cc.status in ('invited', 'active', 'paused')),
  switch as (
    select coalesce((select s.on_message from app.coach_email_settings s where s.coach_id = coach_payload_now.coach),
                    false) as on_message),
  clients as (
    select coalesce(jsonb_agg(case when l.consent
                                   then x.v || jsonb_build_object('unheard_voice_notes',
                                          least(coalesce((x.v ->> 'unheard_voice_notes')::integer, 0), notes.n))
                                   else x.v || jsonb_build_object('health_consent', false, 'sees_logs', false,
                                                                  'days', '[]'::jsonb, 'last_active_at', null,
                                                                  'health_updated', null, 'unheard_voice_notes', 0) end
                              || jsonb_build_object('unread_messages',
                                   least(coalesce((x.v ->> 'unread_messages')::integer, 0), l.unread))
                              order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'clients', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id::text = x.v ->> 'client_id'
      cross join lateral (
        select count(*)::integer as n
          from public.voice_notes vn
         where vn.client_id = l.client_id and vn.heard_by_coach_at is null
           and app.has_consent(vn.client_id, app.note_consent(vn.mime_type))
           and not app.note_withdrawn(vn.client_id, vn.created_at, app.note_consent(vn.mime_type))
           and not app.note_expired(vn.created_at, vn.mime_type)) notes),
  events as (
    select coalesce(jsonb_agg(x.v order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'events', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id::text = x.v ->> 'client_id'
      cross join switch
     where (coach_payload_now.kind = 'digest' and x.v ->> 'kind' <> 'message')
        or (x.v ->> 'kind' = 'first_signin' and coach_payload_now.on_first_signin)
        or (x.v ->> 'kind' = 'setup_done' and coach_payload_now.on_setup_done)
        or (coach_payload_now.kind = 'alert' and x.v ->> 'kind' = 'message' and switch.on_message and l.unread > 0))
  select case
           when coach_payload_now.kind = 'digest' and jsonb_array_length(clients.v) > 0
             then jsonb_build_object('clients', clients.v, 'events', events.v,
                                     'downloads_month', app.downloads_this_month())
           when coach_payload_now.kind = 'alert' and jsonb_array_length(events.v) > 0
             then jsonb_build_object('events', events.v)
         end
    from clients, events
$$;
comment on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) is
  'coach email updates: a queued email filtered by today''s links, consents, unread messages and switches, plus the download estimate';
revoke all on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;
