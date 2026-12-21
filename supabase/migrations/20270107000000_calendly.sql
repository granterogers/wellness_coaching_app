-- Calendly (brief §11): the coach's booking link, and Calendly bookings becoming sessions.
--
-- booking_links: each coach's link to their secret "Coaching session" event type (DECISIONS
-- 2026-12-14). The coach sets it (set_booking_link, at AAL2); their clients read it to book
-- (my_booking_link). The Calendly token belongs to one coach (CALENDLY_COACH_ID, an Edge Function
-- secret), and sync-calendly resolves only that coach's link, only to one of the token's secret
-- event types (calendly_set_event_type), so no other coach and no other event type (a discovery
-- call) can ever be fed in. Only bookings of that event type are stored.
--
-- calendly_apply: one booking (an invitee and its scheduled event, from the webhook or the sync),
-- applied to sessions. Bookings of any other event type are ignored and nothing of them is kept.
-- The client is the one the app pre-filled in utm_content (unless the email names a different
-- client: then nobody), else the one whose email it is (case-insensitive), else, for a reschedule,
-- the one the old booking was for; always among the coach's clients while coaching is open. Anyone
-- else goes to calendly_unmatched, which the coach sees (calendly_unmatched_bookings) until a week
-- after it ends. Applying is idempotent and order-free: a session is keyed by its invitee URI, a
-- duplicate changes nothing, a session that is no longer scheduled never changes again, a
-- cancellation that arrives first is stored as cancelled, a session changes time or place only
-- while coaching is open, a session from a deleted link is left as it was, and a reschedule links
-- the new booking to the old one (rescheduled_from) and supersedes the old one, whichever of the
-- two events comes first. Locks follow an account deletion's order (account, profile, link,
-- sessions) and set_client_status's (link, sessions): the accounts a booking concerns first, in one
-- order, then the client's profile and open link (an ending waits, then cancels it) for a new
-- session, then the sessions involved, in one order.
--
-- calendly_forgotten: the invitee URIs of a deleted account's bookings (URIs only), so the next
-- sync doesn't bring their name and email back as unmatched (nor a reschedule of one); an account
-- deletion also clears their unmatched bookings. Kept until a week after the booking ends.
--
-- The API roles reach none of the tables: clients and the coach go through the RPCs below, and
-- server code (the service role) through calendly_sync_start, calendly_set_event_type and
-- calendly_apply.

