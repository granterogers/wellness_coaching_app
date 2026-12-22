-- Programme item and practice reads start from the caller's own programmes (load test, Phase 7).
--
-- The select policies on programme_items, and the client's on practices, called a helper for every
-- programme item in the database (app.client_sees_programme / app.coach_owns_programme, one
-- programme lookup each), so a client opening Today read every item of every client: ~125 ms with
-- 1,500 items, and growing with the whole practice. They now test membership of the caller's set of
-- programmes (or practices), worked out once per statement from the caller's own rows: ~7 ms. Who
-- sees what doesn't change. app.client_sees_programme (the programmes policy, row by row and bounded
-- by client_id there) now asks the same set, so the client's rule lives in one place;
-- app.coach_owns_programme is no longer used by a policy.

create index programmes_client_id_idx on public.programmes (client_id);

-- The programmes the calling coach owns (app.coach_owns_programme, as a set).
create function app.coach_programmes() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select p.id from public.programmes p
   where p.coach_id = (select auth.uid()) and (select app.is_coach())
$$;
comment on function app.coach_programmes() is 'rpc: policy helper (the coach''s own programmes)';

-- The programmes the calling client can see (app.client_sees_programme, as a set): theirs, not a
-- draft, and from a coach they are or were linked to.
create function app.client_programmes() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select p.id from public.programmes p
   where p.client_id = (select auth.uid()) and p.status <> 'draft'
     and app.my_link_status(p.coach_id) in ('invited', 'active', 'paused', 'ended')
$$;
comment on function app.client_programmes() is 'rpc: policy helper (programmes the client may read)';

-- The practices in those programmes.
create function app.client_practices() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select distinct i.practice_id from public.programme_items i
   where i.programme_id in (select app.client_programmes())
$$;
comment on function app.client_practices() is 'rpc: policy helper (practices the client may read)';

-- The programmes policy's row test, from the same set.
create or replace function app.client_sees_programme(programme uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select client_sees_programme.programme in (select app.client_programmes())
$$;

revoke all on function app.coach_programmes(), app.client_programmes(), app.client_practices() from public;
grant execute on function app.coach_programmes(), app.client_programmes(), app.client_practices()
  to authenticated, service_role;

drop policy programme_items_select_coach on public.programme_items;
create policy programme_items_select_coach on public.programme_items for select to authenticated
  using (programme_id in (select app.coach_programmes()));
drop policy programme_items_select_client on public.programme_items;
create policy programme_items_select_client on public.programme_items for select to authenticated
  using (programme_id in (select app.client_programmes()));
drop policy practices_select_client on public.practices;
create policy practices_select_client on public.practices for select to authenticated
  using (id in (select app.client_practices()));
