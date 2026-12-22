-- A deleted account's Calendly bookings still to come are cancelled in Calendly too, by the next
-- sync, as when coaching ends (20270109000000_calendly_cancel.sql). Before, they were forgotten and
-- the coach cancelled them in Calendly by hand.
--
-- A Calendly session deleted (only ever with its account) already leaves its invitee URI in
-- calendly_forgotten. When the session was still to come, and neither moved (superseded) nor
-- completed, it now also leaves its coach and its event URI, and calendly_sync_start names that event
-- among the ones to cancel while it is still to come and no other session on it is still on. The sync
-- cancels it in Calendly only while Calendly still has it active as a one-person event with its one
-- invitee, as before, and only an event that is the invitee's own. Both are Calendly ids
-- (pseudonymous), kept until a week after the booking ends (calendly_prune), as the invitee URI was.
--
-- Bookings never matched to an account (calendly_unmatched) are forgotten as before, not cancelled:
-- a former client booking again under the same email must not lose that booking when their old
-- account is deleted at the end of retention.

alter table public.calendly_forgotten
  -- Gone with the coach. The trigger records a coach only while their profile is still there, so a
  -- coach's own deletion (which deletes their sessions through it) records none.
  add column coach_id uuid references public.profiles (id) on delete cascade,
  add column cancel_event_uri text
    check (cancel_event_uri ~ '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}$'),
  add constraint calendly_forgotten_cancel_has_coach check ((cancel_event_uri is null) = (coach_id is null));
comment on column public.calendly_forgotten.cancel_event_uri is
  'The Calendly event of a deleted account''s session still to come, for the sync to cancel there.';
create index calendly_forgotten_cancel_idx on public.calendly_forgotten (coach_id, ends_at)
  where cancel_event_uri is not null;

create or replace function app.forget_calendly_session() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  to_cancel boolean := old.starts_at > now() and old.status in ('scheduled', 'cancelled')
                       and old.calendly_event_uri ~ '^https://api\.calendly\.com/scheduled_events/[A-Za-z0-9_-]{1,100}$'
                       -- the invitee's own event: never another booking's, whatever the row says
                       and old.calendly_event_uri = regexp_replace(old.calendly_invitee_uri, '/invitees/[^/]+$', '')
                       -- not the coach's own deletion (their profile already gone in this statement)
                       and exists (select 1 from public.profiles p where p.id = old.coach_id);
begin
  insert into public.calendly_forgotten (invitee_uri, ends_at, coach_id, cancel_event_uri)
  values (old.calendly_invitee_uri, old.ends_at,
          case when to_cancel then old.coach_id end, case when to_cancel then old.calendly_event_uri end)
  on conflict (invitee_uri) do update
    set ends_at = greatest(public.calendly_forgotten.ends_at, excluded.ends_at),
        coach_id = coalesce(public.calendly_forgotten.coach_id, excluded.coach_id),
        cancel_event_uri = coalesce(public.calendly_forgotten.cancel_event_uri, excluded.cancel_event_uri)
    where public.calendly_forgotten.cancel_event_uri is null and excluded.cancel_event_uri is not null;
  return old;
end
$$;
comment on function app.forget_calendly_session() is
  'Trigger: a deleted Calendly session leaves its invitee URI, so the sync never stores it again, and its event while still to come, so the sync cancels it.';
revoke all on function app.forget_calendly_session() from public, anon, authenticated, service_role;

create or replace function public.calendly_sync_start(coach uuid)
returns table (booking_url text, event_type_uri text, known jsonb, cancel text[])
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url, b.event_type_uri,
         (select coalesce(jsonb_object_agg(x.calendly_event_uri, jsonb_build_object(
                   'status', x.status, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'meeting_url', x.meeting_url)), '{}')
            from public.sessions x
           where x.coach_id = b.coach_id and x.source = 'calendly' and x.calendly_event_uri is not null
             and x.starts_at >= now() and x.link_deleted_at is null),
         (select coalesce(array_agg(e.uri order by e.uri), '{}')
            from (select x.calendly_event_uri as uri
                    from public.sessions x
                   where x.coach_id = b.coach_id and x.source = 'calendly' and x.calendly_event_uri is not null
                     and x.starts_at > now()
                   group by x.calendly_event_uri
                  having bool_and(x.status = 'cancelled')
                  union
                  -- A deleted account's sessions still to come (ends_at > now(): it may have started;
                  -- the sync only lists events from now on), unless someone is still booked on it.
                  select f.cancel_event_uri
                    from public.calendly_forgotten f
                   where f.coach_id = b.coach_id and f.cancel_event_uri is not null and f.ends_at > now()
                     and not exists (select 1 from public.sessions x
                                      where x.calendly_event_uri = f.cancel_event_uri and x.status <> 'cancelled')) e)
    from public.booking_links b
   where b.coach_id = calendly_sync_start.coach
$$;
comment on function public.calendly_sync_start(uuid) is
  'Server code: the coach''s link, their Calendly sessions to come by event, and the events the app cancelled (a deleted account''s included)';
revoke all on function public.calendly_sync_start(uuid) from public, anon, authenticated;
grant execute on function public.calendly_sync_start(uuid) to service_role;
