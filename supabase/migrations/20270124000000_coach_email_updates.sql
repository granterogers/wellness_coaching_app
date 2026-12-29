-- Email updates for the coach (DECISIONS 2026-12-29): a daily summary of their clients, and an alert
-- when a client signs in for the first time or finishes setting up, sent by coach-notify to an
-- address the coach chose and confirmed. Off until the coach turns them on, in the coach area.
--
-- Tables (app schema: not served, no grant to the API roles; the policies say so too):
--   coach_email_settings  one row per coach: the confirmed address, an address waiting for its code
--                         (only the code's SHA-256 is kept), the switches, and when the last summary
--                         was queued. Read and changed only through the RPCs below, by the coach at
--                         AAL2 (the code itself only by the service role, to email it).
--   coach_events          a client's first sign-in and finished setup, once per link, written by
--                         triggers; the alerts and the summary's "new since yesterday" read them.
--   coach_outbox          what coach-notify sends next: queued by pg_cron, claimed (deleted) by the
--                         function before it sends, so a retried or overlapping run never sends twice.
--
-- The summary reads the roster as the coach does: pg_cron (as postgres) takes the authenticated role
-- with the coach's identity at AAL2 and reads coach_client_summary, sessions and consents through
-- RLS, so consent, link status and the ended-link window decide exactly as in the coach area. Its
-- facts stay minimal: first name, practices done yesterday, last active, the roster's practice and
-- activity flags (worked out by coach-notify with src/shared/flags.ts), unheard notes and today's
-- sessions. Never a feeling, a note, a screening answer, a consent or any free text. What is claimed
-- is filtered again as things stand then (links, consent, switches; 30 minutes at most in the queue).

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

-- An address the emails may go to: lower case, plain ASCII (an allow-list, not a full RFC 5322
-- parser), a local part of at most 64 characters and a domain with a dot, 254 at most.
create function app.plain_email(addr text) returns boolean
language sql immutable
set search_path = ''
as $$
  select addr is not null and char_length(addr) <= 254
     and addr ~ '^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$'
$$;
comment on function app.plain_email(text) is 'coach email updates: an address in the allowed shape';
revoke all on function app.plain_email(text) from public, anon, authenticated, service_role;

create table app.coach_email_settings (
  coach_id uuid primary key references public.profiles (id) on delete cascade,
  -- Where the emails go: the coach's sign-in address, or another one confirmed with a code.
  address text check (address is null or app.plain_email(address)),
  -- Another address waiting for its code: nothing is sent there but the code.
  pending_address text check (pending_address is null or app.plain_email(pending_address)),
  pending_requested_at timestamptz,
  -- SHA-256 of "<coach id>:<code>": six digits, for 15 minutes, five tries.
  code_hash bytea check (code_hash is null or octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  code_attempts smallint not null default 0 check (code_attempts between 0 and 5),
  -- At most five codes an hour, and ten a day (UTC): Resend's 100 a day is shared with the clients'
  -- sign-in codes, and ten a day keeps guessing hopeless (50 tries a day at most, of a million).
  codes_sent smallint not null default 0 check (codes_sent between 0 and 5),
  codes_window_from timestamptz,
  codes_today smallint not null default 0 check (codes_today between 0 and 10),
  codes_day date,
  daily_digest boolean not null default false,
  -- The coach's local time (their profile's zone), to the minute.
  digest_time time(0) not null default '07:30',
  on_first_signin boolean not null default false,
  on_setup_done boolean not null default false,
  -- The coach's local date of the last summary queued, and when.
  last_digest_on date,
  last_digest_at timestamptz,
  -- At most one alert an hour and eight a (local) day; the rest wait for the next run allowed, or
  -- go in the next summary's "New since your last summary".
  last_alert_at timestamptz,
  alerts_today smallint not null default 0 check (alerts_today between 0 and 8),
  alerts_day date,
  -- At most five test emails a day (UTC).
  tests_sent smallint not null default 0 check (tests_sent between 0 and 5),
  tests_day date,
  updated_at timestamptz not null default now(),
  check ((code_hash is null) = (code_expires_at is null)),
  check (code_hash is null or pending_address is not null),
  check ((pending_address is null) = (pending_requested_at is null))
);
comment on table app.coach_email_settings is
  'The coach''s email updates: address, switches; read and changed through RPCs only.';

create table app.coach_events (
  id bigint generated always as identity primary key,
  coach_id uuid not null,
  client_id uuid not null,
  kind text not null check (kind in ('first_signin', 'setup_done')),
  occurred_at timestamptz not null default now(),
  -- When an alert carried it (null: not yet, or the alert was off).
  alerted_at timestamptz,
  -- Gone with the link (a deleted invite, retention) or either account.
  foreign key (coach_id, client_id) references public.coach_clients (coach_id, client_id) on delete cascade,
  -- Once per link.
  unique (coach_id, client_id, kind)
);
create index coach_events_pending_idx on app.coach_events (coach_id, occurred_at) where alerted_at is null;
comment on table app.coach_events is 'A client''s first sign-in and finished setup, once per link (coach email updates).';

create table app.coach_outbox (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('digest', 'alert')),
  -- The coach's local date it is about.
  local_date date not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  queued_at timestamptz not null default now()
);
comment on table app.coach_outbox is 'Coach emails queued by pg_cron and claimed (deleted) by coach-notify before sending.';

