-- Supplements (the coach's request, 2026-12-23; DECISIONS 2026-12-23 "Supplements"): what the coach
-- recommends taking on waking, with food or before bed, ticked by the client as a practice is.
--
-- A supplement is a practice of type 'supplement' in the coach's library, with an amount (in English
-- and Spanish, as its name and note are) where a practice has minutes, and a programme item with the
-- amount for this client. So it rides on the
-- machinery practices already have: the programmes and their versioned items (revise / end /
-- start / moving a draft's dates), ticks through record_completion with a client_generated_id and
-- the offline queue, RLS, consent and the link lifecycle, the roster pulse, export, deletion and
-- retention, and the RLS fuzz. What it must not do is count: a supplement is never due in the
-- practice sense (app.due_items_core leaves it out), so it is not in Today's orbit, the week's
-- rings, consistency, points, levels, streaks, the roster's figures and flags, or the daily
-- reminder's count. supplement_days lists them on their own.

-- ---------------------------------------------------------------------------------------------
-- The library: a supplement has an amount (free text, in both languages: "1000 IU" / "1000 UI",
-- "1 capsule" / "1 cápsula") and no minutes. The coach's note to the client is the practice's
-- instructions.
-- ---------------------------------------------------------------------------------------------
alter table public.practices drop constraint practices_type_check,
  add constraint practices_type_check check (
    type in ('yoga', 'meditation', 'breathwork', 'mantra', 'mobility', 'stretching', 'strength', 'supplement')),
  alter column duration_min drop not null,
  add column amount_en text check (amount_en is null or char_length(amount_en) between 1 and 60),
  add column amount_es text check (amount_es is null or char_length(amount_es) between 1 and 60),
  add constraint practices_supplement_shape check (
    (type = 'supplement') = (duration_min is null)
    and (type = 'supplement') = (amount_en is not null)
    and (type = 'supplement') = (amount_es is not null));
comment on column public.practices.amount_en is 'A supplement''s usual amount in English (free text); null for every other type.';
comment on column public.practices.amount_es is 'A supplement''s usual amount in Spanish (free text); null for every other type.';

-- A practice never becomes a supplement, nor a supplement a practice: the items, ticks and figures
-- that read it rely on which one it is.
create function app.practices_kind_fixed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (old.type = 'supplement') is distinct from (new.type = 'supplement') then
    raise exception 'a supplement stays a supplement, and a practice a practice' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger practices_kind_fixed before update of type on public.practices
  for each row execute function app.practices_kind_fixed();

grant insert (amount_en, amount_es), update (amount_en, amount_es) on public.practices to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Items: the amount for this client, and when in the day. Supplements add on waking, with food and
-- before bed to the four times practices use.
-- ---------------------------------------------------------------------------------------------
alter table public.programme_items
  add column amount_en text check (amount_en is null or char_length(amount_en) between 1 and 60),
  add column amount_es text check (amount_es is null or char_length(amount_es) between 1 and 60),
  drop constraint programme_items_time_of_day_check,
  add constraint programme_items_time_of_day_check check (
    time_of_day in ('on_waking', 'morning', 'with_food', 'afternoon', 'evening', 'before_bed', 'anytime'));
comment on column public.programme_items.amount_en is 'How much of a supplement this client takes, in English; null for a practice.';
comment on column public.programme_items.amount_es is 'How much of a supplement this client takes, in Spanish; null for a practice.';

-- A supplement's item has an amount, a plain cadence (every day, weekdays or chosen days: never
-- "n times a week", which is about practising) and any time of day; a practice's item has no
-- amount and one of the four practice times. Runs as the caller after programme_items_guard, so a
-- coach who may not write the programme is left to RLS, and the practice it reads is the coach's
-- own (the guard checked it).
create function app.programme_items_kind() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  supplement boolean;
begin
  if current_user = 'authenticated' and not app.coach_writes_programme(new.programme_id) then
    return new; -- RLS refuses it.
  end if;
  select pr.type = 'supplement' into supplement from public.practices pr where pr.id = new.practice_id;
  if supplement then
    if new.amount_en is null or new.amount_es is null then
      raise exception 'a supplement needs an amount' using errcode = '23514';
    end if;
    if new.cadence = 'times_per_week' then
      raise exception 'a supplement is taken every day, on weekdays or on chosen days' using errcode = '23514';
    end if;
  elsif new.amount_en is not null or new.amount_es is not null or new.time_of_day not in ('morning', 'afternoon', 'evening', 'anytime') then
    raise exception 'only a supplement has an amount and a time like before bed' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger programme_items_kind before insert or update of practice_id, amount_en, amount_es, cadence, time_of_day
  on public.programme_items for each row execute function app.programme_items_kind();

