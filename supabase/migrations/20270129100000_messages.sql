-- Messages between the coach and each client (DECISIONS 2026-12-30, "Messages"): short written
-- notes, one thread per coaching link, so the loop closes in the app (a reply to a voice note or a
-- reflection, a word of encouragement, a question back).
--
-- The rules:
--  * One thread per link (coach_id, client_id), gone with the link: a deleted invite, the retention
--    purge, either account deleted (a cascade from coach_clients).
--  * The client and their coach (AAL2) write while the link is open (invited, active or paused).
--    Once it has ended the thread is read-only: the client reads it (and exports it), the coach reads
--    what was written before it ended. A withdrawn invite's thread is nobody's to read.
--  * Plain text, 1 to 2,000 characters, never edited or deleted by anyone (only by the cascade).
--  * Read only through mark_messages_read (the other side's messages, up to a moment).
--  * A coach's message may name the voice note or the reflection it answers: one of that client's,
--    that the coach can read when writing.
--  * Correspondence, not health data: withdrawing health-data consent doesn't hide it from the
--    coach (docs/PRIVACY.md says so, as it says what a message may contain).
--  * A new message pulses the coach's roster topic; the roster counts the client's unread ones.
--  * The other side hears of it: a push (the client's with Gentle reminders on; the coach's on the
--    devices they saved), claimed in notification_log before it is sent (claim_message_pushes,
--    session-reminders), and the coach's email alert "a client sent a message" (coach-notify, its
--    own switch, inside the existing hourly and daily caps).

-- ---------------------------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null,
  client_id uuid not null,
  -- Who wrote it: the link's coach or its client.
  sender text not null check (sender in ('coach', 'client')),
  -- The writer's own id for it, so a replayed send (offline queue, lost answer) is a duplicate key.
  client_generated_id uuid not null,
  -- 1 to 2,000 characters, not blank (any whitespace, line breaks included, counts as blank).
  body text not null check (char_length(body) <= 2000 and body ~ '\S'),
  -- What a coach's message answers, if anything: a voice or video note, or a weekly reflection.
  -- Cleared if that goes (a purge, the client removing it); the message stays.
  reply_to_voice_note bigint references public.voice_notes (id) on delete set null,
  reply_to_reflection bigint references public.reflections (id) on delete set null,
  created_at timestamptz not null default now(),
  -- When the other side read it (mark_messages_read); null until then.
  read_at timestamptz,
  foreign key (coach_id, client_id) references public.coach_clients (coach_id, client_id) on delete cascade,
  unique (coach_id, client_id, client_generated_id),
  check (num_nonnulls(reply_to_voice_note, reply_to_reflection) <= 1),
  check (sender = 'coach' or num_nonnulls(reply_to_voice_note, reply_to_reflection) = 0),
  check (read_at is null or read_at >= created_at)
);
comment on table public.messages is
  'Written messages between a coach and a client, one thread per coaching link; never edited.';
create index messages_thread_idx on public.messages (coach_id, client_id, created_at);
create index messages_unread_idx on public.messages (coach_id, client_id, sender) where read_at is null;
create index messages_voice_note_idx on public.messages (reply_to_voice_note) where reply_to_voice_note is not null;
create index messages_reflection_idx on public.messages (reply_to_reflection) where reply_to_reflection is not null;

-- The API writes a message once (no update, no delete); read state goes through the RPC below.
revoke all on public.messages from anon, authenticated, service_role;
grant select on public.messages to authenticated;
grant insert (coach_id, client_id, sender, client_generated_id, body, reply_to_voice_note, reply_to_reflection)
  on public.messages to authenticated;
alter table public.messages enable row level security;

-- The calling coach (AAL2) reads a message of a thread with this client: while the link is open, or
-- one written before it ended. Not a withdrawn invite's.
create function app.coach_reads_thread(client uuid, written timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_thread.client and app.is_coach()
       and (cc.status in ('invited', 'active', 'paused')
            or (cc.status = 'ended' and coach_reads_thread.written < cc.ended_at)))
$$;
comment on function app.coach_reads_thread(uuid, timestamptz) is
  'rpc: policy helper (the calling coach reads a message: link open, or written before it ended)';