alter table app.coach_email_settings enable row level security;
alter table app.coach_events enable row level security;
alter table app.coach_outbox enable row level security;
create policy coach_email_settings_no_api on app.coach_email_settings as restrictive for all to authenticated
  using (false) with check (false);
create policy coach_events_no_api on app.coach_events as restrictive for all to authenticated
  using (false) with check (false);
create policy coach_outbox_no_api on app.coach_outbox as restrictive for all to authenticated
  using (false) with check (false);
revoke all on app.coach_email_settings, app.coach_events, app.coach_outbox from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Events: first sign-in and finished setup
-- ---------------------------------------------------------------------------------------------

-- Setup is finished as onboarding counts it (src/shared/onboarding.ts): health-data consent answered,
-- and if agreed, a screening saved. Noted once per open link that is under way.
create function app.note_setup_done(client uuid) returns void
language sql volatile security definer
set search_path = ''
as $$
  insert into app.coach_events (coach_id, client_id, kind)
  select cc.coach_id, cc.client_id, 'setup_done'
    from public.coach_clients cc
   where cc.client_id = note_setup_done.client and cc.status in ('active', 'paused')
     and exists (select 1 from public.consents c where c.user_id = note_setup_done.client and c.kind = 'health_data')
     and (not app.has_health_consent(note_setup_done.client)
          or exists (select 1 from public.screenings s where s.client_id = note_setup_done.client))
  on conflict do nothing
$$;
comment on function app.note_setup_done(uuid) is 'coach email updates: notes a client''s finished setup';
revoke all on function app.note_setup_done(uuid) from public, anon, authenticated, service_role;

create function app.coach_events_first_signin() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into app.coach_events (coach_id, client_id, kind)
  values (new.coach_id, new.client_id, 'first_signin')
  on conflict do nothing;
  -- Setup can't come first today, but if it ever does, it is noted now.
  perform app.note_setup_done(new.client_id);
  return null;
end
$$;
comment on function app.coach_events_first_signin() is 'trigger: a client''s first sign-in, for the coach''s email updates';
revoke all on function app.coach_events_first_signin() from public, anon, authenticated, service_role;
create trigger coach_clients_first_signin after update of status on public.coach_clients
  for each row when (old.status = 'invited' and new.status = 'active')
  execute function app.coach_events_first_signin();

create function app.coach_events_consent() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform app.note_setup_done(new.user_id);
  return null;
end
$$;
comment on function app.coach_events_consent() is 'trigger: health-data consent answered (setup may be finished)';
revoke all on function app.coach_events_consent() from public, anon, authenticated, service_role;
create trigger consents_setup_done after insert on public.consents
  for each row when (new.kind = 'health_data')
  execute function app.coach_events_consent();

create function app.coach_events_screening() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform app.note_setup_done(new.client_id);
  return null;
end
$$;
comment on function app.coach_events_screening() is 'trigger: a screening saved (setup may be finished)';
revoke all on function app.coach_events_screening() from public, anon, authenticated, service_role;
create trigger screenings_setup_done after insert on public.screenings
  for each row execute function app.coach_events_screening();

-- ---------------------------------------------------------------------------------------------
-- The coach's RPCs (AAL2, their own row only)
-- ---------------------------------------------------------------------------------------------

