-- Phase 4: what's due on a day, consistency and the client's data export (brief §6 SQL helpers).
--
-- All SECURITY INVOKER: they read through the caller's RLS, so a client sees their own, the coach
-- sees what they may (ticks only with consent), and nobody sees anyone else's. The rules mirror
-- src/shared/cadence.ts, which the app uses offline; 020_today.sql and cadence.test.ts pin the same
-- worked example, so the two can't drift apart unnoticed.
--
-- An item is due on a local date when its programme is live then (starts_on..ends_on), the item's
-- version applies (valid_from <= day < valid_to), and its cadence says so:
--   daily: every day; weekdays: Monday–Friday; specific_days: the listed ISO weekdays;
--   times_per_week N: every day of the ISO week until N ticks of that practice in that programme
--   are in (counted before the day, so a practice ticked today stays on today's list). Ticks of
--   earlier and later versions of the item count, so a mid-week change doesn't reset the week;
--   another item of the same practice running at the same time (its dates overlap this one's) is
--   a different slot, and its ticks don't.

-- Who may see a client's logs (ticks, rest days): the client, or their coach at AAL2 with consent.
-- Used as an uncorrelated sub-select, so it runs once per call and, when false, the log tables
-- aren't read at all: neither the answer nor its timing says whether hidden ticks exist.
create function app.sees_logs(client uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select sees_logs.client = (select auth.uid()) or app.coach_reads_health(sees_logs.client)
$$;
revoke all on function app.sees_logs(uuid) from public, anon;
grant execute on function app.sees_logs(uuid) to authenticated;

-- A programme that ends stops being due the day after: ending it early (the coach, or the link
-- ending) brings ends_on back to the client's today (their profile's zone), or to their last tick
-- in it if a device ahead of that zone already logged the next day, so days nobody could practise
-- never count as missed and no tick falls outside the programme. One ended before it started ends
-- the day before its start, so it is never due. Fires after programmes_guard (triggers run in name
-- order), so the guard judges the request as made. The rule is written out here and in the
-- backfill below rather than in a callable helper, so no one can call it to read ticks.
alter table public.programmes drop constraint programmes_check1,
  add constraint programmes_dates check (
    (ends_on >= starts_on or (status = 'ended' and ends_on = starts_on - 1)) and ends_on <= starts_on + 366);
create function app.programmes_settle_end() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'ended' and old.status is distinct from 'ended' then
    new.ends_on := least(new.ends_on, greatest(new.starts_on - 1,
      coalesce((select (now() at time zone pr.timezone)::date from public.profiles pr where pr.id = new.client_id),
               current_date),
      (select max(c.scheduled_for) from public.completions c
         join public.programme_items i on i.id = c.programme_item_id
        where i.programme_id = new.id)));
  end if;
  return new;
end
$$;
create trigger programmes_settle_end before update of status on public.programmes
  for each row execute function app.programmes_settle_end();
update public.programmes p set ends_on = least(p.ends_on, greatest(p.starts_on - 1,
    coalesce((select (now() at time zone pr.timezone)::date from public.profiles pr where pr.id = p.client_id), current_date),
    (select max(c.scheduled_for) from public.completions c
       join public.programme_items i on i.id = c.programme_item_id
      where i.programme_id = p.id)))
 where p.status = 'ended';

-- What's due on each day of a range (at most 91 days), with that day's tick. Set-based: the
-- client's programmes, items and the ticks it needs (from the Monday before the range) are read
-- once per call, not once per day.
create function app.due_items(client uuid, from_day date, to_day date, include_ended boolean)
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
     where p.client_id = due_items.client
       and (p.status = 'active' or (due_items.include_ended and p.status = 'ended'))
       and p.starts_on <= due_items.to_day and p.ends_on >= due_items.from_day),
  ticks as materialized (
    select c.id, c.programme_item_id, c.scheduled_for, c.status, i.programme_id, i.practice_id, i.valid_from, i.valid_to
      from public.completions c
      join public.programme_items i on i.id = c.programme_item_id
     where (select app.sees_logs(due_items.client))
       and c.client_id = due_items.client
       and c.scheduled_for between due_items.from_day - 6 and due_items.to_day),
  live as (
    select (due_items.from_day + n) as day, it.*
      from pg_catalog.generate_series(0, due_items.to_day - due_items.from_day) n
      join items it on (due_items.from_day + n) between it.starts_on and it.ends_on
                   and (due_items.from_day + n) >= it.valid_from
                   and (it.valid_to is null or (due_items.from_day + n) < it.valid_to)
     where due_items.to_day - due_items.from_day between 0 and 90)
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
revoke all on function app.due_items(uuid, date, date, boolean) from public, anon;
grant execute on function app.due_items(uuid, date, date, boolean) to authenticated;

-- Today's list for a client and local date (brief §8): the practice, when in the day, the tick so
-- far, and whether the day is a rest day. Ordered morning → evening, then the coach's order. A
-- coach without consent sees the plan but no ticks and no rest day.
create function public.todays_items(client uuid, local_date date)
returns table (item_id uuid, programme_id uuid, practice_id uuid, type text, title_en text, title_es text,
               instructions_en text, instructions_es text, duration_min smallint, media_url text,
               time_of_day text, sort_order integer, cadence text, status text, rest_day boolean)
language sql stable
set search_path = ''
as $$
  select d.item_id, d.programme_id, d.practice_id, pr.type, pr.title_en, pr.title_es, pr.instructions_en,
         pr.instructions_es, pr.duration_min, pr.media_url, d.time_of_day, d.sort_order, d.cadence, d.status,
         exists (select 1 from public.rest_days r where (select app.sees_logs(todays_items.client))
                    and r.client_id = todays_items.client and r.local_date = todays_items.local_date)
    from app.due_items(todays_items.client, todays_items.local_date, todays_items.local_date, false) d
    join public.practices pr on pr.id = d.practice_id
   order by array_position(array['morning', 'afternoon', 'evening', 'anytime'], d.time_of_day), d.sort_order, d.item_id
$$;
comment on function public.todays_items(uuid, date) is 'What''s due for a client on a local date (caller''s RLS applies).';
revoke all on function public.todays_items(uuid, date) from public, anon, service_role;
grant execute on function public.todays_items(uuid, date) to authenticated;

-- Consistency in words (brief §8: "5 of the last 7 days"): of the days from..to (at most 91) on
-- which something was due (live and ended programmes) and that weren't rest days, how many had at
-- least one tick. Pass to_date no later than today; a day that hasn't happened counts as due and
-- not practised. Nulls for a caller who can't see the client's ticks, rather than a false 0.
create function public.consistency(client uuid, from_date date, to_date date)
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
  -- A tick is only ever on a live item (completions_guard), so a due item's tick says the day was
  -- practised without reading completions again.
  return query
  select (count(distinct d.day) filter (where d.status is not null))::int, count(distinct d.day)::int
    from app.due_items(consistency.client, from_date, to_date, true) d
   where not exists (select 1 from public.rest_days r where r.client_id = consistency.client and r.local_date = d.day);
end
$$;
comment on function public.consistency(uuid, date, date) is 'Practised and scheduled days in a range, rest days left out.';
revoke all on function public.consistency(uuid, date, date) from public, anon, service_role;
grant execute on function public.consistency(uuid, date, date) to authenticated;

-- Download my data (brief §8, §15): everything the caller can read about themselves, as JSON. The
-- app adds the audio through signed URLs and zips it in the browser. Coach-only tables (notes,
-- health reviews) are not the client's to read and never appear.
create function public.export_my_data() returns jsonb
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
    'reflections', (select coalesce(jsonb_agg(to_jsonb(r) order by r.week_start), '[]') from public.reflections r, me where r.client_id = me.id))
$$;
comment on function public.export_my_data() is 'The caller''s own data as JSON (Download my data).';
revoke all on function public.export_my_data() from public, anon, service_role;
grant execute on function public.export_my_data() to authenticated;
