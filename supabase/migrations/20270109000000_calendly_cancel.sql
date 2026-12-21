-- Phase 6.5c: a session the app cancels (coaching ended, an invite withdrawn or deleted) is
-- cancelled in Calendly too, by the next sync.
--
-- calendly_sync_start also names the Calendly events of the coach's sessions still to come that the
-- app has cancelled, whichever link they belong to (a deleted link's included: its bookings should
-- go too), and only events whose every session is cancelled (never one with a booking still on).
-- The sync cancels each in Calendly only while Calendly still has it active, as a one-person event
-- with its one invitee; one Calendly cancelled itself (the client cancelled) is already gone there.

drop function public.calendly_sync_start(uuid);
create function public.calendly_sync_start(coach uuid)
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
                  having bool_and(x.status = 'cancelled')) e)
    from public.booking_links b
   where b.coach_id = calendly_sync_start.coach
$$;
comment on function public.calendly_sync_start(uuid) is
  'Server code: the coach''s link, their Calendly sessions to come by event, and the events the app cancelled';
revoke all on function public.calendly_sync_start(uuid) from public, anon, authenticated;
grant execute on function public.calendly_sync_start(uuid) to service_role;
