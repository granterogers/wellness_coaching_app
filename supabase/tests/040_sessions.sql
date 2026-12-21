-- Sessions and session notes: the client reads their own sessions, never the notes; the coach reads
-- theirs while they have the person, adds and changes manual sessions and marks a Calendly booking
-- completed while coaching is open; ending coaching or withdrawing an invite cancels what was still
-- to come; notes go with the link; everything goes with the client's account. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(86);

-- Coach C with A (active), P (paused), I (invited), E (active, ended below), W (invited, withdrawn
-- below); coach D with their own client X and a link with A that ended last year.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000040c0', 'c@sessions.example.test'), ('00000000-0000-4000-8000-0000000040d0', 'd@sessions.example.test'),
  ('00000000-0000-4000-8000-0000000040a1', 'a@sessions.example.test'), ('00000000-0000-4000-8000-0000000040a2', 'p@sessions.example.test'),
  ('00000000-0000-4000-8000-0000000040a3', 'i@sessions.example.test'), ('00000000-0000-4000-8000-0000000040a4', 'e@sessions.example.test'),
  ('00000000-0000-4000-8000-0000000040a5', 'w@sessions.example.test'), ('00000000-0000-4000-8000-0000000040a6', 'x@sessions.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000040c0', 'coach', 'C'), ('00000000-0000-4000-8000-0000000040d0', 'coach', 'D'), ('00000000-0000-4000-8000-0000000040a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000040a2', 'client', 'P'),
  ('00000000-0000-4000-8000-0000000040a3', 'client', 'I'), ('00000000-0000-4000-8000-0000000040a4', 'client', 'E'), ('00000000-0000-4000-8000-0000000040a5', 'client', 'W'), ('00000000-0000-4000-8000-0000000040a6', 'client', 'X');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'active', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a2', 'paused', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3', 'invited', now() - interval '1 day', null, null, null),
  ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', 'active', now() - interval '90 days', current_date - 80, null, null),
  ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a5', 'invited', now() - interval '5 days', null, null, null),
  ('00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', 'active', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a1', 'ended', now() - interval '500 days', current_date - 490, current_date - 400, now() - interval '400 days');

-- Sessions (as the owner: any state the constraints allow), dated a week back so a change shows.
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status, meeting_url, source,
                             calendly_event_uri, calendly_invitee_uri)
select s.id::uuid, s.coach::uuid, s.client::uuid, date_trunc('minute', now()) + s.at::interval,
       date_trunc('minute', now()) + s.at::interval + interval '50 minutes', s.status,
       'https://meet.example.test/' || right(s.id, 2), s.source,
       case when s.source = 'calendly' then 'https://calendly.example.test/e/' || right(s.id, 2) end,
       case when s.source = 'calendly' then 'https://calendly.example.test/i/' || right(s.id, 2) end
