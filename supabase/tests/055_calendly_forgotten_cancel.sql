-- A deleted account's Calendly sessions still to come are named among the events to cancel
-- (calendly_sync_start's cancel), as when coaching ends: only those still to come, neither moved nor
-- completed, with nobody else still booked on the event, for their own coach. Bookings never matched
-- to an account are forgotten, not cancelled. Server code only. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Coach C with A (deleted below) and B; coach D with Y.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000055c0', 'c@forget.example.test'), ('00000000-0000-4000-8000-0000000055d0', 'd@forget.example.test'),
  ('00000000-0000-4000-8000-0000000055a1', 'a@forget.example.test'), ('00000000-0000-4000-8000-0000000055b1', 'b@forget.example.test'),
  ('00000000-0000-4000-8000-0000000055e1', 'y@forget.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000055c0', 'coach', 'C'), ('00000000-0000-4000-8000-0000000055d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000055a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000055b1', 'client', 'B'),
  ('00000000-0000-4000-8000-0000000055e1', 'client', 'Y');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000055c0', '00000000-0000-4000-8000-0000000055a1', 'active', now() - interval '40 days', current_date - 30),
  ('00000000-0000-4000-8000-0000000055c0', '00000000-0000-4000-8000-0000000055b1', 'active', now() - interval '40 days', current_date - 30),
  ('00000000-0000-4000-8000-0000000055d0', '00000000-0000-4000-8000-0000000055e1', 'active', now() - interval '40 days', current_date - 30);
insert into public.booking_links (coach_id, booking_url, event_type_uri) values
  ('00000000-0000-4000-8000-0000000055c0', 'https://calendly.com/c55/coaching', 'https://api.calendly.com/event_types/ET55'),
  ('00000000-0000-4000-8000-0000000055d0', 'https://calendly.com/d55/coaching', 'https://api.calendly.com/event_types/ED55');

create function pg_temp.ev(n text) returns text language sql as $$ select 'https://api.calendly.com/scheduled_events/EV55' || n $$;
grant execute on function pg_temp.ev(text) to public;
-- A Calendly session for (coach, client) starting at `at`, with status `st`, invitee `inv` on event `n`.
create function pg_temp.sess(n text, coach text, client text, at interval, st text default 'scheduled', inv text default '')
returns void language sql as $$
  insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source, calendly_event_uri, calendly_invitee_uri)
  values (('00000000-0000-4000-8000-0000000055' || coach)::uuid, ('00000000-0000-4000-8000-0000000055' || client)::uuid,
          now() + at, now() + at + interval '50 minutes', st, 'calendly', pg_temp.ev(n), pg_temp.ev(n) || '/invitees/I' || n || inv)
$$;
select pg_temp.sess('01', 'c0', 'a1', interval '2 days');                  -- A's, to come: cancelled in Calendly
select pg_temp.sess('02', 'c0', 'a1', interval '3 days', 'cancelled');     -- A's, already cancelled by the app
select pg_temp.sess('03', 'c0', 'a1', interval '4 days', 'superseded');    -- A's, moved: never
select pg_temp.sess('04', 'c0', 'a1', interval '-2 days');                 -- A's, past: never
select pg_temp.sess('05', 'c0', 'a1', interval '5 days');                  -- A's on a group event, B still on it
select pg_temp.sess('05', 'c0', 'b1', interval '5 days', 'scheduled', 'b');
select pg_temp.sess('06', 'c0', 'a1', interval '6 days');                  -- A's, its invitee already forgotten
insert into public.calendly_forgotten (invitee_uri, ends_at) values (pg_temp.ev('06') || '/invitees/I06', now() + interval '6 days');
select pg_temp.sess('09', 'c0', 'b1', interval '9 days');                  -- B's own: stays
-- A's, its invitee forgotten long ago with an end now past: the later end wins, so it is named.
insert into public.calendly_forgotten (invitee_uri, ends_at) values (pg_temp.ev('12') || '/invitees/I12', now() - interval '1 hour');
select pg_temp.sess('12', 'c0', 'a1', interval '10 days');
-- A's, whose event isn't its invitee's own (rows never say so; if one did): never named.
insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source, calendly_event_uri, calendly_invitee_uri)
values ('00000000-0000-4000-8000-0000000055c0', '00000000-0000-4000-8000-0000000055a1', now() + interval '11 days',
        now() + interval '11 days 50 minutes', 'scheduled', 'calendly', pg_temp.ev('13'), pg_temp.ev('14') || '/invitees/I13');
