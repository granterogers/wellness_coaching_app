-- The coach's health-data reads test the coach's open clients as a set first (load test, Phase 7).
--
-- The coach's select policies on completions, feedback, rest days, reflections and screenings called
-- app.coach_reads_health for every row (a link lookup and a consent lookup each), so the roster,
-- which reads four weeks of a client's ticks and feelings, took ~1.5 s for 50 clients with four
-- weeks of history, and grew with every tick. Each policy now first asks whether the row's client
-- is in the set of clients the coach has an open link with (active or paused) and health-data consent
-- from, worked out once per statement; only rows outside it (an ended link's window, or rows the
-- coach can't read at all) fall back to the row-by-row helper. A client in the set passes the helper
-- whatever the row's date (an open link has no window), so who sees what doesn't change.
-- Voice notes keep their own test (consent to voice notes and the latest withdrawal depend on when
-- each was recorded), and their rows are few.

-- Clients the calling coach (AAL2) has an open link with and health-data consent from.
create function app.coach_open_health_clients() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select cc.client_id from public.coach_clients cc
   where cc.coach_id = (select auth.uid()) and (select app.is_coach())
     and cc.status in ('active', 'paused') and app.has_health_consent(cc.client_id)
$$;
comment on function app.coach_open_health_clients() is
  'rpc: policy helper (clients the coach reads health data from on an open link)';
revoke all on function app.coach_open_health_clients() from public;
grant execute on function app.coach_open_health_clients() to authenticated, service_role;

alter policy completions_select_coach on public.completions
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id))
         and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.id = completions.programme_item_id and p.coach_id = (select auth.uid())));
alter policy feedback_select_coach on public.feedback
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id, created_at)));
alter policy rest_days_select_coach on public.rest_days
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id, created_at)));
alter policy reflections_select_coach on public.reflections
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id, updated_at)));
alter policy screenings_select_coach on public.screenings
  using ((select app.is_coach())
         and (client_id in (select app.coach_open_health_clients()) or app.coach_reads_health(client_id, created_at)));
