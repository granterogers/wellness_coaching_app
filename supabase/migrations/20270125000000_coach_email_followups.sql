-- Coach email updates, follow-ups (DECISIONS 2026-12-29, "Coach email updates: follow-ups"):
--  1. Every address needs a code, the sign-in address too: with Auth's autoconfirm on,
--     auth.users.email_confirmed_at may not prove that the coach reads that inbox (an email change can
--     be confirmed without a message). Only re-saving the address already confirmed needs none.
--  2. No news lost: an email dropped unsent because it waited too long gives its first sign-ins and
--     finished setups back (no longer marked as alerted, and a summary's "since" moved back), so the
--     next alert or summary tells them.
--  3. A summary's unheard notes are counted again when it is claimed, by the voice- and video-note
--     consents as they stand then (never more than when it was queued).

-- ---------------------------------------------------------------------------------------------
-- 1. Every address needs a code
-- ---------------------------------------------------------------------------------------------
drop function public.use_sign_in_email_for_updates();

-- Asks for a code to confirm an address (coach-notify calls it with the coach's JWT, then has the code
-- made and emailed). Only the address already confirmed needs none: 'confirmed'. At most five codes an
-- hour and ten a day (UTC): 'too_many'. Otherwise the address waits for its code: 'code', with the
-- coach's id and language for coach-notify.
create or replace function public.request_coach_email_code(address text)
returns table (result text, coach_id uuid, locale text)
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  today constant date := (now() at time zone 'UTC')::date;
  addr text := lower(btrim(request_coach_email_code.address));
  cur app.coach_email_settings%rowtype;
  n_today integer;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not app.plain_email(addr) then
    raise exception 'invalid address' using errcode = '22023';
  end if;
  insert into app.coach_email_settings (coach_id) values (me) on conflict do nothing;
  select * into cur from app.coach_email_settings s where s.coach_id = me for update;
  if addr = cur.address then
    -- Saving it again ends a code that was waiting for another address.
    update app.coach_email_settings s
       set pending_address = null, pending_requested_at = null, code_hash = null, code_expires_at = null,
           code_attempts = 0, updated_at = now()
     where s.coach_id = me;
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
  'rpc: the calling coach (AAL2) asks for a code to confirm an address for their email updates';
revoke all on function public.request_coach_email_code(text) from public, anon, authenticated;
grant execute on function public.request_coach_email_code(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. No news lost
-- ---------------------------------------------------------------------------------------------
-- What a queued email changed when it was queued, so a drop can undo it: the events it marked as
-- alerted, the run that marked them (its `at_time`), and for a summary the coach's last summary time
-- before it.
alter table app.coach_outbox
  add column event_ids bigint[] not null default '{}',
  add column marked_at timestamptz,
  add column prior_digest_at timestamptz;
comment on column app.coach_outbox.event_ids is 'The first sign-ins and finished setups this email marked as alerted.';
comment on column app.coach_outbox.marked_at is 'The queue run that marked them (and set a summary''s last_digest_at).';
comment on column app.coach_outbox.prior_digest_at is 'A summary: the coach''s last_digest_at before it was queued.';

-- Emails dropped unsent give their news back: their events are no longer marked as alerted (unless
-- something marked them since), so the next alert allowed carries them if their kind is on; and a
-- summary's "since" goes back to where it was (unless a later summary moved it), so the next summary
-- carries them too. Newest first, so two dropped summaries in a row step back past both. The day's
-- summary itself isn't queued again: the next one says what is new. Owner only.
create function app.coach_news_back(dropped app.coach_outbox[]) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  r app.coach_outbox;
begin
  foreach r in array array(select x from unnest(coach_news_back.dropped) x order by x.id desc) loop
    update app.coach_events e set alerted_at = null
     where e.coach_id = r.coach_id and e.id = any(r.event_ids) and e.alerted_at = r.marked_at;
    if r.kind = 'digest' then
      update app.coach_email_settings s set last_digest_at = r.prior_digest_at
       where s.coach_id = r.coach_id and s.last_digest_at = r.marked_at;
    end if;
  end loop;
end
$$;
comment on function app.coach_news_back(app.coach_outbox[]) is
  'coach email updates: emails dropped unsent give their first sign-ins and finished setups back (owner only)';
revoke all on function app.coach_news_back(app.coach_outbox[]) from public, anon, authenticated, service_role;

-- Queues what is due at `at_time`, for coaches with a confirmed address and a verified authenticator
-- (a coach who could not sign in to the coach area gets no summary of it):
--  * each coach's summary once per local date once their time has passed (none on a day with no open
--    link); the first sign-ins and finished setups it carries are marked as alerted, so no alert
--    repeats them;
--  * one alert per coach for the first sign-ins and finished setups of the last day not yet sent, of
--    the kinds they turned on, at most one an hour and eight a local day (the rest wait for the next
--    run allowed, or go in the next summary).
-- Each email notes what it marked, so one dropped unsent gives it back (app.coach_news_back). Also
-- clears what nothing will send or read again. Returns how many emails are waiting. Owner only
-- (pg_cron).
create or replace function app.queue_coach_emails(at_time timestamptz default now()) returns integer
language plpgsql volatile
set search_path = ''
as $$
declare
  c record;
  facts jsonb;
  stale app.coach_outbox[];
  n integer;
begin
  -- A queued email is sent within minutes or not at all (claim_coach_emails drops it after 30); one
  -- dropped here gives its news back.
  with gone as (
    delete from app.coach_outbox o where o.queued_at < now() - interval '30 minutes' returning o)
  select array_agg(gone.o) into stale from gone;
  if stale is not null then
    perform app.coach_news_back(stale);
  end if;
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
      -- The summary carries them now ("New since your last summary").
      with marked as (
        update app.coach_events e set alerted_at = queue_coach_emails.at_time
         where e.coach_id = c.coach_id and e.alerted_at is null and e.occurred_at <= queue_coach_emails.at_time
        returning e.id)
      insert into app.coach_outbox (coach_id, kind, local_date, payload, event_ids, marked_at, prior_digest_at)
      select c.coach_id, 'digest', c.day, facts, coalesce((select array_agg(m.id order by m.id) from marked m), '{}'),
             queue_coach_emails.at_time, c.last_digest_at;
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
  insert into app.coach_outbox (coach_id, kind, local_date, payload, event_ids, marked_at)
  select d.coach_id, 'alert', d.coach_day,
         jsonb_build_object('events', jsonb_agg(jsonb_build_object('id', d.id, 'client_id', d.client_id, 'kind', d.kind,
                                                                   'full_name', d.full_name, 'occurred_at', d.occurred_at)
                                                order by d.occurred_at, d.id)),
         array_agg(d.id order by d.id), queue_coach_emails.at_time
    from due d
    join marked m on m.id = d.id
   group by d.coach_id, d.coach_day;

  select count(*)::integer into n from app.coach_outbox;
  return n;
end
$$;
comment on function app.queue_coach_emails(timestamptz) is 'pg_cron: queues the coach emails due now (owner only)';
revoke all on function app.queue_coach_emails(timestamptz) from public, anon, authenticated, service_role;

-- The emails waiting, claimed: each is deleted before it is returned, so it is sent at most once. One
-- queued more than 30 minutes ago is dropped and gives its news back (app.coach_news_back); one whose
-- switch was turned off, or whose address went, since it was queued is dropped; what is returned is
-- filtered as it stands now (app.coach_payload_now). At most `max_rows` (1–100) a call. The service
-- role only (coach-notify).
create or replace function public.claim_coach_emails(max_rows integer default 20)
returns table (id bigint, kind text, coach_id uuid, address text, locale text, timezone text, full_name text,
               local_date date, payload jsonb)
language plpgsql volatile security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  taken app.coach_outbox[];
  stale app.coach_outbox[];
begin
  with picked as (
    select o.id from app.coach_outbox o
     order by o.id
     limit greatest(1, least(coalesce(claim_coach_emails.max_rows, 20), 100))
       for update skip locked),
  gone as (
    delete from app.coach_outbox o using picked where o.id = picked.id returning o)
  select array_agg(gone.o) into taken from gone;
  if taken is null then
    return;
  end if;
  stale := array(select x from unnest(taken) x where x.queued_at < now() - interval '30 minutes');
  if cardinality(stale) > 0 then
    perform app.coach_news_back(stale);
  end if;

  return query
  select f.id, f.kind, f.coach_id, f.address, f.locale, f.timezone, f.full_name, f.local_date, f.payload
    from (select g.id, g.kind, g.coach_id, s.address, p.locale, p.timezone, p.full_name, g.local_date,
                 app.coach_payload_now(g.coach_id, g.kind, g.payload, s.on_first_signin, s.on_setup_done) as payload
            from unnest(taken) g
            join app.coach_email_settings s on s.coach_id = g.coach_id and s.address is not null
            join public.profiles p on p.id = g.coach_id
           where g.queued_at >= now() - interval '30 minutes'
             and case g.kind when 'digest' then s.daily_digest else s.on_first_signin or s.on_setup_done end) f
   where f.payload is not null
   order by f.id;
end
$$;
comment on function public.claim_coach_emails(integer) is
  'coach-notify: claims the coach emails waiting (deleted before they are sent; service role only)';
revoke all on function public.claim_coach_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_coach_emails(integer) to service_role;

-- ---------------------------------------------------------------------------------------------
-- 3. Unheard notes counted again when claimed
-- ---------------------------------------------------------------------------------------------
-- A queued email as it may still be sent: only the clients whose link with the coach is still open
-- (invited, active or paused; an account deleted since takes its link with it), and for a client whose
-- health-data consent was withdrawn since, nothing about their practice or notes (as the roster shows
-- them: no days, no last activity, no unheard notes). For the others, the unheard notes still allowed
-- now (each note's own consent, voice or video, given and not withdrawn since it was recorded, and a
-- video note not past its 30 days), never more than were counted when it was queued. An alert keeps
-- only the kinds still turned on. Null when nothing is left.
create or replace function app.coach_payload_now(coach uuid, kind text, payload jsonb, on_first_signin boolean,
                                                 on_setup_done boolean) returns jsonb
language sql stable
set search_path = ''
as $$
  with open_links as (
    select cc.client_id, app.has_health_consent(cc.client_id) as consent
      from public.coach_clients cc
     where cc.coach_id = coach_payload_now.coach and cc.status in ('invited', 'active', 'paused')),
  clients as (
    select coalesce(jsonb_agg(case when l.consent
                                   then x.v || jsonb_build_object('unheard_voice_notes',
                                          least(coalesce((x.v ->> 'unheard_voice_notes')::integer, 0), notes.n))
                                   else x.v || jsonb_build_object('health_consent', false, 'sees_logs', false,
                                                                  'days', '[]'::jsonb, 'last_active_at', null,
                                                                  'health_updated', null, 'unheard_voice_notes', 0) end
                              order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'clients', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id::text = x.v ->> 'client_id'
      cross join lateral (
        select count(*)::integer as n
          from public.voice_notes vn
         where vn.client_id = l.client_id and vn.heard_by_coach_at is null
           and app.has_consent(vn.client_id, app.note_consent(vn.mime_type))
           and not app.note_withdrawn(vn.client_id, vn.created_at, app.note_consent(vn.mime_type))
           and not app.note_expired(vn.created_at, vn.mime_type)) notes),
  events as (
    select coalesce(jsonb_agg(x.v order by x.n), '[]'::jsonb) as v
      from jsonb_array_elements(coalesce(coach_payload_now.payload -> 'events', '[]'::jsonb)) with ordinality x(v, n)
      join open_links l on l.client_id::text = x.v ->> 'client_id'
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
  'coach email updates: a queued email filtered by today''s links, consents and switches';
revoke all on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;
