-- Phase 6.6: a private calendar feed of the client's own sessions (brief §11), for a calendar app to
-- subscribe to at /functions/v1/ics/{token}.ics.
--
-- calendar_feeds: one feed per client, named by a token of 32 random bytes that is shown to the
-- client once and never stored; only its SHA-256 is kept. Nobody reads or writes the table through
-- the API: the signed-in client turns their feed on (or gets a new link, which stops the old one),
-- checks whether it is on, and turns it off through three RPCs. The ics function (no JWT: a calendar
-- app sends none) passes the token to calendar_feed as the service role, which answers with the
-- sessions of that token's client, or null.
--
-- The feed holds what the client reads in the app (sessions_select_self): their own sessions with
-- any coach, scheduled or completed, from 90 days ago on. Cancelled and superseded ones are left
-- out, so a subscribed calendar drops them. Each event's UID is the first session of its reschedule
-- chain, as in the app's "Add to calendar" file, so a moved session moves in the calendar.

create table public.calendar_feeds (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  token_hash bytea not null unique check (length(token_hash) = 32),
  created_at timestamptz not null default now()
);
comment on table public.calendar_feeds is
  'Each client''s calendar feed: the SHA-256 of its token only. Through RPCs; read by the ics function.';

alter table public.calendar_feeds enable row level security;
create policy calendar_feeds_no_api on public.calendar_feeds as restrictive for all to authenticated
  using (false) with check (false);
revoke all on public.calendar_feeds from anon, authenticated, service_role;

-- The SHA-256 of a feed token as the client got it (43 base64url characters), or null for anything
-- else.
create function app.calendar_feed_hash(token text) returns bytea
language sql immutable
set search_path = ''
as $$
  select case when token ~ '^[A-Za-z0-9_-]{43}$' then pg_catalog.sha256(pg_catalog.convert_to(token, 'UTF8')) end
$$;
revoke all on function app.calendar_feed_hash(text) from public, anon, authenticated, service_role;

-- Turns the caller's feed on, or replaces its link (the old one stops at once). Returns the new token,
-- which is never shown again. Clients only.
create function public.create_my_calendar_feed() returns text
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  token text;
begin
  if me is null or not exists (select 1 from public.profiles p where p.id = me and p.role = 'client') then
    raise exception 'only a client has a calendar feed' using errcode = '42501';
  end if;
  token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into public.calendar_feeds as f (client_id, token_hash)
  values (me, app.calendar_feed_hash(token))
  on conflict (client_id) do update set token_hash = excluded.token_hash, created_at = now();
  return token;
end $$;
comment on function public.create_my_calendar_feed() is
  'rpc: the caller''s calendar feed on, with a new link (the old one stops); the token is shown once.';

-- Turns the caller's feed off.
create function public.revoke_my_calendar_feed() returns void
language sql volatile security definer
set search_path = ''
as $$
  delete from public.calendar_feeds where client_id = (select auth.uid())
$$;
comment on function public.revoke_my_calendar_feed() is 'rpc: the caller''s calendar feed off.';

-- When the caller's current feed link was made, or null when the feed is off.
create function public.my_calendar_feed() returns timestamptz
language sql stable security definer
set search_path = ''
as $$
  select created_at from public.calendar_feeds where client_id = (select auth.uid())
$$;
comment on function public.my_calendar_feed() is 'rpc: when the caller''s calendar feed link was made, or null.';

revoke all on function public.create_my_calendar_feed() from public, anon, authenticated, service_role;
revoke all on function public.revoke_my_calendar_feed() from public, anon, authenticated, service_role;
revoke all on function public.my_calendar_feed() from public, anon, authenticated, service_role;
grant execute on function public.create_my_calendar_feed() to authenticated;
grant execute on function public.revoke_my_calendar_feed() to authenticated;
grant execute on function public.my_calendar_feed() to authenticated;

-- The ics function's one call: the feed of the client a token names, as
-- {"locale", "sessions": [{"uid", "starts_at", "ends_at", "meeting_url"}]} (an empty list when they
-- have none), or null for an unknown or malformed token. Service role only.
create function public.calendar_feed(token text) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with recursive feed as (
    select f.client_id, p.locale
      from public.calendar_feeds f join public.profiles p on p.id = f.client_id
     where f.token_hash = app.calendar_feed_hash(calendar_feed.token)
  ),
  mine as (
    select s.* from public.sessions s join feed on feed.client_id = s.client_id
  ),
  -- Each session's first ancestor in its reschedule chain: the client's own sessions only, and only
  -- through sessions that were superseded (one still shown keeps its own id, so no two events share
  -- a UID).
  chain (id, origin, depth) as (
    select m.id, m.id, 0 from mine m
    union all
    select c.id, m.rescheduled_from, c.depth + 1
      from chain c join mine m on m.id = c.origin
     where m.rescheduled_from is not null and c.depth < 50
       and exists (select 1 from mine p where p.id = m.rescheduled_from and p.status = 'superseded')
  ),
  origin as (
    select distinct on (c.id) c.id, c.origin from chain c order by c.id, c.depth desc
  ),
  -- At most 500: the latest (all those to come first, then the most recent past ones).
  shown as (
    select o.origin, m.starts_at, m.ends_at, m.meeting_url, m.id
      from mine m join origin o on o.id = m.id
     where m.status in ('scheduled', 'completed') and m.ends_at > now() - interval '90 days'
     order by m.starts_at desc, m.id desc
     limit 500
  )
  select jsonb_build_object(
           'locale', feed.locale,
           'sessions', coalesce((select jsonb_agg(jsonb_build_object('uid', x.origin, 'starts_at', x.starts_at,
                                                                     'ends_at', x.ends_at, 'meeting_url', x.meeting_url)
                                                  order by x.starts_at, x.id)
                                   from shown x), '[]'::jsonb))
    from feed
$$;
comment on function public.calendar_feed(text) is
  'The ics function''s read: a feed token''s client''s language and sessions, or null (service role only).';
revoke all on function public.calendar_feed(text) from public, anon, authenticated, service_role;
grant execute on function public.calendar_feed(text) to service_role;

-- The usage panel counts its calls like every function's.
alter table app.usage_counts drop constraint usage_counts_known,
  add constraint usage_counts_known check ((kind, name) in (
    ('function', 'invite-client'), ('function', 'delete-account'), ('function', 'voice-note-url'),
    ('function', 'purge-voice-notes'), ('function', 'send-reminders'), ('function', 'calendly-webhook'),
    ('function', 'sync-calendly'), ('function', 'ics'), ('email', 'invite')));