-- Once the summary is turned on, its time changed or its first address confirmed after today's time has
-- passed, the first one comes at the next time, not at the next run: today counts as done.
create function app.coach_digest_starts(coach uuid) returns void
language sql volatile
set search_path = ''
as $$
  update app.coach_email_settings s
     set last_digest_on = (now() at time zone p.timezone)::date
    from public.profiles p
   where s.coach_id = coach_digest_starts.coach and p.id = s.coach_id
     and s.daily_digest and s.address is not null
     and (now() at time zone p.timezone)::time >= least(s.digest_time, time '23:45')
     and (s.last_digest_on is null or s.last_digest_on < (now() at time zone p.timezone)::date)
$$;
comment on function app.coach_digest_starts(uuid) is 'coach email updates: the first summary waits for the next time';
revoke all on function app.coach_digest_starts(uuid) from public, anon, authenticated, service_role;

-- The coach's settings, with their sign-in address, zone and language (defaults before the first save).
create function public.coach_email_settings()
returns table (address text, sign_in_address text, pending_address text, code_expires_at timestamptz,
               daily_digest boolean, digest_time time, on_first_signin boolean, on_setup_done boolean,
               timezone text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select s.address, lower(u.email::text), s.pending_address,
         case when s.code_expires_at > now() then s.code_expires_at end,
         coalesce(s.daily_digest, false), coalesce(s.digest_time, time '07:30'),
         coalesce(s.on_first_signin, false), coalesce(s.on_setup_done, false), p.timezone
    from public.profiles p
    join auth.users u on u.id = p.id
    left join app.coach_email_settings s on s.coach_id = p.id
   where p.id = (select auth.uid());
end
$$;
comment on function public.coach_email_settings() is 'rpc: the calling coach (AAL2) reads their email-update settings';
revoke all on function public.coach_email_settings() from public, anon, authenticated;
grant execute on function public.coach_email_settings() to authenticated;

-- The switches and the summary's time. Nothing is sent until an address is confirmed.
create function public.set_coach_email_settings(daily_digest boolean, digest_time time, on_first_signin boolean,
                                                on_setup_done boolean)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  was_on boolean;
  was_time time;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select s.daily_digest, s.digest_time into was_on, was_time
    from app.coach_email_settings s where s.coach_id = (select auth.uid()) for update;
  if daily_digest is null or digest_time is null or on_first_signin is null or on_setup_done is null then
    raise exception 'every setting is needed' using errcode = '22023';
  end if;
  insert into app.coach_email_settings as s (coach_id, daily_digest, digest_time, on_first_signin, on_setup_done)
  values ((select auth.uid()), set_coach_email_settings.daily_digest,
          date_trunc('minute', set_coach_email_settings.digest_time::interval)::time,
          set_coach_email_settings.on_first_signin, set_coach_email_settings.on_setup_done)
  on conflict (coach_id) do update
    set daily_digest = excluded.daily_digest, digest_time = excluded.digest_time,
        on_first_signin = excluded.on_first_signin, on_setup_done = excluded.on_setup_done, updated_at = now();
  if set_coach_email_settings.daily_digest
     and (was_on is not true
          or was_time is distinct from date_trunc('minute', set_coach_email_settings.digest_time::interval)::time) then
    perform app.coach_digest_starts((select auth.uid()));
  end if;
end
$$;
comment on function public.set_coach_email_settings(boolean, time, boolean, boolean) is
  'rpc: the calling coach (AAL2) turns their email updates on or off';
revoke all on function public.set_coach_email_settings(boolean, time, boolean, boolean) from public, anon, authenticated;
grant execute on function public.set_coach_email_settings(boolean, time, boolean, boolean) to authenticated;

-- The coach's own sign-in address, once Auth has confirmed it (every sign-in code proves it): no code
-- needed. An address Auth hasn't confirmed needs a code like any other.
create function public.use_sign_in_email_for_updates() returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  addr text;
  had text;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select lower(u.email::text) into addr
    from auth.users u where u.id = (select auth.uid()) and u.email_confirmed_at is not null;
  if not app.plain_email(addr) then
    raise exception 'no confirmed sign-in address' using errcode = '22023';
  end if;
  select s.address into had from app.coach_email_settings s where s.coach_id = (select auth.uid()) for update;
  insert into app.coach_email_settings as s (coach_id, address) values ((select auth.uid()), addr)
  on conflict (coach_id) do update
    set address = excluded.address, pending_address = null, pending_requested_at = null, code_hash = null,
        code_expires_at = null, code_attempts = 0, updated_at = now();
  if had is null then
    perform app.coach_digest_starts((select auth.uid()));
  end if;
  return addr;
end
$$;
comment on function public.use_sign_in_email_for_updates() is
  'rpc: the calling coach (AAL2) sends their email updates to their sign-in address';
revoke all on function public.use_sign_in_email_for_updates() from public, anon, authenticated;
grant execute on function public.use_sign_in_email_for_updates() to authenticated;

-- Asks for a code to confirm another address (coach-notify calls it with the coach's JWT, then has the
-- code made and emailed). The sign-in address, or the one already confirmed, needs none: 'confirmed'.
-- At most five codes an hour: 'too_many'. Otherwise the address waits for its code: 'code', with the
-- coach's id and language for coach-notify. Ten codes a day too (UTC).
create function public.request_coach_email_code(address text)
returns table (result text, coach_id uuid, locale text)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  today constant date := (now() at time zone 'UTC')::date;
  addr text := lower(btrim(request_coach_email_code.address));
  sign_in text;
  cur app.coach_email_settings%rowtype;
  n_today integer;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not app.plain_email(addr) then
    raise exception 'invalid address' using errcode = '22023';
  end if;
  -- The sign-in address only once Auth has confirmed it.
  select lower(u.email::text) into sign_in from auth.users u where u.id = me and u.email_confirmed_at is not null;
  insert into app.coach_email_settings (coach_id) values (me) on conflict do nothing;
  select * into cur from app.coach_email_settings s where s.coach_id = me for update;
  if addr = sign_in or addr = cur.address then
    update app.coach_email_settings s
       set address = addr, pending_address = null, pending_requested_at = null, code_hash = null,
           code_expires_at = null, code_attempts = 0, updated_at = now()
     where s.coach_id = me;
    if cur.address is null then
      perform app.coach_digest_starts(me);
    end if;
    return query select 'confirmed'::text, me, null::text;
    return;
  end if;
  n_today := case when cur.codes_day = today then cur.codes_today else 0 end;
  if cur.codes_window_from is null or cur.codes_window_from <= now() - interval '1 hour' then
    cur.codes_sent := 0;
    cur.codes_window_from := now();
  end if;
  if cur.codes_sent >= 5 or n_today >= 10 then
    return query select 'too_many'::text, me, null::text;
    return;
  end if;
  update app.coach_email_settings s
     set pending_address = addr, pending_requested_at = now(), code_hash = null, code_expires_at = null,
         code_attempts = 0, codes_sent = cur.codes_sent + 1, codes_window_from = cur.codes_window_from,
         codes_today = n_today + 1, codes_day = today, updated_at = now()
   where s.coach_id = me;
  return query select 'code'::text, me, p.locale from public.profiles p where p.id = me;
end
$$;
comment on function public.request_coach_email_code(text) is
  'rpc: the calling coach (AAL2) asks for a code to confirm another address for their email updates';
revoke all on function public.request_coach_email_code(text) from public, anon, authenticated;
grant execute on function public.request_coach_email_code(text) to authenticated;

-- Makes the code for an address the coach asked to confirm in the last two minutes, once: six random
-- digits, kept only as a hash, valid for 15 minutes. Returns it, with the address, for coach-notify to
-- email. The service role only.
create function public.issue_coach_email_code(coach uuid)
returns table (code text, address text, expires_at timestamptz)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  pending text;
  digits text;
begin
  select s.pending_address into pending
    from app.coach_email_settings s
   where s.coach_id = issue_coach_email_code.coach and s.pending_address is not null and s.code_hash is null
     and s.pending_requested_at > now() - interval '2 minutes'
     for update;
  if pending is null then
    return;
  end if;
  -- 32 bits from pgcrypto's strong generator, to six digits (the modulo's bias is under 0.03%).
  digits := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000))::text, 6, '0');
  update app.coach_email_settings s
     set code_hash = pg_catalog.sha256(convert_to(issue_coach_email_code.coach::text || ':' || digits, 'UTF8')),
         code_expires_at = now() + interval '15 minutes', code_attempts = 0, updated_at = now()
   where s.coach_id = issue_coach_email_code.coach;
  return query select digits, pending, now() + interval '15 minutes';
