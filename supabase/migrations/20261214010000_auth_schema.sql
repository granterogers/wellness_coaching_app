-- Phase 3: people, coach links, settings, consents and screenings (brief §5, §6, §15).
--
-- Write model: RLS decides which rows; column GRANTs decide which columns. Anything a policy cannot
-- express (role, link status, the coach's rest-day allowance) changes only through the RPCs at the
-- end of this file. anon gets nothing on any table.

-- ---------------------------------------------------------------------------------------------
-- Helpers that do not touch tables
-- ---------------------------------------------------------------------------------------------

-- True for a name Postgres can resolve as a time zone (IANA names such as Europe/London).
create function app.is_valid_timezone(tz text) returns boolean
language plpgsql immutable
set search_path = ''
as $$
begin
  if tz is null or tz = '' then return false; end if;
  perform timestamptz '2000-01-01 00:00:00+00' at time zone tz;
  return true;
exception when others then
  return false;
end
$$;
-- CHECK constraints run with the caller's privileges.
grant execute on function app.is_valid_timezone(text) to authenticated, service_role;

-- The caller passed TOTP in this session (coach policies require it, brief §5).
create function app.is_aal2() returns boolean
language sql stable
set search_path = ''
as $$ select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2' $$;
grant execute on function app.is_aal2() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('coach', 'client')),
  full_name text not null check (char_length(full_name) between 1 and 120),
  locale text not null default 'en' check (locale in ('en', 'es')),
  timezone text not null default 'Europe/London' check (app.is_valid_timezone(timezone)),
  reminder_time time,
  avatar_path text check (avatar_path is null or char_length(avatar_path) <= 300),
  created_at timestamptz not null default now()
);
comment on table public.profiles is 'One row per person. role changes only via scripts/make-coach.sql.';

create table public.coach_clients (
  coach_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'active', 'paused', 'ended')),
  invited_at timestamptz not null default now(),
  started_on date,
  ends_on date,
  primary key (coach_id, client_id),
  check (coach_id <> client_id),
  check (ends_on is null or started_on is null or ends_on >= started_on)
);
create index coach_clients_client_id_idx on public.coach_clients (client_id);
comment on table public.coach_clients is 'Coach ↔ client link. Status changes via activate_my_membership / set_client_status.';

create table public.client_settings (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  rest_days_per_week smallint not null default 2 check (rest_days_per_week between 0 and 7),
  reminders_enabled boolean not null default true,
  theme text not null default 'system' check (theme in ('system', 'light', 'dark'))
);

create table public.consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('health_data', 'voice_notes', 'reminders')),
  granted boolean not null,
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  granted_at timestamptz,
  withdrawn_at timestamptz,
  check ((granted and granted_at is not null and withdrawn_at is null)
      or (not granted and withdrawn_at is not null and granted_at is null))
);
create index consents_user_kind_idx on public.consents (user_id, kind, id desc);
comment on table public.consents is
  'Append-only consent events: a withdrawal is a new row. Current state: public.current_consents.';

-- Event times come from the server, never from the client.
create function app.consents_stamp() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.granted_at := case when new.granted then now() end;
  new.withdrawn_at := case when new.granted then null else now() end;
  return new;
end
$$;
create trigger consents_stamp before insert on public.consents
  for each row execute function app.consents_stamp();

create table public.screenings (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  has_injury boolean not null,
  has_condition boolean not null,
  is_pregnant boolean not null,
  details text check (details is null or char_length(details) <= 2000),
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  created_at timestamptz not null default now()
);

-- Current consent per user and kind (latest event wins). security_invoker: callers see only the
-- consent rows RLS lets them see.
create view public.current_consents with (security_invoker = true) as
  select distinct on (user_id, kind) user_id, kind, granted, policy_version, granted_at, withdrawn_at
    from public.consents
   order by user_id, kind, id desc;

-- ---------------------------------------------------------------------------------------------
-- Policy helpers. SECURITY DEFINER so policies on profiles and coach_clients can consult each
-- other without recursing through RLS; each checks the caller's own identity inside.
-- ---------------------------------------------------------------------------------------------

-- Caller is a coach and passed TOTP.
create function app.is_coach() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_aal2() and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'coach')
$$;
comment on function app.is_coach() is 'rpc: policy helper (caller is a coach at AAL2)';

-- Link status between the calling coach (AAL2) and a client, or null.
create function app.coach_link_status(client uuid) returns text
language sql stable security definer
set search_path = ''
as $$
  select cc.status from public.coach_clients cc
   where cc.coach_id = (select auth.uid()) and cc.client_id = client and app.is_coach()
$$;
comment on function app.coach_link_status(uuid) is 'rpc: policy helper (calling coach''s link to a client)';

-- The client's latest health-data consent is granted.
create function app.has_health_consent(client uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select c.granted from public.consents c
     where c.user_id = client and c.kind = 'health_data'
     order by c.id desc limit 1), false)
$$;
comment on function app.has_health_consent(uuid) is 'rpc: policy helper (latest health_data consent)';