create table public.booking_links (
  coach_id uuid primary key references public.profiles (id) on delete cascade,
  -- A Calendly link: https://calendly.com/<path>, lower case (Calendly's paths aren't), no query, no
  -- trailing slash.
  booking_url text not null unique
    check (booking_url ~ '^https://calendly\.com/[a-z0-9_-]+(/[a-z0-9_-]+)*$' and length(booking_url) <= 200),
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
create index calendly_unmatched_email_idx on public.calendly_unmatched (lower(email));

create table public.calendly_forgotten (
  invitee_uri text primary key check (length(invitee_uri) <= 500),
  -- When the booking ends: kept until a week after (Calendly may take bookings far ahead).
  ends_at timestamptz not null,
  forgotten_at timestamptz not null default now()
);
comment on table public.calendly_forgotten is
  'Invitee URIs of deleted accounts'' bookings (no personal data), so the sync never stores them again.';

alter table public.booking_links enable row level security;
alter table public.calendly_unmatched enable row level security;
alter table public.calendly_forgotten enable row level security;
-- The API roles reach neither table (no grant); the policies say so too. The RPCs run as the owner.
create policy booking_links_no_api on public.booking_links as restrictive for all to authenticated
  using (false) with check (false);
create policy calendly_unmatched_no_api on public.calendly_unmatched as restrictive for all to authenticated
  using (false) with check (false);
create policy calendly_forgotten_no_api on public.calendly_forgotten as restrictive for all to authenticated
  using (false) with check (false);
revoke all on public.booking_links from anon, authenticated, service_role;
revoke all on public.calendly_unmatched from anon, authenticated, service_role;
revoke all on public.calendly_forgotten from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The coach sets (or, with null or '', removes) their booking link. Spaces, a query and a trailing
-- slash are dropped and it is kept in lower case; a new link is resolved again by the next sync.
create function public.set_booking_link(url text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  clean text := lower(rtrim(split_part(split_part(btrim(coalesce(url, '')), '?', 1), '#', 1), '/'));
begin
  if not app.is_coach() then
    raise exception 'only a coach sets a booking link' using errcode = '42501';
  end if;
  if clean = '' then
    delete from public.booking_links where coach_id = (select auth.uid());
    return null;
  end if;
  if clean !~ '^https://calendly\.com/[a-z0-9_-]+(/[a-z0-9_-]+)*$' or length(clean) > 200 then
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
-- Server code (sync-calendly): the token owner's link, and their Calendly sessions still to come
-- (by event: its status and what was stored of it), so the sync asks Calendly again only about
-- what has changed.
create function public.calendly_sync_start(coach uuid)
returns table (booking_url text, event_type_uri text, known jsonb)
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url, b.event_type_uri,
         (select coalesce(jsonb_object_agg(x.calendly_event_uri, jsonb_build_object(
                   'status', x.status, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'meeting_url', x.meeting_url)), '{}')
            from public.sessions x
           where x.coach_id = b.coach_id and x.source = 'calendly' and x.calendly_event_uri is not null
             and x.starts_at >= now() and x.link_deleted_at is null)
    from public.booking_links b
   where b.coach_id = calendly_sync_start.coach
$$;
revoke all on function public.calendly_sync_start(uuid) from public, anon, authenticated;
grant execute on function public.calendly_sync_start(uuid) to service_role;

-- Server code: the token owner's link turned out to be this event type (one of the token's own
-- secret event types: the Edge Function checks). True when it changed.
create function public.calendly_set_event_type(coach uuid, event_type_uri text) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if calendly_set_event_type.event_type_uri !~ '^https://api\.calendly\.com/event_types/[A-Za-z0-9_-]{1,100}$' then
    raise exception 'not an event type' using errcode = '22023';
  end if;
  update public.booking_links b set event_type_uri = calendly_set_event_type.event_type_uri, updated_at = now()
   where b.coach_id = calendly_set_event_type.coach
     and b.event_type_uri is distinct from calendly_set_event_type.event_type_uri;
  return found;
end
$$;
revoke all on function public.calendly_set_event_type(uuid, text) from public, anon, authenticated;
grant execute on function public.calendly_set_event_type(uuid, text) to service_role;

-- Keeps a booking's invitee URI, so it is never stored again (a deleted account's).
create function app.calendly_forget(uri text, ends timestamptz) returns void
language sql security definer
set search_path = ''
as $$
  insert into public.calendly_forgotten (invitee_uri, ends_at) values (uri, ends)
  on conflict (invitee_uri) do update set ends_at = greatest(public.calendly_forgotten.ends_at, excluded.ends_at);
