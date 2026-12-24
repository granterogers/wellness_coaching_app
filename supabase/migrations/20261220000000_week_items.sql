-- Phase 4: the Week screen's days (brief §8: 7-day rings and per-practice ticks).
--
-- SECURITY INVOKER, like todays_items: it reads through the caller's RLS, so a client sees their
-- own week, the coach sees the plan (and ticks and rest days only with consent at AAL2), and
-- nobody sees anyone else's. Built on app.due_items, so each day's rows are what todays_items lists
-- that day (the pgTAP test pins that), plus programmes that have since ended, for the days they
-- ran. One exception: while an ended programme's last day is still the client's today (the coach
-- ended it early), only what was ticked that day shows, as nothing else can be ticked any more.
-- Once that day has passed it shows in full again: as in consistency, it still counts.
-- Not listed: ticks on a day the item wasn't due (consistency still counts that day as practised),
-- and rest days on days with nothing due (no row to carry the flag; the app reads rest_days).

create function public.week_items(client uuid, from_date date, to_date date)
returns table (day date, item_id uuid, practice_id uuid, type text, title_en text, title_es text,
               time_of_day text, sort_order integer, status text, rest_day boolean)
language plpgsql stable
set search_path = ''
as $$
declare
  -- The client's today, as programmes_settle_end reckons it when a programme is ended.
  client_today date := coalesce(
    (select (now() at time zone pr.timezone)::date from public.profiles pr where pr.id = week_items.client),
    current_date);
begin
  if from_date is null or to_date is null or not isfinite(from_date) or not isfinite(to_date)
     or to_date < from_date or to_date - from_date > 30 then
    raise exception 'pick a range of 1 to 31 days' using errcode = '22023';
  end if;
  return query
  select d.day, d.item_id, d.practice_id, pr.type, pr.title_en, pr.title_es, d.time_of_day, d.sort_order, d.status,
         exists (select 1 from public.rest_days r where (select app.sees_logs(week_items.client))
                    and r.client_id = week_items.client and r.local_date = d.day)
    from app.due_items(week_items.client, from_date, to_date, true) d
    join public.practices pr on pr.id = d.practice_id
    join public.programmes p on p.id = d.programme_id
   where not (p.status = 'ended' and d.day = p.ends_on and d.day >= client_today and d.status is null)
   order by d.day, array_position(array['morning', 'afternoon', 'evening', 'anytime'], d.time_of_day), d.sort_order,
            d.item_id;
end
$$;
comment on function public.week_items(uuid, date, date) is 'What was due for a client on each day of a range, with ticks and rest days (caller''s RLS applies).';
revoke all on function public.week_items(uuid, date, date) from public, anon, service_role;
grant execute on function public.week_items(uuid, date, date) to authenticated;
