-- A voice or video note earns a note's points (deep test 2026-12-28; DECISIONS 2026-12-28).
--
-- progress_days counted a voice note as a tick's note only when its row named that tick's feeling
-- (voice_notes.feedback_id), and the app never names one: a note is sent from the feeling's sheet
-- before the feeling is picked (the feeling is saved as the sheet closes), and offline the
-- feeling's id isn't known at all. So no voice note ever earned the 3 points that
-- src/shared/points.ts promises for "a written or spoken note".
--
-- The feeling now says so itself: `feedback.spoken`, set by the client when a voice or video note
-- was sent from the sheet the feeling was picked in. It is part of the feeling, not of the
-- recording, so the recording's own rules don't reach it: a purge (consent to voice or video notes
-- withdrawn, a video note's 30 days) or the client removing the recording never takes the points
-- back ("nothing is ever taken away", DECISIONS 2026-12-17), which counting voice_notes rows would.
-- A recording with no feeling picked still goes to the coach but earns nothing, as a written note
-- can't be saved without a feeling either.
--
-- Who reads it is the feedback row's rules as they are (the client; their coach at AAL2 with
-- health-data consent, within an ended link's window); no policy changes. The coach learns from it
-- only that a recording went with a feeling they may read: one the client had consent to send then,
-- so the coach could receive it. That fact stays after a later voice- or video-note withdrawal purges
-- the recording (open with the coach, DECISIONS 2026-12-28). The client writes it on their own
-- feedback through the same policies as mood and note (feedback_update_self, feedback_insert_self);
-- feedback_guard still checks the tick on insert and keeps the identity columns, and the tick itself
-- has no update grant. The app only ever sends true, so a replay from a second device never clears it.

alter table public.feedback
  add column spoken boolean not null default false;
comment on column public.feedback.spoken is
  'A voice or video note was sent from the sheet this feeling was picked in: it counts as the tick''s note for points.';

grant insert (spoken), update (spoken) on public.feedback to authenticated;

-- progress_days as in 20261226000000_points.sql, with one change: a tick's feeling is noted when it
-- has a written note, says a recording went with it (spoken), or (as before) a voice note names it.
create or replace function public.progress_days(client uuid, from_date date, to_date date)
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
             f.note is not null or f.spoken
               or exists (select 1 from public.voice_notes v where v.feedback_id = f.id) as noted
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