from (values
  ('00000000-0000-4000-8000-0000000040b1', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '2 days', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040b2', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '-10 days', 'completed', 'manual'),
  ('00000000-0000-4000-8000-0000000040b3', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '-1 day', 'scheduled', 'calendly'),
  ('00000000-0000-4000-8000-0000000040b4', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '5 days', 'scheduled', 'calendly'),
  ('00000000-0000-4000-8000-0000000040b5', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', '3 days', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040b6', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', '4 days', 'scheduled', 'calendly'),
  ('00000000-0000-4000-8000-0000000040b7', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', '-2 days', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040b8', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', '-10 minutes', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040b9', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a5', '1 day', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040ba', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a2', '6 days', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040bb', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', '1 day', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040bc', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a1', '-450 days', 'completed', 'manual'),
  ('00000000-0000-4000-8000-0000000040bd', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3', '2 days', 'scheduled', 'manual'),
  ('00000000-0000-4000-8000-0000000040be', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', '3 days', 'scheduled', 'manual')
) as s(id, coach, client, at, status, source);
insert into public.session_notes (session_id, coach_id, client_id, body) values
  ('00000000-0000-4000-8000-0000000040b2', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Went well.'), ('00000000-0000-4000-8000-0000000040b7', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', 'E''s last.'), ('00000000-0000-4000-8000-0000000040b9', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a5', 'Intro.'),
  ('00000000-0000-4000-8000-0000000040bb', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', 'D''s own.'), ('00000000-0000-4000-8000-0000000040bc', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a1', 'D''s, from before.');
alter table public.sessions disable trigger sessions_guard;
update public.sessions set created_at = now() - interval '7 days', updated_at = now() - interval '7 days';
alter table public.sessions enable trigger sessions_guard;
alter table public.session_notes disable trigger session_notes_stamp;
update public.session_notes set created_at = now() - interval '7 days', updated_at = now() - interval '7 days';
alter table public.session_notes enable trigger session_notes_stamp;

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;

-- ---------------------------------------------------------------------------------------- reads
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a1', 'aal1');
select is(array(select id from public.sessions order by id), array['00000000-0000-4000-8000-0000000040b1', '00000000-0000-4000-8000-0000000040b2', '00000000-0000-4000-8000-0000000040b3', '00000000-0000-4000-8000-0000000040b4', '00000000-0000-4000-8000-0000000040bc']::uuid[],
  'a client reads their own sessions, with every coach they had');
select is((select count(*) from public.session_notes), 0::bigint, 'and none of the notes on them');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a6', 'aal2');
select is(array(select id from public.sessions order by id), array['00000000-0000-4000-8000-0000000040bb', '00000000-0000-4000-8000-0000000040be']::uuid[], 'another client reads only theirs');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select is(array(select id from public.sessions order by id),
  array['00000000-0000-4000-8000-0000000040b1', '00000000-0000-4000-8000-0000000040b2', '00000000-0000-4000-8000-0000000040b3', '00000000-0000-4000-8000-0000000040b4', '00000000-0000-4000-8000-0000000040b5', '00000000-0000-4000-8000-0000000040b6', '00000000-0000-4000-8000-0000000040b7', '00000000-0000-4000-8000-0000000040b8', '00000000-0000-4000-8000-0000000040b9', '00000000-0000-4000-8000-0000000040ba', '00000000-0000-4000-8000-0000000040bd']::uuid[],
  'the coach reads their own sessions with clients they have (active, paused, invited), not another coach''s');
select is(array(select session_id from public.session_notes order by session_id), array['00000000-0000-4000-8000-0000000040b2', '00000000-0000-4000-8000-0000000040b7', '00000000-0000-4000-8000-0000000040b9']::uuid[],
  'and their own notes');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal1');
select is((select count(*) from public.sessions) + (select count(*) from public.session_notes), 0::bigint,
  'nothing without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040d0', 'aal2');
select is(array(select id from public.sessions order by id), array['00000000-0000-4000-8000-0000000040bb', '00000000-0000-4000-8000-0000000040bc', '00000000-0000-4000-8000-0000000040be']::uuid[],
  'a coach whose link ended reads the sessions from then (read-only)');
reset role;

-- ------------------------------------------------------------------------------ adding sessions
-- Writing a note holds the open link too (E's and W's links aren't locked before this).
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040b5', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', 'Locks.');
reset role;
select is((select xmax::text from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a4'),
  (pg_current_xact_id()::text::bigint % 4294967296)::text, 'writing a session note share-locks the open link');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
update public.session_notes set body = 'Intro, again.' where session_id = '00000000-0000-4000-8000-0000000040b9';
reset role;
select is((select xmax::text from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a5'),
  (pg_current_xact_id()::text::bigint % 4294967296)::text, 'and so does changing one');
-- A coach's write holds the open link (share lock) until commit, so an ending waits for it.
-- Run as plain statements: lives_ok's subtransaction would release the lock.
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a2', now() + interval '3 days', now() + interval '3 days 50 minutes');
reset role;
select is((select xmax::text from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a2'),
  (pg_current_xact_id()::text::bigint % 4294967296)::text,
  'adding a session share-locks the open link, so a change to the link can''t slip past it');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
update public.sessions set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = '00000000-0000-4000-8000-0000000040bd';
reset role;
select is((select xmax::text from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a3'),
  (pg_current_xact_id()::text::bigint % 4294967296)::text, 'so does changing one');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select lives_ok($$ insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at, meeting_url)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '00000000-0000-4000-8000-0000000040f1', now() + interval '8 days', now() + interval '8 days 50 minutes',
          'https://meet.example.test/new') $$, 'the coach adds a session for an active client');
select is((select status || ' ' || source from public.sessions where client_generated_id = '00000000-0000-4000-8000-0000000040f1'),
  'scheduled manual', 'scheduled and manual');
select throws_ok($$ insert into public.sessions (coach_id, client_id, client_generated_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', '00000000-0000-4000-8000-0000000040f1', now() + interval '9 days', now() + interval '9 days 50 minutes') $$,
  '23505', null, 'a retried save is a duplicate, not a second session');
select lives_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3', now() - interval '1 hour', now() - interval '10 minutes') $$,
  'and one with someone invited, including one that already happened');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a6', now() + interval '1 day', now() + interval '1 day 1 hour') $$,
  '42501', null, 'not with someone else''s client');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', now() + interval '1 day', now() + interval '1 day 1 hour') $$,
  '42501', null, 'nor in another coach''s name');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, source, calendly_invitee_uri)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 1 hour', 'calendly', 'https://calendly.example.test/i/f') $$,
  '42501', null, 'a coach can''t add a Calendly booking (only the sync does)');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, status)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'completed') $$,
  '42501', null, 'a new session is scheduled');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day') $$, '23514', null, 'a session ends after it starts');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 8 hours 1 minute') $$, '23514', null,
  'and lasts at most eight hours');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, meeting_url)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 1 hour', 'http://meet.example.test/a') $$,
  '23514', null, 'a joining link is https');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, meeting_url)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 1 hour', 'https://meet.example.test/a b') $$,
  '23514', null, 'with no spaces');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal1');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 1 hour') $$, '42501', null, 'not without 2FA');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a1', 'aal2');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '1 day', now() + interval '1 day 1 hour') $$, '42501', null,
  'a client can''t book one in their coach''s name');
