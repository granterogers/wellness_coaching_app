-- Phase 3: people, coach links, settings, consents and screenings (brief §5, §6, §15).
--
-- Write model: RLS decides which rows; column GRANTs decide which columns. Anything a policy cannot
-- express (role, link status, the coach's rest-day allowance) changes only through the RPCs at the
-- end of this file. anon gets nothing on any table.

-- ---------------------------------------------------------------------------------------------
-- Helpers that do not touch tables
-- ---------------------------------------------------------------------------------------------

-- True for an IANA zone name (Europe/London, America/Argentina/Buenos_Aires) or UTC that this
-- server's tz database knows. POSIX strings such as 'XYZ-14' resolve in Postgres but make
-- JavaScript's Intl throw, and posix/ and right/ are tzdata internals, so all are refused.
-- STABLE (tzdata can change), so it runs from a trigger rather than a CHECK constraint.
create function app.is_valid_timezone(tz text) returns boolean
language sql stable
set search_path = ''
as $$
  select tz is not null
     and tz ~ '^(UTC|[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
     and tz !~ '^(posix|right)/'
     and exists (select 1 from pg_catalog.pg_timezone_names n where n.name = tz)
$$;
-- Triggers run with the caller's privileges.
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
  timezone text not null default 'Europe/London',
  reminder_time time,
  -- Storage key under the owner's own folder, so nothing can point at another person's object.
  avatar_path text check (avatar_path is null or (char_length(avatar_path) <= 300
    and starts_with(avatar_path, id::text || '/') and strpos(avatar_path, '..') = 0)),
  created_at timestamptz not null default now()
);
comment on table public.profiles is 'One row per person. role changes only via scripts/make-coach.sql.';

create function app.profiles_check_timezone() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not app.is_valid_timezone(new.timezone) then
    raise exception 'unknown time zone: %', new.timezone using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger profiles_check_timezone before insert or update of timezone on public.profiles
  for each row execute function app.profiles_check_timezone();

create table public.coach_clients (
  coach_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- withdrawn: the coach took back an invite the client never accepted. It is its own status, not
  -- inferred from dates, so access never depends on how a row's dates happen to be set.
  status text not null default 'invited'
    check (status in ('invited', 'withdrawn', 'active', 'paused', 'ended')),
  invited_at timestamptz not null default now(),
  started_on date,
  ends_on date,
  primary key (coach_id, client_id),
  check (coach_id <> client_id),
  check (ends_on is null or started_on is null or ends_on >= started_on),
  -- An invite (open or withdrawn) has no dates, so re-inviting must clear them; an accepted link
  -- always has a start date; only an ended link has an end date.
  check (status not in ('invited', 'withdrawn') or (started_on is null and ends_on is null)),
  check (status not in ('active', 'paused', 'ended') or started_on is not null),
  check ((status = 'ended') = (ends_on is not null))
);
create index coach_clients_client_id_idx on public.coach_clients (client_id);
-- A client has at most one open link, so signing in can only ever accept the invite they were sent.
create unique index coach_clients_one_open_link on public.coach_clients (client_id)
  where status in ('invited', 'active', 'paused');

