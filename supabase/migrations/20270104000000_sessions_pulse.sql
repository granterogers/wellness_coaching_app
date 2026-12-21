-- The roster's next session (brief §10) stays live: a change to a session sends the same empty
-- "roster" broadcast as the roster's other tables (20261225000000_roster_pulse.sql), on the topic of
-- the session's own coach, who reads it while they have the person. A session of a deleted link
-- (link_deleted_at set) is out of its coach's sight, so changing it after that sends nothing; the
-- link's deletion pulses on its own. One pulse per coach per statement, none for an update that
-- changed nothing (updated_at aside).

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
  -- Both versions of a changed row are in `changed`: the one before a detachment still pulses.
  for coach in
    select distinct (r ->> 'coach_id')::uuid from unnest(changed) r where r ->> 'link_deleted_at' is null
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