end
$$;
comment on function public.issue_coach_email_code(uuid) is
  'coach-notify: makes the code for an address the coach asked to confirm (service role only)';
revoke all on function public.issue_coach_email_code(uuid) from public, anon, authenticated;
grant execute on function public.issue_coach_email_code(uuid) to service_role;

-- The code from the email: 'confirmed' (the address now gets the emails), 'wrong', 'expired',
-- 'too_many' (five wrong tries: ask for a new code) or 'none' (no code waiting).
create function public.confirm_coach_email(code text) returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  cur app.coach_email_settings%rowtype;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into cur from app.coach_email_settings s where s.coach_id = me for update;
  if not found or cur.code_hash is null then
    return 'none';
  end if;
  if cur.code_expires_at <= now() then
    update app.coach_email_settings s set code_hash = null, code_expires_at = null, code_attempts = 0
     where s.coach_id = me;
    return 'expired';
  end if;
  if cur.code_hash = pg_catalog.sha256(convert_to(me::text || ':' || coalesce(btrim(confirm_coach_email.code), ''), 'UTF8')) then
    update app.coach_email_settings s
       set address = cur.pending_address, pending_address = null, pending_requested_at = null, code_hash = null,
           code_expires_at = null, code_attempts = 0, updated_at = now()
     where s.coach_id = me;
    if cur.address is null then
      perform app.coach_digest_starts(me);
    end if;
    return 'confirmed';
  end if;
  if cur.code_attempts + 1 >= 5 then
    update app.coach_email_settings s set code_hash = null, code_expires_at = null, code_attempts = 0
     where s.coach_id = me;
    return 'too_many';
  end if;
  update app.coach_email_settings s set code_attempts = cur.code_attempts + 1 where s.coach_id = me;
  return 'wrong';