-- The link lifecycle holds for every API role (authenticated, service_role), so no Edge Function
-- can shortcut it: a link is born invited with no dates and is never re-pointed; only the client
-- accepts an invite (activate_my_membership keeps the client's JWT); invited → active or withdrawn;
-- withdrawn → invited (re-invite); active ⇄ paused → ended; nothing about an ended link changes,
-- so its history and retention dates stay. API roles may delete only open or withdrawn invites, or
-- an ended link past retention (12 months after it ended); account deletion cascades as the table
-- owner. Migrations, seed and tests run as the owner and may set up any state the constraints allow.
create function app.coach_clients_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('authenticated', 'service_role');
begin
  if tg_op = 'INSERT' then
    if api and (new.status <> 'invited' or new.started_on is not null or new.ends_on is not null) then
      raise exception 'a link starts as an invite' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if api and not (old.status in ('invited', 'withdrawn')
                    or (old.status = 'ended' and old.ends_on < current_date - interval '12 months')) then
      raise exception 'an accepted link is ended, not deleted; it stays until retention' using errcode = '42501';
    end if;
    return old;
  end if;
  if new.coach_id <> old.coach_id or new.client_id <> old.client_id then
    raise exception 'a link cannot be re-pointed' using errcode = '23514';
  end if;
  if old.status = 'ended' and row(new.*) is distinct from row(old.*) then
    raise exception 'an ended link does not change' using errcode = '23514';
  end if;
  if api and old.started_on is not null and new.started_on is distinct from old.started_on then
    raise exception 'a start date does not change' using errcode = '23514';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'invited' and new.status = 'active' and (select auth.uid()) is not distinct from new.client_id)
    or (old.status = 'invited' and new.status = 'withdrawn')
    or (old.status = 'withdrawn' and new.status = 'invited')
    or (old.status = 'active' and new.status in ('paused', 'ended'))
    or (old.status = 'paused' and new.status in ('active', 'ended'))) then
    raise exception 'link cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger coach_clients_guard before insert or update or delete on public.coach_clients
  for each row execute function app.coach_clients_guard();
comment on table public.coach_clients is 'Coach ↔ client link. Status changes via activate_my_membership / set_client_status.';

-- A link always joins a coach to a client.
create function app.coach_clients_check_roles() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = new.coach_id and role = 'coach')
     or not exists (select 1 from public.profiles where id = new.client_id and role = 'client') then
    raise exception 'a link must join a coach to a client' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke execute on function app.coach_clients_check_roles() from public;
create trigger coach_clients_check_roles before insert or update of coach_id, client_id on public.coach_clients
  for each row execute function app.coach_clients_check_roles();

create table public.client_settings (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  rest_days_per_week smallint not null default 2 check (rest_days_per_week between 0 and 7),
  reminders_enabled boolean not null default true,
  theme text not null default 'system' check (theme in ('system', 'light', 'dark'))
);

create table public.consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Makes a retried insert (lost response) a duplicate-key no-op instead of a second event.
  -- Unique per user, so nobody else's id can ever collide with yours.
  client_generated_id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('health_data', 'voice_notes', 'reminders')),
  granted boolean not null,
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  granted_at timestamptz,
  withdrawn_at timestamptz,
  check ((granted and granted_at is not null and withdrawn_at is null)
      or (not granted and withdrawn_at is not null and granted_at is null)),
  unique (user_id, client_generated_id)
);
create index consents_user_kind_idx on public.consents (user_id, kind, id desc);
comment on table public.consents is
  'Append-only consent events: a withdrawal is a new row. Current state: public.current_consents. '
  'Consent changes are online-only (never queued offline), so the server''s event order is the order the person acted in.';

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

-- Health screening, versioned (coach decision 2026-12-14): every update is a new row; earlier
-- versions are never changed or deleted except through account deletion and retention. The
-- current version is public.current_screenings.
create table public.screenings (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- A retried write (lost response) is a duplicate-key no-op instead of a second version.
  client_generated_id uuid not null default gen_random_uuid(),
  -- The version this one replaces (null for the first). It must be the current version, so a
  -- stale edit (another device updated in between) is refused instead of becoming current.
  based_on_id bigint references public.screenings (id) on delete set null,
  has_injury boolean not null,
  has_condition boolean not null,
  is_pregnant boolean not null,
  details text check (details is null or char_length(details) <= 2000),
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (client_id, client_generated_id),
  unique (client_id, id)
);
create index screenings_client_idx on public.screenings (client_id, id desc);
comment on table public.screenings is
  'Append-only screening versions. Current version: public.current_screenings.';

