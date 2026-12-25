-- App members (DECISIONS 2026-12-24). A client whose coaching has finished can keep the app as a
-- member, paying the coach for it outside the app for now: the link stays open (active or paused),
-- so every rule about an open link holds as it is (the client ticks, logs and reads; the coach
-- reads with consent and keeps the programme), and only the coach's view changes: a member is
-- listed apart, with no attention flags but unheard voice notes. `member_since` is the client's
-- local date it began; null while the link is being coached. Ending the link ends membership too
-- (the client then sees the farewell, and retention runs from the end as before).

alter table public.coach_clients add column member_since date;
alter table public.coach_clients add constraint coach_clients_member_accepted
  check (member_since is null or status in ('active', 'paused', 'ended'));
comment on column public.coach_clients.member_since is
  'App member since (client''s local date): keeps the app, off the coaching list. Set by set_app_member.';

-- ---------------------------------------------------------------------------------------------
-- The coach makes a client an app member, or brings them back to coaching. Locks the link row
-- first, as set_client_status does, so it serialises with a status change; only an active or paused
-- link (the coach's own, at AAL2). Saying the same again changes nothing (the date stays).
-- ---------------------------------------------------------------------------------------------
create function public.set_app_member(client uuid, member boolean) returns void
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  link public.coach_clients%rowtype;
  today date;
begin
  if not app.is_coach() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into link from public.coach_clients
   where coach_id = (select auth.uid()) and client_id = client
     for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if member is null or link.status not in ('active', 'paused') then
    raise exception 'only coaching that is open can change to or from membership (it is %)', link.status
      using errcode = '22023';
  end if;
  -- The client's local date, never before the start date (as set_client_status's end date).
  select (now() at time zone p.timezone)::date into today from public.profiles p where p.id = client;
  update public.coach_clients
     set member_since = case when member then coalesce(link.member_since, greatest(today, link.started_on)) end
   where coach_id = link.coach_id and client_id = link.client_id
     and member_since is distinct from case when member then coalesce(link.member_since, greatest(today, link.started_on)) end;
end
$$;
revoke all on function public.set_app_member(uuid, boolean) from public, anon;
grant execute on function public.set_app_member(uuid, boolean) to authenticated;
comment on function public.set_app_member(uuid, boolean) is
  'rpc: the coach (AAL2) makes an open link an app member (true) or brings it back to coaching (false)';

-- ---------------------------------------------------------------------------------------------
-- The roster (20270119000000_supplement_amounts.sql), with when membership began.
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
       end as health_updated,
       cc.member_since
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

