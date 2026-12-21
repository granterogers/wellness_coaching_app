-- Calendly (brief §11): the coach's booking link, and Calendly bookings becoming sessions.
--
-- booking_links: each coach's link to their secret "Coaching session" event type (DECISIONS
-- 2026-12-14). The coach sets it (set_booking_link, at AAL2); their clients read it to book
-- (my_booking_link). sync-calendly resolves it to the event type's URI, stable when the name
-- changes (calendly_set_event_type); only bookings of that event type are ever stored.
--
-- calendly_apply: one booking (an invitee and its scheduled event, from the webhook or the sync),
-- applied to sessions. Bookings of any other event type are ignored and nothing of them is kept.
-- The client is matched by email (case-insensitive), or by the client id the app pre-fills in
-- utm_content, among the coach's clients while coaching is open; anyone else goes to
-- calendly_unmatched, which the coach sees (calendly_unmatched_bookings) until a week after it ends.
-- Applying is idempotent and order-free: a session is keyed by its invitee URI, a duplicate changes
-- nothing, a session that is no longer scheduled never changes again, a cancellation that arrives
-- first is stored as cancelled, a session from a deleted link is left as it was, and a reschedule
-- links the new booking to the old one (rescheduled_from) and supersedes the old one, whichever of
-- the two events comes first. A new session locks the client's profile, then the open link, in the
-- order an account deletion and set_client_status take them, so an ending waits and then cancels it.
--
-- The API roles reach neither table: clients and the coach go through the RPCs below, and server
-- code (the service role) through calendly_sync_start, calendly_set_event_type and calendly_apply.

create table public.booking_links (
  coach_id uuid primary key references public.profiles (id) on delete cascade,
  -- A Calendly link: https://calendly.com/<path>, no query, no trailing slash.
  booking_url text not null unique
    check (booking_url ~ '^https://calendly\.com/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$' and length(booking_url) <= 200),
  event_type_uri text unique
    check (event_type_uri ~ '^https://api\.calendly\.com/event_types/[A-Za-z0-9_-]{1,100}$'),
  updated_at timestamptz not null default now()
);
comment on table public.booking_links is 'Each coach''s Calendly booking link, and the event type it resolves to.';

create table public.calendly_unmatched (
  invitee_uri text primary key
    check (invitee_uri ~ '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}/invitees/[A-Za-z0-9_-]{1,100}$'),
  coach_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (length(name) <= 200),
  email text not null check (length(email) <= 320),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null check (status in ('active', 'canceled')),
  received_at timestamptz not null default now(),
  constraint calendly_unmatched_length check (ends_at > starts_at)
);
comment on table public.calendly_unmatched is
  'Bookings of a coach''s event type whose invitee isn''t one of their clients: shown to the coach, kept until a week after they end.';
create index calendly_unmatched_coach_idx on public.calendly_unmatched (coach_id, starts_at);

alter table public.booking_links enable row level security;
alter table public.calendly_unmatched enable row level security;
-- The API roles reach neither table (no grant); the policies say so too. The RPCs run as the owner.
create policy booking_links_no_api on public.booking_links as restrictive for all to authenticated
  using (false) with check (false);
create policy calendly_unmatched_no_api on public.calendly_unmatched as restrictive for all to authenticated
  using (false) with check (false);
