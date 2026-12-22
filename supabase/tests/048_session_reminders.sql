-- session-reminders' choice of who is reminded of a session, and when (claim_session_reminders): 24
-- hours before (for the hour) and 1 hour before (until 10 minutes before); the client by email, and by
-- push with Gentle reminders on; the coach by push; only scheduled sessions whose link is there and
-- open; each once per person, kind and session, logged before it is returned, with the person's own
-- local date; a reschedule gets reminders of its own; a limited number a call. Only the service role
-- may call it; pg_cron asks the function to run. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

-- Coach C (a device) and coach Z (none). C's clients: A (active, reminders on, a device), B (paused,
-- reminders off, a device), D (still an invite, no device), E (ended), F, G, H (active), M (Madrid,
-- Spanish, a device). Z's client K (reminders on, no device).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000048' || x)::uuid, x || '@sessrem.example.test'
  from unnest(array['c0', 'c1', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']) x;
insert into public.profiles (id, role, full_name, timezone, locale)
select ('00000000-0000-4000-8000-0000000048' || x)::uuid, r, n, tz, loc
  from (values ('c0', 'coach', 'C', 'Europe/London', 'en'), ('c1', 'coach', 'Z', 'Europe/London', 'en'),
               ('a1', 'client', 'A', 'Europe/London', 'en'), ('a2', 'client', 'B', 'Europe/London', 'en'),
               ('a3', 'client', 'D', 'Europe/London', 'en'), ('a4', 'client', 'E', 'Europe/London', 'en'),
               ('a5', 'client', 'F', 'Europe/London', 'en'), ('a6', 'client', 'G', 'Europe/London', 'en'),
               ('a7', 'client', 'H', 'Europe/London', 'en'), ('a8', 'client', 'M', 'Europe/Madrid', 'es'),
               ('a9', 'client', 'K', 'Europe/London', 'en')) v(x, r, n, tz, loc);
create function pg_temp.id(name text) returns uuid language sql as $$
  select id from public.profiles where full_name = name and id::text like '00000000-0000-4000-8000-0000000048%'
$$;
grant execute on function pg_temp.id(text) to public;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on)
select pg_temp.id(c), pg_temp.id(n), s, '2027-01-01',
       case when s = 'invited' then null else date '2027-01-02' end,
       case when s = 'ended' then date '2027-02-01' end
  from (values ('C', 'A', 'active'), ('C', 'B', 'paused'), ('C', 'D', 'invited'), ('C', 'E', 'ended'),
               ('C', 'F', 'active'), ('C', 'G', 'active'), ('C', 'H', 'active'), ('C', 'M', 'active'),
               ('Z', 'K', 'active')) v(c, n, s);
insert into public.client_settings (client_id, reminders_enabled)
select pg_temp.id(n), n <> 'B' from unnest(array['A', 'B', 'D', 'E', 'F', 'G', 'H', 'M', 'K']) n
on conflict (client_id) do update set reminders_enabled = excluded.reminders_enabled;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.id(n), 'https://fcm.googleapis.com/fcm/send/sessrem-' || n, 'B' || repeat('A', 86), repeat('A', 22)
  from unnest(array['C', 'A', 'B', 'M']) n;

-- Sessions at 10:00 on Wednesday 10 February 2027 (GMT): A, B, D and K scheduled; E's under its ended
-- link; F's cancelled; G's superseded; H's link deleted. M's at 23:30 on the 11th, with a meeting link.
set local session_replication_role = replica;
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, status, link_deleted_at, meeting_url)
select ('00000000-0000-4000-8000-0000000048' || x || 'e')::uuid, pg_temp.id(c), pg_temp.id(n), s::timestamptz,
       s::timestamptz + interval '1 hour', st, case when n = 'H' then timestamptz '2027-02-01' end, u
  from (values ('1', 'C', 'A', '2027-02-10 10:00Z', 'scheduled', null),
               ('2', 'C', 'B', '2027-02-10 10:00Z', 'scheduled', null),
               ('3', 'C', 'D', '2027-02-10 10:00Z', 'scheduled', null),
               ('4', 'C', 'E', '2027-02-10 10:00Z', 'scheduled', null),
               ('5', 'C', 'F', '2027-02-10 10:00Z', 'cancelled', null),
               ('6', 'C', 'G', '2027-02-10 10:00Z', 'superseded', null),
               ('7', 'C', 'H', '2027-02-10 10:00Z', 'scheduled', null),
               ('8', 'C', 'M', '2027-02-11 23:30Z', 'scheduled', 'https://meet.example.test/m'),
               ('9', 'Z', 'K', '2027-02-10 10:00Z', 'scheduled', null)) v(x, c, n, s, st, u);
