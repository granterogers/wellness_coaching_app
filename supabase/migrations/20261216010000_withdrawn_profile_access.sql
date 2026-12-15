-- A withdrawn invite no longer reads a profile once the person works with another coach
-- (rls-auditor, invite form PR). `profiles_select_coach` allowed any link status, so a coach could
-- invite an address, withdraw at once, and keep reading that person's live profile for good, even
-- after they became another coach's client.
--
-- Now: invited, active, paused and ended links read the profile as before (ended stays read-only
-- until retention). A withdrawn link reads it only while the person has no link to any other coach
-- except withdrawn ones. This holds while those rows exist; with more than one coach, re-inviting
-- and retention can reopen it (see DECISIONS, "Before a second coach account").

create function app.coach_can_see_profile(client uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case app.coach_link_status(coach_can_see_profile.client)
    when 'invited' then true
    when 'active' then true
    when 'paused' then true
    when 'ended' then true
    when 'withdrawn' then not exists (
      select 1 from public.coach_clients other
       where other.client_id = coach_can_see_profile.client
         and other.coach_id <> (select auth.uid())
         and other.status <> 'withdrawn')
    else false
  end
$$;
comment on function app.coach_can_see_profile(uuid) is
  'rpc: policy helper (calling coach may read this profile; withdrawn only while no other coach has the person)';
revoke all on function app.coach_can_see_profile(uuid) from public;
grant execute on function app.coach_can_see_profile(uuid) to authenticated, service_role;

drop policy profiles_select_coach on public.profiles;
create policy profiles_select_coach on public.profiles for select to authenticated
  using ((select app.is_coach()) and app.coach_can_see_profile(id));