-- Versions are immutable for everyone, the service role included; deletion only removes them.
-- The one update allowed is the foreign key clearing based_on_id when the version it names is
-- deleted, so deleting one version never touches the others.
create function app.screenings_immutable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.based_on_id is null and old.based_on_id is not null
     and (to_jsonb(new) - 'based_on_id') = (to_jsonb(old) - 'based_on_id') then
    return new;
  end if;
  raise exception 'screening versions cannot be changed; record a new version' using errcode = '42501';
end
$$;
create trigger screenings_immutable before update on public.screenings
  for each row execute function app.screenings_immutable();

-- A new version must name the client's current version (none for the first). Serialised per
-- client, so two concurrent edits from the same starting point cannot both land. Runs with the
-- caller's rights and skips writes for anyone else (RLS refuses those), so the outcome never
-- reveals whether someone else has a screening.
create function app.screenings_check_based_on() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only the client (or server-side code) records versions; anyone else is refused by RLS.
  if current_user = 'authenticated' and new.client_id is distinct from (select auth.uid()) then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('screenings:' || new.client_id::text, 0));
  -- A retry of a version that already landed falls through to the unique key (23505, "already
  -- saved") instead of being reported as a conflict.
  if exists (select 1 from public.screenings s
              where s.client_id = new.client_id and s.client_generated_id = new.client_generated_id) then
    return new;
  end if;
  if new.based_on_id is distinct from
     (select max(s.id) from public.screenings s where s.client_id = new.client_id) then
    -- PT409: PostgREST answers 409; not 40001, which clients treat as "retry the transaction".
    raise exception 'this screening was updated elsewhere; reload it and try again' using errcode = 'PT409';
  end if;
  return new;
end
$$;
create trigger screenings_check_based_on before insert on public.screenings
  for each row execute function app.screenings_check_based_on();

-- The latest version per client (security_invoker: RLS on screenings applies).
create view public.current_screenings with (security_invoker = true) as
  select distinct on (client_id) id, client_id, based_on_id, has_injury, has_condition, is_pregnant, details,
         policy_version, created_at
    from public.screenings
   order by client_id, id desc;

-- The coach's own record of which screening version they last opened, for the "Health info
-- updated" roster flag (latest version id > seen_screening_id). Coach-only: it never sits on a row
-- a client can read (brief §6). Written only by mark_health_seen.
create table public.coach_health_reviews (
  coach_id uuid not null,
  client_id uuid not null,
  -- Null once the version seen is deleted (the flag then shows again). Tied to the same client.
  seen_screening_id bigint,
  seen_at timestamptz not null default now(),
  primary key (coach_id, client_id),
  foreign key (client_id, seen_screening_id) references public.screenings (client_id, id)
    on delete set null (seen_screening_id),
  foreign key (coach_id, client_id) references public.coach_clients (coach_id, client_id) on delete cascade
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

-- Link status between the calling coach (AAL2) and a client, or null. Open and withdrawn invites
-- show profile + status only, so withdrawing an invite never unlocks a stranger's data.
create function app.coach_link_status(client uuid) returns text
language sql stable security definer
set search_path = ''
as $$
  select cc.status
    from public.coach_clients cc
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
comment on function app.has_health_consent(uuid) is
  'Latest health_data consent of any user. Not granted to authenticated: reached only through the definer helpers below.';

-- The caller's own latest health-data consent is granted.
create function app.i_have_health_consent() returns boolean
language sql stable security definer
set search_path = ''
as $$ select app.has_health_consent((select auth.uid())) $$;
comment on function app.i_have_health_consent() is 'rpc: policy helper (caller''s own health_data consent)';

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

grant execute on function app.is_coach(), app.coach_link_status(uuid), app.i_have_health_consent(),
  app.coach_reads_health(uuid) to authenticated, service_role;
grant execute on function app.has_health_consent(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Privileges: start from nothing, then grant per column.
-- ---------------------------------------------------------------------------------------------

revoke all on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings, public.current_consents, public.current_screenings from anon, authenticated;

grant select on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings, public.current_consents, public.current_screenings to authenticated;
grant update (full_name, locale, timezone, reminder_time, avatar_path) on public.profiles to authenticated;
grant update (reminders_enabled, theme) on public.client_settings to authenticated;
grant insert (user_id, client_generated_id, kind, granted, policy_version) on public.consents to authenticated;
grant insert (client_id, client_generated_id, based_on_id, has_injury, has_condition, is_pregnant, details,
  policy_version) on public.screenings to authenticated;
revoke all on public.coach_health_reviews from anon, authenticated;
grant select on public.coach_health_reviews to authenticated;
grant all on public.coach_health_reviews to service_role;

-- Identity inserts need no sequence grant; setval() by a caller would break every later insert.
revoke all on sequence public.consents_id_seq, public.screenings_id_seq from anon, authenticated;

grant all on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings to service_role;
grant select on public.current_consents, public.current_screenings to service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.coach_clients enable row level security;
alter table public.client_settings enable row level security;
alter table public.consents enable row level security;
alter table public.screenings enable row level security;
alter table public.coach_health_reviews enable row level security;

-- profiles: yourself; your linked clients (coach, any status: invited shows profile + status only);
-- your coach (client, so the app can say who they're working with).
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_select_coach on public.profiles for select to authenticated
  using ((select app.is_coach()) and app.coach_link_status(id) is not null);
create policy profiles_select_my_coach on public.profiles for select to authenticated
  using (exists (select 1 from public.coach_clients cc
                  where cc.client_id = (select auth.uid()) and cc.coach_id = profiles.id
                    and cc.status <> 'withdrawn'));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- coach_clients: read-only through the Data API.
create policy coach_clients_select_client on public.coach_clients for select to authenticated
  using (client_id = (select auth.uid()));
create policy coach_clients_select_coach on public.coach_clients for select to authenticated
  using (coach_id = (select auth.uid()) and (select app.is_coach()));

-- client_settings: the client reads and updates their own; the coach reads past the invite.
create policy client_settings_select_self on public.client_settings for select to authenticated
  using (client_id = (select auth.uid()));
create policy client_settings_update_self on public.client_settings for update to authenticated
  using (client_id = (select auth.uid())) with check (client_id = (select auth.uid()));
create policy client_settings_select_coach on public.client_settings for select to authenticated
  using ((select app.is_coach()) and app.coach_link_status(client_id) in ('active', 'paused', 'ended'));

-- consents: the user appends and reads their own; the coach reads them past the invite (a
-- withdrawal is itself something the coach must see, brief §7; an invite shows profile + status only).
create policy consents_select_self on public.consents for select to authenticated
  using (user_id = (select auth.uid()));
create policy consents_insert_self on public.consents for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy consents_select_coach on public.consents for select to authenticated
  using ((select app.is_coach()) and app.coach_link_status(user_id) in ('active', 'paused', 'ended'));

-- screenings: the client reads their own versions and records a new one only with current
-- health-data consent (withdrawal pauses logging, brief §6); the coach reads every version with
-- health consent. No update or delete policy: versions are append-only.
create policy screenings_select_self on public.screenings for select to authenticated
  using (client_id = (select auth.uid()));
create policy screenings_insert_self on public.screenings for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_have_health_consent()));
create policy screenings_select_coach on public.screenings for select to authenticated
  using ((select app.is_coach()) and app.coach_reads_health(client_id));

-- coach_health_reviews: the coach's own rows only; no client policy at all.
create policy coach_health_reviews_select_coach on public.coach_health_reviews for select to authenticated
  using (coach_id = (select auth.uid()) and (select app.is_coach()));

-- ---------------------------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------------------------

-- First sign-in: the calling client's invited links become active (brief §5 step 6). Idempotent:
-- the app calls it on every start with a session. started_on is the client's local date.
create function public.activate_my_membership() returns void
language sql volatile security definer
set search_path = ''
as $$
  update public.coach_clients
     set status = 'active', ends_on = null, started_on = (now() at time zone (
           select p.timezone from public.profiles p where p.id = (select auth.uid())))::date
   where client_id = (select auth.uid()) and status = 'invited'
$$;
comment on function public.activate_my_membership() is 'rpc: client marks their invite accepted';
grant execute on function public.activate_my_membership() to authenticated;

-- The coach (AAL2) withdraws an open invite (invited → withdrawn), or pauses, resumes or ends a
-- client who accepted (active ⇄ paused → ended). Withdrawing and ending are separate requests, so
-- a withdrawal that loses the race with the client's first sign-in fails instead of ending a
-- programme on its first day. An invite becomes active only when the client signs in, and ended
-- and withdrawn links stay as they are (read-only until retention).
--
-- The link row is locked before its status is read, so two concurrent changes run one after the
-- other and the second sees the first's result.
create function public.set_client_status(client uuid, new_status text) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  link public.coach_clients%rowtype;
  today date;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into link from public.coach_clients
   where coach_id = (select auth.uid()) and client_id = client
     for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new_status is null or not (
       (link.status = 'invited' and new_status = 'withdrawn')
    or (link.status = 'active' and new_status in ('paused', 'ended'))
    or (link.status = 'paused' and new_status in ('active', 'ended'))) then
    raise exception 'invalid status change: % -> %', link.status, new_status using errcode = '22023';
  end if;
  -- The client's local date, never before the start date (the client may have moved west since).
  select (now() at time zone p.timezone)::date into today from public.profiles p where p.id = client;
  update public.coach_clients
     set status = new_status,
         ends_on = case when new_status = 'ended' then greatest(today, link.started_on) end
   where coach_id = link.coach_id and client_id = link.client_id;
end
$$;
comment on function public.set_client_status(uuid, text) is 'rpc: coach withdraws an invite, or pauses, resumes or ends a client';
grant execute on function public.set_client_status(uuid, text) to authenticated;

-- The coach (AAL2) sets a client's weekly rest-day allowance.
create function public.set_rest_allowance(client uuid, days smallint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  -- Lock the link (shared) so it cannot be ended while the allowance is being written.
  if not app.is_coach() or not exists (
       select 1 from public.coach_clients
        where coach_id = (select auth.uid()) and client_id = client and status in ('active', 'paused')
          for share) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if days is null or days not between 0 and 7 then
    raise exception 'rest days must be 0 to 7' using errcode = '22023';
  end if;
  insert into public.client_settings (client_id, rest_days_per_week) values (client, days)
  on conflict (client_id) do update set rest_days_per_week = excluded.rest_days_per_week;
end
$$;
comment on function public.set_rest_allowance(uuid, smallint) is 'rpc: coach sets the weekly rest-day allowance';
grant execute on function public.set_rest_allowance(uuid, smallint) to authenticated;

-- The coach (AAL2) opened a client's health information and saw version seen_id: clears the
-- "Health info updated" flag up to that version, never past it, so a version committed while the
-- coach was looking still raises the flag. Never moves backwards (an older open tab).
create function public.mark_health_seen(client uuid, seen_id bigint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not app.coach_reads_health(client)
     or not exists (select 1 from public.screenings s where s.id = seen_id and s.client_id = client) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.coach_health_reviews (coach_id, client_id, seen_screening_id)
  values ((select auth.uid()), client, seen_id)
  on conflict (coach_id, client_id) do update
    set seen_screening_id = greatest(coalesce(public.coach_health_reviews.seen_screening_id, 0), excluded.seen_screening_id),
        seen_at = now();
end
$$;
comment on function public.mark_health_seen(uuid, bigint) is 'rpc: coach opened a client''s health information';
grant execute on function public.mark_health_seen(uuid, bigint) to authenticated;