revoke all on function app.coach_reads_thread(uuid, timestamptz) from public, anon;
grant execute on function app.coach_reads_thread(uuid, timestamptz) to authenticated;

create policy messages_select_client on public.messages for select to authenticated
  using (client_id = (select auth.uid()) and app.my_link_status(coach_id) in ('invited', 'active', 'paused', 'ended'));
create policy messages_select_coach on public.messages for select to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid()) and app.coach_reads_thread(client_id, created_at));
create policy messages_insert_client on public.messages for insert to authenticated
  with check (sender = 'client' and client_id = (select auth.uid())
              and app.my_link_status(coach_id) in ('invited', 'active', 'paused'));
create policy messages_insert_coach on public.messages for insert to authenticated
  with check ((select app.is_coach()) and sender = 'coach' and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));

-- Locks the client's profile, then the open link, for the thread's own writer only (the client
-- writing as the client, or the coach at AAL2 writing as the coach), in account deletion's order, so
-- a message can't slip past the link ending (the ending waits, or the message sees it ended) and
-- can't deadlock with a deletion. Nobody can hold a lock on a stranger's link.
create function app.lock_thread(coach uuid, client uuid, sender text) returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
begin
  if not ((lock_thread.sender = 'client' and lock_thread.client = me)
          or (lock_thread.sender = 'coach' and lock_thread.coach = me and app.is_coach())) then
    return false;
  end if;
  perform 1 from public.profiles p
   where p.id = lock_thread.client
     and exists (select 1 from public.coach_clients cc
                  where cc.coach_id = lock_thread.coach and cc.client_id = lock_thread.client
                    and cc.status in ('invited', 'active', 'paused'))
     for key share of p;
  if not found then
    return false;
  end if;
  perform 1 from public.coach_clients cc
   where cc.coach_id = lock_thread.coach and cc.client_id = lock_thread.client
     and cc.status in ('invited', 'active', 'paused')
     for share;
  return found;
end
$$;
comment on function app.lock_thread(uuid, uuid, text) is
  'rpc: trigger helper (locks the client''s profile, then the open link, for the thread''s own writer)';
revoke all on function app.lock_thread(uuid, uuid, text) from public, anon;
grant execute on function app.lock_thread(uuid, uuid, text) to authenticated;

