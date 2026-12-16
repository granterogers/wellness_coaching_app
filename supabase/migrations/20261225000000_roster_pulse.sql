-- The roster live (brief §10: realtime on completions, feedback and voice notes, one channel).
--
-- Not Postgres Changes: those send row contents through the publication, and a delete there
-- reaches every subscriber whatever the policies say. Instead a trigger sends an empty "roster"
-- broadcast on the coach's own private topic, roster:<coach id>, and the roster refetches
-- coach_client_summary through the coach's RLS. The message carries nothing (not even which
-- client), and it only goes to coaches who could read the change anyway:
--   - health rows (ticks, feelings, rest days, reflections, screenings): coaches with an open link
--     (active or paused), while the client has health-data consent;
--   - voice notes: the same, with voice-note consent, and only notes recorded after the client's
--     latest voice-note withdrawal (as app.coach_hears_voice_note);
--   - consents: coaches with an open link (who read consents already);
--   - the link itself: its coach.
-- Receiving needs a coach at AAL2 subscribed to their own topic (policy below); nobody may send
-- on it from the API (no insert policy).
--
-- One pulse per coach per statement, whatever the number of rows (statement triggers over the
-- transition tables), and none for an update that changed nothing: a bulk write can't flood the
-- Realtime quota, and each send is one subtransaction.

create function app.roster_pulse() returns trigger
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
    -- Both versions of each row that really changed: an update to the same values is no change
    -- (updated_at aside, which a reflection's touch trigger moves on every update).
    select coalesce(array_agg(x), '{}') into changed from (
      (select to_jsonb(n) - 'updated_at' as x from new_rows n except select to_jsonb(o) - 'updated_at' from old_rows o)
      union
      (select to_jsonb(o) - 'updated_at' from old_rows o except select to_jsonb(n) - 'updated_at' from new_rows n)) d;
  end if;

  for coach in
    select distinct (r ->> 'coach_id')::uuid from unnest(changed) r where tg_table_name = 'coach_clients'
    union
    select distinct cc.coach_id
      from unnest(changed) r
     cross join lateral (
       select (r ->> case when tg_table_name = 'consents' then 'user_id' else 'client_id' end)::uuid as client) c
      join public.coach_clients cc on cc.client_id = c.client and cc.status in ('active', 'paused')
     where tg_table_name <> 'coach_clients'
       and (tg_table_name = 'consents'
            or (app.has_health_consent(c.client)
                and (tg_table_name <> 'voice_notes'
                     or (app.has_consent(c.client, 'voice_notes')
                         and not app.voice_note_withdrawn(c.client, (r ->> 'created_at')::timestamptz)))))
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;
comment on function app.roster_pulse() is
  'Trigger: one empty broadcast on roster:<coach> per statement, for each coach who may read the change.';
revoke all on function app.roster_pulse() from public, anon, authenticated;

do $$
declare
  t text;
  ev text;
begin
  foreach t in array array['completions', 'feedback', 'voice_notes', 'rest_days', 'reflections', 'screenings',
                           'consents', 'coach_clients'] loop
    foreach ev in array array['insert', 'update', 'delete'] loop
      execute format(
        'create trigger %I after %s on public.%I referencing %s for each statement execute function app.roster_pulse()',
        t || '_roster_pulse_' || ev, ev, t,
        case ev when 'insert' then 'new table as new_rows'
                when 'delete' then 'old table as old_rows'
                else 'old table as old_rows new table as new_rows' end);
    end loop;
  end loop;
end $$;

-- A coach at AAL2 receives broadcasts on their own roster topic, and nothing else.
create policy roster_receive_coach on realtime.messages for select to authenticated
  using (extension = 'broadcast'
         and topic = (select realtime.topic())
         and (select realtime.topic()) = 'roster:' || (select auth.uid())::text
         and (select app.is_coach()));
