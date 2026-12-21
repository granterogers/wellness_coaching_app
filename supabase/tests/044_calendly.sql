-- Calendly: the coach's booking link (set at AAL2, read by their clients while coaching is open) and
-- Calendly bookings applied to sessions (calendly_apply): only the coach's own event type; matched
-- by email or the pre-filled client id among clients whose coaching is open, anyone else unmatched;
-- idempotent and order-free, with reschedules linked and superseded whichever event comes first.
-- Server code only for the sync functions; pg_cron asks sync-calendly to run. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(121);

-- Coach C (link resolved below) with A (active), P (paused), I (invited), E (ended), W (withdrawn);
-- coach D with their own client X.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000044c0', 'c@calendly.example.test'), ('00000000-0000-4000-8000-0000000044d0', 'd@calendly.example.test'),
  ('00000000-0000-4000-8000-0000000044a1', 'a@calendly.example.test'), ('00000000-0000-4000-8000-0000000044a2', 'p@calendly.example.test'),
  ('00000000-0000-4000-8000-0000000044a3', 'i@calendly.example.test'), ('00000000-0000-4000-8000-0000000044a4', 'e@calendly.example.test'),
  ('00000000-0000-4000-8000-0000000044a5', 'w@calendly.example.test'), ('00000000-0000-4000-8000-0000000044a6', 'x@calendly.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000044c0', 'coach', 'C'), ('00000000-0000-4000-8000-0000000044d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000044a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000044a2', 'client', 'P'),
  ('00000000-0000-4000-8000-0000000044a3', 'client', 'I'), ('00000000-0000-4000-8000-0000000044a4', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000044a5', 'client', 'W'), ('00000000-0000-4000-8000-0000000044a6', 'client', 'X');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a1', 'active', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a2', 'paused', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a3', 'invited', now() - interval '1 day', null, null, null),
  ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a4', 'ended', now() - interval '90 days', current_date - 80, current_date - 5, now() - interval '5 days'),
  ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a5', 'withdrawn', now() - interval '5 days', null, null, null),
  ('00000000-0000-4000-8000-0000000044d0', '00000000-0000-4000-8000-0000000044a6', 'active', now() - interval '40 days', current_date - 30, null, null);