-- Before the policies: stamped now, unread; the link locked and open; what it answers is that
-- client's, read through the coach's own RLS (consent, the ended window), so a message can only
-- point at what its coach may read. Migrations, seed and tests (as the owner) may set any state the
-- constraints allow.
create function app.messages_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'service_role') then
    return new;
  end if;
  new.read_at := null;
  if not app.lock_thread(new.coach_id, new.client_id, new.sender) then
    raise exception 'this conversation isn''t open' using errcode = '42501';
  end if;
  -- Stamped once the open link is held (the clock, not the transaction's start), so it is earlier
  -- than any end that waits for this message (with app.coach_clients_ended_messages below).
  new.created_at := clock_timestamp();
  if new.reply_to_voice_note is not null and not exists (
       select 1 from public.voice_notes v where v.id = new.reply_to_voice_note and v.client_id = new.client_id) then
    raise exception 'that note isn''t one you can answer here' using errcode = '23514';
  end if;
  if new.reply_to_reflection is not null and not exists (
       select 1 from public.reflections r where r.id = new.reply_to_reflection and r.client_id = new.client_id) then
    raise exception 'that reflection isn''t one you can answer here' using errcode = '23514';
  end if;
  return new;
end
$$;
comment on function app.messages_guard() is 'Trigger: a message is stamped, its thread open and locked, its reply readable.';
create trigger messages_guard before insert on public.messages
  for each row execute function app.messages_guard();

-- An ending stamps `ended_at` with its transaction's start, which can be earlier than a message that
-- held the open link while the ending waited for it. So the end moves to just after the thread's
-- latest message (a microsecond: no visible change), and the coach still reads every message written
-- while coaching was open. Fires after app.coach_clients_ended_at (triggers run in name order).
create function app.coach_clients_ended_messages() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = 'ended' and old.status <> 'ended' then
    new.ended_at := greatest(new.ended_at,
                             (select max(m.created_at) + interval '1 microsecond' from public.messages m
                               where m.coach_id = new.coach_id and m.client_id = new.client_id));
  end if;
  return new;
end
$$;
comment on function app.coach_clients_ended_messages() is
  'Trigger: an ending comes after every message written while the link was open.';
revoke all on function app.coach_clients_ended_messages() from public, anon, authenticated, service_role;
create trigger coach_clients_ended_messages before update of status on public.coach_clients
  for each row execute function app.coach_clients_ended_messages();

-- ---------------------------------------------------------------------------------------------
-- Read: the other side's messages, up to a moment
-- ---------------------------------------------------------------------------------------------
-- The calling coach (AAL2) marks their client's messages read, or the calling client their coach's,
-- in an open thread, written up to `up_to` (what the screen showed; by default, now on the clock, as
-- messages are stamped). Read now on the clock, so never before a message was written. Returns how many.
-- Refused (42501) without an open thread with `other`.
create function public.mark_messages_read(other uuid, up_to timestamptz default null) returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  n integer;
begin
  if me is null or other is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if app.is_coach() and exists (select 1 from public.coach_clients cc
                                 where cc.coach_id = me and cc.client_id = mark_messages_read.other
                                   and cc.status in ('invited', 'active', 'paused')) then
    update public.messages m set read_at = clock_timestamp()
     where m.coach_id = me and m.client_id = mark_messages_read.other and m.sender = 'client'
       and m.read_at is null and m.created_at <= coalesce(mark_messages_read.up_to, clock_timestamp());
  elsif exists (select 1 from public.profiles p where p.id = me and p.role = 'client')
        and exists (select 1 from public.coach_clients cc
                     where cc.coach_id = mark_messages_read.other and cc.client_id = me
                       and cc.status in ('invited', 'active', 'paused')) then
    update public.messages m set read_at = clock_timestamp()
     where m.coach_id = mark_messages_read.other and m.client_id = me and m.sender = 'coach'
       and m.read_at is null and m.created_at <= coalesce(mark_messages_read.up_to, clock_timestamp());
  else
    raise exception 'no open conversation with them' using errcode = '42501';
  end if;
  get diagnostics n = row_count;
  return n;
end
$$;
comment on function public.mark_messages_read(uuid, timestamptz) is
  'rpc: the caller marks the other side''s messages read in an open thread (coach at AAL2 or client)';
revoke all on function public.mark_messages_read(uuid, timestamptz) from public, anon, service_role;
grant execute on function public.mark_messages_read(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Realtime: the coach's roster topic hears of a new message, or one read
-- ---------------------------------------------------------------------------------------------
-- One empty broadcast on roster:<coach> per statement, as the roster's other tables do, while that
-- coach may read the thread (not a withdrawn invite's). The client has no topic: their screen asks
-- again while it is open.
create function app.messages_pulse() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  coach uuid;
begin
  for coach in
    select distinct n.coach_id
      from new_rows n
      join public.coach_clients cc on cc.coach_id = n.coach_id and cc.client_id = n.client_id
                                  and cc.status in ('invited', 'active', 'paused', 'ended')
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;
comment on function app.messages_pulse() is
  'Trigger: one empty broadcast on roster:<coach> per statement that adds or reads that coach''s messages.';
revoke all on function app.messages_pulse() from public, anon, authenticated, service_role;
create trigger messages_roster_pulse_insert after insert on public.messages
  referencing new table as new_rows for each statement execute function app.messages_pulse();
create trigger messages_roster_pulse_update after update on public.messages
  referencing new table as new_rows for each statement execute function app.messages_pulse();

-- ---------------------------------------------------------------------------------------------
-- The roster: unread messages from the client
-- ---------------------------------------------------------------------------------------------
-- As 20270126000000_profile_photos.sql, with `unread_messages` at the end: the client's messages in
-- this link not yet read, as the reader's own RLS lets them see, while coaching is open (an ended
-- thread is read-only, so its unread messages could never be read; a withdrawn invite's: none).
create or replace view public.coach_client_summary with (security_invoker = true) as
select cc.coach_id,
       cc.client_id,
       p.full_name,
       p.locale,
       p.timezone,
       cc.status,
       cc.invited_at,
       cc.started_on,
       cc.ended_at,
       t.today,
       prog.id as programme_id,
       prog.title as programme_title,
       prog.starts_on as programme_starts_on,
       prog.ends_on as programme_ends_on,
       coalesce(hc.granted, false) as health_consent,
       app.coach_reads_health(cc.client_id) as sees_logs,
       act.last_active_at,
       coalesce(d.days, '[]'::jsonb) as days,
       coalesce((select count(*)::int from public.voice_notes v
                  where w.sees and v.client_id = cc.client_id and v.heard_by_coach_at is null), 0) as unheard_voice_notes,
       case when (select app.is_coach())
            then coalesce(scr.based_on_id is not null and scr.id > coalesce(hr.seen_screening_id, 0), false)
       end as health_updated,
       cc.member_since,
       case when cc.status in ('active', 'paused', 'ended') then p.avatar_path end as avatar_path,
       coalesce((select count(*)::int from public.messages m
                  where cc.status in ('invited', 'active', 'paused')
                    and m.coach_id = cc.coach_id and m.client_id = cc.client_id and m.sender = 'client'
                    and m.read_at is null), 0) as unread_messages
  from public.coach_clients cc
  join public.profiles p on p.id = cc.client_id
  cross join lateral (select (now() at time zone p.timezone)::date as today) t
  cross join lateral (select ((t.today - 28)::timestamp at time zone p.timezone) as since,
                             app.sees_logs(cc.client_id) as sees) w
  left join lateral (
    select pr.id, pr.title, pr.starts_on, pr.ends_on
      from public.programmes pr
     where pr.client_id = cc.client_id and pr.coach_id = cc.coach_id and pr.status = 'active'
     order by pr.starts_on desc, pr.id
     limit 1) prog on true
  left join public.current_consents hc on hc.user_id = cc.client_id and hc.kind = 'health_data'
  left join public.current_screenings scr on scr.client_id = cc.client_id
  left join public.coach_health_reviews hr on hr.coach_id = cc.coach_id and hr.client_id = cc.client_id
  left join lateral (
    select greatest(
             (select max(c.completed_at) from public.completions c
               where c.client_id = cc.client_id and c.completed_at >= w.since
                 and not app.is_supplement_item(c.programme_item_id)),
             (select max(f.created_at) from public.feedback f
               where f.client_id = cc.client_id and f.created_at >= w.since),
             (select max(v.created_at) from public.voice_notes v
               where v.client_id = cc.client_id and v.created_at >= w.since),
             (select max(r.created_at) from public.rest_days r
               where r.client_id = cc.client_id and r.created_at >= w.since),
             (select max(x.updated_at) from public.reflections x
               where x.client_id = cc.client_id and x.updated_at >= w.since))
           as last_active_at
     where w.sees) act on true
  left join lateral (
    select jsonb_agg(jsonb_build_object(
             'day', g.day,
             'due', coalesce(due.due, 0),
             'done', coalesce(due.done, 0),
             'rest', exists (select 1 from public.rest_days r where r.client_id = cc.client_id and r.local_date = g.day),
             'mood_sum', coalesce(m.mood_sum, 0),
             'mood_count', coalesce(m.mood_count, 0)) order by g.day) as days
      from (select (t.today - n) as day from pg_catalog.generate_series(0, 27) n) g
      left join (
        select di.day, count(*)::int as due, (count(*) filter (where di.status is not null))::int as done
          from app.due_items(cc.client_id, t.today - 27, t.today, true) di
         group by di.day) due on due.day = g.day
      left join (
        select c.scheduled_for as day, sum(f.mood)::int as mood_sum, count(*)::int as mood_count
          from public.completions c
          join public.feedback f on f.completion_id = c.id
         where c.client_id = cc.client_id and c.scheduled_for between t.today - 27 and t.today
         group by c.scheduled_for) m on m.day = g.day
     where cc.status <> 'invited' and cc.status <> 'withdrawn' and w.sees) d on true;

-- ---------------------------------------------------------------------------------------------
-- Download my data: the client's threads
-- ---------------------------------------------------------------------------------------------
-- The calling client's own messages in a withdrawn invite's thread, which RLS lets nobody read, for
-- their export (the right of access: they wrote them). Without the write ids.
create function app.my_withdrawn_messages() returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(m) - 'client_generated_id' order by m.created_at, m.id), '[]')
    from public.messages m
    join public.coach_clients cc on cc.coach_id = m.coach_id and cc.client_id = m.client_id
   where m.client_id = (select auth.uid()) and m.sender = 'client' and cc.status = 'withdrawn'
$$;
comment on function app.my_withdrawn_messages() is
  'rpc: export helper (the caller''s own messages in a withdrawn invite''s thread)';
revoke all on function app.my_withdrawn_messages() from public, anon, service_role;
grant execute on function app.my_withdrawn_messages() to authenticated;

-- As 20270128300000_checkin_questions.sql (the check-in questions and answers included), with
-- `messages`: every message of the client's threads they may
-- read (both sides; not a withdrawn invite's), and their own in a withdrawn invite's thread, oldest
-- first, without the write ids.
create or replace function public.export_my_data() returns jsonb
language sql stable
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id),
  mine as (select p.id from public.programmes p, me where p.client_id = me.id)
  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select to_jsonb(p) from public.profiles p, me where p.id = me.id),
    'settings', (select to_jsonb(s) from public.client_settings s, me where s.client_id = me.id),
    'coaching', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.invited_at), '[]')
                   from public.coach_clients cc, me where cc.client_id = me.id),
    'consents', (select coalesce(jsonb_agg(to_jsonb(c) order by c.id), '[]') from public.consents c, me where c.user_id = me.id),
    'screenings', (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from public.screenings s, me where s.client_id = me.id),
    'programmes', (select coalesce(jsonb_agg(to_jsonb(p) order by p.starts_on), '[]')
                     from public.programmes p where p.id in (select id from mine)),
    'programme_items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.programme_id, i.sort_order, i.valid_from), '[]')
                          from public.programme_items i where i.programme_id in (select id from mine)),
    'practices', (select coalesce(jsonb_agg(to_jsonb(pr) - 'coach_id' - 'is_template' - 'archived_at' order by pr.id), '[]')
                    from public.practices pr
                   where pr.id in (select i.practice_id from public.programme_items i where i.programme_id in (select id from mine))),
    'completions', (select coalesce(jsonb_agg(to_jsonb(c) order by c.scheduled_for, c.id), '[]')
                      from public.completions c, me where c.client_id = me.id),
    'rest_days', (select coalesce(jsonb_agg(to_jsonb(r) order by r.local_date), '[]') from public.rest_days r, me where r.client_id = me.id),
    'feedback', (select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]') from public.feedback f, me where f.client_id = me.id),
    'voice_notes', (select coalesce(jsonb_agg(to_jsonb(v) order by v.id), '[]') from public.voice_notes v, me where v.client_id = me.id),
    'reflections', (select coalesce(jsonb_agg(to_jsonb(r) order by r.week_start), '[]') from public.reflections r, me where r.client_id = me.id),
    'checkin_questions', (select coalesce(jsonb_agg(to_jsonb(q) - 'coach_id' order by q.id), '[]')
                            from public.checkin_questions q, me where q.client_id = me.id),
    'checkin_answers', (select coalesce(jsonb_agg(to_jsonb(a) order by a.week_start, a.id), '[]')
                          from public.checkin_answers a, me where a.client_id = me.id),
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) - 'client_generated_id' order by s.starts_at, s.id), '[]')
                   from public.sessions s, me where s.client_id = me.id),
    'messages', (select coalesce(jsonb_agg(x.v order by (x.v ->> 'created_at')::timestamptz, x.v ->> 'id'), '[]')
                   from (select to_jsonb(m) - 'client_generated_id' as v from public.messages m, me
                          where m.client_id = me.id
                         union all
                         select w.v from jsonb_array_elements(app.my_withdrawn_messages()) w(v)) x))