select pg_temp.sess('15', 'c0', 'a1', interval '12 days', 'completed');   -- A's, marked completed ahead: never
select pg_temp.sess('16', 'c0', 'a1', interval '-10 minutes');            -- A's, under way: never
select pg_temp.sess('11', 'd0', 'e1', interval '2 days', 'cancelled');     -- D's own
-- A booking under A's email that never matched an account (a new booking, say): forgotten, not cancelled.
insert into public.calendly_unmatched (invitee_uri, coach_id, name, email, starts_at, ends_at, status) values
  (pg_temp.ev('07') || '/invitees/I07', '00000000-0000-4000-8000-0000000055c0', 'A', 'A@forget.example.test',
   now() + interval '7 days', now() + interval '7 days 50 minutes', 'active');
-- A forgotten event whose booking has ended: no longer named (the sync lists events from now on).
insert into public.calendly_forgotten (invitee_uri, ends_at, coach_id, cancel_event_uri) values
  (pg_temp.ev('08') || '/invitees/I08', now() - interval '1 hour', '00000000-0000-4000-8000-0000000055c0', pg_temp.ev('08'));

select ok(not exists (
            select 1 from unnest(array['anon', 'authenticated', 'service_role']) r,
                          unnest(array['select', 'insert', 'update', 'delete']) priv
             where has_table_privilege(r, 'public.calendly_forgotten', priv))
          and not exists (
            select 1 from unnest(array['anon', 'authenticated', 'service_role']) r,
                          unnest(array['coach_id', 'cancel_event_uri']) col,
                          unnest(array['select', 'insert', 'update']) priv
             where has_column_privilege(r, 'public.calendly_forgotten', col, priv)),
  'calendly_forgotten and its new columns: still reached by no API role');

set local role service_role;
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000055c0')),
  array[pg_temp.ev('02')], 'before the deletion: C''s cancelled session to come, as before');
reset role;

select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000055a1' $$, 'A deletes their account');

set local role service_role;
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000055c0')),
  array[pg_temp.ev('01'), pg_temp.ev('02'), pg_temp.ev('06'), pg_temp.ev('12')],
  'after: A''s sessions still to come, not moved, completed, past or under way, each the invitee''s own event, and not the group event B is still on');
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000055d0')),
  array[pg_temp.ev('11')], 'D: only their own, none of C''s');
select is((select known ? pg_temp.ev('01') from public.calendly_sync_start('00000000-0000-4000-8000-0000000055c0')),
  false, 'A''s sessions are gone from the known bookings (forgotten)');
reset role;

select is((select array_agg(f.invitee_uri order by f.invitee_uri) from public.calendly_forgotten f
            where f.invitee_uri like 'https://api.calendly.com/scheduled_events/EV55%' and f.cancel_event_uri is null),
  array[pg_temp.ev('03') || '/invitees/I03', pg_temp.ev('04') || '/invitees/I04', pg_temp.ev('07') || '/invitees/I07',
        pg_temp.ev('14') || '/invitees/I13', pg_temp.ev('15') || '/invitees/I15', pg_temp.ev('16') || '/invitees/I16'],
  'the moved, past, unmatched, mismatched, completed and under way are forgotten without an event to cancel');
select is((select count(*)::int from public.calendly_forgotten f where f.coach_id is not null and f.cancel_event_uri is null)
          + (select count(*)::int from public.calendly_forgotten f where f.coach_id is null and f.cancel_event_uri is not null),
  0, 'an event to cancel always has its coach, and only then');

-- When B's booking on the group event goes too (B's account deleted), nobody is left on it: named.
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000055b1' $$, 'B deletes theirs too');
set local role service_role;
select is((select cancel from public.calendly_sync_start('00000000-0000-4000-8000-0000000055c0')),
  array[pg_temp.ev('01'), pg_temp.ev('02'), pg_temp.ev('05'), pg_temp.ev('06'), pg_temp.ev('09'), pg_temp.ev('12')],
  'then the group event, and B''s own');
reset role;

-- Offboarding a coach (the script's flag): their sessions go, recording nothing for a coach now gone.
select pg_temp.sess('17', 'd0', 'e1', interval '3 days');
set local app.allow_coach_deletion = on;
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000055d0' $$,
  'a coach''s own deletion goes through');
select is((select count(*)::int from public.calendly_forgotten f
            where f.invitee_uri like 'https://api.calendly.com/scheduled_events/EV5517%' and f.coach_id is null
              and f.cancel_event_uri is null), 1, '…forgetting their bookings, with no coach and no event to cancel');

select * from finish();
rollback;
