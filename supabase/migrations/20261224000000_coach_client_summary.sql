-- The coach's roster (brief §6, §7, §10): one row per coach–client link the caller can read, with
-- the facts the attention flags and sparklines need. The flags themselves are worked out in
-- src/shared/flags.ts, where each rule has a unit test.
--
-- security_invoker: every table is read through the caller's own RLS, so the coach sees only what
-- the policies already let them see. Coach policies need AAL2, health data needs consent and an
-- open link (or the window of an ended one: app.coach_reads_health), voice notes follow the same
-- window. So a coach at AAL2 gets their own clients (an invited or withdrawn one as profile and
-- status only), a coach at AAL1 nothing, and a client only their own row, with their own data. The
-- app reads it as the coach. Without consent the data columns come back empty (no ticks, feelings or
-- activity), never as a false zero.
--
-- days: the client's last 28 local days, oldest first, ending on their today (their profile's zone):
--   due   practices due that day (live and ended programmes, as consistency() counts them);
--   done  of those, how many were ticked (done or partly);
--   rest  a rest day;
--   mood_sum, mood_count  the feelings given for that day's ticks.
create view public.coach_client_summary with (security_invoker = true) as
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
       (select count(*)::int from public.voice_notes v
         where v.client_id = cc.client_id and v.heard_by_coach_at is null) as unheard_voice_notes,
       coalesce(scr.based_on_id is not null and scr.id > coalesce(hr.seen_screening_id, 0), false) as health_updated
  from public.coach_clients cc
  join public.profiles p on p.id = cc.client_id
  cross join lateral (select (now() at time zone p.timezone)::date as today) t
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
             (select max(c.completed_at) from public.completions c where c.client_id = cc.client_id),
             (select max(f.created_at) from public.feedback f where f.client_id = cc.client_id),
             (select max(v.created_at) from public.voice_notes v where v.client_id = cc.client_id),
             (select max(r.created_at) from public.rest_days r where r.client_id = cc.client_id),
             (select max(x.updated_at) from public.reflections x where x.client_id = cc.client_id))
           as last_active_at) act on true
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
     where cc.status <> 'invited' and cc.status <> 'withdrawn') d on true;

comment on view public.coach_client_summary is
  'The coach''s roster: one row per link the caller can read, through the caller''s RLS.';
revoke all on public.coach_client_summary from public, anon, service_role;
grant select on public.coach_client_summary to authenticated;