set local session_replication_role = origin;

-- What a run at `at` claims, as the service role: person, kind, with whom, an email?, devices.
create function pg_temp.claim(at text, max_rows integer default 200) returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  select coalesce(string_agg(format('%s %s %s %s %s', p.full_name, c.kind, c.with_name, (c.email is not null)::text,
                                    jsonb_array_length(c.devices)), '; '
                             order by p.full_name, c.with_name, c.kind), '')
    into out
    from public.claim_session_reminders(at::timestamptz, max_rows) c join public.profiles p on p.id = c.user_id;
  reset role;
  return out;
end $$;
grant execute on function pg_temp.claim(text, integer) to public;
create function pg_temp.forget() returns void language sql as $$
  delete from public.notification_log where user_id::text like '00000000-0000-4000-8000-0000000048%'
$$;

select ok(not has_function_privilege('anon', 'public.claim_session_reminders(timestamptz, integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.claim_session_reminders(timestamptz, integer)', 'execute')
          and has_function_privilege('service_role', 'public.claim_session_reminders(timestamptz, integer)', 'execute'),
  'only the service role claims session reminders');
select ok(not has_function_privilege('service_role', 'app.call_session_reminders()', 'execute')
          and not has_function_privilege('authenticated', 'app.call_session_reminders()', 'execute'),
  'only pg_cron (as owner) asks the function to run');
select is((select schedule from cron.job where jobname = 'session-reminders'), '7,22,37,52 * * * *',
  'it runs every 15 minutes, between send-reminders'' runs');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('C'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$ select * from public.claim_session_reminders('2027-02-09 10:07Z') $$, '42501', null,
  'the coach can''t call it, even at AAL2');
reset role;

-- 24 hours before.
select is(pg_temp.claim('2027-02-09 09:59Z'), '', 'a minute before the 24-hour window: nothing');
select is(pg_temp.claim('2027-02-09 10:07Z'),
  'A session_24h C true 1; B session_24h C true 0; C session_24h A false 1; C session_24h B false 1; '
  || 'C session_24h D false 1; D session_24h C true 0; K session_24h Z true 0',
  'in the window: each client by email, A by push too (B has reminders off, D and K no device); the coach '
  || 'by push for each; nobody for E (ended link), F (cancelled), G (superseded), H (link deleted); not Z (no device)');
select is((select count(*) from public.notification_log
            where user_id::text like '00000000-0000-4000-8000-0000000048%' and kind = 'session_24h'),
  7::bigint, 'each logged before it is returned');
select is(pg_temp.claim('2027-02-09 10:22Z'), '', 'the next run sends nothing again');
select pg_temp.forget();
select is(pg_temp.claim('2027-02-09 11:00Z'), '', 'from 23 hours before: nothing (the window has passed)');
select is((select count(*)::integer from public.claim_session_reminders('2027-02-09 10:59Z')), 7,
  'a run late in the hour still sends');

-- 1 hour before.
select is(pg_temp.claim('2027-02-10 08:59Z'), '', 'a minute before the 1-hour window: nothing');
select is(pg_temp.claim('2027-02-10 09:50Z'), '', '10 minutes before: too late, nothing');
select is(pg_temp.claim('2027-02-10 09:49Z'),
  'A session_1h C true 1; B session_1h C true 0; C session_1h A false 1; C session_1h B false 1; '
  || 'C session_1h D false 1; D session_1h C true 0; K session_1h Z true 0',
  'until 10 minutes before, the same people get the 1-hour reminder');