-- The calling coach may see a client's health data: linked past the invite and consent granted
-- (withdrawing consent hides the client's data from coach views, brief §6).
create function app.coach_reads_health(client uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(app.coach_link_status(client) in ('active', 'paused', 'ended'), false)
     and app.has_health_consent(client)
$$;
comment on function app.coach_reads_health(uuid) is 'rpc: policy helper (coach may read health data)';

grant execute on function app.is_coach(), app.coach_link_status(uuid), app.has_health_consent(uuid),
  app.coach_reads_health(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Privileges: start from nothing, then grant per column.
-- ---------------------------------------------------------------------------------------------

revoke all on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings, public.current_consents from anon, authenticated;

grant select on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings, public.current_consents to authenticated;
grant update (full_name, locale, timezone, reminder_time, avatar_path) on public.profiles to authenticated;
grant update (reminders_enabled, theme) on public.client_settings to authenticated;
grant insert (user_id, kind, granted, policy_version) on public.consents to authenticated;
grant insert (client_id, has_injury, has_condition, is_pregnant, details, policy_version)
  on public.screenings to authenticated;

grant all on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings to service_role;
grant select on public.current_consents to service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.coach_clients enable row level security;
alter table public.client_settings enable row level security;
alter table public.consents enable row level security;
alter table public.screenings enable row level security;

-- profiles: yourself; your linked clients (coach, any status: invited shows profile + status only);
-- your coach (client, so the app can say who they're working with).
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_select_coach on public.profiles for select to authenticated
  using (app.coach_link_status(id) is not null);
create policy profiles_select_my_coach on public.profiles for select to authenticated
  using (exists (select 1 from public.coach_clients cc
                  where cc.client_id = (select auth.uid()) and cc.coach_id = profiles.id));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- coach_clients: read-only through the Data API.
create policy coach_clients_select_client on public.coach_clients for select to authenticated
  using (client_id = (select auth.uid()));
create policy coach_clients_select_coach on public.coach_clients for select to authenticated
  using (coach_id = (select auth.uid()) and app.is_coach());

-- client_settings: the client reads and updates their own; the coach reads past the invite.
create policy client_settings_select_self on public.client_settings for select to authenticated
  using (client_id = (select auth.uid()));
create policy client_settings_update_self on public.client_settings for update to authenticated
  using (client_id = (select auth.uid())) with check (client_id = (select auth.uid()));
create policy client_settings_select_coach on public.client_settings for select to authenticated
  using (app.coach_link_status(client_id) in ('active', 'paused', 'ended'));

-- consents: the user appends and reads their own; the coach reads them for any linked client
-- (a withdrawal is itself something the coach must see, brief §7).
create policy consents_select_self on public.consents for select to authenticated
  using (user_id = (select auth.uid()));
create policy consents_insert_self on public.consents for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy consents_select_coach on public.consents for select to authenticated
  using (app.coach_link_status(user_id) is not null);

-- screenings: the client inserts and reads their own; the coach reads with health consent.
create policy screenings_select_self on public.screenings for select to authenticated
  using (client_id = (select auth.uid()));
create policy screenings_insert_self on public.screenings for insert to authenticated
  with check (client_id = (select auth.uid()));
create policy screenings_select_coach on public.screenings for select to authenticated
  using (app.coach_reads_health(client_id));

-- ---------------------------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------------------------

-- First sign-in: the calling client's invited links become active (brief §5 step 6). Idempotent.
create function public.activate_my_membership() returns void
language sql volatile security definer
set search_path = ''
as $$
  update public.coach_clients
     set status = 'active', started_on = coalesce(started_on, (now() at time zone (
           select p.timezone from public.profiles p where p.id = (select auth.uid())))::date)
   where client_id = (select auth.uid()) and status = 'invited'
$$;
comment on function public.activate_my_membership() is 'rpc: client marks their invite accepted';
grant execute on function public.activate_my_membership() to authenticated;

-- The coach (AAL2) pauses, resumes or ends a linked client. An invite becomes active only when
-- the client signs in, and an ended link stays ended (read-only until retention).
create function public.set_client_status(client uuid, new_status text) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  current text := app.coach_link_status(client);
begin
  if current is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new_status not in ('active', 'paused', 'ended')
     or current in ('invited', 'ended')
     or current = new_status then
    raise exception 'invalid status change: % -> %', current, new_status using errcode = '22023';
  end if;
  update public.coach_clients
     set status = new_status,
         ends_on = case when new_status = 'ended' then coalesce(ends_on, current_date) else ends_on end
   where coach_id = (select auth.uid()) and client_id = client;
end
$$;
comment on function public.set_client_status(uuid, text) is 'rpc: coach pauses, resumes or ends a client';
grant execute on function public.set_client_status(uuid, text) to authenticated;

-- The coach (AAL2) sets a client's weekly rest-day allowance.
create function public.set_rest_allowance(client uuid, days smallint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if coalesce(app.coach_link_status(client) in ('active', 'paused'), false) is not true then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.client_settings set rest_days_per_week = days where client_id = client;
end
$$;
comment on function public.set_rest_allowance(uuid, smallint) is 'rpc: coach sets the weekly rest-day allowance';
grant execute on function public.set_rest_allowance(uuid, smallint) to authenticated;