end
$$;
comment on function public.confirm_coach_email(text) is
  'rpc: the calling coach (AAL2) confirms another address for their email updates with its code';
revoke all on function public.confirm_coach_email(text) from public, anon, authenticated;
grant execute on function public.confirm_coach_email(text) to authenticated;

-- A test email to the confirmed address (coach-notify calls it with the coach's JWT, then sends it):
-- 'ok' with the coach's id, address, language, name and the day's count; 'no_address'; or 'too_many' (five
-- a day).
create function public.coach_test_email()
returns table (result text, coach_id uuid, address text, locale text, full_name text, sent_today integer)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  today constant date := (now() at time zone 'UTC')::date;
  cur app.coach_email_settings%rowtype;
  n integer;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into cur from app.coach_email_settings s where s.coach_id = me for update;
  if not found or cur.address is null then
    return query select 'no_address'::text, me, null::text, null::text, null::text, null::integer;
    return;
  end if;
  n := case when cur.tests_day = today then cur.tests_sent else 0 end;
  if n >= 5 then
    return query select 'too_many'::text, me, null::text, null::text, null::text, null::integer;
    return;
  end if;
  update app.coach_email_settings s set tests_sent = n + 1, tests_day = today where s.coach_id = me;
  return query select 'ok'::text, me, cur.address, p.locale, p.full_name, n + 1 from public.profiles p where p.id = me;
end
$$;
comment on function public.coach_test_email() is
  'rpc: the calling coach (AAL2) asks for a test email to their confirmed address';
revoke all on function public.coach_test_email() from public, anon, authenticated;
grant execute on function public.coach_test_email() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- What goes out: queued by pg_cron, claimed by coach-notify
-- ---------------------------------------------------------------------------------------------

-- The summary's facts for one coach, read as that coach at AAL2 through RLS (the authenticated role
-- with their identity), so it says exactly what the coach area would: the roster's rows for every open
-- link, whether setup is finished (as the coach can tell: consent answered, a screening if agreed),
-- the coach's sessions with each client on the coach's `day`, and the first sign-ins and finished
-- setups since `since`. Invoker rights, callable only by its owner (pg_cron runs as postgres): it
-- changes role, so nothing else may call it. Null when the read fails (the reason is logged as a
-- code only).
create function app.coach_digest_facts(coach uuid, day date, since timestamptz) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  tz text;
  old_claims constant text := current_setting('request.jwt.claims', true);
  clients jsonb;
