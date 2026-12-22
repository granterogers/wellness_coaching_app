-- Lock order: the client's profile (key share), then the coach's open link (share).
--
-- Deleting an account deletes the profile first and the link with it (a cascade), so it holds the
-- profile, then the link. A programme going live took the link first, and its foreign key took the
-- profile's key share at the end of the statement: the reverse order, so a programme saved while the
-- client deleted their account could deadlock (40P01; Postgres breaks it by failing one). Sessions
-- already took the profile first (lock_link_for_session); now every insert and start_programme do.
-- An UPDATE can't: Postgres locks the row being updated before its trigger runs, so a coach's direct
-- update of a live programme, a session or a note still takes the row before the profile. Account
-- deletion today removes the auth user in one statement, so the window is tiny; a deletion that held
-- the profile first and then raced such an update could still fail with 40P01 (docs/TESTING.md).
--
-- The profile is locked only for a coach with an open link to the client (read unlocked first), so
-- nobody can hold a lock on a stranger's profile.
create or replace function app.lock_open_link(coach uuid, client uuid) returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles p
   where p.id = lock_open_link.client
     and exists (select 1 from public.coach_clients cc
                  where cc.coach_id = lock_open_link.coach and cc.client_id = lock_open_link.client
                    and cc.status in ('invited', 'active', 'paused'))
     and lock_open_link.coach = (select auth.uid()) and app.is_coach()
     for key share of p;
  if not found then
    return false; -- no open link (or not the coach): nothing locked
  end if;
  perform 1 from public.coach_clients cc
   where cc.coach_id = lock_open_link.coach and cc.client_id = lock_open_link.client
     and cc.status in ('invited', 'active', 'paused')
     and cc.coach_id = (select auth.uid()) and app.is_coach()
     for share;
  return found;
end
$$;
comment on function app.lock_open_link(uuid, uuid) is
  'rpc: trigger helper (locks the client''s profile, then the caller''s own open link, while a programme goes live or a session is written)';

-- Now the same as lock_open_link; kept so the session triggers need no change.
create or replace function app.lock_link_for_session(coach uuid, client uuid) returns boolean
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  return app.lock_open_link(coach, client);
end
$$;
