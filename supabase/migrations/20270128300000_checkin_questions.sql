-- Weekly check-in questions (the coach's request, 2026-12-30; DECISIONS 2026-12-30 "Weekly check-in
-- questions"): the coach chooses up to three questions for a client (sleep, stress, energy,
-- anything), and the client answers them in their weekly reflection, so the coach has better
-- information before a session.
--
--   questions  public.checkin_questions: the coach's, per client: a 1–5 scale with a word for each
--              end, or a short text answer, written in the client's language (one text, not two).
--              Written by the coach at AAL2 while coaching is open (invited, active or paused);
--              read by the coach while they have the person (as their notes: not a withdrawn
--              invite), and by the client while that coach's coaching is open. Not health data:
--              the coach's own words. They go with the link (a deleted invite, the retention purge)
--              and with either account.
--   answers    public.checkin_answers: the client's, one per question and ISO week, belonging to
--              that week's reflection (the same Monday). Each keeps the question as it was answered
--              (kind, words and end words, copied from the question by the database when the client
--              gives the answer or changes it), so the coach editing or removing a question never
--              rewrites history. Health data, exactly as reflections: written only while the client may log
--              (coaching open, health-data consent), for this week or last; read by the client
--              always, and by the coach with health-data consent, within an ended link's window
--              (when the answer last changed, as for reflections), the client's earlier answers
--              included (to another coach's questions, with their words), as for reflections; in the
--              export, gone with the account. The roster pulses when one changes.
--
-- The Sunday reflection reminder (claim_reminders) now counts a week answered as a week written,
-- so a client who answered only the questions isn't reminded.

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.checkin_questions (
  id bigint generated always as identity primary key,
  coach_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('scale', 'text')),
  -- Not blank (any whitespace counts as blank), 140 characters at most.
  prompt text not null check (char_length(prompt) <= 140 and prompt ~ '\S'),
  -- A scale's two end words (1 and 5); a text question has none.
  low_label text check (low_label is null or (char_length(low_label) <= 30 and low_label ~ '\S')),
  high_label text check (high_label is null or (char_length(high_label) <= 30 and high_label ~ '\S')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'scale') = (low_label is not null and high_label is not null)),
  check (kind = 'scale' or (low_label is null and high_label is null))
);
comment on table public.checkin_questions is
  'The coach''s weekly check-in questions for a client (at most three), answered in the weekly reflection.';
create index checkin_questions_coach_client_idx on public.checkin_questions (coach_id, client_id, id);
create index checkin_questions_client_idx on public.checkin_questions (client_id);

create table public.checkin_answers (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.profiles (id) on delete cascade,
  -- The Monday of the ISO week, as the week's reflection.
  week_start date not null check (extract(isodow from week_start) = 1),
  -- Null once the coach removed the question; the answer keeps its words below.
  question_id bigint references public.checkin_questions (id) on delete set null,
  -- The question as it was answered, copied by the database from the question.
  kind text not null check (kind in ('scale', 'text')),
  prompt text not null check (char_length(prompt) <= 140 and prompt ~ '\S'),
  low_label text check (low_label is null or char_length(low_label) <= 30),
  high_label text check (high_label is null or char_length(high_label) <= 30),
  scale smallint check (scale between 1 and 5),
  answer text check (answer is null or (char_length(answer) <= 500 and answer ~ '\S')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, week_start, question_id),
  check ((kind = 'scale' and scale is not null and answer is null and low_label is not null and high_label is not null)
      or (kind = 'text' and answer is not null and scale is null and low_label is null and high_label is null))
);
comment on table public.checkin_answers is
  'A client''s answer to a check-in question for one ISO week (part of that week''s reflection); keeps the question''s words.';
create index checkin_answers_question_idx on public.checkin_answers (question_id);
create index checkin_answers_client_updated_idx on public.checkin_answers (client_id, updated_at);

-- ---------------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------------

