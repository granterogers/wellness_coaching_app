-- send-reminders (brief §9): who gets the daily reminder and the weekly reflection reminder now,
-- claimed in the notification log before anything is sent.
--
-- Daily: a client whose reminder time (in their own zone) passed within the last hour, who still has
-- practices left that day and hasn't rested it, gets one reminder per local date. The hour, run every
-- 15 minutes, lets a late or missed run still send it; the log keeps it to one. Weekly reflection:
-- Sunday from 18:00 local, for the hour, unless that week's reflection is written.
-- Both only while coaching is active (not paused, ended or still an invite), with health-data consent
-- (ticks and reflections need it), Gentle reminders on, no withdrawn reminders consent, and a device.
-- Coaches get neither (their session reminders come later, from session-reminders).

-- What's due on a client's days, with or without their ticks: due_items' body, the ticks read only
-- when `with_ticks`. due_items passes whether the caller may see them; claim_reminders (as owner)
-- passes true. Not reachable from the API (app schema), but granted to authenticated for due_items.
create function app.due_items_core(client uuid, from_day date, to_day date, include_ended boolean, with_ticks boolean)
returns table (day date, item_id uuid, programme_id uuid, practice_id uuid, time_of_day text, sort_order integer,
               cadence text, status text)
language sql stable
set search_path = ''
as $$
  with items as materialized (
    select i.id, i.programme_id, i.practice_id, i.time_of_day, i.sort_order, i.cadence, i.days_of_week,
           i.times_per_week, i.valid_from, i.valid_to, p.starts_on, p.ends_on
      from public.programmes p
      join public.programme_items i on i.programme_id = p.id
     where p.client_id = due_items_core.client
       and (p.status = 'active' or (due_items_core.include_ended and p.status = 'ended'))
       and p.starts_on <= due_items_core.to_day and p.ends_on >= due_items_core.from_day),
  ticks as materialized (
    select c.id, c.programme_item_id, c.scheduled_for, c.status, i.programme_id, i.practice_id, i.valid_from, i.valid_to
      from public.completions c
      join public.programme_items i on i.id = c.programme_item_id
     where due_items_core.with_ticks
       and c.client_id = due_items_core.client
       and c.scheduled_for between due_items_core.from_day - 6 and due_items_core.to_day),
  live as (
    select (due_items_core.from_day + n) as day, it.*
      from pg_catalog.generate_series(0, due_items_core.to_day - due_items_core.from_day) n
      join items it on (due_items_core.from_day + n) between it.starts_on and it.ends_on
                   and (due_items_core.from_day + n) >= it.valid_from
                   and (it.valid_to is null or (due_items_core.from_day + n) < it.valid_to)
     where due_items_core.to_day - due_items_core.from_day between 0 and 90)
  select l.day, l.id, l.programme_id, l.practice_id, l.time_of_day, l.sort_order, l.cadence, t.status
    from live l
    left join ticks t on t.programme_item_id = l.id and t.scheduled_for = l.day
   where case l.cadence
           when 'daily' then true
           when 'weekdays' then extract(isodow from l.day) <= 5
           when 'specific_days' then extract(isodow from l.day)::smallint = any (l.days_of_week)
           when 'times_per_week' then t.id is not null or (
             select count(*) from ticks t2
              where t2.programme_id = l.programme_id and t2.practice_id = l.practice_id
                and (t2.programme_item_id = l.id
                     or not daterange(t2.valid_from, t2.valid_to) && daterange(l.valid_from, l.valid_to))
                and t2.scheduled_for >= l.day - (extract(isodow from l.day)::int - 1)
                and t2.scheduled_for < l.day) < l.times_per_week
         end
$$;
revoke all on function app.due_items_core(uuid, date, date, boolean, boolean) from public, anon;
grant execute on function app.due_items_core(uuid, date, date, boolean, boolean) to authenticated;

create or replace function app.due_items(client uuid, from_day date, to_day date, include_ended boolean)
returns table (day date, item_id uuid, programme_id uuid, practice_id uuid, time_of_day text, sort_order integer,
               cadence text, status text)
language sql stable
set search_path = ''
as $$
  select * from app.due_items_core(due_items.client, due_items.from_day, due_items.to_day, due_items.include_ended,
                                   (select app.sees_logs(due_items.client)))
$$;