grant insert (amount_en, amount_es), update (amount_en, amount_es) on public.programme_items to authenticated;

-- The started-item rule (20261217000000_programmes.sql) now holds the amount too: a new amount for
-- a supplement already under way is a new version from tomorrow, as any other change is.
create or replace function app.programme_items_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('authenticated', 'service_role');
  item public.programme_items := case when tg_op = 'DELETE' then old else new end;
  today date;
begin
  if current_user = 'authenticated' and not app.coach_writes_programme(item.programme_id) then
    return case when tg_op = 'DELETE' then old else new end; -- RLS refuses it.
  end if;
  if tg_op = 'UPDATE' and new.programme_id <> old.programme_id then
    raise exception 'an item stays in its programme' using errcode = '23514';
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or new.practice_id <> old.practice_id) then
    if not exists (
      select 1 from public.practices pr join public.programmes p on p.coach_id = pr.coach_id
       where pr.id = new.practice_id and p.id = new.programme_id and pr.archived_at is null) then
      raise exception 'choose one of the coach''s own current practices' using errcode = '23514';
    end if;
  end if;
  if not api or tg_op = 'INSERT'
     or not exists (select 1 from public.programmes p where p.id = old.programme_id and p.status <> 'draft') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  today := app.latest_today();
  if old.valid_from > today then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'a started item is end-dated, not deleted' using errcode = '23514';
  end if;
  if (new.practice_id, new.cadence, new.days_of_week, new.times_per_week, new.time_of_day, new.amount_en,
      new.amount_es, new.valid_from)
     is distinct from
     (old.practice_id, old.cadence, old.days_of_week, old.times_per_week, old.time_of_day, old.amount_en,
      old.amount_es, old.valid_from) then
    raise exception 'a started item doesn''t change: end-date it and add a new version' using errcode = '23514';
  end if;
  if new.valid_to is distinct from old.valid_to then
    if old.valid_to is not null and old.valid_to <= today then
      raise exception 'an ended version doesn''t change' using errcode = '23514';
    end if;
    if new.valid_to is null or new.valid_to <= today then
      raise exception 'valid_to cannot be before today' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

-- revise_programme_item (20261231000000_programme_rpcs.sql) takes the amount as well, in each
-- language. An amount not given keeps the item's own while the supplement stays the same (so a
-- caller that knows nothing of amounts changes only what it names); a different supplement starts
-- from its usual amount in the library, never the one it replaces ("Melatonin 400 mg"). An item
-- whose practice is not a supplement never has one.
drop function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text);
create function public.revise_programme_item(item uuid, new_id uuid, practice uuid, cadence text,
  days_of_week smallint[], times_per_week smallint, time_of_day text, amount_en text default null,
  amount_es text default null) returns uuid
language plpgsql volatile
set search_path = ''
as $$
declare
  old public.programme_items;
  prog public.programmes;
  next_day date := app.latest_today() + 1;
  chosen public.practices;
  dose_en text;
  dose_es text;