reset role;

-- ---------------------------------------------------------------------------- changing sessions
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
update public.sessions set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour',
                           meeting_url = 'https://meet.example.test/moved' where id = '00000000-0000-4000-8000-0000000040b1';
update public.sessions set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = '00000000-0000-4000-8000-0000000040ba';
update public.sessions set status = 'completed' where id in ('00000000-0000-4000-8000-0000000040b7', '00000000-0000-4000-8000-0000000040b3');
update public.sessions set status = status where id = '00000000-0000-4000-8000-0000000040b2';
reset role;
select is((select array[starts_at::text, meeting_url, updated_at::text] from public.sessions where id = '00000000-0000-4000-8000-0000000040b1'),
  array[(date_trunc('minute', now()) + interval '2 days 1 hour')::text, 'https://meet.example.test/moved', now()::text],
  'the coach moves a manual session and changes its link (stamped)');
select is((select starts_at from public.sessions where id = '00000000-0000-4000-8000-0000000040ba'), date_trunc('minute', now()) + interval '7 days',
  'also while coaching is paused');
select is(array(select status from public.sessions where id in ('00000000-0000-4000-8000-0000000040b3', '00000000-0000-4000-8000-0000000040b7') order by id), array['completed', 'completed'],
  'marks a session that has started completed, a Calendly booking included');
select is((select updated_at from public.sessions where id = '00000000-0000-4000-8000-0000000040b2'), now() - interval '7 days',
  'an update that changes nothing leaves a completed session as it was');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select throws_ok($$ update public.sessions set status = 'completed' where id = '00000000-0000-4000-8000-0000000040ba' $$, '23514', null,
  'a session is completed only once it has started');
select throws_ok($$ update public.sessions set status = 'superseded' where id = '00000000-0000-4000-8000-0000000040bd' $$, '23514', null,
  'a coach doesn''t supersede a session (a reschedule does)');
select throws_ok($$ update public.sessions set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'
  where id = '00000000-0000-4000-8000-0000000040b4' $$, '23514', null, 'a Calendly booking is moved in Calendly');
select throws_ok($$ update public.sessions set status = 'cancelled' where id = '00000000-0000-4000-8000-0000000040b4' $$, '23514', null,
  'and cancelled there');
select throws_ok($$ update public.sessions set meeting_url = 'https://meet.example.test/x' where id = '00000000-0000-4000-8000-0000000040b4' $$, '23514', null,
  'its link comes from there too');
