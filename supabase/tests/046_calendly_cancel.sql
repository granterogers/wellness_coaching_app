-- The Calendly events the app cancelled (calendly_sync_start's cancel), for the sync to cancel in
-- Calendly: the coach's own sessions still to come, from Calendly, that the app cancelled, whichever
-- link (a deleted one's too). Server code only. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

-- Coach C with A (active), E (whose coaching ends below) and W (an invite to be deleted); coach D.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000046c0', 'c@cancel.example.test'), ('00000000-0000-4000-8000-0000000046d0', 'd@cancel.example.test'),
  ('00000000-0000-4000-8000-0000000046a1', 'a@cancel.example.test'), ('00000000-0000-4000-8000-0000000046a4', 'e@cancel.example.test'),
  ('00000000-0000-4000-8000-0000000046a5', 'w@cancel.example.test'), ('00000000-0000-4000-8000-0000000046a6', 'x@cancel.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000046c0', 'coach', 'C'), ('00000000-0000-4000-8000-0000000046d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000046a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000046a4', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000046a5', 'client', 'W'), ('00000000-0000-4000-8000-0000000046a6', 'client', 'X');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a1', 'active', now() - interval '40 days', current_date - 30),
  ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a4', 'active', now() - interval '40 days', current_date - 30),
  ('00000000-0000-4000-8000-0000000046d0', '00000000-0000-4000-8000-0000000046a6', 'active', now() - interval '40 days', current_date - 30);
insert into public.coach_clients (coach_id, client_id, status, invited_at) values
  ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a5', 'invited', now() - interval '1 day');
insert into public.booking_links (coach_id, booking_url, event_type_uri) values
  ('00000000-0000-4000-8000-0000000046c0', 'https://calendly.com/c46/coaching', 'https://api.calendly.com/event_types/ET46'),
  ('00000000-0000-4000-8000-0000000046d0', 'https://calendly.com/d46/coaching', 'https://api.calendly.com/event_types/ED46');

create function pg_temp.ev(n text) returns text language sql as $$ select 'https://api.calendly.com/scheduled_events/EV46' || n $$;
grant execute on function pg_temp.ev(text) to public;
-- A Calendly session for (coach, client) starting at `at`, with status `st`.
create function pg_temp.sess(n text, coach text, client text, at interval, st text default 'scheduled') returns void language sql as $$
  insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source, calendly_event_uri, calendly_invitee_uri)
  values (('00000000-0000-4000-8000-0000000046' || coach)::uuid, ('00000000-0000-4000-8000-0000000046' || client)::uuid,
          now() + at, now() + at + interval '50 minutes', st, 'calendly', pg_temp.ev(n), pg_temp.ev(n) || '/invitees/I' || n)
$$;
select pg_temp.sess('01', 'c0', 'a1', interval '2 days');                      -- A's, scheduled: stays
select pg_temp.sess('02', 'c0', 'a1', interval '3 days', 'cancelled');         -- A's, cancelled (by Calendly or the app)
select pg_temp.sess('03', 'c0', 'a1', interval '4 days', 'superseded');        -- A's, moved: never cancelled
select pg_temp.sess('04', 'c0', 'a1', interval '-2 days', 'cancelled');        -- A's, cancelled, in the past
select pg_temp.sess('05', 'c0', 'a4', interval '5 days');                      -- E's: cancelled when coaching ends
select pg_temp.sess('06', 'c0', 'a5', interval '6 days');                      -- W's: cancelled when the invite goes
select pg_temp.sess('07', 'd0', 'a6', interval '2 days', 'cancelled');         -- D's own
-- A group event: A's booking on event 08 cancelled, E still booked on it until E's coaching ends below.
select pg_temp.sess('08', 'c0', 'a1', interval '8 days', 'cancelled');
insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source, calendly_event_uri, calendly_invitee_uri)
values ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a4', now() + interval '8 days',
        now() + interval '8 days 50 minutes', 'scheduled', 'calendly', pg_temp.ev('08'), pg_temp.ev('08') || '/invitees/I08b');
insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source)
values ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a1', now() + interval '7 days',
        now() + interval '7 days 50 minutes', 'cancelled', 'manual');          -- a manual one: not Calendly's

select ok(not has_function_privilege('authenticated', 'public.calendly_sync_start(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.calendly_sync_start(uuid)', 'execute')
          and has_function_privilege('service_role', 'public.calendly_sync_start(uuid)', 'execute'),
  'calendly_sync_start: server code only, as before');

set local role service_role;
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000046c0')),
  array[pg_temp.ev('02')], 'C''s cancelled Calendly session still to come, nothing else (not event 08, with E still on it)');
reset role;

update public.coach_clients set status = 'ended', ends_on = current_date, ended_at = now()
 where coach_id = '00000000-0000-4000-8000-0000000046c0' and client_id = '00000000-0000-4000-8000-0000000046a4';
delete from public.coach_clients
 where coach_id = '00000000-0000-4000-8000-0000000046c0' and client_id = '00000000-0000-4000-8000-0000000046a5';
select is((select string_agg(right(calendly_event_uri, 2) || ' ' || status || ' ' || (link_deleted_at is not null), ', '
                             order by calendly_event_uri)
             from public.sessions where calendly_event_uri in (pg_temp.ev('05'), pg_temp.ev('06'))),
  '05 cancelled false, 06 cancelled true', 'ending coaching and deleting an invite cancel what was to come');

set local role service_role;
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000046c0')),
  array[pg_temp.ev('02'), pg_temp.ev('05'), pg_temp.ev('06'), pg_temp.ev('08')],
  'so the sync cancels them in Calendly too: a deleted invite''s, and event 08 now nobody is left on it');
select is((select known ? pg_temp.ev('06') from public.calendly_sync_start('00000000-0000-4000-8000-0000000046c0')), false,
  'while the deleted invite''s session stays out of what the sync compares');
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000046d0')),
  array[pg_temp.ev('07')], 'each coach''s own');
reset role;

-- A withdrawn invite cancels what was to come too.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000046a7', 'v@cancel.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000046a7', 'client', 'V');
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('00000000-0000-4000-8000-0000000046c0', '00000000-0000-4000-8000-0000000046a7', 'invited', now() - interval '1 day');
select pg_temp.sess('09', 'c0', 'a7', interval '9 days');
update public.coach_clients set status = 'withdrawn'
 where coach_id = '00000000-0000-4000-8000-0000000046c0' and client_id = '00000000-0000-4000-8000-0000000046a7';
select is((select status from public.sessions where calendly_event_uri = pg_temp.ev('09')), 'cancelled',
  'withdrawing an invite cancels its sessions to come');
set local role service_role;
select ok((select pg_temp.ev('09') = any (cancel) from public.calendly_sync_start('00000000-0000-4000-8000-0000000046c0')),
  'and the sync cancels them in Calendly');
select ok((select not (pg_temp.ev('01') = any (cancel) or pg_temp.ev('03') = any (cancel) or pg_temp.ev('04') = any (cancel))
             from public.calendly_sync_start('00000000-0000-4000-8000-0000000046c0')),
  'never a scheduled, superseded or past one');
reset role;

select * from finish();
rollback;
