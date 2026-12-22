-- The calendar feed (brief §11): a token of 32 random bytes shown once, only its SHA-256 kept;
-- turned on, renewed and off by the client alone; read only by the ics function (service role),
-- which gets the token's client's own sessions to come and recent, nothing else. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000047a1', 'a@feed.example.test'),
  ('00000000-0000-4000-8000-0000000047a2', 'b@feed.example.test'),
  ('00000000-0000-4000-8000-0000000047c0', 'c@feed.example.test'),
  ('00000000-0000-4000-8000-0000000047d0', 'd@feed.example.test');
insert into public.profiles (id, role, full_name, locale) values
  ('00000000-0000-4000-8000-0000000047a1', 'client', 'A', 'es'),
  ('00000000-0000-4000-8000-0000000047a2', 'client', 'B', 'en'),
  ('00000000-0000-4000-8000-0000000047c0', 'coach', 'C', 'en'),
  ('00000000-0000-4000-8000-0000000047d0', 'coach', 'D', 'en');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000047c0', '00000000-0000-4000-8000-0000000047a1', 'active', now() - interval '200 days', current_date - 190),
  ('00000000-0000-4000-8000-0000000047c0', '00000000-0000-4000-8000-0000000047a2', 'active', now() - interval '200 days', current_date - 190);
-- A's coaching with D ended five days ago.
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000047d0', '00000000-0000-4000-8000-0000000047a1', 'ended', now() - interval '400 days', current_date - 390,
   current_date - 5, now() - interval '5 days');

-- Sessions n (uuid ...0047 + n): A's with C unless said, at now() + `at`.
create function pg_temp.sid(n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8047-' || lpad(n::text, 12, '0'))::uuid $$;
grant execute on function pg_temp.sid(int) to public;
create function pg_temp.sess(n int, at interval, st text default 'scheduled', who text default '47a1',
                             coach text default '47c0', moved_from int default null) returns void
language sql as $$
  insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status, source, meeting_url, rescheduled_from)
  values (pg_temp.sid(n), ('00000000-0000-4000-8000-00000000' || coach)::uuid, ('00000000-0000-4000-8000-00000000' || who)::uuid,
          now() + at, now() + at + interval '50 minutes', st, 'manual',
          case when n = 1 then 'https://meet.example.test/a' end, pg_temp.sid(moved_from))
$$;
-- The sessions_guard refuses to write a session already past as scheduled, so past ones go in as
-- the owner with the guards off for this transaction only.
set local session_replication_role = replica;
select pg_temp.sess(1, interval '3 days');                                   -- in
select pg_temp.sess(2, interval '-30 days', 'completed');                    -- in: recent
select pg_temp.sess(3, interval '-100 days', 'completed');                   -- out: too old
select pg_temp.sess(4, interval '5 days', 'cancelled');                      -- out
select pg_temp.sess(5, interval '6 days', 'superseded');                     -- out, moved to 6, then 7
select pg_temp.sess(6, interval '7 days', 'superseded', moved_from => 5);
select pg_temp.sess(7, interval '8 days', moved_from => 6);                  -- in, as 5
select pg_temp.sess(8, interval '-10 days', 'completed', coach => '47d0');   -- in: another coach's, coaching since ended
select pg_temp.sess(9, interval '4 days', who => '47a2');                    -- B's
select pg_temp.sess(10, interval '-90 days -20 minutes', 'completed');       -- in: ends 30 minutes inside 90 days
select pg_temp.sess(11, interval '-90 days -60 minutes', 'completed');       -- out: ended 10 minutes before
select pg_temp.sess(12, interval '-20 days', 'completed');                   -- in: completed, then
select pg_temp.sess(13, interval '-19 days', moved_from => 12);              -- a booking naming it: its own UID
set local session_replication_role = origin;