create function pg_temp.as_(uid text, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', ('00000000-0000-4000-8000-0000000044' || uid)::uuid,
                                                            'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(text, text) to public;
create function pg_temp.id(x text) returns uuid language sql as $$ select ('00000000-0000-4000-8000-0000000044' || x)::uuid $$;
grant execute on function pg_temp.id(text) to public;

-- Who may call what.
select ok(not has_function_privilege('anon', 'public.set_booking_link(text)', 'execute')
          and not has_function_privilege('service_role', 'public.set_booking_link(text)', 'execute')
          and has_function_privilege('authenticated', 'public.set_booking_link(text)', 'execute')
          and not has_function_privilege('anon', 'public.coach_booking_link()', 'execute')
          and not has_function_privilege('anon', 'public.my_booking_link()', 'execute')
          and not has_function_privilege('anon', 'public.calendly_unmatched_bookings()', 'execute'),
  'the booking-link and unmatched RPCs: signed-in callers only');
select ok(not has_function_privilege('authenticated', 'public.calendly_apply(jsonb)', 'execute')
          and not has_function_privilege('anon', 'public.calendly_apply(jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.calendly_apply(jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.calendly_sync_start(uuid)', 'execute')
          and has_function_privilege('service_role', 'public.calendly_sync_start(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.calendly_set_event_type(uuid, text)', 'execute')
          and has_function_privilege('service_role', 'public.calendly_set_event_type(uuid, text)', 'execute'),
  'the sync functions: the service role only');
select ok(not has_function_privilege('service_role', 'app.call_sync_calendly()', 'execute')
          and not has_function_privilege('authenticated', 'app.call_sync_calendly()', 'execute')
          and not has_function_privilege('service_role', 'app.calendly_prune()', 'execute')
          and not has_function_privilege('authenticated', 'app.calendly_prune()', 'execute'),
  'only pg_cron (as owner) asks sync-calendly to run, and prunes');
select ok(not exists (select 1 from information_schema.role_table_grants
                       where table_schema = 'public' and table_name in ('booking_links', 'calendly_unmatched', 'calendly_forgotten')
                         and grantee in ('anon', 'authenticated', 'service_role')),
  'no API role has any grant on booking_links, calendly_unmatched or calendly_forgotten');
select is((select string_agg(jobname || ' ' || schedule, '; ' order by jobname) from cron.job
            where jobname in ('sync-calendly', 'calendly-prune')),
  'calendly-prune 27 3 * * *; sync-calendly 11,41 * * * *', 'the sync runs every 30 minutes, the pruning daily');

-- Setting the link.
select pg_temp.as_('a1', 'aal1');
select throws_ok($$ select public.set_booking_link('https://calendly.com/c/coaching') $$, '42501', null, 'a client can''t set a link');
select pg_temp.as_('c0', 'aal1');
select throws_ok($$ select public.set_booking_link('https://calendly.com/c/coaching') $$, '42501', null, 'nor a coach at AAL1');
select pg_temp.as_('c0', 'aal2');
select is(public.set_booking_link(' https://calendly.com/C/Coaching-123/?utm_source=x '), 'https://calendly.com/c/coaching-123',
  'the coach sets it: spaces, query and trailing slash dropped, in lower case');
select throws_ok($$ select public.set_booking_link('https://example.test/c/coaching') $$, '22023', null, 'only a Calendly link');
select throws_ok($$ select public.set_booking_link('http://calendly.com/c/coaching') $$, '22023', null, 'over https');
select is((select booking_url || ' ' || connected from public.coach_booking_link()), 'https://calendly.com/c/coaching-123 false',
  'the coach reads it back, not yet connected');
select pg_temp.as_('c0', 'aal1');
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'not at AAL1');
select pg_temp.as_('a1', 'aal1');
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'nor as a client');
reset role;
select pg_temp.as_('d0', 'aal2');
select throws_ok($$ select public.set_booking_link('https://calendly.com/C/COACHING-123') $$, '23505', null,
  'another coach can''t take the same link, in any case');
select is(public.set_booking_link('https://calendly.com/d/sessions'), 'https://calendly.com/d/sessions', 'D sets their own');
select is((select count(*) from public.coach_booking_link()), 1::bigint, 'and reads only their own');
reset role;

-- The sync resolves the token owner's link (C's here), and only theirs.
set local role service_role;
select is((select booking_url || ' ' || coalesce(event_type_uri, '-') || ' ' || known from public.calendly_sync_start(pg_temp.id('c0'))),
  'https://calendly.com/c/coaching-123 - {}', 'the sync gets the token owner''s link to resolve, nothing else');
select ok(public.calendly_set_event_type(pg_temp.id('c0'), 'https://api.calendly.com/event_types/ETC'),
  'and records C''s event type');
select ok(not public.calendly_set_event_type(pg_temp.id('c0'), 'https://api.calendly.com/event_types/ETC'),
  'again: nothing changes');
select throws_ok($$ select public.calendly_set_event_type(pg_temp.id('d0'), 'https://evil.example.test/x') $$,
  '22023', null, 'only a Calendly event type');
reset role;
select is((select event_type_uri from public.booking_links where coach_id = pg_temp.id('d0')), null,
  'D''s link stays unresolved: the token isn''t D''s');
select pg_temp.as_('c0', 'aal2');
select is((select connected from public.coach_booking_link()), true, 'C''s link is connected');
select is(public.set_booking_link('https://calendly.com/c/coaching-123/'), 'https://calendly.com/c/coaching-123', 'setting the same link again');
select is((select connected from public.coach_booking_link()), true, 'keeps it connected');
do $$ begin perform public.set_booking_link('https://calendly.com/c/other'); end $$;
select is((select connected from public.coach_booking_link()), false, 'a new link is resolved again');
do $$ begin perform public.set_booking_link(''); end $$;
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'an empty link removes it');
do $$ begin perform public.set_booking_link('https://calendly.com/c/coaching-123'); perform public.set_booking_link(null); end $$;
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'so does none');
do $$ begin perform public.set_booking_link('https://calendly.com/c/coaching-123'); end $$;
reset role;
set local role service_role;
do $$ begin
  perform public.calendly_set_event_type(pg_temp.id('c0'), 'https://api.calendly.com/event_types/ETC');
  perform public.calendly_set_event_type(pg_temp.id('d0'), 'https://api.calendly.com/event_types/ETD');