$$;

-- ---------------------------------------------------------------------------------------------
-- Push: the other side hears of a new message (session-reminders sends it)
-- ---------------------------------------------------------------------------------------------
alter table public.notification_log drop constraint notification_log_kind_check,
  add constraint notification_log_kind_check check (kind in ('daily', 'reflection', 'session_24h', 'session_1h', 'message'));
alter table public.notification_log drop constraint notification_log_ref,
  add constraint notification_log_ref check ((kind in ('session_24h', 'session_1h', 'message')) = (ref_id is not null));

-- The message pushes due, claimed: each unread message of the last day in an open thread, for the
-- side that didn't write it (the client with Gentle reminders on; the coach) with a saved device,
-- not yet claimed, is written to notification_log first (once per person and message), then
-- returned as one row per person and thread: how many, who wrote them, their devices. A message read
-- in the meantime is never pushed. At most `max_rows` messages (1–1000) a call. The service role
-- only (session-reminders).
create function public.claim_message_pushes(max_rows integer default 200)
returns table (user_id uuid, role text, locale text, coach_id uuid, client_id uuid, from_name text,
               messages integer, latest_at timestamptz, devices jsonb)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select m.id, m.coach_id, m.client_id, m.created_at,
           case m.sender when 'coach' then m.client_id else m.coach_id end as person,
           case m.sender when 'coach' then 'client' else 'coach' end as role,
           case m.sender when 'coach' then m.coach_id else m.client_id end as writer
      from public.messages m
      join public.coach_clients cc on cc.coach_id = m.coach_id and cc.client_id = m.client_id
                                  and cc.status in ('invited', 'active', 'paused')
     where m.read_at is null and m.created_at > now() - interval '1 day'),
  sendable as (
    select d.* from due d
      left join public.client_settings st on st.client_id = d.person
     where (d.role = 'coach' or coalesce(st.reminders_enabled, false))
       and exists (select 1 from public.push_subscriptions ps where ps.user_id = d.person)
       and not exists (select 1 from public.notification_log l
                        where l.user_id = d.person and l.kind = 'message' and l.ref_id = d.id)
     order by d.created_at, d.id
     limit greatest(1, least(coalesce(claim_message_pushes.max_rows, 200), 1000))),
  claimed as (
    insert into public.notification_log as l (user_id, kind, local_date, ref_id)
    select sd.person, 'message', (now() at time zone p.timezone)::date, sd.id
      from sendable sd join public.profiles p on p.id = sd.person
    on conflict do nothing
    returning l.user_id, l.ref_id)
  select sd.person, sd.role, p.locale, sd.coach_id, sd.client_id, w.full_name, count(*)::integer, max(sd.created_at),
         (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh,
                                              'auth', ps.auth) order by ps.saved_at desc)
            from public.push_subscriptions ps where ps.user_id = sd.person)
    from claimed c
    join sendable sd on sd.person = c.user_id and sd.id = c.ref_id
    join public.profiles p on p.id = sd.person
    join public.profiles w on w.id = sd.writer
   group by sd.person, sd.role, p.locale, sd.coach_id, sd.client_id, w.full_name;