create function pg_temp.login(who uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
end $$;
create function pg_temp.try(stmt text, who uuid) returns text language plpgsql as $$
begin
  reset role;
  if who is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform pg_temp.login(who);
  end if;
  execute stmt;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end $$;
grant execute on function pg_temp.login(uuid) to public;
grant execute on function pg_temp.try(text, uuid) to public;
-- The feed a token gives the ics function: 'locale: uid-number, ...' in order, or 'none'.
create function pg_temp.feed(token text) returns text language plpgsql as $$
declare got jsonb;
begin
  set local role service_role;
  got := public.calendar_feed(token);
  reset role;
  if got is null then return 'none'; end if;
  return (got ->> 'locale') || ':' || coalesce((select string_agg(' ' || right(e ->> 'uid', 2)::int, ',' order by i)
                                                  from jsonb_array_elements(got -> 'sessions') with ordinality x (e, i)), '');
end $$;
grant execute on function pg_temp.feed(text) to public;
create function pg_temp.feed_json(token text) returns jsonb language plpgsql as $$
declare got jsonb;
begin
  set local role service_role;
  got := public.calendar_feed(token);
  reset role;
  return got;
end $$;
grant execute on function pg_temp.feed_json(text) to public;
create table pg_temp.tokens (who text primary key, token text);
grant all on pg_temp.tokens to public;

select ok(not has_table_privilege('authenticated', 'public.calendar_feeds', 'select')
          and not has_table_privilege('anon', 'public.calendar_feeds', 'select')
          and not has_table_privilege('service_role', 'public.calendar_feeds', 'select')
          and not has_table_privilege('authenticated', 'public.calendar_feeds', 'insert')
          and not has_table_privilege('authenticated', 'public.calendar_feeds', 'delete'),
  'calendar_feeds: no API role reads or writes the table');
select ok(not has_function_privilege('authenticated', 'public.calendar_feed(text)', 'execute')
          and not has_function_privilege('anon', 'public.calendar_feed(text)', 'execute')
          and has_function_privilege('service_role', 'public.calendar_feed(text)', 'execute'),
  'calendar_feed: the ics function only');
select ok(not has_function_privilege('anon', 'public.create_my_calendar_feed()', 'execute')
          and not has_function_privilege('anon', 'public.revoke_my_calendar_feed()', 'execute')
          and not has_function_privilege('anon', 'public.my_calendar_feed()', 'execute')
          and has_function_privilege('authenticated', 'public.create_my_calendar_feed()', 'execute'),
  'the three feed RPCs: signed-in users only');
select ok(not has_function_privilege('service_role', 'app.calendar_feed_hash(text)', 'execute')
          and not has_function_privilege('authenticated', 'app.calendar_feed_hash(text)', 'execute'),
  'the hash helper is internal');

select is(pg_temp.try('select public.create_my_calendar_feed()', '00000000-0000-4000-8000-0000000047c0'), '42501',
  'a coach has no calendar feed');

select pg_temp.login('00000000-0000-4000-8000-0000000047a1');
insert into pg_temp.tokens values ('a1', public.create_my_calendar_feed());
select ok(public.my_calendar_feed() is not null, 'the client''s feed is on');
reset role;

select ok((select token ~ '^[A-Za-z0-9_-]{43}$' from pg_temp.tokens where who = 'a1'),
  'the token is 43 base64url characters (32 bytes)');
select is((select f.token_hash from public.calendar_feeds f where f.client_id = '00000000-0000-4000-8000-0000000047a1'),
          (select sha256(convert_to(token, 'UTF8')) from pg_temp.tokens where who = 'a1'),
  'only the token''s SHA-256 is stored');
select is((select count(*)::int from public.calendar_feeds f
             join pg_temp.tokens t on position(convert_to(t.token, 'UTF8') in f.token_hash) > 0), 0,
  'and not the token itself');

select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1')), 'es: 10, 2, 12, 13, 8, 1, 5',
  'the feed: the client''s scheduled and recent sessions with any coach, a moved one under its first id, in their language');
select is((select count(distinct e ->> 'uid')::int from jsonb_array_elements(pg_temp.feed_json((select token from pg_temp.tokens where who = 'a1')) -> 'sessions') e),
          7, 'no two events share a UID (a session still shown keeps its own id)');
select is(pg_temp.try(format('select public.calendar_feed(%L)', (select token from pg_temp.tokens where who = 'a1')),
                     '00000000-0000-4000-8000-0000000047a1'), '42501', 'not even the client reads it through the API');