-- Questions: at most three for a client from one coach (queued per coach and client, so two tabs
-- can't both add the third); whose they are and whom they're for never change; stamped by the
-- database. A coach's write holds their open link (share lock, app.lock_open_link, as sessions and
-- notes do) until it commits, so it can't race the link ending: an ending waits for it, and a write
-- after an ending is refused.
create function app.checkin_questions_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  r public.checkin_questions := case when tg_op = 'DELETE' then old else new end;
begin
  -- Only for the coach writing their own question: for anyone else RLS refuses the row.
  if current_user = 'authenticated' and r.coach_id = (select auth.uid()) and app.is_coach()
     and not app.lock_open_link(r.coach_id, r.client_id) then
    raise exception 'coaching with this client isn''t open' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if (new.coach_id, new.client_id) is distinct from (old.coach_id, old.client_id) then
      raise exception 'a question stays with its client' using errcode = '23514';
    end if;
    new.created_at := old.created_at;
    new.updated_at := case when (new.kind, new.prompt, new.low_label, new.high_label)
                                is distinct from (old.kind, old.prompt, old.low_label, old.high_label)
                           then now() else old.updated_at end;
    return new;
  end if;
  new.created_at := now();
  new.updated_at := new.created_at;
  if current_user = 'authenticated' and new.coach_id is distinct from (select auth.uid()) then
    return new; -- RLS refuses it.
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('checkin_questions:' || new.coach_id::text || ':' || new.client_id::text, 0));
  -- Counted as the table's owner would: the caller's RLS shows them their own questions only, and
  -- these are theirs (the insert policy says so).
  if (select count(*) from public.checkin_questions q
       where q.coach_id = new.coach_id and q.client_id = new.client_id) >= 3 then
    raise exception 'three questions at most' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger checkin_questions_guard before insert or update or delete on public.checkin_questions
  for each row execute function app.checkin_questions_guard();

