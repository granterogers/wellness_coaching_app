-- The roster's next session (brief §10) stays live: a change to a session sends the same empty
-- "roster" broadcast as the roster's other tables (20261225000000_roster_pulse.sql), on the topic of
-- the session's own coach, and only while that coach may read it (as sessions_select_coach): a link
-- invited, active, paused or ended, and not a deleted link's session (link_deleted_at set, out of
-- sight even after a new invite to the same person). A withdrawal or a link's deletion pulses on its
-- own (coach_clients). One pulse per coach per statement, none for an update that changed nothing
-- (updated_at aside), so a bulk change, or many links deleted in one statement, is one pulse.

create function app.sessions_pulse() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  changed jsonb[];
  coach uuid;
begin
  if tg_op = 'INSERT' then
    select coalesce(array_agg(to_jsonb(n)), '{}') into changed from new_rows n;
  elsif tg_op = 'DELETE' then
    select coalesce(array_agg(to_jsonb(o)), '{}') into changed from old_rows o;
  else
    select coalesce(array_agg(x), '{}') into changed from (
      (select to_jsonb(n) - 'updated_at' as x from new_rows n except select to_jsonb(o) - 'updated_at' from old_rows o)
      union
      (select to_jsonb(o) - 'updated_at' from old_rows o except select to_jsonb(n) - 'updated_at' from new_rows n)) d;
  end if;
  for coach in
    select distinct c.coach
      from (select distinct (r ->> 'coach_id')::uuid as coach, (r ->> 'client_id')::uuid as client
              from unnest(changed) r where r ->> 'link_deleted_at' is null) c
      join public.coach_clients cc
        on cc.coach_id = c.coach and cc.client_id = c.client
       and cc.status in ('invited', 'active', 'paused', 'ended')
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;
comment on function app.sessions_pulse() is
  'Trigger: one empty broadcast on roster:<coach> per statement that changes that coach''s sessions.';
revoke all on function app.sessions_pulse() from public, anon, authenticated;

create trigger sessions_roster_pulse_insert after insert on public.sessions
  referencing new table as new_rows for each statement execute function app.sessions_pulse();
create trigger sessions_roster_pulse_update after update on public.sessions
  referencing old table as old_rows new table as new_rows for each statement execute function app.sessions_pulse();
create trigger sessions_roster_pulse_delete after delete on public.sessions
  referencing old table as old_rows for each statement execute function app.sessions_pulse();