begin
  -- Locks the row through the caller's update policies: a row they can't change isn't found.
  select * into old from public.programme_items i where i.id = revise_programme_item.item for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into prog from public.programmes p where p.id = old.programme_id;
  select * into chosen from public.practices pr where pr.id = practice;
  if chosen.type = 'supplement' then
    dose_en := coalesce(revise_programme_item.amount_en,
                        case when practice = old.practice_id then old.amount_en else chosen.amount_en end);
    dose_es := coalesce(revise_programme_item.amount_es,
                        case when practice = old.practice_id then old.amount_es else chosen.amount_es end);
  end if;
  if prog.status = 'draft' or old.valid_from > app.latest_today() then
    update public.programme_items i
       set practice_id = practice, cadence = revise_programme_item.cadence,
           days_of_week = revise_programme_item.days_of_week, times_per_week = revise_programme_item.times_per_week,
           time_of_day = revise_programme_item.time_of_day, amount_en = dose_en, amount_es = dose_es
     where i.id = old.id
       and (i.practice_id, i.cadence, i.days_of_week, i.times_per_week, i.time_of_day, i.amount_en, i.amount_es)
           is distinct from (practice, revise_programme_item.cadence, revise_programme_item.days_of_week,
                             revise_programme_item.times_per_week, revise_programme_item.time_of_day, dose_en, dose_es);
    return old.id;
  end if;
  -- The resend of a change already made: its new version is there.
  if exists (select 1 from public.programme_items i where i.replaces = old.id and i.id = new_id) then
    return new_id;
  end if;
  if (old.valid_to is not null and old.valid_to <= next_day) or prog.ends_on < next_day then
    raise exception 'this practice ends before a change could start' using errcode = '23514';
  end if;
  if (old.practice_id, old.cadence, old.days_of_week, old.times_per_week, old.time_of_day, old.amount_en, old.amount_es)
     is not distinct from (practice, cadence, days_of_week, times_per_week, time_of_day, dose_en, dose_es) then
    return old.id;
  end if;
  update public.programme_items i set valid_to = next_day where i.id = old.id;
  insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, times_per_week,
                                      time_of_day, amount_en, amount_es, sort_order, valid_from, valid_to, replaces)
  values (coalesce(new_id, gen_random_uuid()), old.programme_id, practice, cadence, days_of_week, times_per_week,
          time_of_day, dose_en, dose_es, old.sort_order, next_day, old.valid_to, old.id)
  returning id into new_id;
  return new_id;
end
$$;
comment on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text, text, text) is
  'rpc: coach changes a practice or supplement in a programme (in place before it starts, else a new version from tomorrow)';
revoke all on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text, text, text)
  from public, anon, service_role;
grant execute on function public.revise_programme_item(uuid, uuid, uuid, text, smallint[], smallint, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Ticks: a supplement is taken or not (never "partly"), and has no feeling or note: the feeling
-- sheet is for practising, and the roster's moods must not count pills.
-- ---------------------------------------------------------------------------------------------
create function app.completions_supplement() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'done' and exists (
       select 1 from public.programme_items i join public.practices pr on pr.id = i.practice_id
        where i.id = new.programme_item_id and pr.type = 'supplement') then
    raise exception 'a supplement is taken or not, never partly' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger completions_supplement before insert or update of status on public.completions
  for each row execute function app.completions_supplement();

create function app.feedback_not_supplement() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.completions c
               join public.programme_items i on i.id = c.programme_item_id
               join public.practices pr on pr.id = i.practice_id
              where c.id = new.completion_id and pr.type = 'supplement') then
    raise exception 'a supplement has no feeling to log' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger feedback_not_supplement before insert on public.feedback
  for each row execute function app.feedback_not_supplement();

-- ---------------------------------------------------------------------------------------------
-- Figures: practices only.
-- ---------------------------------------------------------------------------------------------

-- What's due (20270106000000_send_reminders.sql), practices only: todays_items, week_items,
-- consistency's scheduled days, progress_days, the roster's days and the daily reminder's count all
-- read it, so none of them sees a supplement.
create or replace function app.due_items_core(client uuid, from_day date, to_day date, include_ended boolean, with_ticks boolean)
returns table (day date, item_id uuid, programme_id uuid, practice_id uuid, time_of_day text, sort_order integer,
               cadence text, status text)