select throws_ok($$ update public.sessions set status = 'completed' where id = '00000000-0000-4000-8000-0000000040b4' $$, '23514', null,
  'nor is it completed before it starts');
select lives_ok($$ update public.sessions set status = 'cancelled' where id = '00000000-0000-4000-8000-0000000040b1' $$, 'the coach cancels a manual session');
select throws_ok($$ update public.sessions set status = 'scheduled' where id = '00000000-0000-4000-8000-0000000040b1' $$, '23514', null,
  'and a cancelled session stays cancelled');
select throws_ok($$ update public.sessions set starts_at = starts_at - interval '1 hour' where id = '00000000-0000-4000-8000-0000000040b2' $$, '23514', null,
  'a completed one doesn''t move');
select throws_ok($$ update public.sessions set client_id = '00000000-0000-4000-8000-0000000040a2' where id = '00000000-0000-4000-8000-0000000040bd' $$, '42501', null,
  'a session keeps its client (and coach, and source: no right to change them)');
select throws_ok($$ delete from public.sessions where id = '00000000-0000-4000-8000-0000000040bd' $$, '42501', null, 'nobody deletes a session');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040d0', 'aal2');
update public.sessions set meeting_url = 'https://meet.example.test/d' where id = '00000000-0000-4000-8000-0000000040bd';
update public.sessions set meeting_url = 'https://meet.example.test/d' where id = '00000000-0000-4000-8000-0000000040bc';
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a1', 'aal2');
update public.sessions set meeting_url = 'https://meet.example.test/a' where id = '00000000-0000-4000-8000-0000000040b4';
reset role;
select is(array(select meeting_url from public.sessions where id in ('00000000-0000-4000-8000-0000000040bd', '00000000-0000-4000-8000-0000000040bc', '00000000-0000-4000-8000-0000000040b4') order by id),
  array['https://meet.example.test/b4', 'https://meet.example.test/bc', 'https://meet.example.test/bd'],
  'another coach, a coach whose link ended and the client change nothing');

-- ------------------------------------------------------------------------------- session notes
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select lives_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040b1', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Moved to next week.') $$,
  'the coach writes a note on their session (a cancelled one too)');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040b1', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Again.') $$,
  '23505', null, 'one note per session');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040be', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Forged.') $$,
  '42501', null, 'not on another coach''s session');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040ba', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Forged.') $$,
  '23503', null, 'nor naming another client than the session''s');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040bb', '00000000-0000-4000-8000-0000000040d0', '00000000-0000-4000-8000-0000000040a6', 'Forged.') $$,
  '42501', null, 'nor in another coach''s name');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040ba', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a2', E' \n') $$,
  '23514', null, 'a note isn''t blank');
update public.session_notes set body = 'Went very well.' where session_id = '00000000-0000-4000-8000-0000000040b2';
reset role;
select is((select array[body, updated_at::text] from public.session_notes where session_id = '00000000-0000-4000-8000-0000000040b2'),
  array['Went very well.', now()::text],
  'the coach edits a note (stamped)');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a1', 'aal2');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040b4', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', 'Mine?') $$,
  '42501', null, 'a client writes no note');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select lives_ok($$ delete from public.session_notes where session_id = '00000000-0000-4000-8000-0000000040b1' $$, 'the coach deletes their note');
reset role;
select is((select count(*) from public.session_notes where session_id = '00000000-0000-4000-8000-0000000040b1'), 0::bigint, '(gone)');