-- Answers (SECURITY INVOKER: it reads the question through the caller's own RLS, so a client can
-- answer only a question they can read: their own, from a coach whose coaching is open). Times are
-- the database's for the API's writes (the coach's window reads updated_at); owner contexts
-- (migrations, seed, tests) may set up any state the constraints allow.
--   insert  for this week or last (as reflections); the question's words copied in
--   update  for this week or last; the week and the question never change; a client's change of
--           the answer copies the question's words again (they answered it as it reads now), and a
--           write that leaves the answer as it was keeps the words and the time; the question being
--           removed (its id cleared by the foreign key, as the table's owner) changes nothing else
create function app.checkin_answers_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  q public.checkin_questions;
  api boolean := current_user in ('authenticated', 'service_role');
begin
  if tg_op = 'UPDATE' then
    if (new.client_id, new.week_start) is distinct from (old.client_id, old.week_start)
       or (new.question_id is distinct from old.question_id and new.question_id is not null) then
      raise exception 'an answer stays with its week and question' using errcode = '23514';
    end if;
    if new.question_id is null and old.question_id is not null then
      -- The question was removed (the foreign key's action, which runs as the table's owner): the
      -- answer keeps everything else it had, its time included. Nobody else unties an answer.
      if api then
        raise exception 'an answer stays with its week and question' using errcode = '23514';
      end if;
      return new;
    end if;
    if api and old.week_start < current_date - 13 then
      raise exception 'an answer is for this week or last' using errcode = '23514';
    end if;
    if api and (new.scale, new.answer) is not distinct from (old.scale, old.answer) then
      -- The same answer sent again (an upsert of what's there): the words it answered stay.
      new.kind := old.kind;
      new.prompt := old.prompt;
      new.low_label := old.low_label;
      new.high_label := old.high_label;
      new.created_at := old.created_at;
      new.updated_at := old.updated_at;
      return new;
    end if;
    if api then
      new.created_at := old.created_at;
      new.updated_at := now();
    end if;
  else
    if api and (new.week_start > app.latest_today() or new.week_start < current_date - 13) then
      raise exception 'an answer is for this week or last' using errcode = '23514';
    end if;
    if api then
      new.created_at := now();
      new.updated_at := new.created_at;
    end if;
  end if;
  if new.question_id is null then
    if api then
      raise exception 'that question was taken away' using errcode = '23514';
    end if;
    return new;
  end if;
  select * into q from public.checkin_questions x where x.id = new.question_id and x.client_id = new.client_id;
  if not found then
    if api then
      raise exception 'that question isn''t yours to answer' using errcode = '23514';
    end if;
    return new;
  end if;
  if api or new.prompt is null then
    new.kind := q.kind;
    new.prompt := q.prompt;
    new.low_label := q.low_label;
    new.high_label := q.high_label;
  end if;
  return new;
end
$$;
create trigger checkin_answers_guard before insert or update on public.checkin_answers
  for each row execute function app.checkin_answers_guard();

-- The questions go with the link: a deleted invite or link (the retention purge) leaves that coach
-- nothing about the person. Runs as the owner, as coach_notes_follow_link does. The answers stay
-- the client's.
create function app.checkin_questions_follow_link() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.checkin_questions q where q.coach_id = old.coach_id and q.client_id = old.client_id;
  return old;
end
$$;
comment on function app.checkin_questions_follow_link() is
  'Trigger: a deleted coaching link takes that coach''s check-in questions for the person.';
revoke all on function app.checkin_questions_follow_link() from public, anon, authenticated;
create trigger checkin_questions_follow_link after delete on public.coach_clients
  for each row execute function app.checkin_questions_follow_link();

-- ---------------------------------------------------------------------------------------------
-- Privileges (row privileges only; no TRUNCATE). No service-role access to the questions: they are
-- the coach's (server code never needs them). Server code only reads and deletes answers (the guard
-- reads a question through the caller's RLS, so the service role couldn't write one anyway).
-- ---------------------------------------------------------------------------------------------

revoke all on public.checkin_questions, public.checkin_answers from anon, authenticated, service_role;
grant select, delete on public.checkin_questions to authenticated;
grant insert (coach_id, client_id, kind, prompt, low_label, high_label) on public.checkin_questions to authenticated;
grant update (kind, prompt, low_label, high_label) on public.checkin_questions to authenticated;
-- An upsert names every column it sends in its update too (PostgREST's merge): the guard keeps the
-- week and the question as they are.
grant select, delete on public.checkin_answers to authenticated;
grant insert (client_id, week_start, question_id, scale, answer) on public.checkin_answers to authenticated;
grant update (client_id, week_start, question_id, scale, answer) on public.checkin_answers to authenticated;
grant select, delete on public.checkin_answers to service_role;
revoke all on sequence public.checkin_questions_id_seq, public.checkin_answers_id_seq
  from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------

alter table public.checkin_questions enable row level security;
alter table public.checkin_answers enable row level security;

-- The coach's own, while they have the person (not a withdrawn invite); written while coaching is open.
create policy checkin_questions_select_coach on public.checkin_questions for select to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused', 'ended'));
create policy checkin_questions_insert_coach on public.checkin_questions for insert to authenticated
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
create policy checkin_questions_update_coach on public.checkin_questions for update to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused'))
  with check ((select app.is_coach()) and coach_id = (select auth.uid())
              and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
create policy checkin_questions_delete_coach on public.checkin_questions for delete to authenticated
  using ((select app.is_coach()) and coach_id = (select auth.uid())
         and app.coach_link_status(client_id) in ('invited', 'active', 'paused'));
-- The client reads the questions of a coach whose coaching is open; never writes one.
create policy checkin_questions_select_self on public.checkin_questions for select to authenticated
  using (client_id = (select auth.uid()) and app.my_link_status(coach_id) in ('invited', 'active', 'paused'));

create policy checkin_answers_select_self on public.checkin_answers for select to authenticated
  using (client_id = (select auth.uid()));
create policy checkin_answers_insert_self on public.checkin_answers for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_can_log()));
create policy checkin_answers_update_self on public.checkin_answers for update to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log()))
  with check (client_id = (select auth.uid()));
create policy checkin_answers_delete_self on public.checkin_answers for delete to authenticated
  using (client_id = (select auth.uid()) and (select app.i_can_log()));
-- As reflections (20270113): the coach's open clients with consent as a set first, else row by row
-- within an ended link's window.
create policy checkin_answers_select_coach on public.checkin_answers for select to authenticated
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id, updated_at)));

-- ---------------------------------------------------------------------------------------------
-- Realtime: an answer pulses the roster as a reflection does (app.roster_pulse reads client_id).
-- ---------------------------------------------------------------------------------------------
create trigger checkin_answers_roster_pulse_insert after insert on public.checkin_answers
  referencing new table as new_rows for each statement execute function app.roster_pulse();
create trigger checkin_answers_roster_pulse_update after update on public.checkin_answers
  referencing old table as old_rows new table as new_rows for each statement execute function app.roster_pulse();
create trigger checkin_answers_roster_pulse_delete after delete on public.checkin_answers
  referencing old table as old_rows for each statement execute function app.roster_pulse();

