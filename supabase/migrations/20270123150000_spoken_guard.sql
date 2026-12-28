-- A feeling says a recording went with it (feedback.spoken, 20270123140000_spoken_notes.sql) only
-- while its client may send one (rls-auditor on PR #170; DECISIONS 2026-12-28).
--
-- spoken earns a note's points, so it must mean what it says: a voice or video note the client could
-- send, with its consent, as they set it. The app sets it only once the server has taken the
-- recording. From a signed-in client who couldn't have sent one (no consent to voice or video notes,
-- or logging closed), the database doesn't keep it: an insert saves the feeling with spoken false,
-- an update leaves spoken as it was. It never refuses the feeling for it, so the mood and the written
-- note survive (a refusal would make the device drop the whole feeling), a replay of a stored feeling
-- still meets the unique index first (23505, and the device then updates), and a feeling written
-- with logging closed is still refused by the insert policy as logging closed (42501). The point
-- stays unearned. A feeling already spoken keeps it whatever else the app changes, as the points
-- it earned stay (DECISIONS 2026-12-17). The calling role decides, as for the tick: server code (service_role,
-- postgres) has no auth.uid() and is left alone. The rest of the guard is as in
-- 20261218000000_logging.sql, its message now naming spoken among what may change.
create or replace function app.feedback_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.completion_id, new.client_id, new.client_generated_id)
       is distinct from (old.completion_id, old.client_id, old.client_generated_id) then
      raise exception 'only a feedback''s mood, note and spoken change' using errcode = '23514';
    end if;
    if current_user = 'authenticated' and new.spoken and not old.spoken
       and not (app.i_can_send_note('audio/mp4') or app.i_can_send_note('video/mp4')) then
      new.spoken := old.spoken;
    end if;
    return new;
  end if;
  if current_user in ('authenticated', 'service_role') and not exists (
    select 1 from public.completions c
      join public.programme_items i on i.id = c.programme_item_id
      join public.programmes p on p.id = i.programme_id
     where c.id = new.completion_id and c.client_id = new.client_id and p.status = 'active') then
    raise exception 'that tick isn''t yours to describe' using errcode = '23514';
  end if;
  if current_user = 'authenticated' and new.spoken
     and not (app.i_can_send_note('audio/mp4') or app.i_can_send_note('video/mp4')) then
    new.spoken := false;
  end if;
  return new;
end
$$;