begin
  select p.timezone into tz from public.profiles p where p.id = coach_digest_facts.coach and p.role = 'coach';
  if tz is null then
    return null;
  end if;
  begin
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', coach_digest_facts.coach, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    set local role authenticated;
    select coalesce(jsonb_agg(jsonb_build_object(
             'client_id', s.client_id, 'full_name', s.full_name, 'timezone', s.timezone, 'status', s.status,
             'invited_at', s.invited_at, 'started_on', s.started_on, 'today', s.today,
             'programme_id', s.programme_id, 'programme_starts_on', s.programme_starts_on,
             'programme_ends_on', s.programme_ends_on, 'health_consent', s.health_consent,
             'sees_logs', s.sees_logs, 'last_active_at', s.last_active_at, 'days', s.days,
             'unheard_voice_notes', s.unheard_voice_notes, 'health_updated', s.health_updated,
             'member_since', s.member_since,
             'setup_done', s.status in ('active', 'paused')
               and exists (select 1 from public.current_consents c
                            where c.user_id = s.client_id and c.kind = 'health_data')
               and (not s.health_consent
                    or exists (select 1 from public.current_screenings x where x.client_id = s.client_id)),
             'sessions_today', coalesce((
               select jsonb_agg(se.starts_at order by se.starts_at)
                 from public.sessions se
                where se.coach_id = s.coach_id and se.client_id = s.client_id and se.status = 'scheduled'
                  and se.starts_at >= (coach_digest_facts.day::timestamp at time zone tz)
                  and se.starts_at < ((coach_digest_facts.day + 1)::timestamp at time zone tz)), '[]'::jsonb))
           order by s.full_name, s.client_id), '[]'::jsonb)
      into clients
      from public.coach_client_summary s
     where s.coach_id = coach_digest_facts.coach and s.status in ('invited', 'active', 'paused');
    reset role;
    perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
  exception when others then
    -- The block's changes, the role included, are undone. A code only: never a name.
    raise warning 'coach digest facts failed (%)', sqlstate;
    return null;
  end;
  return jsonb_build_object(
    'clients', clients,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('client_id', e.client_id, 'kind', e.kind, 'full_name', p.full_name,
                                          'occurred_at', e.occurred_at)
                       order by e.occurred_at, e.id)
        from app.coach_events e
        join public.coach_clients cc on cc.coach_id = e.coach_id and cc.client_id = e.client_id
                                    and cc.status in ('active', 'paused')
        join public.profiles p on p.id = e.client_id
       where e.coach_id = coach_digest_facts.coach and e.occurred_at > coach_digest_facts.since), '[]'::jsonb));
end
$$;
comment on function app.coach_digest_facts(uuid, date, timestamptz) is
  'pg_cron: the coach''s daily summary, read as the coach through RLS (owner only)';
revoke all on function app.coach_digest_facts(uuid, date, timestamptz) from public, anon, authenticated, service_role;

-- Queues what is due at `at_time`, for coaches with a confirmed address and a verified authenticator
-- (a coach who could not sign in to the coach area gets no summary of it):
--  * each coach's summary once per local date once their time has passed (none on a day with no open
--    link); the first sign-ins and finished setups it carries are marked as alerted, so no alert
--    repeats them;
--  * one alert per coach for the first sign-ins and finished setups of the last day not yet sent, of
--    the kinds they turned on, at most one an hour and eight a local day (the rest wait for the next
--    run allowed, or go in the next summary).
-- Also clears what nothing will send or read again. Returns how many emails are waiting. Owner only
-- (pg_cron).
create function app.queue_coach_emails(at_time timestamptz default now()) returns integer
language plpgsql volatile
set search_path = ''
as $$
declare
  c record;
  facts jsonb;
  n integer;