end
$$;
comment on function public.claim_message_pushes(integer) is
  'session-reminders: claims the message pushes due now (logged before they are sent).';
revoke all on function public.claim_message_pushes(integer) from public, anon, authenticated;
grant execute on function public.claim_message_pushes(integer) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The coach's email alert: "a client sent a message"
-- ---------------------------------------------------------------------------------------------
-- Off until the coach turns it on (on_message). One event per link waiting at a time: a later message
-- moves its time on, so the alert says the latest; once an alert or a summary carried it, the next
-- message starts a new one. Sent only while a message from that client is still unread.
alter table app.coach_email_settings add column on_message boolean not null default false;
alter table app.coach_events drop constraint coach_events_kind_check,
  add constraint coach_events_kind_check check (kind in ('first_signin', 'setup_done', 'message'));
alter table app.coach_events drop constraint coach_events_coach_id_client_id_kind_key;
-- First sign-in and finished setup: once per link, as before.
create unique index coach_events_once on app.coach_events (coach_id, client_id, kind) where kind <> 'message';
-- A message: one waiting per link.
create unique index coach_events_message_waiting on app.coach_events (coach_id, client_id)
  where kind = 'message' and alerted_at is null;

create function app.coach_events_message() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into app.coach_events as e (coach_id, client_id, kind, occurred_at)
  select new.coach_id, new.client_id, 'message', new.created_at
    from public.coach_clients cc
   where cc.coach_id = new.coach_id and cc.client_id = new.client_id and cc.status in ('active', 'paused')
  on conflict (coach_id, client_id) where kind = 'message' and alerted_at is null
  do update set occurred_at = greatest(e.occurred_at, excluded.occurred_at);
  return null;
