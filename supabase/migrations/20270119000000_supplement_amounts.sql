-- Supplement amounts, hardened (RLS re-audit of 20270118000000_supplements.sql; DECISIONS 2026-12-23
-- "Supplements").
--
-- 1. revise_programme_item refuses an amount in one language only (22023). It filled the other from
--    the item or the library, so a swap to vitamin D with only '400 mg' stored '400 mg' / '1000 UI'
--    and a Spanish-speaking client read another dose. Same signature, grants, security invoker,
--    search_path and lock order; only that check is new.
-- 2. Whether a tick is a supplement's no longer depends on the reader seeing its item and practice
--    through RLS: consistency's practised days and the roster's last active time ask
--    app.is_supplement_item, which says only that (a boolean about an item id).

-- ---------------------------------------------------------------------------------------------
-- Whether a programme item is a supplement's: false for any other item and for an id that names
-- none. SECURITY DEFINER so the answer is the same whoever reads (a tick's item or practice hidden
-- by RLS no longer turns a supplement into practice, or a practice into nothing); it says nothing
-- else about the item.
-- ---------------------------------------------------------------------------------------------
create function app.is_supplement_item(item uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.programme_items i join public.practices pr on pr.id = i.practice_id
                  where i.id = is_supplement_item.item and pr.type = 'supplement')
$$;
comment on function app.is_supplement_item(uuid) is
  'rpc: helper (whether a programme item is a supplement''s; a boolean about an item id, nothing else)';
revoke all on function app.is_supplement_item(uuid) from public, anon, service_role;
grant execute on function app.is_supplement_item(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- revise_programme_item (20270118000000_supplements.sql), with the one-language check straight after
-- the item's row lock (so a caller who may not change the item still hears 42501, and nothing else
-- is read or locked before it): the lock order is unchanged.
-- ---------------------------------------------------------------------------------------------
create or replace function public.revise_programme_item(item uuid, new_id uuid, practice uuid, cadence text,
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
  -- An amount comes in both languages or not at all: one alone would leave the other language on a
  -- different dose ("400 mg" / "1000 UI").
  if (revise_programme_item.amount_en is null) <> (revise_programme_item.amount_es is null) then
    raise exception 'give the amount in English and Spanish, or neither' using errcode = '22023';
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

-- ---------------------------------------------------------------------------------------------
-- Consistency (20270118000000_supplements.sql): a supplement's tick is not practice, whoever reads.
-- ---------------------------------------------------------------------------------------------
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
            where c.client_id = consistency.client and c.scheduled_for between from_date and to_date
              and not app.is_supplement_item(c.programme_item_id))))::int,
         count(*)::int
    from scheduled s;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- The roster (20270118000000_supplements.sql): a supplement taken is not activity, whoever reads.
-- ---------------------------------------------------------------------------------------------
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