language sql stable
set search_path = ''
as $$
  with items as materialized (
    select i.id, i.programme_id, i.practice_id, i.time_of_day, i.sort_order, i.cadence, i.days_of_week,
           i.times_per_week, i.valid_from, i.valid_to, p.starts_on, p.ends_on
      from public.programmes p
      join public.programme_items i on i.programme_id = p.id
      join public.practices pr on pr.id = i.practice_id and pr.type <> 'supplement'
     where p.client_id = due_items_core.client
       and (p.status = 'active' or (due_items_core.include_ended and p.status = 'ended'))
       and p.starts_on <= due_items_core.to_day and p.ends_on >= due_items_core.from_day),
  ticks as materialized (
    select c.id, c.programme_item_id, c.scheduled_for, c.status, i.programme_id, i.practice_id, i.valid_from, i.valid_to
      from public.completions c
      join public.programme_items i on i.id = c.programme_item_id
     where due_items_core.with_ticks
       and c.client_id = due_items_core.client
       and c.scheduled_for between due_items_core.from_day - 6 and due_items_core.to_day),
  live as (
    select (due_items_core.from_day + n) as day, it.*
      from pg_catalog.generate_series(0, due_items_core.to_day - due_items_core.from_day) n
      join items it on (due_items_core.from_day + n) between it.starts_on and it.ends_on
                   and (due_items_core.from_day + n) >= it.valid_from
                   and (it.valid_to is null or (due_items_core.from_day + n) < it.valid_to)
     where due_items_core.to_day - due_items_core.from_day between 0 and 90)
  select l.day, l.id, l.programme_id, l.practice_id, l.time_of_day, l.sort_order, l.cadence, t.status
    from live l
    left join ticks t on t.programme_item_id = l.id and t.scheduled_for = l.day
   where case l.cadence
           when 'daily' then true
           when 'weekdays' then extract(isodow from l.day) <= 5
           when 'specific_days' then extract(isodow from l.day)::smallint = any (l.days_of_week)
           when 'times_per_week' then t.id is not null or (
             select count(*) from ticks t2
              where t2.programme_id = l.programme_id and t2.practice_id = l.practice_id
                and (t2.programme_item_id = l.id
                     or not daterange(t2.valid_from, t2.valid_to) && daterange(l.valid_from, l.valid_to))
                and t2.scheduled_for >= l.day - (extract(isodow from l.day)::int - 1)
                and t2.scheduled_for < l.day) < l.times_per_week
         end
$$;

-- Consistency (20261219000000_today.sql): a day counts as practised only for a practice's tick.
create or replace function public.consistency(client uuid, from_date date, to_date date)
returns table (practised_days integer, scheduled_days integer)
language plpgsql stable
set search_path = ''
as $$
begin
  if from_date is null or to_date is null or not isfinite(from_date) or not isfinite(to_date)
     or to_date < from_date or to_date - from_date > 90 then
    raise exception 'pick a range of 1 to 91 days' using errcode = '22023';
  end if;
  if not app.sees_logs(consistency.client) then
    return query select null::integer, null::integer;
    return;
  end if;
  -- Practised: any practice's tick that day, even on an item that wasn't due (a weekdays practice
  -- done on a Saturday still counts). A supplement taken is not practice.
  return query
  with scheduled as (
    select distinct d.day from app.due_items(consistency.client, from_date, to_date, true) d
     where not exists (select 1 from public.rest_days r where r.client_id = consistency.client and r.local_date = d.day))
  select (count(*) filter (where s.day in (
           select c.scheduled_for from public.completions c
             join public.programme_items i on i.id = c.programme_item_id
             join public.practices pr on pr.id = i.practice_id and pr.type <> 'supplement'
            where c.client_id = consistency.client and c.scheduled_for between from_date and to_date)))::int,
         count(*)::int
    from scheduled s;
end
$$;

-- The roster (20261224000000_coach_client_summary.sql): a supplement taken is not activity, so it
-- never keeps the "no activity" flag away. (Its days come from due_items, practices only, and
-- supplement ticks carry no feelings.)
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
       end as health_updated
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
                 and not exists (select 1 from public.programme_items i
                                   join public.practices pc on pc.id = i.practice_id
                                  where i.id = c.programme_item_id and pc.type = 'supplement')),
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
-- The supplements on each day of a range (at most 31 days), for Today, the Week and the coach's
-- client page: what to take, how much, when, the coach's note, and whether it was taken. SECURITY
-- INVOKER, like week_items: a client reads their own; the coach reads the plan of their own
-- programmes, and whether each was taken only at AAL2 with consent and while they have the person
-- (taken is null otherwise, never a false "not taken"); nobody reads anyone else's. Same days as
-- week_items: live and ended programmes, the item's version, its cadence; while an ended
-- programme's last day is still the client's today, only what was taken that day shows. A day
-- logging was closed all day (health-data consent withdrawn, as progress_days reads it) says null,
-- never "not taken": the client couldn't tick it.
-- ---------------------------------------------------------------------------------------------
create function public.supplement_days(client uuid, from_date date, to_date date)
returns table (day date, item_id uuid, programme_id uuid, practice_id uuid, title_en text, title_es text,
               note_en text, note_es text, amount_en text, amount_es text, time_of_day text, sort_order integer,
               cadence text, taken boolean)