-- The reminders due at `at_time`, claimed: each is written to notification_log first (a reminder
-- another run already claimed is skipped), then returned with the person's language, what's left
-- and their devices. At most `max_rows` (1–1000) a call; the rest are claimed by the next call.
-- Also clears log rows nothing will read again. The service role only (send-reminders).
create function public.claim_reminders(at_time timestamptz default now(), max_rows integer default 500)
returns table (user_id uuid, kind text, local_date date, locale text, left_count integer, devices jsonb)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  delete from public.notification_log l
   where (l.ref_id is null and l.local_date < (claim_reminders.at_time at time zone 'UTC')::date - 14)
      or (l.ref_id is not null and l.sent_at < claim_reminders.at_time - interval '30 days');

  return query
  with people as (
    select p.id, p.locale, p.timezone, p.reminder_time, (claim_reminders.at_time at time zone p.timezone) as local_now
      from public.profiles p
      join public.client_settings s on s.client_id = p.id and s.reminders_enabled
     where p.role = 'client'
       and exists (select 1 from public.coach_clients cc where cc.client_id = p.id and cc.status = 'active')
       and exists (select 1 from public.push_subscriptions ps where ps.user_id = p.id)
       and app.has_health_consent(p.id)
       and coalesce((select c.granted from public.consents c where c.user_id = p.id and c.kind = 'reminders'
                      order by c.id desc limit 1), true)),
  daily as (
    select pe.id, 'daily'::text as kind, d.day, pe.locale,
           (select count(*)::integer from app.due_items_core(pe.id, d.day, d.day, false, true) x where x.status is null) as left_count
      from people pe
      cross join lateral (values (pe.local_now::date), (pe.local_now::date - 1)) d(day)
     where pe.reminder_time is not null
       and ((d.day + pe.reminder_time) at time zone pe.timezone) <= claim_reminders.at_time
       and claim_reminders.at_time < ((d.day + pe.reminder_time) at time zone pe.timezone) + interval '1 hour'
       and not exists (select 1 from public.rest_days r where r.client_id = pe.id and r.local_date = d.day)),
  reflection as (
    select pe.id, 'reflection'::text as kind, d.day, pe.locale, 0 as left_count
      from people pe
      cross join lateral (values (pe.local_now::date), (pe.local_now::date - 1)) d(day)
     where extract(isodow from d.day) = 7
       and ((d.day + time '18:00') at time zone pe.timezone) <= claim_reminders.at_time
       and claim_reminders.at_time < ((d.day + time '18:00') at time zone pe.timezone) + interval '1 hour'
       and not exists (select 1 from public.reflections f where f.client_id = pe.id and f.week_start = d.day - 6)),
  due as (
    select * from (select * from daily where daily.left_count > 0 union all select * from reflection) d
     where not exists (select 1 from public.notification_log l
                        where l.user_id = d.id and l.kind = d.kind and l.local_date = d.day and l.ref_id is null)
     order by d.id, d.kind
     limit greatest(1, least(coalesce(claim_reminders.max_rows, 500), 1000))),
  claimed as (
    insert into public.notification_log as l (user_id, kind, local_date)
    select due.id, due.kind, due.day from due
    on conflict do nothing
    returning l.user_id, l.kind, l.local_date)
  select c.user_id, c.kind, c.local_date, due.locale, due.left_count,
         (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)
                           order by ps.saved_at desc)
            from public.push_subscriptions ps where ps.user_id = c.user_id)
    from claimed c
    join due on due.id = c.user_id and due.kind = c.kind and due.day = c.local_date;
end
$$;
comment on function public.claim_reminders(timestamptz, integer) is
  'send-reminders: claims the daily and weekly reflection reminders due now (logged before they are sent).';
revoke all on function public.claim_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_reminders(timestamptz, integer) to service_role;

-- Every 15 minutes (at quiet minutes), like purge-voice-notes: the function's address and the shared
-- secret come from Vault; without them nothing is sent. Invoker rights: pg_cron runs it as postgres.
create function app.call_send_reminders() returns void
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
    url := rtrim(base, '/') || '/functions/v1/send-reminders',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end
$$;
comment on function app.call_send_reminders() is 'pg_cron: asks send-reminders to send the reminders due now.';
revoke all on function app.call_send_reminders() from public, anon, authenticated, service_role;

select cron.schedule('send-reminders', '4,19,34,49 * * * *', 'select app.call_send_reminders()');

-- The usage panel counts its calls like every function's.
alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('email', 'invite')));