end
$$;
comment on function app.coach_events_message() is 'trigger: a client''s message, for the coach''s email alert';
revoke all on function app.coach_events_message() from public, anon, authenticated, service_role;
create trigger messages_coach_event after insert on public.messages
  for each row when (new.sender = 'client')
  execute function app.coach_events_message();

-- The coach's settings, with the message switch (otherwise as 20270124000000_coach_email_updates.sql).
drop function public.coach_email_settings();
create function public.coach_email_settings()
returns table (address text, sign_in_address text, pending_address text, code_expires_at timestamptz,
               daily_digest boolean, digest_time time, on_first_signin boolean, on_setup_done boolean,
               timezone text, on_message boolean)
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
         coalesce(s.on_first_signin, false), coalesce(s.on_setup_done, false), p.timezone,
         coalesce(s.on_message, false)
    from public.profiles p
    join auth.users u on u.id = p.id
    left join app.coach_email_settings s on s.coach_id = p.id
   where p.id = (select auth.uid());
end
$$;
comment on function public.coach_email_settings() is 'rpc: the calling coach (AAL2) reads their email-update settings';
revoke all on function public.coach_email_settings() from public, anon, authenticated;
grant execute on function public.coach_email_settings() to authenticated;

-- The message alert's switch, on its own (the other switches keep their RPC as it was).
create function public.set_coach_message_alerts(on_message boolean) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if on_message is null then
    raise exception 'on or off' using errcode = '22023';
  end if;
  insert into app.coach_email_settings as s (coach_id, on_message)
  values ((select auth.uid()), set_coach_message_alerts.on_message)
  on conflict (coach_id) do update set on_message = excluded.on_message, updated_at = now();
