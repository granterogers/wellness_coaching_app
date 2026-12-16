-- A coach whose link has ended reads what the client recorded while they were coaching, until
-- retention, and nothing recorded after: not after the link's last day (in the client's zone), and
-- not after another coach invited the client. Before this, an ended link read everything, so a
-- former coach saw a client's health data from their next coaching too (found by the RLS fuzz).
--
-- "Recorded" is when the row last changed: created_at, or updated_at for reflections (a client can
-- edit an old week's reflection while with their next coach). Feedback can only change while its
-- programme is live, and ticks belong to the coach's own programme, which ends with the link, so
-- neither needs a window. Only one link is open at a time, so any other coach's link invited after
-- this one was invited after it ended.
create function app.coach_reads_health(client uuid, recorded timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select app.is_coach() and app.has_health_consent(client) and exists (
    select 1 from public.coach_clients cc
     where cc.coach_id = (select auth.uid()) and cc.client_id = coach_reads_health.client
       and (cc.status in ('active', 'paused')
            or (cc.status = 'ended'
                and recorded < ((cc.ends_on + 1)::timestamp at time zone
                                coalesce((select pr.timezone from public.profiles pr
                                           where pr.id = coach_reads_health.client), 'Europe/London'))
                and not exists (select 1 from public.coach_clients o
                                 where o.client_id = coach_reads_health.client and o.coach_id <> cc.coach_id
                                   and o.invited_at > cc.invited_at and o.invited_at <= recorded))))
$$;
comment on function app.coach_reads_health(uuid, timestamptz) is
  'rpc: policy helper (calling coach may read a health row recorded then)';
revoke all on function app.coach_reads_health(uuid, timestamptz) from public, anon;
grant execute on function app.coach_reads_health(uuid, timestamptz) to authenticated, service_role;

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