-- ---------------------------------------------------------------------------------------------
-- Export (brief §15): the answers, each with its question's words, and the questions asked now.
-- ---------------------------------------------------------------------------------------------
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
                   from public.sessions s, me where s.client_id = me.id))
$$;

-- ---------------------------------------------------------------------------------------------
-- The weekly reflection reminder: a week whose check-in questions are answered counts as written
-- (a client may answer only the questions). The rest as 20270106.
-- ---------------------------------------------------------------------------------------------
create or replace function public.claim_reminders(at_time timestamptz default now(), max_rows integer default 500)
returns table (user_id uuid, kind text, local_date date, locale text, left_count integer, expires_at timestamptz,
               devices jsonb)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- By the server's clock (sent_at), never the caller's: a run with a clock far ahead must not clear
  -- today's rows and so send them again.
  delete from public.notification_log l
   where (l.ref_id is null and l.sent_at < now() - interval '14 days')
      or (l.ref_id is not null and l.sent_at < now() - interval '30 days');

  return query
  with people as (
    select p.id, p.locale, p.timezone, p.reminder_time, (claim_reminders.at_time at time zone p.timezone) as local_now
      from public.profiles p
      join public.client_settings s on s.client_id = p.id and s.reminders_enabled
     where p.role = 'client'
       and exists (select 1 from public.coach_clients cc where cc.client_id = p.id and cc.status = 'active')
       and exists (select 1 from public.push_subscriptions ps where ps.user_id = p.id)
       and app.has_health_consent(p.id)),
  -- Only the client's own today: a reminder says "today", so it is never sent, nor kept by the push
  -- service (expires_at, the push's time to live), past their midnight.
  days as (
    select pe.*, pe.local_now::date as day, (((pe.local_now::date + 1)::timestamp) at time zone pe.timezone) as day_ends
      from people pe),
  daily as (
    select d.id, 'daily'::text as kind, d.day, d.locale,
           (select count(*)::integer from app.due_items_core(d.id, d.day, d.day, false, true) x where x.status is null) as left_count,
           least(d.day_ends, claim_reminders.at_time + interval '2 hours') as expires_at
      from days d
     where d.reminder_time is not null
       -- A time after 23:45 counts as 23:45: the runs fall at :04, :19, :34 and :49 local in every
       -- zone, so a later one would have no run before midnight.
       and ((d.day + least(d.reminder_time, time '23:45')) at time zone d.timezone) <= claim_reminders.at_time
       and claim_reminders.at_time < ((d.day + least(d.reminder_time, time '23:45')) at time zone d.timezone) + interval '1 hour'
       and not exists (select 1 from public.rest_days r where r.client_id = d.id and r.local_date = d.day)),
  -- Sunday from 18:00, for a week that had something in it, unless written.
  reflection as (
    select d.id, 'reflection'::text as kind, d.day, d.locale, 0 as left_count, d.day_ends as expires_at
      from days d
     where extract(isodow from d.day) = 7
       and ((d.day + time '18:00') at time zone d.timezone) <= claim_reminders.at_time
       and claim_reminders.at_time < ((d.day + time '18:00') at time zone d.timezone) + interval '1 hour'
       -- Ended programmes count for the days they ran (as on Week): ending one mid-week leaves a week.
       and exists (select 1 from app.due_items_core(d.id, d.day - 6, d.day, true, false))
       and not exists (select 1 from public.reflections f where f.client_id = d.id and f.week_start = d.day - 6)
       and not exists (select 1 from public.checkin_answers a where a.client_id = d.id and a.week_start = d.day - 6)),
  due as (
    select * from (select * from daily where daily.left_count > 0 union all select * from reflection) d
     where not exists (select 1 from public.notification_log l
                        where l.user_id = d.id and l.kind = d.kind and l.local_date = d.day and l.ref_id is null)
     order by d.id, d.kind
     limit greatest(1, least(coalesce(claim_reminders.max_rows, 500), 1000))),
  claimed as (
    insert into public.notification_log as l (user_id, kind, local_date)
    select due.id, due.kind, due.day from due
    on conflict do nothing
    returning l.user_id, l.kind, l.local_date)
  select c.user_id, c.kind, c.local_date, due.locale, due.left_count, due.expires_at,
         (select jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)
                           order by ps.saved_at desc)
            from public.push_subscriptions ps where ps.user_id = c.user_id)
    from claimed c
    join due on due.id = c.user_id and due.kind = c.kind and due.day = c.local_date;
end
$$;