end
$$;
comment on function public.set_coach_message_alerts(boolean) is
  'rpc: the calling coach (AAL2) turns the "a client sent a message" email on or off';
revoke all on function public.set_coach_message_alerts(boolean) from public, anon, authenticated;
grant execute on function public.set_coach_message_alerts(boolean) to authenticated;

-- A client's unread messages to this coach (owner only: the queue, the claim and the summary).
create function app.unread_from(coach uuid, client uuid) returns integer
language sql stable
set search_path = ''
as $$
  select count(*)::integer from public.messages m
   where m.coach_id = unread_from.coach and m.client_id = unread_from.client and m.sender = 'client'
     and m.read_at is null
$$;
comment on function app.unread_from(uuid, uuid) is 'coach email updates: a client''s unread messages to a coach';
revoke all on function app.unread_from(uuid, uuid) from public, anon, authenticated, service_role;

-- The summary's facts (as 20270124000000_coach_email_updates.sql), with each client's unread messages,
-- and without message events: the summary says how many are unread instead, never what they say.
create or replace function app.coach_digest_facts(coach uuid, day date, since timestamptz) returns jsonb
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
             'member_since', s.member_since, 'unread_messages', s.unread_messages,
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
       where e.coach_id = coach_digest_facts.coach and e.occurred_at > coach_digest_facts.since
         and e.kind <> 'message'), '[]'::jsonb));
end
$$;
comment on function app.coach_digest_facts(uuid, date, timestamptz) is
  'pg_cron: the coach''s daily summary, read as the coach through RLS (owner only)';
revoke all on function app.coach_digest_facts(uuid, date, timestamptz) from public, anon, authenticated, service_role;

