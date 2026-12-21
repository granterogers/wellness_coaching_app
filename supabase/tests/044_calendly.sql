-- Calendly: the coach's booking link (set at AAL2, read by their clients while coaching is open) and
-- Calendly bookings applied to sessions (calendly_apply): only the coach's own event type; matched
-- by email or the pre-filled client id among clients whose coaching is open, anyone else unmatched;
-- idempotent and order-free, with reschedules linked and superseded whichever event comes first.
-- Server code only for the sync functions; pg_cron asks sync-calendly to run. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(86);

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
          and not has_function_privilege('authenticated', 'public.calendly_sync_start()', 'execute')
          and has_function_privilege('service_role', 'public.calendly_sync_start()', 'execute')
          and not has_function_privilege('authenticated', 'public.calendly_set_event_type(text, text)', 'execute')
          and has_function_privilege('service_role', 'public.calendly_set_event_type(text, text)', 'execute'),
  'the sync functions: the service role only');
select ok(not has_function_privilege('service_role', 'app.call_sync_calendly()', 'execute')
          and not has_function_privilege('authenticated', 'app.call_sync_calendly()', 'execute'),
  'only pg_cron (as owner) asks sync-calendly to run');
select ok(not exists (select 1 from information_schema.role_table_grants
                       where table_schema = 'public' and table_name in ('booking_links', 'calendly_unmatched')
                         and grantee in ('anon', 'authenticated', 'service_role')),
  'no API role has any grant on booking_links or calendly_unmatched');
select is((select schedule from cron.job where jobname = 'sync-calendly'), '11,41 * * * *', 'the sync runs every 30 minutes');

-- Setting the link.
select pg_temp.as_('a1', 'aal1');
select throws_ok($$ select public.set_booking_link('https://calendly.com/c/coaching') $$, '42501', null, 'a client can''t set a link');
select pg_temp.as_('c0', 'aal1');
select throws_ok($$ select public.set_booking_link('https://calendly.com/c/coaching') $$, '42501', null, 'nor a coach at AAL1');
select pg_temp.as_('c0', 'aal2');
select is(public.set_booking_link(' https://calendly.com/c/coaching-123/?utm_source=x '), 'https://calendly.com/c/coaching-123',
  'the coach sets it: spaces, query and trailing slash dropped');
select throws_ok($$ select public.set_booking_link('https://example.test/c/coaching') $$, '22023', null, 'only a Calendly link');
select throws_ok($$ select public.set_booking_link('http://calendly.com/c/coaching') $$, '22023', null, 'over https');
select is((select booking_url || ' ' || connected from public.coach_booking_link()), 'https://calendly.com/c/coaching-123 false',
  'the coach reads it back, not yet connected');
reset role;
select pg_temp.as_('d0', 'aal2');
select throws_ok($$ select public.set_booking_link('https://calendly.com/c/coaching-123') $$, '23505', null,
  'another coach can''t take the same link');
select is(public.set_booking_link('https://calendly.com/d/sessions'), 'https://calendly.com/d/sessions', 'D sets their own');
select is((select count(*) from public.coach_booking_link()), 1::bigint, 'and reads only their own');
reset role;

-- The sync resolves it.
set local role service_role;
select is((select string_agg(booking_url || ' ' || coalesce(event_type_uri, '-'), '; ') from public.calendly_sync_start()),
  'https://calendly.com/c/coaching-123 -; https://calendly.com/d/sessions -', 'the sync gets both links to resolve');
select ok(public.calendly_set_event_type('https://calendly.com/c/coaching-123', 'https://api.calendly.com/event_types/ETC'),
  'and records C''s event type');
select ok(not public.calendly_set_event_type('https://calendly.com/c/coaching-123', 'https://api.calendly.com/event_types/ETC'),
  'again: nothing changes');
select throws_ok($$ select public.calendly_set_event_type('https://calendly.com/d/sessions', 'https://evil.example.test/x') $$,
  '22023', null, 'only a Calendly event type');
reset role;
select pg_temp.as_('c0', 'aal2');
select is((select connected from public.coach_booking_link()), true, 'C''s link is connected');
select is(public.set_booking_link('https://calendly.com/c/coaching-123/'), 'https://calendly.com/c/coaching-123', 'setting the same link again');
select is((select connected from public.coach_booking_link()), true, 'keeps it connected');
select public.set_booking_link('https://calendly.com/c/other');
select is((select connected from public.coach_booking_link()), false, 'a new link is resolved again');
select public.set_booking_link('https://calendly.com/c/coaching-123');
reset role;
set local role service_role;
do $$ begin perform public.calendly_set_event_type('https://calendly.com/c/coaching-123', 'https://api.calendly.com/event_types/ETC'); end $$;
reset role;

-- Clients read their coach's link while coaching is open.
select pg_temp.as_('a1', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching-123', 'A reads C''s link');
select pg_temp.as_('a3', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching-123', 'so does I, still an invite');
select pg_temp.as_('a4', 'aal1');
select is(public.my_booking_link(), null, 'E, whose coaching ended, doesn''t');
select pg_temp.as_('a5', 'aal1');
select is(public.my_booking_link(), null, 'nor W, whose invite was withdrawn');
select pg_temp.as_('a6', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/d/sessions', 'X reads D''s');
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

-- The sync clears unmatched bookings a week after they end.
update public.calendly_unmatched set starts_at = now() - interval '9 days', ends_at = now() - interval '8 days'
 where invitee_uri = pg_temp.inv('12');
update public.calendly_unmatched set starts_at = now() - interval '7 days', ends_at = now() - interval '6 days'
 where invitee_uri = pg_temp.inv('13');
set local role service_role;
do $$ begin perform public.calendly_sync_start(); end $$;
reset role;
select is((select string_agg(right(invitee_uri, 2), ',' order by invitee_uri) from public.calendly_unmatched
            where invitee_uri in (pg_temp.inv('12'), pg_temp.inv('13'))), '13', 'only the one that ended over a week ago goes');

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