language plpgsql stable
set search_path = ''
as $$
declare
  zone text := coalesce((select pr.timezone from public.profiles pr where pr.id = supplement_days.client), 'UTC');
  client_today date := (now() at time zone zone)::date;
begin
  if from_date is null or to_date is null or not isfinite(from_date) or not isfinite(to_date)
     or to_date < from_date or to_date - from_date > 30 then
    raise exception 'pick a range of 1 to 31 days' using errcode = '22023';
  end if;
  return query
  with sees as materialized (select app.sees_logs(supplement_days.client) as yes),
  taken as materialized (
    select c.programme_item_id, c.scheduled_for from public.completions c
     where (select s.yes from sees s) and c.client_id = supplement_days.client
       and c.scheduled_for between from_date and to_date),
  -- Logging was open at some moment of the day (progress_days, 20261226000000_points.sql): consent
  -- in force as it began, or granted during it.
  open_days as materialized (
    select (from_date + g.n) as day,
           coalesce((select c.granted from public.consents c
                      where c.user_id = supplement_days.client and c.kind = 'health_data'
                        and coalesce(c.granted_at, c.withdrawn_at) < b.starts
                      order by c.id desc limit 1), false)
           or exists (select 1 from public.consents c
                       where c.user_id = supplement_days.client and c.kind = 'health_data' and c.granted
                         and c.granted_at >= b.starts and c.granted_at < b.ends) as open
      from pg_catalog.generate_series(0, to_date - from_date) g(n)
      cross join lateral (select (from_date + g.n)::timestamp at time zone zone as starts,
                                 (from_date + g.n + 1)::timestamp at time zone zone as ends) b
     where (select s.yes from sees s)),
  due as (
    select (from_date + n) as day, i.id as item_id, i.programme_id, pr.id as practice_id, pr.title_en, pr.title_es,
           pr.instructions_en as note_en, pr.instructions_es as note_es, i.amount_en, i.amount_es, i.time_of_day,
           i.sort_order,
           i.cadence, p.status, p.ends_on, i.days_of_week
      from public.programmes p
      join public.programme_items i on i.programme_id = p.id
      join public.practices pr on pr.id = i.practice_id and pr.type = 'supplement'
      join pg_catalog.generate_series(0, to_date - from_date) n
        on (from_date + n) between p.starts_on and p.ends_on
       and (from_date + n) >= i.valid_from and (i.valid_to is null or (from_date + n) < i.valid_to)
     where p.client_id = supplement_days.client and p.status in ('active', 'ended')
       and p.starts_on <= to_date and p.ends_on >= from_date)
  select r.day, r.item_id, r.programme_id, r.practice_id, r.title_en, r.title_es, r.note_en, r.note_es,
         r.amount_en, r.amount_es, r.time_of_day, r.sort_order, r.cadence,
         case when exists (select 1 from taken t where t.programme_item_id = r.item_id and t.scheduled_for = r.day)
                then true
              when (select o.open from open_days o where o.day = r.day) then false
         end
    from due r
   where case r.cadence
           when 'daily' then true
           when 'weekdays' then extract(isodow from r.day) <= 5
           when 'specific_days' then extract(isodow from r.day)::smallint = any (r.days_of_week)
           else false
         end
     and not (r.status = 'ended' and r.day = r.ends_on and r.day >= client_today
              and not exists (select 1 from taken t where t.programme_item_id = r.item_id and t.scheduled_for = r.day))
   order by r.day,
            array_position(array['on_waking', 'morning', 'with_food', 'afternoon', 'evening', 'before_bed', 'anytime'],
                           r.time_of_day),
            r.sort_order, r.item_id;
end
$$;
comment on function public.supplement_days(uuid, date, date) is
  'The supplements due for a client on each day of a range, and whether taken (caller''s RLS applies).';
revoke all on function public.supplement_days(uuid, date, date) from public, anon, service_role;
grant execute on function public.supplement_days(uuid, date, date) to authenticated;