$$;
revoke all on function app.calendly_forget(text, timestamptz) from public, anon, authenticated, service_role;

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
  by_email uuid;
  utm_id uuid;
  owner uuid;
  utm_user uuid;
  old_client uuid;
  named uuid[];
  held int;
  starts timestamptz;
  ends timestamptz;
  st text := b ->> 'status';
  rescheduled boolean := coalesce((b ->> 'rescheduled')::boolean, false);
  url text := b ->> 'join_url';
  event_uri text := b ->> 'event_uri';
  old_inv text;
  new_inv text;
  s public.sessions;
  other public.sessions;
  outcome text;
  uri_re constant text := '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}/invitees/[A-Za-z0-9_-]{1,100}$';
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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
  old_inv := case when (b ->> 'old_invitee') ~ uri_re then b ->> 'old_invitee' end;
  new_inv := case when (b ->> 'new_invitee') ~ uri_re then b ->> 'new_invitee' end;

  select * into s from public.sessions x where x.calendly_invitee_uri = invitee;
  if found then
    -- A booking already stored: the accounts of the sessions it may touch first (a deletion locks the
    -- account before its sessions), then those sessions in one order, so two deliveries about a
    -- reschedule arriving together wait for each other instead of deadlocking.
    perform 1 from auth.users u
     where u.id in (select x.client_id from public.sessions x where x.calendly_invitee_uri in (invitee, old_inv, new_inv))
     order by u.id
       for key share;
    perform 1 from public.sessions x
     where x.calendly_invitee_uri in (invitee, old_inv, new_inv)
     order by x.calendly_invitee_uri
       for update;
    select * into s from public.sessions x where x.calendly_invitee_uri = invitee;
    if not found then
      return 'ignored'; -- deleted with its account while this waited (and forgotten with it)
    end if;
  else
    -- A deleted account's booking, or a reschedule of one: never stored again.
    if exists (select 1 from public.calendly_forgotten f where f.invitee_uri in (invitee, old_inv, new_inv)) then
      perform app.calendly_forget(invitee, ends);
      return 'ignored';
    end if;

    -- The people it may name: the client id the app pre-filled, the email's owner (any account) and,
    -- for a reschedule, the old booking's client. Their accounts are locked first, in one order, as an
    -- account deletion locks the account before anything else (its unmatched bookings, profile, link,
    -- sessions); so a deletion either waits for this booking (and then forgets it with the rest) or
    -- commits while this waits (and this booking is forgotten too). One read finds them all, so a
    -- deletion that commits after it is caught by the count below. A booking first seen after a
    -- deletion committed is like any other new booking.
    utm_id := case when (b ->> 'utm_content') ~ uuid_re then (b ->> 'utm_content')::uuid end;
    select (select u.id from auth.users u where lower(u.email) = lower(btrim(b ->> 'email'))),
           (select u.id from auth.users u where u.id = utm_id),
           (select x.client_id from public.sessions x
             where x.calendly_invitee_uri = old_inv and x.coach_id = coach and x.link_deleted_at is null)
      into owner, utm_user, old_client;
    select coalesce(array_agg(distinct x), '{}') into named from unnest(array[owner, utm_user, old_client]) x where x is not null;
    select count(*) into held
      from (select 1 from auth.users u where u.id = any (named) order by u.id for key share) l;
    if held < cardinality(named)
       or exists (select 1 from public.calendly_forgotten f where f.invitee_uri in (invitee, old_inv, new_inv)) then
      perform app.calendly_forget(invitee, ends); -- an account named was deleted while this waited
      return 'ignored';
    end if;

    -- Who it is, among the coach's clients while coaching is open: the client id the app pre-filled
    -- (unless the email typed names a different client: then nobody), else the email's owner, else
    -- the old booking's client.
    select cc.client_id into by_email from public.coach_clients cc
     where cc.coach_id = coach and cc.client_id = owner and cc.status in ('invited', 'active', 'paused');
    if utm_id is not null and by_email is not null and by_email <> utm_id then
      client := null; -- the email typed names a different client from the id the app pre-filled
    else
      select cc.client_id into client from public.coach_clients cc
       where cc.coach_id = coach and cc.client_id = utm_id and cc.status in ('invited', 'active', 'paused');
      client := coalesce(client, by_email, old_client);
    end if;
    if client is not null then
      -- Then the profile, the open link (an ending waits, then cancels it) and the sessions it may
      -- touch, in an ending's and a deletion's order.
      perform 1 from public.profiles p where p.id = client for key share;
      perform 1 from public.coach_clients cc
       where cc.coach_id = coach and cc.client_id = client and cc.status in ('invited', 'active', 'paused')
         for share;
      if not found then
        client := null;
      else
        perform 1 from public.sessions x
         where x.calendly_invitee_uri in (invitee, old_inv, new_inv)
         order by x.calendly_invitee_uri
           for update;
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
      return 'unchanged';
    elsif st = 'canceled' then
      update public.sessions x set status = case when rescheduled then 'superseded' else 'cancelled' end
       where x.id = s.id returning * into s;
      outcome := case when rescheduled then 'superseded' else 'cancelled' end;
    elsif (s.starts_at, s.ends_at, s.meeting_url, s.calendly_event_uri) is distinct from (starts, ends, url, event_uri)
          and exists (select 1 from public.coach_clients cc
                       where cc.coach_id = s.coach_id and cc.client_id = s.client_id
                         and cc.status in ('invited', 'active', 'paused')) then
      update public.sessions x set starts_at = starts, ends_at = ends, meeting_url = url, calendly_event_uri = event_uri
       where x.id = s.id returning * into s;
      outcome := 'updated';
    else
      outcome := 'unchanged';
    end if;
  end if;

  -- A reschedule: the new booking names the old one (old_invitee) and the old one's cancellation
  -- names the new one (new_invitee). Whichever arrives, the new one points at the old one and the
  -- old one is superseded; only between sessions of the same coach and client, neither from a
  -- deleted link.
  if old_inv is not null then
    select * into other from public.sessions x where x.calendly_invitee_uri = old_inv;
    if found and other.coach_id = s.coach_id and other.client_id = s.client_id and other.id <> s.id
       and other.link_deleted_at is null then
      if other.status = 'scheduled' then
        update public.sessions x set status = 'superseded' where x.id = other.id;
      end if;
      if s.status = 'scheduled' and s.rescheduled_from is null then
        update public.sessions x set rescheduled_from = other.id where x.id = s.id;
      end if;
    end if;
  end if;
  if new_inv is not null then
    select * into other from public.sessions x where x.calendly_invitee_uri = new_inv;
    if found and other.coach_id = s.coach_id and other.client_id = s.client_id and other.id <> s.id
       and other.link_deleted_at is null and other.status = 'scheduled' and other.rescheduled_from is null then
      update public.sessions x set rescheduled_from = s.id where x.id = other.id;
    end if;
  end if;
  return outcome;