select is((select e from jsonb_array_elements(pg_temp.feed_json((select token from pg_temp.tokens where who = 'a1')) -> 'sessions') e
            where e ->> 'uid' = pg_temp.sid(1)::text),
          jsonb_build_object('uid', pg_temp.sid(1), 'starts_at', (select starts_at from public.sessions where id = pg_temp.sid(1)),
                             'ends_at', (select ends_at from public.sessions where id = pg_temp.sid(1)),
                             'meeting_url', 'https://meet.example.test/a'),
  'each event: its times and joining link, nothing else');
reset role;

select is(pg_temp.feed('not-a-token'), 'none', 'a malformed token gives nothing');
select is(pg_temp.feed(repeat('A', 43)), 'none', 'nor does a well-formed unknown one');
select is(pg_temp.feed(upper((select token from pg_temp.tokens where who = 'a1'))), 'none', 'tokens are matched exactly');

select pg_temp.login('00000000-0000-4000-8000-0000000047a2');
insert into pg_temp.tokens values ('a2', public.create_my_calendar_feed());
reset role;
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a2')), 'en: 9', 'each client''s own feed');

select pg_temp.login('00000000-0000-4000-8000-0000000047a1');
insert into pg_temp.tokens values ('a1-new', public.create_my_calendar_feed());
reset role;
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1')), 'none', 'a new link stops the old one');
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1-new')), 'es: 10, 2, 12, 13, 8, 1, 5', 'and the new one works');

select is(pg_temp.try('select public.revoke_my_calendar_feed()', '00000000-0000-4000-8000-0000000047c0'), 'ok',
  'turning a feed off touches only the caller''s own');
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1-new')), 'es: 10, 2, 12, 13, 8, 1, 5', 'so A''s still works');

-- A session of A's naming one of B's as moved from (no such row can be written today): the chain
-- stays within A's own sessions.
set local session_replication_role = replica;
select pg_temp.sess(20, interval '10 days', 'superseded', who => '47a2');
select pg_temp.sess(21, interval '11 days', moved_from => 20);
set local session_replication_role = origin;
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1-new')), 'es: 10, 2, 12, 13, 8, 1, 5, 21',
  'a reschedule chain never names another client''s session');

select pg_temp.login('00000000-0000-4000-8000-0000000047a1');
select public.revoke_my_calendar_feed();
select ok(public.my_calendar_feed() is null, 'turned off');
reset role;
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a1-new')), 'none', 'and the link gives nothing');

-- Over 500: B's 500 to come and 5 past; the feed keeps the 500 to come.
set local session_replication_role = replica;
insert into public.sessions (coach_id, client_id, starts_at, ends_at, status, source)
select '00000000-0000-4000-8000-0000000047c0', '00000000-0000-4000-8000-0000000047a2',
       now() + make_interval(hours => n * 6), now() + make_interval(hours => n * 6, mins => 50),
       case when n < 0 then 'completed' else 'scheduled' end, 'manual'
  from generate_series(-5, 499) n;
set local session_replication_role = origin;
select is((select jsonb_array_length(pg_temp.feed_json((select token from pg_temp.tokens where who = 'a2')) -> 'sessions')), 500,
  'at most 500 events');
select ok((select min((e ->> 'starts_at')::timestamptz) > now() - interval '1 hour'
             from jsonb_array_elements(pg_temp.feed_json((select token from pg_temp.tokens where who = 'a2')) -> 'sessions') e),
  'the latest: those to come before past ones');
delete from public.sessions where client_id = '00000000-0000-4000-8000-0000000047a2' and id <> pg_temp.sid(9) and id <> pg_temp.sid(20);

update public.sessions set status = 'cancelled' where id = pg_temp.sid(9);
select is(pg_temp.feed((select token from pg_temp.tokens where who = 'a2')), 'en:', 'a feed with no sessions is an empty one, not an unknown one');

delete from auth.users where id = '00000000-0000-4000-8000-0000000047a2';
select is((select count(*)::int from public.calendar_feeds), 0, 'a deleted account takes its feed with it');

select * from finish();
rollback;