begin
  -- A queued email is sent within minutes or not at all (claim_coach_emails drops it after 30).
  delete from app.coach_outbox o where o.queued_at < now() - interval '30 minutes';
  delete from app.coach_events e where e.occurred_at < now() - interval '60 days';

  for c in
    select s.coach_id, s.last_digest_at, (queue_coach_emails.at_time at time zone p.timezone)::date as day
      from app.coach_email_settings s
      join public.profiles p on p.id = s.coach_id and p.role = 'coach'
     where s.daily_digest and s.address is not null
       -- A time after 23:45 counts as 23:45: the runs fall at :01, :16, :31 and :46 local in every
       -- zone (offsets are whole quarter hours), so a later one would have no run before midnight.
       and (queue_coach_emails.at_time at time zone p.timezone)::time >= least(s.digest_time, time '23:45')
       and (s.last_digest_on is null or s.last_digest_on < (queue_coach_emails.at_time at time zone p.timezone)::date)
       and exists (select 1 from auth.mfa_factors f
                    where f.user_id = s.coach_id and f.factor_type = 'totp' and f.status = 'verified')
     for update of s
  loop
    facts := app.coach_digest_facts(c.coach_id, c.day,
                                    coalesce(c.last_digest_at, queue_coach_emails.at_time - interval '1 day'));
    -- A failed read is tried again at the next run.
    continue when facts is null;
    update app.coach_email_settings s
       set last_digest_on = c.day, last_digest_at = queue_coach_emails.at_time
     where s.coach_id = c.coach_id;
    if jsonb_array_length(facts -> 'clients') > 0 then
      insert into app.coach_outbox (coach_id, kind, local_date, payload) values (c.coach_id, 'digest', c.day, facts);
      -- The summary carries them now ("New since your last summary").
      update app.coach_events e set alerted_at = queue_coach_emails.at_time
       where e.coach_id = c.coach_id and e.alerted_at is null and e.occurred_at <= queue_coach_emails.at_time;
    end if;
  end loop;

  with due as (
    select e.id, e.coach_id, e.client_id, e.kind, e.occurred_at, p.full_name,
           (queue_coach_emails.at_time at time zone cp.timezone)::date as coach_day
      from app.coach_events e
      join app.coach_email_settings s on s.coach_id = e.coach_id and s.address is not null
      join public.profiles cp on cp.id = e.coach_id and cp.role = 'coach'
      join public.coach_clients cc on cc.coach_id = e.coach_id and cc.client_id = e.client_id
                                  and cc.status in ('active', 'paused')
      join public.profiles p on p.id = e.client_id
     where e.alerted_at is null
       and e.occurred_at > queue_coach_emails.at_time - interval '1 day'
       and e.occurred_at <= queue_coach_emails.at_time
       and ((e.kind = 'first_signin' and s.on_first_signin) or (e.kind = 'setup_done' and s.on_setup_done))
       -- One an hour: 55 minutes, so the run an hour on (they fall 15 minutes apart) is allowed.
       and (s.last_alert_at is null or s.last_alert_at <= queue_coach_emails.at_time - interval '55 minutes')
       and (s.alerts_day is distinct from (queue_coach_emails.at_time at time zone cp.timezone)::date
            or s.alerts_today < 8)
       and exists (select 1 from auth.mfa_factors f
                    where f.user_id = e.coach_id and f.factor_type = 'totp' and f.status = 'verified')
       for update of e skip locked),
  marked as (
    update app.coach_events e set alerted_at = queue_coach_emails.at_time
      from due d where e.id = d.id
    returning e.id),
  counted as (
    update app.coach_email_settings s
       set last_alert_at = queue_coach_emails.at_time,
           alerts_today = case when s.alerts_day = d.coach_day then s.alerts_today + 1 else 1 end,
           alerts_day = d.coach_day
      from (select distinct due.coach_id, due.coach_day from due) d
     where s.coach_id = d.coach_id
    returning s.coach_id)
  insert into app.coach_outbox (coach_id, kind, local_date, payload)
  select d.coach_id, 'alert', d.coach_day,
         jsonb_build_object('events', jsonb_agg(jsonb_build_object('id', d.id, 'client_id', d.client_id, 'kind', d.kind,
                                                                   'full_name', d.full_name, 'occurred_at', d.occurred_at)
                                                order by d.occurred_at, d.id))
    from due d
    join marked m on m.id = d.id
   group by d.coach_id, d.coach_day;

  select count(*)::integer into n from app.coach_outbox;
  return n;
end
$$;
comment on function app.queue_coach_emails(timestamptz) is 'pg_cron: queues the coach emails due now (owner only)';
revoke all on function app.queue_coach_emails(timestamptz) from public, anon, authenticated, service_role;

-- A queued email as it may still be sent: only the clients whose link with the coach is still open
-- (invited, active or paused; an account deleted since takes its link with it), and for a client whose
-- health-data consent was withdrawn since, nothing about their practice (as the roster shows them: no
-- days, no last activity). An alert keeps only the kinds still turned on. Null when nothing is left.
create function app.coach_payload_now(coach uuid, kind text, payload jsonb, on_first_signin boolean,
                                      on_setup_done boolean) returns jsonb
