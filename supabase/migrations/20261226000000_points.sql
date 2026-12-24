-- Points, levels and streaks (DECISIONS 2026-12-17). The rules live in src/shared/points.ts; the
-- database keeps the coach's per-client choices and hands the app per-day counts to score.

-- The coach's choices for each client: which streak to show, the weekly target, and how many
-- missed days a month a protected streak forgives. Only the coach changes them (set_game_settings);
-- the client reads them with the rest of their settings and can't write them (no column grant).
alter table public.client_settings
  add column streak_mode text not null default 'weekly'
    check (streak_mode in ('weekly', 'protected', 'daily', 'none')),
  add column weekly_target smallint not null default 5 check (weekly_target between 1 and 7),
  add column pause_days smallint not null default 2 check (pause_days between 0 and 4);

-- The coach (AAL2) sets a client's game settings while coaching them (active or paused), as with
-- the rest allowance: the link is locked (shared) so it cannot end mid-write.
create function public.set_game_settings(client uuid, mode text, target smallint, pauses smallint) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not app.is_coach() or not exists (
       select 1 from public.coach_clients
        where coach_id = (select auth.uid()) and client_id = client and status in ('active', 'paused')
          for share) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if mode is null or mode not in ('weekly', 'protected', 'daily', 'none') then
    raise exception 'streak must be weekly, protected, daily or none' using errcode = '22023';
  end if;
  if target is null or target not between 1 and 7 then
    raise exception 'weekly target must be 1 to 7' using errcode = '22023';
  end if;
  if pauses is null or pauses not between 0 and 4 then
    raise exception 'pause days must be 0 to 4' using errcode = '22023';
  end if;
  insert into public.client_settings (client_id, streak_mode, weekly_target, pause_days)
  values (client, mode, target, pauses)
  on conflict (client_id) do update
    set streak_mode = excluded.streak_mode, weekly_target = excluded.weekly_target, pause_days = excluded.pause_days;
end
$$;
comment on function public.set_game_settings(uuid, text, smallint, smallint) is 'rpc: coach sets a client''s streak and points settings';
revoke all on function public.set_game_settings(uuid, text, smallint, smallint) from public, anon, service_role;
grant execute on function public.set_game_settings(uuid, text, smallint, smallint) to authenticated;

-- Whether the caller may see a client's ticks: false, never null, when there is no client or no
-- signed-in subject (a null let callers past `if not ...` guards, so consistency answered 0 of 0
-- instead of its documented nulls).
create or replace function app.sees_logs(client uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(sees_logs.client = (select auth.uid()) or app.coach_reads_health(sees_logs.client), false)
$$;

-- One row per day of a range (at most 366 days), for scoring: practices due (live and ended
-- programmes, as week_items lists them), ticked done, ticked partly, ticks with a feeling, ticks
-- with a note (written, or a voice note on that feeling), and whether it was a rest day. Days with
-- nothing due come back with due 0, and so do days logging was paused (health-data consent
-- withdrawn all day, in the client's zone): nothing could be ticked then, so they read as nothing
-- asked, never missed, and a tick or rest day backfilled later scores nothing either. SECURITY INVOKER: the caller's RLS applies, so a coach reads only what consent and
-- the link's window allow. A caller who can't see the client's ticks gets no rows, never a run of
-- empty days that would read as missed.
create function public.progress_days(client uuid, from_date date, to_date date)
returns table (day date, due integer, done integer, partial integer, feelings integer, notes integer, rest boolean)
language plpgsql stable
set search_path = ''
as $$
declare
  -- Days are read in the profile's zone as it is now (a client who moves zone reshapes which past
  -- days logging was paused, by hours at most).
  zone text := coalesce((select pr.timezone from public.profiles pr where pr.id = progress_days.client), 'UTC');
  chunk_from date := from_date;
  chunk_to date;
begin
  if from_date is null or to_date is null or not isfinite(from_date) or not isfinite(to_date)
     or to_date < from_date or to_date - from_date > 365 then
    raise exception 'pick a range of 1 to 366 days' using errcode = '22023';
  end if;
  if progress_days.client is null or not app.sees_logs(progress_days.client) then
    return;
  end if;
  -- due_items reads at most 91 days a call.
  while chunk_from <= to_date loop
    chunk_to := least(chunk_from + 90, to_date);
    return query
    with asked as (
      select d.day, d.item_id, d.status
        from app.due_items(progress_days.client, chunk_from, chunk_to, true) d
        join public.programmes p on p.id = d.programme_id
       -- An ended programme's last day counts only what was ticked: ending one early brings ends_on
       -- to that day, which the client couldn't finish. Whatever day it is asked, the same answer,
       -- so a past day's points never shrink.
       where not (p.status = 'ended' and d.day = p.ends_on and d.status is null)),
    scored as (
      select u.day, u.item_id, u.status, f.id as feedback_id,
             f.note is not null or exists (select 1 from public.voice_notes v where v.feedback_id = f.id) as noted
        from asked u
        left join public.completions c
          on c.client_id = progress_days.client and c.programme_item_id = u.item_id and c.scheduled_for = u.day
        left join public.feedback f on f.completion_id = c.id),
    -- Logging was open at some moment of the day: consent in force as it began, or granted during it
    -- (consent events are ordered by id, the order the person acted in).
    days as (
      select (chunk_from + g.n) as day,
             coalesce((select c.granted from public.consents c
                        where c.user_id = progress_days.client and c.kind = 'health_data'
                          and coalesce(c.granted_at, c.withdrawn_at) < b.starts
                        order by c.id desc limit 1), false)
             or exists (select 1 from public.consents c
                         where c.user_id = progress_days.client and c.kind = 'health_data' and c.granted
                           and c.granted_at >= b.starts and c.granted_at < b.ends) as open
        from pg_catalog.generate_series(0, chunk_to - chunk_from) g(n)
        cross join lateral (select (chunk_from + g.n)::timestamp at time zone zone as starts,
                                   (chunk_from + g.n + 1)::timestamp at time zone zone as ends) b)
    select d.day,
           (count(s.item_id) filter (where d.open))::integer,
           (count(*) filter (where d.open and s.status = 'done'))::integer,
           (count(*) filter (where d.open and s.status = 'partial'))::integer,
           (count(s.feedback_id) filter (where d.open))::integer,
           (count(*) filter (where d.open and s.feedback_id is not null and s.noted))::integer,
           d.open and exists (select 1 from public.rest_days r
                               where r.client_id = progress_days.client and r.local_date = d.day)
      from days d
      left join scored s on s.day = d.day
     group by d.day, d.open
     order by d.day;
    chunk_from := chunk_to + 1;
  end loop;
end
$$;
comment on function public.progress_days(uuid, date, date) is 'Per-day counts of due, ticked, felt and noted practices and rest days, for points (caller''s RLS applies).';
revoke all on function public.progress_days(uuid, date, date) from public, anon, service_role;
grant execute on function public.progress_days(uuid, date, date) to authenticated;
