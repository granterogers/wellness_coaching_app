-- Phase 6.5b: a booking link clients can use only once the sync has found it.
--
-- The sync resolves the coach's link to one of their secret event types (calendly_set_event_type).
-- Until it has, bookings made through it are ignored (another event type), so clients aren't
-- offered it: my_booking_link returns it only once found. The coach's own view says when it was
-- saved, so the page can say the sync hasn't found it after a while (a public event type, a typo).

create or replace function public.my_booking_link() returns text
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url
    from public.coach_clients cc
    join public.booking_links b on b.coach_id = cc.coach_id
   where cc.client_id = (select auth.uid()) and cc.status in ('invited', 'active', 'paused')
     and b.event_type_uri is not null
   limit 1
$$;
comment on function public.my_booking_link() is
  'rpc: the caller''s own coach''s booking link, while coaching is open and once the sync has found it';

drop function public.coach_booking_link();
create function public.coach_booking_link() returns table (booking_url text, connected boolean, saved_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select b.booking_url, b.event_type_uri is not null, b.updated_at
    from public.booking_links b
   where b.coach_id = (select auth.uid()) and app.is_coach()
$$;
comment on function public.coach_booking_link() is 'rpc: the calling coach''s (AAL2) own booking link';
revoke all on function public.coach_booking_link() from public, anon, service_role;
grant execute on function public.coach_booking_link() to authenticated;
