-- The roster live (brief §10: realtime on completions, feedback and voice notes, one channel).
--
-- Not Postgres Changes: those send row contents through the publication, and a delete there
-- reaches every subscriber whatever the policies say. Instead a trigger sends an empty "roster"
-- broadcast on the coach's own private topic, roster:<coach id>, and the roster refetches
-- coach_client_summary through the coach's RLS. The message carries nothing (not even which
-- client), and it only goes to coaches who could read the change anyway:
--   - health rows (ticks, feelings, rest days, reflections, screenings): coaches with an open link
--     (active or paused), while the client has health-data consent;
--   - voice notes: the same, and voice-note consent;
--   - consents and the link itself: the client's coaches with an open link or invite, which see
--     consent and status already.
-- Receiving needs a coach at AAL2 subscribed to their own topic (policy below); nobody may send
-- on it from the API (no insert policy).

create function app.roster_pulse() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  rec record;
  client uuid;
  coach uuid;
begin
  if tg_op = 'DELETE' then rec := old; else rec := new; end if;
  if tg_table_name = 'coach_clients' then
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || rec.coach_id::text, true);
    return null;
  end if;
  if tg_table_name = 'consents' then client := rec.user_id; else client := rec.client_id; end if;
  if tg_table_name <> 'consents' and not app.has_health_consent(client) then
    return null;
  end if;
  if tg_table_name = 'voice_notes' and not app.has_consent(client, 'voice_notes') then
    return null;
  end if;
  for coach in
    select cc.coach_id from public.coach_clients cc
     where cc.client_id = client
       and (cc.status in ('active', 'paused') or (tg_table_name = 'consents' and cc.status = 'invited'))
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;
comment on function app.roster_pulse() is
  'Trigger: an empty broadcast on roster:<coach> for each coach who may read the change.';
revoke all on function app.roster_pulse() from public, anon, authenticated;

create trigger completions_roster_pulse after insert or update or delete on public.completions
  for each row execute function app.roster_pulse();
create trigger feedback_roster_pulse after insert or update or delete on public.feedback
  for each row execute function app.roster_pulse();
create trigger voice_notes_roster_pulse after insert or update or delete on public.voice_notes
  for each row execute function app.roster_pulse();
create trigger rest_days_roster_pulse after insert or update or delete on public.rest_days
  for each row execute function app.roster_pulse();
create trigger reflections_roster_pulse after insert or update or delete on public.reflections
  for each row execute function app.roster_pulse();
create trigger screenings_roster_pulse after insert on public.screenings
  for each row execute function app.roster_pulse();
create trigger consents_roster_pulse after insert on public.consents
  for each row execute function app.roster_pulse();
create trigger coach_clients_roster_pulse after insert or update or delete on public.coach_clients
  for each row execute function app.roster_pulse();

-- A coach at AAL2 receives broadcasts on their own roster topic, and nothing else.
create policy roster_receive_coach on realtime.messages for select to authenticated
  using (extension = 'broadcast'
         and (select realtime.topic()) = 'roster:' || (select auth.uid())::text
         and (select app.is_coach()));