end $$;
reset role;

-- Clients read their coach's link while coaching is open.
select pg_temp.as_('a1', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching-123', 'A reads C''s link');
select pg_temp.as_('a2', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching-123', 'so does P, paused');
select pg_temp.as_('a3', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching-123', 'and I, still an invite');
select pg_temp.as_('a4', 'aal1');
select is(public.my_booking_link(), null, 'E, whose coaching ended, doesn''t');
select pg_temp.as_('a5', 'aal1');
select is(public.my_booking_link(), null, 'nor W, whose invite was withdrawn');
select pg_temp.as_('a6', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/d/sessions', 'X reads D''s');
select pg_temp.as_('c0', 'aal2');
select is(public.my_booking_link(), null, 'a coach has no coach''s link');
reset role;

-- Applying bookings, as the service role. A booking: invitee `n`, C's event type, A's email, in two
-- days for 50 minutes, unless `extra` says otherwise.
create function pg_temp.inv(n text) returns text language sql as $$
  select 'https://api.calendly.com/scheduled_events/EV' || n || '/invitees/IN' || n $$;
grant execute on function pg_temp.inv(text) to public;
create function pg_temp.apply(n text, extra jsonb default '{}') returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  out := public.calendly_apply(jsonb_build_object(
    'invitee_uri', pg_temp.inv(n), 'event_uri', 'https://api.calendly.com/scheduled_events/EV' || n,
    'event_type_uri', 'https://api.calendly.com/event_types/ETC', 'email', 'a@calendly.example.test', 'name', 'Someone',
    'status', 'active', 'rescheduled', false,
    'start_time', to_char(date_trunc('minute', now()) + interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'end_time', to_char(date_trunc('minute', now()) + interval '2 days 50 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'join_url', 'https://meet.example.test/' || n) || extra);
  reset role;
  return out;
end $$;
-- A session by invitee: status, client, and the invitee it was rescheduled from.
create function pg_temp.s(n text) returns text language sql as $$
  select s.status || ' ' || p.full_name || coalesce(' from ' || right(o.calendly_invitee_uri, 2), '')
    from public.sessions s join public.profiles p on p.id = s.client_id
    left join public.sessions o on o.id = s.rescheduled_from
   where s.calendly_invitee_uri = pg_temp.inv(n) $$;

select is(pg_temp.apply('01', '{"event_type_uri": "https://api.calendly.com/event_types/DISCOVERY", "email": "stranger@example.test"}'),
  'ignored', 'another event type (a discovery call) is ignored');
select is((select count(*) from public.sessions where calendly_invitee_uri = pg_temp.inv('01'))
          + (select count(*) from public.calendly_unmatched where invitee_uri = pg_temp.inv('01')), 0::bigint,
  'and nothing of it is kept');
select is(pg_temp.apply('02', '{"email": " A@Calendly.Example.TEST "}'), 'created', 'A''s booking (email in any case) becomes a session');
select is((select status || ' ' || source || ' ' || meeting_url || ' ' || calendly_event_uri || ' ' || (coach_id = pg_temp.id('c0'))
             from public.sessions where calendly_invitee_uri = pg_temp.inv('02')),
  'scheduled calendly https://meet.example.test/02 https://api.calendly.com/scheduled_events/EV02 true',
  'scheduled, from Calendly, with where to join, for C');
select is(pg_temp.apply('02'), 'unchanged', 'the same delivery again changes nothing');
select is((select count(*) from public.sessions where calendly_invitee_uri = pg_temp.inv('02')), 1::bigint, 'one session');
select is(pg_temp.apply('02', jsonb_build_object('start_time', to_char(date_trunc('minute', now()) + interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                                 'end_time', to_char(date_trunc('minute', now()) + interval '3 days 1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  'updated', 'a new time from the sync updates it');
select is((select starts_at from public.sessions where calendly_invitee_uri = pg_temp.inv('02')),
  date_trunc('minute', now()) + interval '3 days', 'to the new time');
select is(pg_temp.apply('02', '{"join_url": "http://meet.example.test/02"}'), 'updated', 'a join link that isn''t https');
select is((select meeting_url from public.sessions where calendly_invitee_uri = pg_temp.inv('02')), null, 'is dropped');
select is(pg_temp.apply('02', '{"status": "canceled"}'), 'cancelled', 'a cancellation cancels it');
select is(pg_temp.apply('02', '{"status": "canceled"}'), 'unchanged', 'again: unchanged');
select is(pg_temp.apply('02'), 'unchanged', 'an old "active" arriving late doesn''t bring it back');
select is(pg_temp.s('02'), 'cancelled A', 'still cancelled');

-- Reschedules, in either order.
select is(pg_temp.apply('03'), 'created', 'A books');
select is(pg_temp.apply('04', jsonb_build_object('old_invitee', pg_temp.inv('03'))), 'created', 'and moves it: the new booking first');
select is(pg_temp.s('03') || '; ' || pg_temp.s('04'), 'superseded A; scheduled A from 03', 'the old one is superseded, the new one points at it');
select is(pg_temp.apply('03', jsonb_build_object('status', 'canceled', 'rescheduled', true, 'new_invitee', pg_temp.inv('04'))),
  'unchanged', 'then the old one''s cancellation changes nothing');
select is(pg_temp.apply('05'), 'created', 'A books again');
select is(pg_temp.apply('05', jsonb_build_object('status', 'canceled', 'rescheduled', true, 'new_invitee', pg_temp.inv('06'))),
  'superseded', 'and moves it: the cancellation first supersedes it');
select is(pg_temp.apply('06', jsonb_build_object('old_invitee', pg_temp.inv('05'))), 'created', 'then the new booking');
select is(pg_temp.s('05') || '; ' || pg_temp.s('06'), 'superseded A; scheduled A from 05', 'points at the old one');
select is(pg_temp.apply('07', '{"status": "canceled"}'), 'created', 'a cancellation that arrives before its booking');
select is(pg_temp.apply('07'), 'unchanged', 'then the booking');
select is(pg_temp.s('07'), 'cancelled A', 'stays cancelled');
select is(pg_temp.apply('08', jsonb_build_object('status', 'canceled', 'rescheduled', true, 'new_invitee', pg_temp.inv('09'))),
  'created', 'a reschedule''s cancellation for a booking never seen');
select is(pg_temp.apply('09', jsonb_build_object('old_invitee', pg_temp.inv('08'))), 'created', 'then its new booking');
select is(pg_temp.s('08') || '; ' || pg_temp.s('09'), 'superseded A; scheduled A from 08', 'linked all the same');

-- Who it is.
select is(pg_temp.apply('10', '{"email": "p@calendly.example.test"}') || ' ' || pg_temp.apply('11', '{"email": "i@calendly.example.test"}'),
  'created created', 'paused and invited clients get their sessions');
select is(pg_temp.apply('12', '{"email": "e@calendly.example.test"}') || ' ' || pg_temp.apply('13', '{"email": "w@calendly.example.test"}'),
  'unmatched unmatched', 'a client whose coaching ended, or whose invite was withdrawn, is unmatched');
select is(pg_temp.apply('14', jsonb_build_object('email', 'other@example.test', 'utm_content', pg_temp.id('a1'))), 'created',
  'another email with the client id the app pre-filled: A''s');
select is(pg_temp.apply('15', jsonb_build_object('email', 'other@example.test', 'utm_content', pg_temp.id('a6'))), 'unmatched',
  'not a client of this coach''s (X is D''s)');
select is(pg_temp.apply('16', '{"email": "x@calendly.example.test", "name": "Xavier"}'), 'unmatched', 'nor by email');
select is(pg_temp.apply('17', '{"email": "new@example.test", "name": "New Person"}'), 'unmatched', 'a stranger is unmatched');
select is(pg_temp.apply('17', '{"email": "new@example.test", "name": "New Person", "status": "canceled"}'), 'unmatched',
  'and their cancellation too');
select is((select count(*) from public.sessions where calendly_invitee_uri in (pg_temp.inv('12'), pg_temp.inv('13'), pg_temp.inv('15'),
                                                                               pg_temp.inv('16'), pg_temp.inv('17'))),
  0::bigint, 'no sessions for any of them');
select pg_temp.as_('c0', 'aal2');
select is((select string_agg(name || ' ' || email || ' ' || cancelled, '; ' order by name, email) from public.calendly_unmatched_bookings()),
  'New Person new@example.test true; Someone e@calendly.example.test false; Someone other@example.test false; Someone w@calendly.example.test false; Xavier x@calendly.example.test false',
  'C sees them, the stranger''s as cancelled');
select pg_temp.as_('c0', 'aal1');
select is((select count(*) from public.calendly_unmatched_bookings()), 0::bigint, 'not at AAL1');
select pg_temp.as_('d0', 'aal2');
select is((select count(*) from public.calendly_unmatched_bookings()), 0::bigint, 'D sees none of C''s');
select pg_temp.as_('a1', 'aal1');
select is((select count(*) from public.calendly_unmatched_bookings()), 0::bigint, 'nor does a client');
reset role;

-- Once the stranger is invited, the next sync matches them.
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000044a7', 'new@example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000044a7', 'client', 'N');
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('00000000-0000-4000-8000-0000000044c0', '00000000-0000-4000-8000-0000000044a7', 'invited', now());
select is(pg_temp.apply('18', '{"email": "new@example.test"}'), 'created', 'a stranger who has since been invited is matched');
select is(pg_temp.apply('17', '{"email": "new@example.test", "status": "canceled"}'), 'created', 'their earlier booking too, as cancelled');
select is((select count(*) from public.calendly_unmatched where invitee_uri = pg_temp.inv('17')), 0::bigint, 'and leaves the unmatched list');

-- What isn't a booking.
select is(pg_temp.apply('19', jsonb_build_object('end_time', to_char(now() - interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))), 'invalid',
  'an end before the start');
select is(pg_temp.apply('19', jsonb_build_object('end_time', to_char(now() + interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))), 'invalid',
  'over eight hours');
select is(pg_temp.apply('19', '{"start_time": "soon"}'), 'invalid', 'a time that isn''t one');
select is(pg_temp.apply('19', '{"status": "pending"}'), 'invalid', 'a status Calendly doesn''t send');
select is(pg_temp.apply('19', '{"invitee_uri": "https://evil.example.test/x"}'), 'invalid', 'an invitee that isn''t Calendly''s');
select is((select count(*) from public.sessions where calendly_invitee_uri = pg_temp.inv('19')), 0::bigint, 'none of them is stored');

-- A link that ends cancels what was to come; Calendly saying it is still on doesn't bring it back.
select is(pg_temp.apply('20'), 'created', 'A books');
update public.coach_clients set status = 'ended', ends_on = current_date, ended_at = now()
 where coach_id = pg_temp.id('c0') and client_id = pg_temp.id('a1');
select is(pg_temp.apply('20'), 'unchanged', 'coaching with A ends: the next sync changes nothing');
select is(pg_temp.s('20'), 'cancelled A', 'the booking stays cancelled');
select is(pg_temp.apply('21'), 'unmatched', 'and A''s new bookings are unmatched');

-- A session from a deleted link (I's invite, deleted) is left as it was.
update public.sessions set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'
 where calendly_invitee_uri = pg_temp.inv('11');
delete from public.coach_clients where coach_id = pg_temp.id('c0') and client_id = pg_temp.id('a3');
select is(pg_temp.apply('11', '{"email": "i@calendly.example.test", "status": "canceled"}'), 'unchanged',
  'a booking from a deleted link isn''t changed');
select is(pg_temp.s('11'), 'scheduled I', 'it stays as it was');

-- The sync knows what it has: C's Calendly sessions still to come, by event.
set local role service_role;
select is((select known -> 'https://api.calendly.com/scheduled_events/EV10' ->> 'status' from public.calendly_sync_start(pg_temp.id('c0'))),
  'scheduled', 'the sync is told which events it has and their status');
reset role;

-- The pruning clears unmatched bookings a week after they end.
update public.calendly_unmatched set starts_at = now() - interval '9 days', ends_at = now() - interval '8 days'
 where invitee_uri = pg_temp.inv('12');
update public.calendly_unmatched set starts_at = now() - interval '7 days', ends_at = now() - interval '6 days'
 where invitee_uri = pg_temp.inv('13');
do $$ begin perform app.calendly_prune(); end $$;
select is((select string_agg(right(invitee_uri, 2), ',' order by invitee_uri) from public.calendly_unmatched
            where invitee_uri in (pg_temp.inv('12'), pg_temp.inv('13'))), '13', 'only the one that ended over a week ago goes');

-- D's event type is D's alone.
select is(pg_temp.apply('30', '{"event_type_uri": "https://api.calendly.com/event_types/ETD", "email": "x@calendly.example.test"}'),
  'created', 'a booking of D''s event type by D''s client');
select is((select coach_id = pg_temp.id('d0') from public.sessions where calendly_invitee_uri = pg_temp.inv('30')), true, 'is D''s session');
select is(pg_temp.apply('31', '{"event_type_uri": "https://api.calendly.com/event_types/ETD", "email": "p@calendly.example.test"}'),
  'unmatched', 'C''s client booking D''s event type is unmatched for D, not a session with C');

-- An email naming one client and the pre-filled id naming another: nobody.
select is(pg_temp.apply('32', jsonb_build_object('email', 'p@calendly.example.test', 'utm_content', pg_temp.id('a7'))),
  'unmatched', 'the email typed doesn''t win over the id the app pre-filled');
select is(pg_temp.apply('33', jsonb_build_object('email', 'p@calendly.example.test', 'utm_content', '00000000-0000-4000-8000-000000000999')),
  'unmatched', 'nor over an id that names nobody');

-- A reschedule whose new booking matches nobody belongs to the old booking's client.
select is(pg_temp.apply('34', '{"email": "p@calendly.example.test"}'), 'created', 'P books');
select is(pg_temp.apply('35', jsonb_build_object('email', 'p.other@example.test', 'old_invitee', pg_temp.inv('34'))), 'created',
  'and moves it, typing another email');
select is(pg_temp.s('34') || '; ' || pg_temp.s('35'), 'superseded P; scheduled P from 34', 'the new booking is still P''s');

-- A session from a deleted link isn't touched by a reschedule either.
insert into public.sessions (coach_id, client_id, starts_at, ends_at, source, calendly_invitee_uri, link_deleted_at)
values (pg_temp.id('c0'), pg_temp.id('a3'), now() - interval '4 hours', now() - interval '3 hours', 'calendly', pg_temp.inv('36'), now());
select is(pg_temp.apply('11', jsonb_build_object('email', 'i@calendly.example.test', 'old_invitee', pg_temp.inv('36'))), 'unchanged',
  'a booking from a deleted link naming another as rescheduled');
select is(pg_temp.s('36') || '; ' || pg_temp.s('11'), 'scheduled I; scheduled I', 'touches neither');

-- A booking whose reschedule partner is forgotten (a deleted account's) still changes.
select is(pg_temp.apply('40', '{"email": "p@calendly.example.test"}'), 'created', 'a booking of P''s');
insert into public.calendly_forgotten (invitee_uri, ends_at) values (pg_temp.inv('41'), now() + interval '3 days');
select is(pg_temp.apply('40', jsonb_build_object('email', 'p@calendly.example.test', 'status', 'canceled', 'old_invitee', pg_temp.inv('41'))), 'cancelled',
  'can still be cancelled once the booking it rescheduled is forgotten');
select is((select count(*) from public.calendly_forgotten where invitee_uri = pg_temp.inv('40')), 0::bigint,
  'and is not forgotten itself');
select is(pg_temp.apply('42', jsonb_build_object('old_invitee', pg_temp.inv('41'))), 'ignored', 'a new reschedule of it is ignored');
select is(pg_temp.apply('42', jsonb_build_object('old_invitee', pg_temp.inv('41'),
            'start_time', to_char(date_trunc('minute', now()) + interval '30 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'end_time', to_char(date_trunc('minute', now()) + interval '30 days 1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  'ignored', 'and moved later');
select is((select ends_at from public.calendly_forgotten where invitee_uri = pg_temp.inv('42')),
  date_trunc('minute', now()) + interval '30 days 1 hour', 'its URI is kept until a week after its latest end');

-- A deleted account's bookings never come back.
select is(pg_temp.apply('37', '{"email": "p@calendly.example.test"}'), 'created', 'P books');
select is(pg_temp.apply('38', '{"email": "p.someone@example.test", "name": "P Again"}'), 'unmatched', 'and books under another address');
update public.calendly_unmatched set email = 'P@calendly.example.test' where invitee_uri = pg_temp.inv('38');
delete from auth.users where id = pg_temp.id('a2');
select is((select count(*) from public.calendly_unmatched where lower(email) = 'p@calendly.example.test'), 0::bigint,
  'deleting the account clears their unmatched bookings');
select is(pg_temp.apply('37', '{"email": "p@calendly.example.test", "name": "P Full"}') || ' '
          || pg_temp.apply('38', '{"email": "p@calendly.example.test", "name": "P Full"}'), 'ignored ignored',
  'and the next sync ignores both bookings');
select is((select count(*) from public.calendly_unmatched where invitee_uri in (pg_temp.inv('37'), pg_temp.inv('38'))), 0::bigint,
  'their name and email aren''t stored again');
select is((select count(*) from public.calendly_forgotten where invitee_uri in (pg_temp.inv('37'), pg_temp.inv('38'))), 2::bigint,
  'only the URIs are kept');
select is(pg_temp.apply('39', jsonb_build_object('email', 'p.someone@example.test', 'old_invitee', pg_temp.inv('37'))), 'ignored',
  'nor a reschedule of one');
select is((select count(*) from public.calendly_unmatched where invitee_uri = pg_temp.inv('39')), 0::bigint, 'which is forgotten too');
select is((select count(*) from public.calendly_forgotten where invitee_uri = pg_temp.inv('39')), 1::bigint,
  'the reschedule''s own URI is kept');
select is(pg_temp.apply('39', '{"email": "p.someone@example.test"}'), 'ignored',
  'so the sync ignores it even without old_invitee');
update public.calendly_forgotten set forgotten_at = now() - interval '200 days' where invitee_uri = pg_temp.inv('37');
update public.calendly_forgotten set ends_at = now() - interval '8 days' where invitee_uri = pg_temp.inv('38');
do $$ begin perform app.calendly_prune(); end $$;
select is((select string_agg(right(invitee_uri, 2), ',' order by invitee_uri) from public.calendly_forgotten
            where invitee_uri in (pg_temp.inv('37'), pg_temp.inv('38'))), '37',
  'kept until a week after the booking ends, however long ago it was forgotten');

-- The usage panel counts the functions' calls.
set local role service_role;
select lives_ok($$ select public.note_usage('function', 'calendly-webhook'); select public.note_usage('function', 'sync-calendly') $$,
  'calendly-webhook and sync-calendly calls are counted');
reset role;

-- The job asks the function to run only with its address and secret in Vault.
create temp table queued_before as select coalesce(max(id), 0) as id from net.http_request_queue;
do $$ begin perform app.call_sync_calendly(); end $$;
select is((select count(*) from net.http_request_queue where id > (select id from queued_before)), 0::bigint,
  'without its address and secret in Vault, the job asks nothing');
do $$ begin
  perform vault.create_secret('https://project.example.test/', 'project_url');
  perform vault.create_secret('a-shared-secret-of-at-least-thirty-two-characters', 'cron_secret');
  perform app.call_sync_calendly();
end $$;
select is(
  (select method::text || ' ' || url || ' ' || (headers ->> 'x-cron-secret') from net.http_request_queue
    where id > (select id from queued_before)),
  'POST https://project.example.test/functions/v1/sync-calendly a-shared-secret-of-at-least-thirty-two-characters',
  'with them, it posts to the function with the shared secret');

select * from finish();
rollback;