-- ------------------------------------------------------------------------- the link changes
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select public.set_client_status('00000000-0000-4000-8000-0000000040a4', 'ended');
select public.set_client_status('00000000-0000-4000-8000-0000000040a5', 'withdrawn');
select public.set_client_status('00000000-0000-4000-8000-0000000040a1', 'paused');
reset role;
select is(array(select id::text || ' ' || status from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a4' order by id),
  array['00000000-0000-4000-8000-0000000040b5 cancelled', '00000000-0000-4000-8000-0000000040b6 cancelled', '00000000-0000-4000-8000-0000000040b7 completed', '00000000-0000-4000-8000-0000000040b8 scheduled'],
  'ending coaching cancels the sessions still to come, Calendly''s too; not those under way or over');
select is((select status from public.sessions where id = '00000000-0000-4000-8000-0000000040b9'), 'cancelled', 'withdrawing an invite cancels its sessions');
select is((select status from public.sessions where id = '00000000-0000-4000-8000-0000000040b4'), 'scheduled', 'pausing keeps them');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
select is((select count(*) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a4') + (select count(*) from public.session_notes where client_id = '00000000-0000-4000-8000-0000000040a4'),
  6::bigint, 'the coach still reads an ended link''s sessions and notes');
select is((select count(*) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a5') + (select count(*) from public.session_notes where client_id = '00000000-0000-4000-8000-0000000040a5'),
  0::bigint, 'and nothing of a withdrawn invite''s');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', now() + interval '1 day', now() + interval '1 day 1 hour') $$, '42501', null,
  'an ended link takes no new sessions');
update public.sessions set status = 'completed' where id = '00000000-0000-4000-8000-0000000040b8';
update public.session_notes set body = 'Changed.' where session_id = '00000000-0000-4000-8000-0000000040b7';
delete from public.session_notes where session_id = '00000000-0000-4000-8000-0000000040b7';
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040b8', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a4', 'Late.') $$,
  '42501', null, 'nor notes');
reset role;
select is((select array[s.status, n.body] from public.sessions s, public.session_notes n where s.id = '00000000-0000-4000-8000-0000000040b8' and n.session_id = '00000000-0000-4000-8000-0000000040b7'),
  array['scheduled', 'E''s last.'], 'and its sessions and notes are read-only');

-- ----------------------------------------------------------------- the link goes, its notes go
select set_config('role', 'service_role', true);
delete from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a3';
reset role;
select is(array(select status || ' ' || (link_deleted_at is not null) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a3' order by starts_at),
  array['scheduled true', 'cancelled true'],
  'deleting an open invite cancels its sessions still to come and takes them all out of the coach''s sight');
insert into public.coach_clients (coach_id, client_id) values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040c0', 'aal2');
insert into public.sessions (coach_id, client_id, starts_at, ends_at)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3', now() + interval '5 days', now() + interval '5 days 50 minutes');
select is((select count(*) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a3'), 1::bigint,
  'a new invite to the same person starts clean: the old link''s sessions don''t come back');
select throws_ok($$ insert into public.session_notes (session_id, coach_id, client_id, body) values ('00000000-0000-4000-8000-0000000040bd', '00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a3', 'Old.') $$,
  '42501', null, 'nor can the coach write a note on one of them');
update public.sessions set meeting_url = 'https://meet.example.test/again' where id = '00000000-0000-4000-8000-0000000040bd';
reset role;
select is((select meeting_url from public.sessions where id = '00000000-0000-4000-8000-0000000040bd'), 'https://meet.example.test/bd',
  'or change one');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000040a3', 'aal1');
select is((select count(*) from public.sessions), 3::bigint, 'the client keeps them all');
reset role;
delete from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040c0' and client_id = '00000000-0000-4000-8000-0000000040a5';
select is(array[(select count(*) from public.session_notes where client_id = '00000000-0000-4000-8000-0000000040a5'),
                 (select count(*) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a5')], array[0, 1]::bigint[],
  'deleting an invite deletes the coach''s notes on its sessions; the sessions stay');
delete from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000040d0' and client_id = '00000000-0000-4000-8000-0000000040a1';
select is(array(select session_id from public.session_notes where client_id = '00000000-0000-4000-8000-0000000040a1' order by session_id), array['00000000-0000-4000-8000-0000000040b2']::uuid[],
  'purging an ended link deletes that coach''s notes only');
select is((select link_deleted_at is not null from public.sessions where id = '00000000-0000-4000-8000-0000000040bc'), true,
  'and takes its sessions out of that coach''s sight');

-- ----------------------------------------------------------------------- download my data
-- As the owner with A's token (export_my_data reads only the caller's rows), so the answer can be
-- compared with every session of A's.
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000040a1', 'role', 'authenticated')::text, true);
select is(array(select (s ->> 'id')::uuid from jsonb_array_elements(public.export_my_data() -> 'sessions') s order by 1),
  array(select id from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a1' order by id), 'the client''s download has all their sessions');
select is((select array[jsonb_array_length(x), position('Went very well' in x::text), position('client_generated_id' in x::text)]
             from (select public.export_my_data() -> 'sessions' as x) e), array[6, 0, 0],
  'without the coach''s notes or write ids');
select set_config('request.jwt.claims', null, true);

-- ------------------------------------------------------------------------- the account goes
delete from auth.users where id = '00000000-0000-4000-8000-0000000040a6';
select is((select count(*) from public.sessions where client_id = '00000000-0000-4000-8000-0000000040a6') + (select count(*) from public.session_notes where client_id = '00000000-0000-4000-8000-0000000040a6'),
  0::bigint, 'deleting the client''s account deletes their sessions and the notes on them');

-- ------------------------------------------------------------------- as the owner: constraints
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, source)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now(), now() + interval '1 hour', 'calendly') $$, '23514', null, 'a Calendly booking has its invitee');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, calendly_event_uri)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now(), now() + interval '1 hour', 'https://calendly.example.test/e/z') $$, '23514', null,
  'and a manual session names no Calendly event');
