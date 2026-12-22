-- Retention (brief §15): a client's data goes 12 months after their coaching ends, with an export
-- reminder by email 30 days before. A daily pg_cron job calls the `retention` Edge Function, which
-- asks Postgres what is due (public.claim_retention), emails the reminders and confirms each one
-- Resend accepted (public.retention_reminder_sent), removes each departing account's voice-note files
-- through the Storage API (SQL can't delete storage objects) and then has Postgres delete the account
-- (public.retention_delete), which takes every row about the person with it, as deleting their own
-- account does. Voice notes after a withdrawn consent already go hourly (purge-voice-notes).
--
-- The rules (DECISIONS 2026-12-22 "Retention"):
-- - An ended link expires the day after 12 months from its end date (`ends_on`, the coaching's last
--   local day); a withdrawn invite, the day after 12 months from the local day it was sent. An open
--   link (invited, active, paused) never expires.
-- - A client with an open link, or a later link not yet expired, keeps their account, and their
--   expired links stay too (with one coach that can't happen; see "Before a second coach account").
-- - A client with no open link goes on the day their last link expires. One with no link at all (an
--   invite the coach deleted) goes a week after the account was made. A client who ever signed in
--   gets the reminder first, and goes no sooner than 30 local days after Resend accepted it.
-- - A sign-in account with no profile (an invite that failed half-way) goes a week after it was made.
-- - The coach's account is never touched.
--
-- The public functions read the database's clock only. The app.* versions they call take the time,
-- so pgTAP can age people; no API role can call those.

-- Export reminders, claimed before they are sent and confirmed once Resend accepted them. Only a
-- confirmed one starts the 30 days. A claim never confirmed (the send failed, the run died, the
-- answer was lost) can be claimed again 6 hours on, so the next day's run sends it again.
create table app.retention_reminders (
  client_id uuid not null references auth.users (id) on delete cascade,
  -- The day the account became due; a later due day (a new link that ended) needs a new reminder.
  due_on date not null,
  claimed_at timestamptz not null,
  sent_at timestamptz,
  primary key (client_id, due_on),
  constraint retention_reminders_sent_after_claim check (sent_at is null or sent_at >= claimed_at)
);
comment on table app.retention_reminders is
  'Retention export reminders: claimed, then confirmed sent (only a sent one starts the 30 days).';
alter table app.retention_reminders enable row level security;
-- Not exposed (the app schema isn't served) and no grant to the API roles; the policy says so too.
create policy retention_reminders_no_api on app.retention_reminders as restrictive for all to authenticated
  using (false) with check (false);
revoke all on app.retention_reminders from public, anon, authenticated, service_role;

-- The first local day a link may be deleted, or null while it is open.
create function app.link_expires_on(status text, ends_on date, invited_at timestamptz, tz text) returns date
language sql immutable
set search_path = ''
as $$
  select case status
           when 'ended' then (ends_on + interval '12 months' + interval '1 day')::date
           when 'withdrawn' then ((invited_at at time zone tz)::date + interval '12 months' + interval '1 day')::date
         end
$$;
comment on function app.link_expires_on(text, date, timestamptz, text) is
  'Retention: the first local day an ended or withdrawn link may be deleted (null while open).';
revoke all on function app.link_expires_on(text, date, timestamptz, text) from public, anon, authenticated, service_role;

-- Every client account and where it stands at `at_time`: its local day, the day it becomes due
-- (null while it has an open link), whether it needs a reminder (it was ever signed in to), when
-- that reminder was confirmed sent, and whether it may go now (never null).
create function app.retention_plan(at_time timestamptz)
returns table (client_id uuid, today date, due_on date, needs_reminder boolean, reminded_at timestamptz,
               deletable boolean)
language sql stable
set search_path = ''
as $$
  with people as (
    select p.id, p.timezone, (at_time at time zone p.timezone)::date as today,
           (p.created_at at time zone p.timezone)::date as made_on, u.last_sign_in_at is not null as signed_in
      from public.profiles p
      join auth.users u on u.id = p.id
     where p.role = 'client'),
  links as (
    select cc.client_id,
           bool_or(cc.status in ('invited', 'active', 'paused')) as open,
           max(app.link_expires_on(cc.status, cc.ends_on, cc.invited_at, pe.timezone)) as last_expiry
      from public.coach_clients cc
      join people pe on pe.id = cc.client_id
     group by cc.client_id),
  due as (
    select pe.id, pe.timezone, pe.today, pe.signed_in,
           case when l.client_id is null then (pe.made_on + 7)
                when not l.open then l.last_expiry end as due_on
      from people pe
      left join links l on l.client_id = pe.id)
  select d.id, d.today, d.due_on, d.signed_in, r.sent_at,
         coalesce(d.due_on is not null and d.today >= d.due_on
                  -- 30 of the client's own days after the reminder went: the day the email named.
                  and (not d.signed_in or (r.sent_at at time zone d.timezone)::date + 30 <= d.today), false)
    from due d
    left join app.retention_reminders r on r.client_id = d.id and r.due_on = d.due_on and r.sent_at is not null
$$;
comment on function app.retention_plan(timestamptz) is
  'Retention: each client account''s due day, reminder and whether it may be deleted at that time.';
revoke all on function app.retention_plan(timestamptz) from public, anon, authenticated, service_role;

-- A sign-in account with no profile, a week old: an invite that failed after making it.
create function app.retention_orphan(target uuid, at_time timestamptz) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from auth.users u
                  where u.id = target and u.created_at < at_time - interval '7 days'
                    and not exists (select 1 from public.profiles p where p.id = u.id))
$$;
comment on function app.retention_orphan(uuid, timestamptz) is
  'Retention: a sign-in account with no profile, made more than a week before that time.';
revoke all on function app.retention_orphan(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Whether an account may go at `at_time`: a week-old profile-less account, or a client the plan says
-- may go.
create function app.retention_may_delete(target uuid, at_time timestamptz) returns boolean
language sql stable
set search_path = ''
as $$
  select app.retention_orphan(target, at_time)
      or exists (select 1 from app.retention_plan(at_time) pl where pl.client_id = target and pl.deletable)
$$;
comment on function app.retention_may_delete(uuid, timestamptz) is
  'Retention: whether an account may be deleted at that time.';
revoke all on function app.retention_may_delete(uuid, timestamptz) from public, anon, authenticated, service_role;

-- What the daily run does at `at_time`:
-- 1. claims at most 20 reminders due (from 30 days before the due day, to anyone who ever signed in,
--    not yet confirmed for that due day, and not claimed in the last 6 hours), with the day the
--    account will go (action 'remind'). Twenty a day leaves the free email allowance for sign-in
--    codes, which the reminded need to download their data; a backlog takes a few days.
-- 2. names at most `max_rows` (1–200) accounts of each kind that may go now (action 'delete'), for
--    the Edge Function to remove their files and then call retention_delete.
create function app.retention_claim(at_time timestamptz, max_rows integer)
returns table (action text, user_id uuid, email text, locale text, name text, due_on date, delete_on date)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  lim integer := greatest(1, least(coalesce(max_rows, 50), 200));
begin
  return query
  with plan as (select * from app.retention_plan(retention_claim.at_time)),
  sendable as (
    select pl.client_id, pl.due_on, pl.today from plan pl
     where pl.needs_reminder and pl.due_on is not null and pl.today >= pl.due_on - 30
       and not exists (select 1 from app.retention_reminders r
                        where r.client_id = pl.client_id and r.due_on = pl.due_on
                          and (r.sent_at is not null or r.claimed_at > retention_claim.at_time - interval '6 hours'))
     order by pl.due_on, pl.client_id
     limit least(lim, 20)),
  -- A concurrent run waits on the row, then finds it claimed and takes nothing.
  claimed as (
    insert into app.retention_reminders as r (client_id, due_on, claimed_at)
    select s.client_id, s.due_on, retention_claim.at_time from sendable s
    on conflict (client_id, due_on) do update set claimed_at = excluded.claimed_at
     where r.sent_at is null and r.claimed_at <= excluded.claimed_at - interval '6 hours'
    returning r.client_id, r.due_on)
  select 'remind'::text, c.client_id, u.email::text, p.locale, p.full_name, s.due_on,
         greatest(s.due_on, s.today + 30)
    from claimed c
    join sendable s on s.client_id = c.client_id and s.due_on = c.due_on
    join public.profiles p on p.id = c.client_id
    join auth.users u on u.id = c.client_id;

  return query
  (select 'delete'::text, pl.client_id, null::text, null::text, null::text, pl.due_on, pl.today
     from app.retention_plan(retention_claim.at_time) pl
    where pl.deletable
    order by pl.due_on, pl.client_id
    limit lim)
  union all
  (select 'delete'::text, u.id, null::text, null::text, null::text, null::date, null::date
     from auth.users u
    where app.retention_orphan(u.id, retention_claim.at_time)
    order by u.created_at, u.id
    limit lim);
end
$$;
comment on function app.retention_claim(timestamptz, integer) is
  'Retention: claims the export reminders due and names the accounts that may go, at that time.';
revoke all on function app.retention_claim(timestamptz, integer) from public, anon, authenticated, service_role;

-- Marks a claimed reminder sent (Resend accepted it) at `at_time`: the 30 days start then.
create function app.retention_reminder_sent(target uuid, due_on date, at_time timestamptz) returns void
language sql
set search_path = ''
as $$
  update app.retention_reminders r set sent_at = at_time
   where r.client_id = target and r.due_on = retention_reminder_sent.due_on and r.sent_at is null
     and r.claimed_at <= at_time
$$;
comment on function app.retention_reminder_sent(uuid, date, timestamptz) is
  'Retention: confirms a claimed export reminder was sent at that time.';
revoke all on function app.retention_reminder_sent(uuid, date, timestamptz) from public, anon, authenticated, service_role;

-- Deletes one account that may go at `at_time`, once its voice-note files are gone: the sign-in
-- account, and with it (cascades) the profile and every row about the person, as deleting their own
-- account does. Locks the sign-in account, then the profile (the cascade's order), and checks again
-- under the locks, so an invite or a sign-in that lands meanwhile keeps the account. False when it
-- isn't due (any more) or files remain; the next run looks again.
create function app.retention_delete(target uuid, at_time timestamptz) returns boolean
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
              where o.bucket_id = 'voice-notes' and o.name like target::text || '/%') then
    return false;
  end if;
  delete from auth.users u where u.id = target;
  return true;
end
$$;
comment on function app.retention_delete(uuid, timestamptz) is
  'Retention: deletes an account that may go at that time, once its voice-note files are gone.';
revoke all on function app.retention_delete(uuid, timestamptz) from public, anon, authenticated, service_role;

-- The service role's calls, by the database's clock. Definer rights: they read every client and
-- delete accounts as their owner; only the service role may call them.
create function public.claim_retention(max_rows integer default 50)
returns table (action text, user_id uuid, email text, locale text, name text, due_on date, delete_on date)
language sql security definer
set search_path = ''
as $$
  select * from app.retention_claim(now(), max_rows)
$$;
comment on function public.claim_retention(integer) is
  'retention: claims export reminders due now and names the accounts that may go now.';
revoke all on function public.claim_retention(integer) from public, anon, authenticated;
grant execute on function public.claim_retention(integer) to service_role;

create function public.retention_reminder_sent(target uuid, due_on date) returns void
language sql security definer
set search_path = ''
as $$
  select app.retention_reminder_sent(target, due_on, now())
$$;
comment on function public.retention_reminder_sent(uuid, date) is
  'retention: confirms that an export reminder was accepted for sending (the 30 days start now).';
revoke all on function public.retention_reminder_sent(uuid, date) from public, anon, authenticated;
grant execute on function public.retention_reminder_sent(uuid, date) to service_role;

-- A reminder that couldn't be sent gives its claim back (only an unconfirmed one), so the next run
-- tries again.
create function public.retention_reminder_failed(target uuid, due_on date) returns void
language sql security definer
set search_path = ''
as $$
  delete from app.retention_reminders r
   where r.client_id = target and r.due_on = retention_reminder_failed.due_on and r.sent_at is null
$$;
comment on function public.retention_reminder_failed(uuid, date) is
  'retention: gives back the claim of an export reminder that could not be sent.';
revoke all on function public.retention_reminder_failed(uuid, date) from public, anon, authenticated;
grant execute on function public.retention_reminder_failed(uuid, date) to service_role;

-- Asked before an account's files are removed, so an invite since the claim keeps its voice notes
-- too (retention_delete asks again under its locks).
create function public.retention_may_delete(target uuid) returns boolean
language sql security definer
set search_path = ''
as $$
  select app.retention_may_delete(target, now())
$$;
comment on function public.retention_may_delete(uuid) is
  'retention: whether an account may be deleted now (checked before its files are removed).';
revoke all on function public.retention_may_delete(uuid) from public, anon, authenticated;
grant execute on function public.retention_may_delete(uuid) to service_role;

create function public.retention_delete(target uuid) returns boolean
language sql security definer
set search_path = ''
as $$
  select app.retention_delete(target, now())
$$;
comment on function public.retention_delete(uuid) is
  'retention: deletes an account that may go now, once its voice-note files are gone.';
revoke all on function public.retention_delete(uuid) from public, anon, authenticated;
grant execute on function public.retention_delete(uuid) to service_role;

-- Daily at a quiet minute: the address and the shared secret come from Vault; without them nothing
-- runs. Invoker rights: pg_cron runs it as postgres, its owner.
create function app.call_retention() returns void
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
    url := rtrim(base, '/') || '/functions/v1/retention',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end
$$;
comment on function app.call_retention() is
  'pg_cron: asks retention to send export reminders and delete accounts past retention.';
revoke all on function app.call_retention() from public, anon, authenticated, service_role;

select cron.schedule('retention', '43 2 * * *', 'select app.call_retention()');

-- The function's calls and its emails count towards the coach's usage panel.
alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('function', 'session-reminders'),
    ('function', 'retention'),
    ('email', 'invite'), ('email', 'session'), ('email', 'retention')));