revoke all on public.booking_links from anon, authenticated, service_role;
revoke all on public.calendly_unmatched from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The coach sets (or, with null or '', removes) their booking link. Spaces, a query and a trailing
-- slash are dropped; a new link is resolved again by the next sync.
create function public.set_booking_link(url text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  clean text := rtrim(split_part(split_part(btrim(coalesce(url, '')), '?', 1), '#', 1), '/');
begin
  if not app.is_coach() then
    raise exception 'only a coach sets a booking link' using errcode = '42501';
  end if;
  if clean = '' then
    delete from public.booking_links where coach_id = (select auth.uid());
    return null;
  end if;
  if clean !~ '^https://calendly\.com/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$' or length(clean) > 200 then
    raise exception 'that isn''t a Calendly link' using errcode = '22023';
  end if;
  insert into public.booking_links as b (coach_id, booking_url)
  values ((select auth.uid()), clean)
  on conflict (coach_id) do update
    set booking_url = excluded.booking_url,
        event_type_uri = case when b.booking_url = excluded.booking_url then b.event_type_uri end,
        updated_at = now()
    where b.booking_url is distinct from excluded.booking_url;
  return clean;
exception when unique_violation then
  raise exception 'another coach uses that link' using errcode = '23505';
end
$$;
comment on function public.set_booking_link(text) is 'rpc: the calling coach (AAL2) sets or removes their own booking link';
revoke all on function public.set_booking_link(text) from public, anon, service_role;
grant execute on function public.set_booking_link(text) to authenticated;

-- The coach's own link, and whether the sync has found its event type yet.
create function public.coach_booking_link() returns table (booking_url text, connected boolean)
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url, b.event_type_uri is not null
    from public.booking_links b
   where b.coach_id = (select auth.uid()) and app.is_coach()
$$;
comment on function public.coach_booking_link() is 'rpc: the calling coach''s (AAL2) own booking link';
revoke all on function public.coach_booking_link() from public, anon, service_role;
grant execute on function public.coach_booking_link() to authenticated;

-- A client's coach's link, while coaching is open (invited, active or paused).
create function public.my_booking_link() returns text
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url
    from public.coach_clients cc
    join public.booking_links b on b.coach_id = cc.coach_id
   where cc.client_id = (select auth.uid()) and cc.status in ('invited', 'active', 'paused')
   limit 1
$$;
comment on function public.my_booking_link() is 'rpc: the caller''s own coach''s booking link, while coaching is open';
revoke all on function public.my_booking_link() from public, anon, service_role;
grant execute on function public.my_booking_link() to authenticated;

-- The coach's bookings from people who aren't their clients (or whose coaching isn't open), from
-- yesterday on.
create function public.calendly_unmatched_bookings()
returns table (name text, email text, starts_at timestamptz, ends_at timestamptz, cancelled boolean)
language sql stable security definer
set search_path = ''
as $$
  select u.name, u.email, u.starts_at, u.ends_at, u.status = 'canceled'
    from public.calendly_unmatched u
   where u.coach_id = (select auth.uid()) and app.is_coach() and u.ends_at > now() - interval '1 day'
   order by u.starts_at, u.invitee_uri
$$;
comment on function public.calendly_unmatched_bookings() is
  'rpc: the calling coach''s (AAL2) own bookings from people who aren''t their clients';
revoke all on function public.calendly_unmatched_bookings() from public, anon, service_role;
grant execute on function public.calendly_unmatched_bookings() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Server code (sync-calendly): the links to resolve and sync, after clearing unmatched bookings
-- that ended over a week ago.
create function public.calendly_sync_start() returns table (booking_url text, event_type_uri text)
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.calendly_unmatched u where u.ends_at < now() - interval '7 days';
  return query select b.booking_url, b.event_type_uri from public.booking_links b order by b.booking_url;
end
$$;
revoke all on function public.calendly_sync_start() from public, anon, authenticated;
grant execute on function public.calendly_sync_start() to service_role;

-- Server code: the event type a link turned out to be. True when a link took it.
create function public.calendly_set_event_type(booking_url text, event_type_uri text) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if calendly_set_event_type.event_type_uri !~ '^https://api\.calendly\.com/event_types/[A-Za-z0-9_-]{1,100}$' then
    raise exception 'not an event type' using errcode = '22023';
  end if;
  update public.booking_links b set event_type_uri = calendly_set_event_type.event_type_uri, updated_at = now()
   where b.booking_url = calendly_set_event_type.booking_url
     and b.event_type_uri is distinct from calendly_set_event_type.event_type_uri;
  return found;
end
$$;
revoke all on function public.calendly_set_event_type(text, text) from public, anon, authenticated;
grant execute on function public.calendly_set_event_type(text, text) to service_role;

-- Server code: one booking. `b` holds invitee_uri, event_uri, event_type_uri, email, name,
-- utm_content, status (active | canceled), rescheduled, old_invitee, new_invitee, start_time,
-- end_time and join_url, as the Edge Functions read them from Calendly. Returns what happened:
-- ignored (another event type), invalid, unmatched, created, updated, cancelled, superseded or
-- unchanged.
create function public.calendly_apply(b jsonb) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  invitee text := b ->> 'invitee_uri';
  coach uuid;
  client uuid;
  starts timestamptz;
  ends timestamptz;
  st text := b ->> 'status';
  rescheduled boolean := coalesce((b ->> 'rescheduled')::boolean, false);
  url text := b ->> 'join_url';
  event_uri text := b ->> 'event_uri';
  s public.sessions;
  other public.sessions;
  outcome text;
  uri_re constant text := '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}/invitees/[A-Za-z0-9_-]{1,100}$';
begin
  -- Only the coach's own event type: anything else is dropped before it is read further.
  select bl.coach_id into coach from public.booking_links bl
   where bl.event_type_uri is not null and bl.event_type_uri = b ->> 'event_type_uri';
  if coach is null then
    return 'ignored';
  end if;
  if invitee is null or invitee !~ uri_re or st is null or st not in ('active', 'canceled') then
    return 'invalid';
  end if;
  begin
    starts := (b ->> 'start_time')::timestamptz;
    ends := (b ->> 'end_time')::timestamptz;
  exception when others then
    return 'invalid';
  end;
  if starts is null or ends is null or ends <= starts or ends > starts + interval '8 hours' then
    return 'invalid';
  end if;
  if url is not null and (url !~ '^https://[^[:space:]]+$' or length(url) > 2000) then
    url := null;
  end if;
  if event_uri is not null and (event_uri !~ '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}$') then
    event_uri := null;
  end if;

  select * into s from public.sessions x where x.calendly_invitee_uri = invitee for update;
  if not found then
    -- Who it is: their email, else the client id the app put in utm_content; one of the coach's
    -- clients while coaching is open. The profile, then the link, are locked in the order an account
    -- deletion and set_client_status take them, so an ending waits and then cancels it.
    select cc.client_id into client
      from public.coach_clients cc join auth.users u on u.id = cc.client_id
     where cc.coach_id = coach and cc.status in ('invited', 'active', 'paused')
       and lower(u.email) = lower(btrim(b ->> 'email'));
    if client is null and (b ->> 'utm_content') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select cc.client_id into client from public.coach_clients cc
       where cc.coach_id = coach and cc.client_id = (b ->> 'utm_content')::uuid and cc.status in ('invited', 'active', 'paused');
    end if;
    if client is not null then
      perform 1 from public.profiles p where p.id = client for key share;
      perform 1 from public.coach_clients cc
       where cc.coach_id = coach and cc.client_id = client and cc.status in ('invited', 'active', 'paused')
         for share;
      if not found then
        client := null;
      end if;
    end if;
    if client is null then
      insert into public.calendly_unmatched as u (invitee_uri, coach_id, name, email, starts_at, ends_at, status)
      values (invitee, coach, left(coalesce(nullif(btrim(b ->> 'name'), ''), '?'), 200),
              left(coalesce(btrim(b ->> 'email'), ''), 320), starts, ends, st)
      on conflict (invitee_uri) do update
        set name = excluded.name, email = excluded.email, starts_at = excluded.starts_at,
            ends_at = excluded.ends_at, status = excluded.status
        where u.coach_id = excluded.coach_id and u.status = 'active';
      return 'unmatched';
    end if;
    insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, meeting_url, source,
                                 calendly_event_uri, calendly_invitee_uri)
    values (coach, client, starts, ends,
            case when st = 'active' then 'scheduled' when rescheduled then 'superseded' else 'cancelled' end,
            url, 'calendly', event_uri, invitee)
    on conflict (calendly_invitee_uri) do nothing
    returning * into s;
    if s.id is null then
      -- Another call stored it a moment ago: apply this one to it.
      select * into s from public.sessions x where x.calendly_invitee_uri = invitee for update;
    else
      delete from public.calendly_unmatched u where u.invitee_uri = invitee;
      outcome := 'created';
    end if;
  end if;

  if outcome is null then
    if s.coach_id <> coach or s.status <> 'scheduled' or s.link_deleted_at is not null then
      -- A session that has ended its life doesn't come back; one from a deleted link stays as it was.
      outcome := 'unchanged';
    elsif st = 'canceled' then
      update public.sessions x set status = case when rescheduled then 'superseded' else 'cancelled' end
       where x.id = s.id returning * into s;
      outcome := case when rescheduled then 'superseded' else 'cancelled' end;
    elsif (s.starts_at, s.ends_at, s.meeting_url, s.calendly_event_uri) is distinct from (starts, ends, url, event_uri) then
      update public.sessions x set starts_at = starts, ends_at = ends, meeting_url = url, calendly_event_uri = event_uri
       where x.id = s.id returning * into s;
      outcome := 'updated';
    else
      outcome := 'unchanged';
    end if;
  end if;

  -- A reschedule: the new booking names the old one (old_invitee) and the old one's cancellation
  -- names the new one (new_invitee). Whichever arrives, the new one points at the old one and the
  -- old one is superseded; only between sessions of the same coach and client.
  if (b ->> 'old_invitee') ~ uri_re then
    select * into other from public.sessions x where x.calendly_invitee_uri = b ->> 'old_invitee' for update;
    if found and other.coach_id = s.coach_id and other.client_id = s.client_id and other.id <> s.id then
      if other.status = 'scheduled' then
        update public.sessions x set status = 'superseded' where x.id = other.id;
      end if;
      if s.status = 'scheduled' and s.rescheduled_from is null then
        update public.sessions x set rescheduled_from = other.id where x.id = s.id;
      end if;
    end if;
  end if;
  if (b ->> 'new_invitee') ~ uri_re then
    select * into other from public.sessions x where x.calendly_invitee_uri = b ->> 'new_invitee' for update;
    if found and other.coach_id = s.coach_id and other.client_id = s.client_id and other.id <> s.id
       and other.status = 'scheduled' and other.rescheduled_from is null then
      update public.sessions x set rescheduled_from = s.id where x.id = other.id;
    end if;
  end if;
  return outcome;
end
$$;
revoke all on function public.calendly_apply(jsonb) from public, anon, authenticated;
grant execute on function public.calendly_apply(jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Every 30 minutes, like the other jobs: the function's address and the shared secret come from
-- Vault; without them nothing is sent. Invoker rights: pg_cron runs it as postgres.
create function app.call_sync_calendly() returns void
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
    url := rtrim(base, '/') || '/functions/v1/sync-calendly',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end
$$;
comment on function app.call_sync_calendly() is 'pg_cron: asks sync-calendly to run (address and secret from Vault).';
revoke all on function app.call_sync_calendly() from public, anon, authenticated, service_role;
select cron.schedule('sync-calendly', '11,41 * * * *', 'select app.call_sync_calendly()');

-- The usage panel counts their calls like every function's.
alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('email', 'invite')));