language sql stable
set search_path = ''
as $$
  with open_links as (
    select cc.client_id::text as client_id, app.has_health_consent(cc.client_id) as consent
      from public.coach_clients cc
     where cc.coach_id = coach_payload_now.coach and cc.status in ('invited', 'active', 'paused')),
  clients as (
    select coalesce(jsonb_agg(case when l.consent then x.v
                                   else x.v || jsonb_build_object('health_consent', false, 'sees_logs', false,
                                                                  'days', '[]'::jsonb, 'last_active_at', null,
                                                                  'health_updated', null) end
                              order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'clients', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id = x.v ->> 'client_id'),
  events as (
    select coalesce(jsonb_agg(x.v order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'events', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id = x.v ->> 'client_id'
     where coach_payload_now.kind = 'digest'
        or (x.v ->> 'kind' = 'first_signin' and coach_payload_now.on_first_signin)
        or (x.v ->> 'kind' = 'setup_done' and coach_payload_now.on_setup_done))
  select case
           when coach_payload_now.kind = 'digest' and jsonb_array_length(clients.v) > 0
             then jsonb_build_object('clients', clients.v, 'events', events.v)
           when coach_payload_now.kind = 'alert' and jsonb_array_length(events.v) > 0
             then jsonb_build_object('events', events.v)
         end
    from clients, events
$$;
comment on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) is
  'coach email updates: a queued email filtered by today''s links, consent and switches';
revoke all on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;

-- The emails waiting, claimed: each is deleted before it is returned, so it is sent at most once. One
-- queued more than 30 minutes ago, or whose switch was turned off, or whose address went, since it was
-- queued is dropped; what is returned is filtered as it stands now (app.coach_payload_now). At most
-- `max_rows` (1–100) a call. The service role only (coach-notify).
create function public.claim_coach_emails(max_rows integer default 20)
returns table (id bigint, kind text, coach_id uuid, address text, locale text, timezone text, full_name text,
               local_date date, payload jsonb)
language plpgsql volatile security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select o.id from app.coach_outbox o
     order by o.id
     limit greatest(1, least(coalesce(claim_coach_emails.max_rows, 20), 100))
       for update skip locked),
  gone as (
    delete from app.coach_outbox o using picked where o.id = picked.id
    returning o.id, o.kind, o.coach_id, o.local_date, o.payload, o.queued_at),
  fresh as (
    select g.id, g.kind, g.coach_id, s.address, p.locale, p.timezone, p.full_name, g.local_date,
           app.coach_payload_now(g.coach_id, g.kind, g.payload, s.on_first_signin, s.on_setup_done) as payload
      from gone g
      join app.coach_email_settings s on s.coach_id = g.coach_id and s.address is not null
      join public.profiles p on p.id = g.coach_id
     where g.queued_at >= now() - interval '30 minutes'
       and case g.kind when 'digest' then s.daily_digest else s.on_first_signin or s.on_setup_done end)
  select f.id, f.kind, f.coach_id, f.address, f.locale, f.timezone, f.full_name, f.local_date, f.payload
    from fresh f
   where f.payload is not null
   order by f.id;
end
$$;
comment on function public.claim_coach_emails(integer) is
  'coach-notify: claims the coach emails waiting (deleted before they are sent; service role only)';
revoke all on function public.claim_coach_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_coach_emails(integer) to service_role;

-- Every 15 minutes: queue what's due, and only if anything waits, ask coach-notify to send it. The
-- address and the shared secret come from Vault; without them nothing is sent (what was queued goes
-- after a day). Invoker rights: pg_cron runs it as postgres.
create function app.call_coach_notify() returns void
language plpgsql
set search_path = ''
as $$
declare
  base text;
  secret text;
begin
  if app.queue_coach_emails() = 0 then
    return;
  end if;
  select s.decrypted_secret into base from vault.decrypted_secrets s where s.name = 'project_url';
  select s.decrypted_secret into secret from vault.decrypted_secrets s where s.name = 'cron_secret';
  if base is null or secret is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/coach-notify',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end
$$;
comment on function app.call_coach_notify() is 'pg_cron: queues the coach emails due and asks coach-notify to send them.';
revoke all on function app.call_coach_notify() from public, anon, authenticated, service_role;

select cron.schedule('coach-notify', '1,16,31,46 * * * *', 'select app.call_coach_notify()');

alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('function', 'session-reminders'),
    ('function', 'retention'), ('function', 'practice-audio-url'), ('function', 'coach-notify'),
    ('email', 'invite'), ('email', 'session'), ('email', 'retention'), ('email', 'coach')));