end
$$;
revoke all on function public.calendly_apply(jsonb) from public, anon, authenticated;
grant execute on function public.calendly_apply(jsonb) to service_role;

-- ---------------------------------------------------------------------------------------------
-- An account deletion forgets the person's Calendly bookings. Each Calendly session deleted (only
-- ever by an account's deletion, its sessions going by cascade) leaves its invitee URI, under the
-- session's row lock, so a booking applied while the deletion waited is forgotten too. The person's
-- unmatched bookings go with them, from auth.users, where the email still is.
create function app.forget_calendly_session() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.calendly_forgotten (invitee_uri, ends_at) values (old.calendly_invitee_uri, old.ends_at)
  on conflict (invitee_uri) do nothing;
  return old;
end
$$;
comment on function app.forget_calendly_session() is
  'Trigger: a deleted Calendly session leaves its invitee URI, so the sync never stores it again.';
revoke all on function app.forget_calendly_session() from public, anon, authenticated, service_role;
create trigger forget_calendly_session before delete on public.sessions
  for each row when (old.calendly_invitee_uri is not null) execute function app.forget_calendly_session();

create function app.forget_calendly_person() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.email is not null then
    insert into public.calendly_forgotten (invitee_uri, ends_at)
    select u.invitee_uri, u.ends_at from public.calendly_unmatched u where lower(u.email) = lower(old.email)
    on conflict (invitee_uri) do nothing;
    delete from public.calendly_unmatched u where lower(u.email) = lower(old.email);
  end if;
  return old;
end
$$;
comment on function app.forget_calendly_person() is
  'Trigger: an account deletion forgets the person''s unmatched Calendly bookings (URIs kept, rows gone).';
revoke all on function app.forget_calendly_person() from public, anon, authenticated, service_role;
create trigger forget_calendly_person before delete on auth.users
  for each row execute function app.forget_calendly_person();

-- Daily, whether or not Calendly can be reached: unmatched bookings and forgotten URIs a week after
-- the booking ends.
create function app.calendly_prune() returns void
language sql
set search_path = ''
as $$
  delete from public.calendly_unmatched u where u.ends_at < now() - interval '7 days';
  delete from public.calendly_forgotten f where f.ends_at < now() - interval '7 days';
$$;
comment on function app.calendly_prune() is 'pg_cron: clears unmatched bookings and forgotten URIs no longer needed.';
revoke all on function app.calendly_prune() from public, anon, authenticated, service_role;
select cron.schedule('calendly-prune', '27 3 * * *', 'select app.calendly_prune()');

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
