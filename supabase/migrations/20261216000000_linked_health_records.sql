-- A client grants health-data consent and records health screenings only while linked to a coach
-- (rls-auditor L2 on PR #14). An invite that was withdrawn leaves the account able to sign in;
-- without this, that person could record health information that no coach would ever see.
-- Invited, active, paused and ended links all count (onboarding runs before activation is
-- guaranteed to have landed, and an ended client's records stay readable to the coach until
-- retention). Withdrawing any consent is always allowed, linked or not; reminder and voice-note
-- consents hold no health information and stay as they were.

create function app.i_am_linked() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.coach_clients
     where client_id = (select auth.uid()) and status <> 'withdrawn')
$$;
comment on function app.i_am_linked() is 'rpc: policy helper (caller has a coach link that is not withdrawn)';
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
