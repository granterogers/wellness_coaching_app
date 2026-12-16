-- A coach whose link has ended reads what the client recorded while they were coaching, until
-- retention, and nothing recorded after. Before this, an ended link read everything, so a former
-- coach saw a client's health data from their next coaching too (found by the RLS fuzz).
--
-- The end is a fixed moment, coach_clients.ended_at, stamped when the link ends and never changed
-- (an ended link doesn't change). An ended client is read-only until another coach invites them, so
-- anything they record later is after ended_at, whatever happens to the next invite or to their time
-- zone. "Recorded" is when a row last changed: created_at, or updated_at for reflections (an old
-- week's reflection can be edited later). Ticks and feedback are on the coach's own programmes,
-- which end with the link (now whoever ends it), so they can't change after it either.
alter table public.coach_clients add column ended_at timestamptz;

-- Links that ended before this: the end of their last day in the client's zone (none in
-- production yet; an approximation that could reach a few hours past the real end).
alter table public.coach_clients disable trigger coach_clients_guard;
update public.coach_clients cc
   set ended_at = (cc.ends_on + 1)::timestamp at time zone coalesce(
         (select pr.timezone from public.profiles pr where pr.id = cc.client_id), 'Europe/London')
 where cc.status = 'ended';
alter table public.coach_clients enable trigger coach_clients_guard;
alter table public.coach_clients add constraint coach_clients_ended_at check ((status = 'ended') = (ended_at is not null));

-- Stamped when the link ends; kept as it is otherwise. Only the database writes it: a link written
-- as ended from the start (seed and tests, as postgres) without one ends at its last day's end.
create function app.coach_clients_ended_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'ended' and (new.ended_at is null or current_user in ('authenticated', 'service_role')) then
      new.ended_at := (new.ends_on + 1)::timestamp at time zone coalesce(
        (select pr.timezone from public.profiles pr where pr.id = new.client_id), 'Europe/London');
    end if;
    return new;
  end if;
  if new.status = 'ended' and old.status <> 'ended' then
    new.ended_at := now();
  else
    new.ended_at := old.ended_at;
  end if;
  return new;
end
$$;
create trigger coach_clients_ended_at before insert or update on public.coach_clients
  for each row execute function app.coach_clients_ended_at();

-- Ending or withdrawing a link ends the coach's live programmes for that client, however it ends
-- (set_client_status did; a direct write by server code now does too).
create function app.coach_clients_end_programmes() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.programmes set status = 'ended'
   where coach_id = new.coach_id and client_id = new.client_id and status = 'active';
  return null;
end
$$;
revoke all on function app.coach_clients_end_programmes() from public, anon, authenticated;
create trigger coach_clients_end_programmes after update of status on public.coach_clients
  for each row when (new.status in ('ended', 'withdrawn') and old.status is distinct from new.status)
  execute function app.coach_clients_end_programmes();
-- And for links that ended or were withdrawn before this.
update public.programmes p set status = 'ended'
  from public.coach_clients cc
 where cc.coach_id = p.coach_id and cc.client_id = p.client_id and cc.status in ('ended', 'withdrawn')
   and p.status = 'active';

create function app.coach_reads_health(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and app.has_health_consent(client) and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_health.client
       and (cc.status in ('active', 'paused') or (cc.status = 'ended' and recorded < cc.ended_at)))
$$;
comment on function app.coach_reads_health(uuid, timestamptz) is
  'rpc: policy helper (calling coach may read a health row recorded then)';
revoke all on function app.coach_reads_health(uuid, timestamptz) from public, anon;
grant execute on function app.coach_reads_health(uuid, timestamptz) to authenticated;

alter policy screenings_select_coach on public.screenings
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
alter policy rest_days_select_coach on public.rest_days
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
alter policy feedback_select_coach on public.feedback
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
alter policy reflections_select_coach on public.reflections
  using ((select app.is_coach()) and app.coach_reads_health(client_id, updated_at));

-- Voice notes: the same window, as well as voice-note consent and the latest withdrawal.
create or replace function app.coach_hears_voice_note(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.coach_reads_health(client, recorded) and app.has_consent(client, 'voice_notes')
     and not app.voice_note_withdrawn(client, recorded)
$$;

create or replace function public.mark_voice_note_heard(note_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  owner uuid;
  recorded timestamptz;
begin
  select v.client_id, v.created_at into owner, recorded from public.voice_notes v where v.id = note_id;
  if owner is null or not app.coach_hears_voice_note(owner, recorded) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.voice_notes set heard_by_coach_at = now() where id = note_id and heard_by_coach_at is null;
end
$$;

-- Marking a screening seen: only one the coach may read.
create or replace function public.mark_health_seen(client uuid, seen_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.screenings s
                  where s.id = seen_id and s.client_id = mark_health_seen.client
                    and app.coach_reads_health(mark_health_seen.client, s.created_at)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.coach_health_reviews (coach_id, client_id, seen_screening_id)
  values ((select auth.uid()), client, seen_id)
  on conflict (coach_id, client_id) do update
    set seen_screening_id = greatest(coalesce(public.coach_health_reviews.seen_screening_id, 0), excluded.seen_screening_id),
        seen_at = now();
end
$$;

-- The unwindowed voice-note helper has no callers left: gone, so nothing new picks it up.
drop function app.coach_reads_voice_notes(uuid);
