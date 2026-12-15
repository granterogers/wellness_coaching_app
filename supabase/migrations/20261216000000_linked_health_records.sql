-- A client grants health-data consent and records health screenings only while coaching is open
-- (rls-auditor L2 on PR #14). An invite that was withdrawn leaves the account able to sign in;
-- without this, that person could record health information that no coach would ever see.
-- Invited, active and paused links count: onboarding can run before activation lands. Ended
-- clients are read-only (docs/ARCHITECTURE.md): what they recorded stays readable to the coach
-- until retention, but nothing new is added. The statuses are listed, not excluded, so a status
-- added later stays shut until someone decides otherwise. Withdrawing any consent is always
-- allowed; reminder and voice-note consents hold no health information and stay as they were.
-- These policies replace consents_insert_self and screenings_insert_self from 20261214010000.

create function app.i_am_linked() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.coach_clients cc
     where cc.client_id = (select auth.uid()) and cc.status in ('invited', 'active', 'paused'))
$$;
comment on function app.i_am_linked() is 'rpc: policy helper (caller has an invited, active or paused coach link)';
revoke all on function app.i_am_linked() from public;
grant execute on function app.i_am_linked() to authenticated, service_role;

drop policy consents_insert_self on public.consents;
create policy consents_insert_self on public.consents for insert to authenticated
  with check (user_id = (select auth.uid())
              and (kind <> 'health_data' or not granted or (select app.i_am_linked())));

drop policy screenings_insert_self on public.screenings;
create policy screenings_insert_self on public.screenings for insert to authenticated
  with check (client_id = (select auth.uid()) and (select app.i_have_health_consent())
              and (select app.i_am_linked()));
