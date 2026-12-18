-- A coach whose link has ended reads the client's consents and settings as far as they decide what
-- that coach sees, and nothing the client or a later coach changes afterwards (rls-auditor
-- follow-up, pre-existing). Before this, a former coach read every consent event and the current
-- settings row, including game settings a later coach chose.
--
-- Consents: an ended link's coach reads the health-data and voice-note events, whenever made. Those
-- decide what the coach may still read of their own time (app.coach_reads_health,
-- app.coach_hears_voice_note), so a withdrawal shows the same on the roster as in the data it
-- hides. Reminders say nothing about that, so only an open link's coach reads them.
--
-- Settings: the game settings in force when the link ends are kept on the link (ended_*), and an
-- ended link's coach reads those, not client_settings, which only an open link's coach reads. The
-- points the former coach sees for their time are scored as the client saw them then.

create function app.coach_reads_consent(client uuid, kind text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_consent.client
       and (cc.status in ('active', 'paused')
            or (cc.status = 'ended' and coach_reads_consent.kind in ('health_data', 'voice_notes'))))
$$;
comment on function app.coach_reads_consent(uuid, text) is
  'rpc: policy helper (calling coach may read this kind of consent event)';
revoke all on function app.coach_reads_consent(uuid, text) from public, anon;
grant execute on function app.coach_reads_consent(uuid, text) to authenticated;

alter policy consents_select_coach on public.consents
  using ((select app.is_coach()) and app.coach_reads_consent(user_id, kind));
alter policy client_settings_select_coach on public.client_settings
  using ((select app.is_coach()) and app.coach_link_status(client_id) in ('active', 'paused'));

-- The game settings when the link ended: set by the database as it ends, never otherwise.
alter table public.coach_clients
  add column ended_streak_mode text check (ended_streak_mode in ('weekly', 'protected', 'daily', 'none')),
  add column ended_weekly_target smallint check (ended_weekly_target between 1 and 7),
  add column ended_pause_days smallint check (ended_pause_days between 0 and 4);

-- Links that ended before this: the client's current settings (none in production yet; an
-- approximation where a later coach changed them).
alter table public.coach_clients disable trigger coach_clients_guard;
update public.coach_clients cc
   set ended_streak_mode = coalesce(s.streak_mode, 'weekly'),
       ended_weekly_target = coalesce(s.weekly_target, 5),
       ended_pause_days = coalesce(s.pause_days, 2)
  from public.coach_clients c left join public.client_settings s on s.client_id = c.client_id
 where c.coach_id = cc.coach_id and c.client_id = cc.client_id and cc.status = 'ended';
alter table public.coach_clients enable trigger coach_clients_guard;
alter table public.coach_clients add constraint coach_clients_ended_settings check (
  (status = 'ended') = (ended_streak_mode is not null)
  and (ended_streak_mode is null) = (ended_weekly_target is null)
  and (ended_streak_mode is null) = (ended_pause_days is null));

-- Stamps the end (as before) and keeps the settings in force with it, read as the database sees
-- them (the client's row, or the defaults when there is none).
create or replace function app.coach_clients_ended_at() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  s record;
begin
  if tg_op = 'INSERT' then
    if new.status = 'ended' and (new.ended_at is null or current_user in ('authenticated', 'service_role')) then
      new.ended_at := (new.ends_on + 1)::timestamp at time zone coalesce(
        (select pr.timezone from public.profiles pr where pr.id = new.client_id), 'Europe/London');
    end if;
  elsif new.status = 'ended' and old.status <> 'ended' then
    new.ended_at := now();
  else
    new.ended_at := old.ended_at;
    new.ended_streak_mode := old.ended_streak_mode;
    new.ended_weekly_target := old.ended_weekly_target;
    new.ended_pause_days := old.ended_pause_days;
    return new;
  end if;
  if new.status = 'ended' then
    select cs.streak_mode, cs.weekly_target, cs.pause_days into s
      from public.client_settings cs where cs.client_id = new.client_id;
    new.ended_streak_mode := coalesce(s.streak_mode, 'weekly');
    new.ended_weekly_target := coalesce(s.weekly_target, 5);
    new.ended_pause_days := coalesce(s.pause_days, 2);
  else
    new.ended_streak_mode := null;
    new.ended_weekly_target := null;
    new.ended_pause_days := null;
  end if;
  return new;
end
$$;

-- Realtime: an ended link's coach hears consent changes only of the kinds they read.
create or replace function app.roster_pulse() returns trigger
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

  -- Distinct clients first (and, for voice notes, when each note was recorded), so the consent
  -- checks run once per client rather than once per row of a bulk write.
  for coach in
    select distinct (r ->> 'coach_id')::uuid from unnest(changed) r where tg_table_name = 'coach_clients'
    union
    select distinct cc.coach_id
      from (select distinct
                   (r ->> case tg_table_name when 'consents' then 'user_id' when 'profiles' then 'id'
                                             else 'client_id' end)::uuid as client,
                   case when tg_table_name = 'voice_notes' then (r ->> 'created_at')::timestamptz end as recorded,
                   case when tg_table_name = 'consents' then r ->> 'kind' end as kind
              from unnest(changed) r
             where tg_table_name <> 'coach_clients') c
      join public.coach_clients cc
        on cc.client_id = c.client
       and (cc.status in ('active', 'paused')
            -- An ended link's coach reads the profile and the health-data and voice-note consents
            -- (a withdrawal hides the client's data from that roster), and an invite's coach the
            -- profile.
            or (tg_table_name = 'profiles' and cc.status = 'ended')
            or (tg_table_name = 'consents' and cc.status = 'ended' and c.kind in ('health_data', 'voice_notes'))
            or (tg_table_name = 'profiles' and cc.status = 'invited'))
     where tg_table_name in ('consents', 'profiles')
        or (app.has_health_consent(c.client)
            and (tg_table_name <> 'voice_notes'
                 or (app.has_consent(c.client, 'voice_notes')
                     and not app.voice_note_withdrawn(c.client, c.recorded))))
  loop
    perform realtime.send('{}'::jsonb, 'roster', 'roster:' || coach::text, true);
  end loop;
  return null;
end
$$;
