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

-- A programme that ends stops being due the day after: ending it early (the coach, or the link
-- ending) brings ends_on back to the client's today, so days nobody could practise never count as
-- missed. Fires after programmes_guard (triggers run in name order), so the guard judges the
-- request as made.
create function app.programmes_settle_end() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'ended' and old.status is distinct from 'ended' then
    new.ends_on := least(new.ends_on, greatest(new.starts_on, coalesce(
      (select (now() at time zone pr.timezone)::date from public.profiles pr where pr.id = new.client_id),
      current_date)));
  end if;
  return new;
end
$$;
create trigger programmes_settle_end before update of status on public.programmes
  for each row execute function app.programmes_settle_end();
update public.programmes set ends_on = greatest(starts_on, current_date)
 where status = 'ended' and ends_on > current_date;

create function app.due_items(client uuid, day date, include_ended boolean)
returns table (item_id uuid, programme_id uuid, practice_id uuid, time_of_day text, sort_order integer,
               cadence text, status text)
language sql stable
set search_path = ''
as $$
  select i.id, i.programme_id, i.practice_id, i.time_of_day, i.sort_order, i.cadence, c.status
    from public.programmes p
    join public.programme_items i on i.programme_id = p.id
    left join public.completions c on c.programme_item_id = i.id and c.scheduled_for = due_items.day
   where p.client_id = due_items.client
     and (p.status = 'active' or (due_items.include_ended and p.status = 'ended'))
     and due_items.day between p.starts_on and p.ends_on
     and due_items.day >= i.valid_from and (i.valid_to is null or due_items.day < i.valid_to)
     and case i.cadence
           when 'daily' then true
           when 'weekdays' then extract(isodow from due_items.day) <= 5
           when 'specific_days' then extract(isodow from due_items.day)::smallint = any (i.days_of_week)
           when 'times_per_week' then c.id is not null or (
             select count(*) from public.completions c2
               join public.programme_items i2 on i2.id = c2.programme_item_id
              where i2.programme_id = i.programme_id and i2.practice_id = i.practice_id
                and (i2.id = i.id or not daterange(i2.valid_from, i2.valid_to) && daterange(i.valid_from, i.valid_to))
                and c2.client_id = due_items.client
                and c2.scheduled_for >= due_items.day - (extract(isodow from due_items.day)::int - 1)
                and c2.scheduled_for < due_items.day) < i.times_per_week
         end
$$;
revoke all on function app.due_items(uuid, date, boolean) from public, anon;
grant execute on function app.due_items(uuid, date, boolean) to authenticated, service_role;

-- Today's list for a client and local date (brief §8): the practice, when in the day, the tick so
-- far, and whether the day is a rest day. Ordered morning → evening, then the coach's order.
create function public.todays_items(client uuid, local_date date)
returns table (item_id uuid, programme_id uuid, practice_id uuid, type text, title_en text, title_es text,
               instructions_en text, instructions_es text, duration_min smallint, media_url text,
               time_of_day text, sort_order integer, cadence text, status text, rest_day boolean)
language sql stable
set search_path = ''
as $$
  select d.item_id, d.programme_id, d.practice_id, pr.type, pr.title_en, pr.title_es, pr.instructions_en,
         pr.instructions_es, pr.duration_min, pr.media_url, d.time_of_day, d.sort_order, d.cadence, d.status,
         exists (select 1 from public.rest_days r where r.client_id = todays_items.client
                                                    and r.local_date = todays_items.local_date)
    from app.due_items(todays_items.client, todays_items.local_date, false) d
    join public.practices pr on pr.id = d.practice_id
   order by array_position(array['morning', 'afternoon', 'evening', 'anytime'], d.time_of_day), d.sort_order, d.item_id
$$;
comment on function public.todays_items(uuid, date) is 'What''s due for a client on a local date (caller''s RLS applies).';
revoke all on function public.todays_items(uuid, date) from public, anon;
grant execute on function public.todays_items(uuid, date) to authenticated, service_role;

-- Consistency in words (brief §8: "5 of the last 7 days"): of the days from..to on which something
-- was due (live and ended programmes) and that weren't rest days, how many had at least one tick.
-- Pass to_date no later than today; a day that hasn't happened counts as due and not practised.
-- Nulls for a caller who can't see the client's ticks.
create function public.consistency(client uuid, from_date date, to_date date)
returns table (practised_days integer, scheduled_days integer)
language plpgsql stable
set search_path = ''
as $$
begin
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 400 then
    raise exception 'pick a range of 1 to 401 days' using errcode = '22023';
  end if;
  -- Only someone who can see the ticks gets an answer: the client, or their coach with consent.
  -- Anyone else would read "0 of N", which isn't true.
  if consistency.client is distinct from (select auth.uid())
     and not (app.is_coach() and app.coach_reads_health(consistency.client)) then
    return query select null::integer, null::integer;
    return;
  end if;
  return query
  with scheduled as (
    select from_date + n as day from pg_catalog.generate_series(0, to_date - from_date) n
     where not exists (select 1 from public.rest_days r where r.client_id = consistency.client and r.local_date = from_date + n)
       and exists (select 1 from app.due_items(consistency.client, from_date + n, true)))
  select (count(*) filter (where exists (
           select 1 from public.completions c where c.client_id = consistency.client and c.scheduled_for = s.day)))::int,
         count(*)::int
    from scheduled s;
end
$$;
comment on function public.consistency(uuid, date, date) is 'Practised and scheduled days in a range, rest days left out.';
revoke all on function public.consistency(uuid, date, date) from public, anon;
grant execute on function public.consistency(uuid, date, date) to authenticated, service_role;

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