select throws_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, source, calendly_invitee_uri)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now(), now() + interval '1 hour', 'calendly', 'https://calendly.example.test/i/b3') $$, '23505', null,
  'one session per Calendly invitee');
select lives_ok($$ insert into public.sessions (coach_id, client_id, starts_at, ends_at, source, calendly_invitee_uri, rescheduled_from)
  values ('00000000-0000-4000-8000-0000000040c0', '00000000-0000-4000-8000-0000000040a1', now() + interval '9 days', now() + interval '9 days 1 hour', 'calendly', 'https://calendly.example.test/i/z', '00000000-0000-4000-8000-0000000040b4') $$,
  'a reschedule names the booking it replaces');

-- ------------------------------------------------------------------------------- privileges
select is(array(select a.attname::text from pg_attribute a
                 where a.attrelid = 'public.sessions'::regclass and a.attnum > 0 and not a.attisdropped
                   and has_column_privilege('authenticated', a.attrelid, a.attnum, 'insert') order by 1),
  array['client_generated_id', 'client_id', 'coach_id', 'ends_at', 'meeting_url', 'starts_at'],
  'a new session names the people, its write id, the times and the link');
select is(array(select a.attname::text from pg_attribute a
                 where a.attrelid = 'public.sessions'::regclass and a.attnum > 0 and not a.attisdropped
                   and has_column_privilege('authenticated', a.attrelid, a.attnum, 'update') order by 1),
  array['ends_at', 'meeting_url', 'starts_at', 'status'], 'later only its times, link and status change');
select is(array(select a.attname::text from pg_attribute a
                 where a.attrelid = 'public.session_notes'::regclass and a.attnum > 0 and not a.attisdropped
                   and has_column_privilege('authenticated', a.attrelid, a.attnum, 'insert') order by 1),
  array['body', 'client_id', 'coach_id', 'session_id'], 'a note names its session, coach, client and text');
select is(array(select a.attname::text from pg_attribute a
                 where a.attrelid = 'public.session_notes'::regclass and a.attnum > 0 and not a.attisdropped
                   and has_column_privilege('authenticated', a.attrelid, a.attnum, 'update') order by 1),
  array['body'], 'only its text changes');
select table_privs_are('public', 'sessions', 'authenticated', array['SELECT'], 'sessions: read for the API (writes by column)');
select table_privs_are('public', 'session_notes', 'authenticated', array['SELECT', 'DELETE'],
  'session notes: read and delete for the API (writes by column)');
select table_privs_are('public', 'sessions', 'anon', array[]::text[], 'anon has no rights on sessions');
select table_privs_are('public', 'session_notes', 'anon', array[]::text[], 'nor on session notes');
select table_privs_are('public', 'sessions', 'service_role', array[]::text[], 'nor the service role, yet (the sync adds it)');
select table_privs_are('public', 'session_notes', 'service_role', array[]::text[], 'nor on notes');
select policies_are('public', 'sessions', array['sessions_select_self', 'sessions_select_coach', 'sessions_insert_coach',
  'sessions_update_coach'], 'sessions: clients read, coaches read and write, nobody deletes');
select policies_are('public', 'session_notes', array['session_notes_select_coach', 'session_notes_insert_coach',
  'session_notes_update_coach', 'session_notes_delete_coach'], 'session notes have only coach policies');

select * from finish();
rollback;