select is(pg_temp.claim('2027-02-10 09:07Z'), '', 'once: an earlier run time changes nothing');

-- Their own local date, and what the sender gets.
select is(pg_temp.claim('2027-02-10 23:37Z'), 'C session_24h M false 1; M session_24h C true 1',
  'M''s 24-hour reminder');
select is((select string_agg(format('%s %s', p.full_name, l.local_date), ', ' order by p.full_name)
             from public.notification_log l join public.profiles p on p.id = l.user_id
            where l.ref_id = '00000000-0000-4000-8000-00000000488e'),
  'C 2027-02-10, M 2027-02-11', 'logged on each person''s own date (00:37 in Madrid, 23:37 in London)');
select pg_temp.forget();
create function pg_temp.fields() returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  select string_agg(format('%s %s %s %s %s %s', c.role, c.locale, c.timezone, (c.starts_at = '2027-02-11 23:30Z')::text,
                           c.meeting_url, coalesce(c.email, 'no email')), '; ' order by c.role)
    into out from public.claim_session_reminders('2027-02-10 23:37Z') c;
  reset role;
  return out;
end $$;
select is(pg_temp.fields(),
  'client es Europe/Madrid true https://meet.example.test/m a8@sessrem.example.test; '
  || 'coach en Europe/London true https://meet.example.test/m no email',
  'each comes with role, language, zone, start and meeting link; only the client with an email address');
select is((select string_agg(k, ',' order by k) from public.push_subscriptions ps, jsonb_object_keys(
            jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)) k
            where ps.user_id = pg_temp.id('M')), 'auth,endpoint,id,p256dh', 'the device fields the sender reads');

-- A limited number a call, the rest at the next.
select pg_temp.forget();
select is(pg_temp.claim('2027-02-09 10:07Z', 2), 'A session_24h C true 1; C session_24h A false 1',
  'at most max_rows a call, earliest first');
select is((select count(*)::integer from public.claim_session_reminders('2027-02-09 10:07Z', 1000)), 5,
  'the next call claims the rest');

-- No address and no push: nothing to claim.
select pg_temp.forget();
update auth.users set email = null where id = pg_temp.id('D');
select is(pg_temp.claim('2027-02-09 10:07Z'),
  'A session_24h C true 1; B session_24h C true 0; C session_24h A false 1; C session_24h B false 1; '
  || 'C session_24h D false 1; K session_24h Z true 0',
  'a client with neither an email address nor a device isn''t claimed (the coach still is)');
select is((select count(*) from public.notification_log where user_id = pg_temp.id('D')), 0::bigint,
  'and isn''t logged');

-- A reschedule is a new session with reminders of its own.
select pg_temp.forget();
update auth.users set email = 'a3@sessrem.example.test' where id = pg_temp.id('D');
select pg_temp.claim('2027-02-09 10:07Z');
set local session_replication_role = replica;
update public.sessions set status = 'superseded' where id = '00000000-0000-4000-8000-00000000481e';
insert into public.sessions (id, coach_id, client_id, starts_at, ends_at, rescheduled_from)
values ('00000000-0000-4000-8000-0000000048a1', pg_temp.id('C'), pg_temp.id('A'), '2027-02-10 10:30Z',
        '2027-02-10 11:30Z', '00000000-0000-4000-8000-00000000481e');
set local session_replication_role = origin;
select is(pg_temp.claim('2027-02-09 10:37Z'), 'A session_24h C true 1; C session_24h A false 1',
  'A''s session moved to 10:30: its 24-hour reminder goes out again, for the new time');
select is(pg_temp.claim('2027-02-10 09:07Z'),
  'B session_1h C true 0; C session_1h B false 1; C session_1h D false 1; D session_1h C true 0; K session_1h Z true 0',
  'the old session gets no more reminders');
select is(pg_temp.claim('2027-02-10 09:37Z'), 'A session_1h C true 1; C session_1h A false 1',
  'the new one gets its 1-hour reminder');

select * from finish();
rollback;