-- Emails dropped unsent give their news back (as 20270125000000_coach_email_followups.sql). A message
-- event given back while a newer one waits for the same link is folded into it (the newer one says
-- the latest), so the one-waiting rule holds.
create or replace function app.coach_news_back(dropped app.coach_outbox[]) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  r app.coach_outbox;
begin
  foreach r in array array(select x from unnest(coach_news_back.dropped) x order by x.id desc) loop
    delete from app.coach_events e
     where e.coach_id = r.coach_id and e.id = any(r.event_ids) and e.alerted_at = r.marked_at and e.kind = 'message'
       and exists (select 1 from app.coach_events w
                    where w.coach_id = e.coach_id and w.client_id = e.client_id and w.kind = 'message'
                      and w.alerted_at is null);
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
  'coach email updates: emails dropped unsent give their first sign-ins, finished setups and messages back (owner only)';
revoke all on function app.coach_news_back(app.coach_outbox[]) from public, anon, authenticated, service_role;

-- What is due (as 20270125000000_coach_email_followups.sql), the message alert included: a link's
-- waiting message event, with the switch on and a message from that client still unread, inside the
-- same one-an-hour and eight-a-day caps as the others.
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
      -- The summary carries them now ("New since your last summary", and each client's unread messages).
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
       and ((e.kind = 'first_signin' and s.on_first_signin) or (e.kind = 'setup_done' and s.on_setup_done)
            or (e.kind = 'message' and s.on_message and app.unread_from(e.coach_id, e.client_id) > 0))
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

-- A queued email as it may still be sent (as 20270125000000_coach_email_followups.sql), and: a
-- message event only while its switch is on and a message from that client is still unread; each
-- client's unread messages in a summary never more than now.
create or replace function app.coach_payload_now(coach uuid, kind text, payload jsonb, on_first_signin boolean,
                                                 on_setup_done boolean) returns jsonb
language sql stable
set search_path = ''
as $$
  with open_links as (
    select cc.client_id, app.has_health_consent(cc.client_id) as consent,
           app.unread_from(cc.coach_id, cc.client_id) as unread
      from public.coach_clients cc
     where cc.coach_id = coach_payload_now.coach and cc.status in ('invited', 'active', 'paused')),
  switch as (
    select coalesce((select s.on_message from app.coach_email_settings s where s.coach_id = coach_payload_now.coach),
                    false) as on_message),
  clients as (
    select coalesce(jsonb_agg(case when l.consent
                                   then x.v || jsonb_build_object('unheard_voice_notes',
                                          least(coalesce((x.v ->> 'unheard_voice_notes')::integer, 0), notes.n))
                                   else x.v || jsonb_build_object('health_consent', false, 'sees_logs', false,
                                                                  'days', '[]'::jsonb, 'last_active_at', null,
                                                                  'health_updated', null, 'unheard_voice_notes', 0) end
                              || jsonb_build_object('unread_messages',
                                   least(coalesce((x.v ->> 'unread_messages')::integer, 0), l.unread))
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
      cross join switch
     where (coach_payload_now.kind = 'digest' and x.v ->> 'kind' <> 'message')
        or (x.v ->> 'kind' = 'first_signin' and coach_payload_now.on_first_signin)
        or (x.v ->> 'kind' = 'setup_done' and coach_payload_now.on_setup_done)
        or (coach_payload_now.kind = 'alert' and x.v ->> 'kind' = 'message' and switch.on_message and l.unread > 0))
  select case
           when coach_payload_now.kind = 'digest' and jsonb_array_length(clients.v) > 0
             then jsonb_build_object('clients', clients.v, 'events', events.v)
           when coach_payload_now.kind = 'alert' and jsonb_array_length(events.v) > 0
             then jsonb_build_object('events', events.v)
         end
    from clients, events
$$;
comment on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) is
  'coach email updates: a queued email filtered by today''s links, consents, unread messages and switches';
revoke all on function app.coach_payload_now(uuid, text, jsonb, boolean, boolean) from public, anon, authenticated, service_role;

-- The emails waiting, claimed (as 20270125000000_coach_email_followups.sql), an alert kept while any
-- of its switches is on, the message switch included.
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
             and case g.kind when 'digest' then s.daily_digest
                             else s.on_first_signin or s.on_setup_done or s.on_message end) f
   where f.payload is not null
   order by f.id;
end
$$;
comment on function public.claim_coach_emails(integer) is
  'coach-notify: claims the coach emails waiting (deleted before they are sent; service role only)';
revoke all on function public.claim_coach_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_coach_emails(integer) to service_role;
