-- Phase 3: the coach invites a client (brief §5 invite flow), plus three hardening items from the
-- rls-auditor's review of the auth schema (PR #12).

-- ---------------------------------------------------------------------------------------------
-- Hardening
-- ---------------------------------------------------------------------------------------------

-- 1. API roles get row privileges only. TRUNCATE skips row triggers, so with it the service role
--    could empty coach_clients or screenings past the lifecycle and append-only guards; REFERENCES
--    and TRIGGER (INSTEAD OF triggers on views) are never needed by server code. Future tables and
--    views start without them too (000_security_guards checks every table and view).
revoke all on public.profiles, public.coach_clients, public.client_settings, public.consents,
  public.screenings, public.coach_health_reviews from service_role;
grant select, insert, update, delete on public.profiles, public.coach_clients, public.client_settings,
  public.consents, public.screenings, public.coach_health_reviews to service_role;
revoke all on public.current_consents, public.current_screenings from service_role;
-- Identity inserts need no sequence grant; setval() would break every later insert.
revoke all on sequence public.consents_id_seq, public.screenings_id_seq from service_role;
grant select on public.current_consents, public.current_screenings to service_role;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;

-- 2. An API role ending a link must date the end within a day of today (the client's local date
--    can trail or lead UTC by a day). set_client_status already does; this binds direct
--    service-role writes too, so a link cannot be ended with a back-dated end that would put it
--    past retention at once, or a far-future one that would keep it from retention for ever.
--    Only the move to ended is checked: an ended row cannot change anyway.
create or replace function app.coach_clients_guard() returns trigger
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
  if api and new.status = 'ended' and old.status <> 'ended'
     and new.ends_on not between current_date - 1 and current_date + 1 then
    raise exception 'a link ends today' using errcode = '23514';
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

-- 3. The one update a screening version allows (based_on_id cleared when the version it names is
--    deleted) is accepted only from the foreign key's own action, which runs one trigger level
--    down. A direct UPDATE at the top level is refused like every other change.
create or replace function app.screenings_immutable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.pg_trigger_depth() > 1
     and new.based_on_id is null and old.based_on_id is not null
     and (to_jsonb(new) - 'based_on_id') = (to_jsonb(old) - 'based_on_id') then
    return new;
  end if;
  raise exception 'screening versions cannot be changed; record a new version' using errcode = '42501';
end
$$;

-- ---------------------------------------------------------------------------------------------
-- invite_client
-- ---------------------------------------------------------------------------------------------

-- The coach (AAL2) invites a client by email, or re-invites one (brief §5). Called by the
-- invite-client Edge Function with the coach's own JWT, so Postgres makes the access decision.
-- The function creates the sign-in account with the admin API only after this returns 'no_user',
-- then calls again.
--
-- Results:
--   no_user           no account has this email yet
--   invited / resent  a new invite, or an open (invited or withdrawn) one sent again; the profile
--                     takes the details given while the person has never signed in or accepted
--                     an invite (afterwards the details are theirs)
--   active            already working with this coach (active or paused): nothing changes
--   ended             this coach's link ended; it stays read-only until retention
--   not_client        the email belongs to a coach
--   linked_elsewhere  the client has an open link with another coach
--
-- Every call for the same account is serialised, so two invites at once give one link.
create function public.invite_client(client_email text, client_name text, client_locale text,
  client_timezone text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  addr text := lower(btrim(client_email));
  -- Tabs and line breaks would show in the email greeting; any run of whitespace becomes one space.
  nm text := btrim(regexp_replace(client_name, '[[:space:]]+', ' ', 'g'));
  uid uuid;
  prof public.profiles%rowtype;
  link public.coach_clients%rowtype;
  accepted boolean;
  result text;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if addr is null or char_length(addr) > 254 or addr !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  if nm is null or char_length(nm) not between 1 and 120 then
    raise exception 'invalid name' using errcode = '22023';
  end if;
  if client_locale is null or client_locale not in ('en', 'es') then
    raise exception 'invalid locale' using errcode = '22023';
  end if;
  if not app.is_valid_timezone(client_timezone) then
    raise exception 'invalid timezone' using errcode = '22023';
  end if;

  select u.id into uid from auth.users u where lower(u.email) = addr;
  if uid is null then
    return jsonb_build_object('result', 'no_user');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('invite_client:' || uid::text, 0));

  select * into prof from public.profiles p where p.id = uid for update;
  if found and prof.role <> 'client' then
    return jsonb_build_object('result', 'not_client');
  end if;
  select * into link from public.coach_clients cc where cc.coach_id = me and cc.client_id = uid for update;
  if found and link.status in ('active', 'paused') then
    return jsonb_build_object('result', 'active');
  end if;
  if found and link.status = 'ended' then
    return jsonb_build_object('result', 'ended');
  end if;
  if exists (select 1 from public.coach_clients cc
              where cc.client_id = uid and cc.coach_id <> me and cc.status in ('invited', 'active', 'paused')) then
    return jsonb_build_object('result', 'linked_elsewhere');
  end if;

  if prof.id is null then
    insert into public.profiles (id, role, full_name, locale, timezone)
    values (uid, 'client', nm, client_locale, client_timezone);
  else
    -- Never overwrite details the person may have edited: after any sign-in (a withdrawn invitee
    -- can still sign in) or after accepting any coach's invite.
    accepted := exists (select 1 from public.coach_clients cc
                         where cc.client_id = uid and cc.status in ('active', 'paused', 'ended'))
             or exists (select 1 from auth.users u where u.id = uid and u.last_sign_in_at is not null);
    if not accepted then
      update public.profiles
         set full_name = nm, locale = client_locale, timezone = client_timezone
       where id = uid;
    end if;
  end if;
  insert into public.client_settings (client_id) values (uid) on conflict (client_id) do nothing;

  if link.client_id is null then
    insert into public.coach_clients (coach_id, client_id) values (me, uid);
    result := 'invited';
  else
    -- A repeat within a minute (a double click, a retried request) keeps invited_at, so the email's
    -- idempotency key repeats and Resend sends it once. A deliberate resend later gets a new one.
    update public.coach_clients
       set status = 'invited',
           invited_at = case when link.status = 'invited' and link.invited_at > now() - interval '1 minute'
                             then link.invited_at else now() end
     where coach_id = me and client_id = uid;
    result := case when link.status = 'withdrawn' then 'invited' else 'resent' end;
  end if;

  select * into prof from public.profiles p where p.id = uid;
  select * into link from public.coach_clients cc where cc.coach_id = me and cc.client_id = uid;
  return jsonb_build_object(
    'result', result,
    'client_id', uid,
    'full_name', prof.full_name,
    'locale', prof.locale,
    'invited_at', link.invited_at);
end
$$;
comment on function public.invite_client(text, text, text, text) is
  'rpc: coach invites or re-invites a client (invite-client Edge Function)';
revoke execute on function public.invite_client(text, text, text, text) from public, anon;
grant execute on function public.invite_client(text, text, text, text) to authenticated;
