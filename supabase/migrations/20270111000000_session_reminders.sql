-- session-reminders (brief §9): a session's reminders, 24 hours and 1 hour before, claimed in the
-- notification log before anything is sent (DECISIONS 2026-12-22).
--
-- Who: the client, by email (to their sign-in address) and, with Gentle reminders on, by push; the
-- coach, by push, on the devices they saved. Only a session still scheduled, whose link is still
-- there (not deleted) and still open (invited, active or paused). Sessions aren't health data, so
-- consent doesn't hide them (as on Sessions).
--
-- When: the 24-hour reminder in the hour from 24 hours before (a later run within that hour still
-- sends it, never earlier or later); the 1-hour one from an hour before until 10 minutes before (runs
-- every 15 minutes, so one always falls inside). A session booked or moved after its window passed
-- gets no reminder for that window. A session moved in place (a manual one, by the coach, or a
-- Calendly time change applied to the same row) has its reminders re-armed, so they go out again for
-- the new time; a Calendly reschedule is a new session, with reminders of its own, and the old one is
-- superseded, so no more of its reminders go out. Each reminder expires when the session starts (the
-- push's time to live).

-- The reminders due at `at_time`, claimed: each is written to notification_log first (one already
-- claimed is skipped: the log keeps one per person, kind and session), then returned with what the
-- sender needs. At most `max_rows` (1–1000) a call; the rest are claimed by the next call. The
-- service role only (session-reminders).
create function public.claim_session_reminders(at_time timestamptz default now(), max_rows integer default 200)
returns table (user_id uuid, kind text, session_id uuid, role text, locale text, timezone text,
               starts_at timestamptz, meeting_url text, name text, with_name text, email text, devices jsonb)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due_sessions as (
    select s.id, s.coach_id, s.client_id, s.starts_at, s.meeting_url,
           case when claim_session_reminders.at_time >= s.starts_at - interval '24 hours'
                 and claim_session_reminders.at_time < s.starts_at - interval '23 hours' then 'session_24h'
                when claim_session_reminders.at_time >= s.starts_at - interval '1 hour'
                 and claim_session_reminders.at_time < s.starts_at - interval '10 minutes' then 'session_1h'
           end as kind
      from public.sessions s
     where s.status = 'scheduled'
       and s.link_deleted_at is null
       -- Both windows lie between 24 hours and 10 minutes before the start (sessions_coach_starts_idx).
       and s.starts_at > claim_session_reminders.at_time + interval '10 minutes'
       and s.starts_at <= claim_session_reminders.at_time + interval '24 hours'
       and exists (select 1 from public.coach_clients cc
                    where cc.coach_id = s.coach_id and cc.client_id = s.client_id
                      and cc.status in ('invited', 'active', 'paused'))),
  people as (
    -- The client: email always (an appointment), push only with Gentle reminders on.
    select ds.client_id as person, 'client'::text as role, ds.id as session_id, ds.kind, ds.starts_at,
           ds.meeting_url, coach.full_name as with_name, u.email::text as email,
           coalesce(st.reminders_enabled, false) as push_ok
      from due_sessions ds
      join public.profiles coach on coach.id = ds.coach_id
      join auth.users u on u.id = ds.client_id
      left join public.client_settings st on st.client_id = ds.client_id
     where ds.kind is not null
    union all
    -- The coach: push only.
    select ds.coach_id, 'coach', ds.id, ds.kind, ds.starts_at, ds.meeting_url, client.full_name, null, true
      from due_sessions ds
      join public.profiles client on client.id = ds.client_id
     where ds.kind is not null),
  due as (
    select pe.*, p.locale, p.timezone, p.full_name as name,
           case when pe.push_ok then
             (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh,
                                                  'auth', ps.auth) order by ps.saved_at desc)
                from public.push_subscriptions ps where ps.user_id = pe.person)
           end as devices
      from people pe
      join public.profiles p on p.id = pe.person),
  sendable as (
    select d.* from due d
     where (d.email is not null or d.devices is not null)
       and not exists (select 1 from public.notification_log l
                        where l.user_id = d.person and l.kind = d.kind and l.ref_id = d.session_id)
     order by d.starts_at, d.session_id, d.role
     limit greatest(1, least(coalesce(claim_session_reminders.max_rows, 200), 1000))),
  claimed as (
    insert into public.notification_log as l (user_id, kind, local_date, ref_id)
    select sd.person, sd.kind, (claim_session_reminders.at_time at time zone sd.timezone)::date, sd.session_id
      from sendable sd
    on conflict do nothing
    returning l.user_id, l.kind, l.ref_id)
  select sd.person, sd.kind, sd.session_id, sd.role, sd.locale, sd.timezone, sd.starts_at, sd.meeting_url,
         sd.name, sd.with_name, sd.email, coalesce(sd.devices, '[]'::jsonb)
    from claimed c
    join sendable sd on sd.person = c.user_id and sd.kind = c.kind and sd.session_id = c.ref_id;
end
$$;
comment on function public.claim_session_reminders(timestamptz, integer) is
  'session-reminders: claims the session reminders due now (logged before they are sent).';
revoke all on function public.claim_session_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_session_reminders(timestamptz, integer) to service_role;

-- A session moved in place: forget the reminders already sent for its old time, so the new time
-- gets its own. Definer rights: the API roles can't touch the log.
create function app.sessions_rearm_reminders() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.notification_log l where l.ref_id = new.id;
  return null;
end
$$;
comment on function app.sessions_rearm_reminders() is 'trigger: a session moved in place gets its reminders again';
revoke all on function app.sessions_rearm_reminders() from public, anon, authenticated, service_role;
create trigger sessions_rearm_reminders after update of starts_at on public.sessions
  for each row when (old.starts_at is distinct from new.starts_at)
  execute function app.sessions_rearm_reminders();

-- Every 15 minutes, between send-reminders' runs: the address and the shared secret come from Vault;
-- without them nothing is sent. Invoker rights: pg_cron runs it as postgres.
create function app.call_session_reminders() returns void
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
    url := rtrim(base, '/') || '/functions/v1/session-reminders',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end
$$;
comment on function app.call_session_reminders() is 'pg_cron: asks session-reminders to send the reminders due now.';
revoke all on function app.call_session_reminders() from public, anon, authenticated, service_role;

select cron.schedule('session-reminders', '7,22,37,52 * * * *', 'select app.call_session_reminders()');

alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('function', 'session-reminders'),
    ('email', 'invite'), ('email', 'session')));
