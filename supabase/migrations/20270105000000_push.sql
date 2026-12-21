-- Push reminders (brief §9): where to send them, and what was sent.
--
-- push_subscriptions: one row per browser that turned reminders on (the endpoint is the browser's
-- push address, unique). Nobody reads or writes it through the API: the signed-in user saves and
-- forgets their own device through two RPCs, and server code (send-reminders, as the service role)
-- reads it, notes a success and deletes subscriptions the push service says are gone (404/410).
-- Saving an endpoint that another account saved hands it to the caller only with the same keys
-- (the same browser subscription, now signed in as someone else): knowing an endpoint alone isn't
-- enough to silence someone's reminders. A coach saves a device only at AAL2 (their session
-- reminders name clients). Endpoints are limited to the browsers' push services (the same hosts
-- as isKnownPushService in _shared/webpush.ts), so the server never posts to an address a client
-- made up. At most ten devices per person: the one saved least recently goes. No user agent is kept
-- (nothing would read it).
--
-- notification_log: one row per reminder sent, written before the push goes out, so overlapping or
-- retried runs send each reminder at most once: the daily and reflection reminders once per person
-- and local date, a session's reminders once per session and kind (whatever the date where the run
-- falls). Server code only.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique
    check (endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[!-~]+$'
           and length(endpoint) <= 2000),
  -- The browser's keys, base64url (RFC 8291): an uncompressed P-256 public key (65 bytes starting
  -- 0x04, so 87 characters starting B) and a 16-byte secret.
  p256dh text not null check (p256dh ~ '^B[A-Za-z0-9_-]{86}=?$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}(==)?$'),
  created_at timestamptz not null default now(),
  -- When its owner last saved it (every app open with reminders on): the ten kept are the latest.
  saved_at timestamptz not null default now(),
  last_success_at timestamptz
);
comment on table public.push_subscriptions is 'Browsers that turned reminders on: saved and forgotten through RPCs, read by server code.';
create index push_subscriptions_user_idx on public.push_subscriptions (user_id, saved_at);

create table public.notification_log (
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('daily', 'reflection', 'session_24h', 'session_1h')),
  local_date date not null,
  ref_id uuid,
  sent_at timestamptz not null default now(),
  constraint notification_log_once unique nulls not distinct (user_id, kind, local_date, ref_id),
  -- Session reminders name their session; the daily and reflection ones name none.
  constraint notification_log_ref check ((kind in ('session_24h', 'session_1h')) = (ref_id is not null))
);
-- A session's reminder once, whichever local date each run computes (midnight, a zone change).
create unique index notification_log_session_once on public.notification_log (user_id, kind, ref_id)
  where ref_id is not null;
comment on table public.notification_log is 'Reminders sent: at most one per person, kind, local date and session.';

alter table public.push_subscriptions enable row level security;
alter table public.notification_log enable row level security;
-- The API roles reach neither table (no grant); the policies say so too. Server code runs as the
-- service role.
create policy push_subscriptions_no_api on public.push_subscriptions as restrictive for all to authenticated
  using (false) with check (false);
create policy notification_log_no_api on public.notification_log as restrictive for all to authenticated
  using (false) with check (false);
revoke all on public.push_subscriptions from anon, authenticated, service_role;
revoke all on public.notification_log from anon, authenticated, service_role;
grant select, delete on public.push_subscriptions to service_role;
grant update (last_success_at) on public.push_subscriptions to service_role;
grant select, insert, delete on public.notification_log to service_role;

-- Saves this browser's subscription for the caller (or takes it over, with the same keys, from
-- whoever saved it before), keeping their ten most recently saved devices.
create function public.save_push_subscription(endpoint text, p256dh text, auth_secret text)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  -- clock_timestamp: devices saved one after another keep their order.
  at timestamptz := clock_timestamp();
  owner uuid;
  my_role text;
begin
  if me is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  -- Locks the caller's profile: their saves run one at a time, so the cap holds. A coach at AAL2 only.
  -- (no key update: foreign keys naming the profile, ticks and the like, don't wait for it).
  select p.role into my_role from public.profiles p where p.id = me for no key update;
  if my_role = 'coach' and coalesce((select auth.jwt()) ->> 'aal', '') <> 'aal2' then
    raise exception 'a coach turns on reminders with two-step sign-in' using errcode = '42501';
  end if;
  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth, created_at, saved_at)
  values (me, save_push_subscription.endpoint, save_push_subscription.p256dh, save_push_subscription.auth_secret, at, at)
  on conflict on constraint push_subscriptions_endpoint_key do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        saved_at = excluded.saved_at,
        -- A new owner starts afresh.
        created_at = case when s.user_id = excluded.user_id then s.created_at else excluded.created_at end,
        last_success_at = case when s.user_id = excluded.user_id then s.last_success_at end
    -- Someone else's endpoint changes hands only with its own keys: the same browser subscription.
    where s.user_id = excluded.user_id or (s.p256dh = excluded.p256dh and s.auth = excluded.auth)
  returning s.user_id into owner;
  if owner is null then
    raise exception 'this browser is saved for someone else' using errcode = '42501';
  end if;
  delete from public.push_subscriptions s
   where s.user_id = me
     and s.id not in (select k.id from public.push_subscriptions k where k.user_id = me
                       order by k.saved_at desc, k.id limit 10);
end
$$;
comment on function public.save_push_subscription(text, text, text) is
  'rpc: saves this browser''s push subscription for the caller (Turn on reminders)';
revoke all on function public.save_push_subscription(text, text, text) from public, anon, service_role;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- Forgets this browser's subscription, if it is the caller's (Turn off, sign out).
create function public.forget_push_subscription(endpoint text) returns void
language sql volatile security definer
set search_path = ''
as $$
  delete from public.push_subscriptions s
   where s.endpoint = forget_push_subscription.endpoint and s.user_id = (select auth.uid());
$$;
comment on function public.forget_push_subscription(text) is
  'rpc: forgets this browser''s push subscription if it is the caller''s (Turn off reminders, sign out)';
revoke all on function public.forget_push_subscription(text) from public, anon, service_role;
grant execute on function public.forget_push_subscription(text) to authenticated;
