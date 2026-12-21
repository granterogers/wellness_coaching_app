-- send-reminders' choice of who is due (claim_reminders): the daily reminder in the hour after each
-- client's own reminder time, in their own zone (across a clock change too), never past their
-- midnight, only with practices left and not on a rest day; the weekly reflection on Sunday from
-- 18:00 for a week with something in it, unless written; each with when it expires; only while
-- coaching is active, with health-data consent, Gentle reminders on and a device; never a coach;
-- each claimed once, logged before it is returned, a limited number a call. Only the service role
-- may call it; pg_cron asks the function to run, with the address and secret from Vault. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

-- Coach C. Clients, all due at 08:00 London unless said: L (the one who gets reminders), M (Madrid,
-- 21:30, Spanish), P (paused), E (ended), N (no health consent), O (Gentle reminders off), V (no
-- device), R (rest day on the 11th), D (everything done on the 11th), W (no reminder time),
-- X (due at 06:00, with an old withdrawn `reminders` consent row, which isn't read), I (still an invite).
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000043' || x)::uuid, x || '@remind.example.test'
  from unnest(array['c0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'aa', 'ab', 'ac']) x;
insert into public.profiles (id, role, full_name, timezone, locale, reminder_time)
select ('00000000-0000-4000-8000-0000000043' || x)::uuid, r, n, tz, loc, t::time
  from (values ('c0', 'coach', 'C', 'Europe/London', 'en', '08:00'),
               ('a1', 'client', 'L', 'Europe/London', 'en', '08:00'),
               ('a2', 'client', 'M', 'Europe/Madrid', 'es', '21:30'),
               ('a3', 'client', 'P', 'Europe/London', 'en', '08:00'),
               ('a4', 'client', 'E', 'Europe/London', 'en', '08:00'),
               ('a5', 'client', 'N', 'Europe/London', 'en', '08:00'),
               ('a6', 'client', 'O', 'Europe/London', 'en', '08:00'),
               ('a7', 'client', 'V', 'Europe/London', 'en', '08:00'),
               ('a8', 'client', 'R', 'Europe/London', 'en', '08:00'),
               ('a9', 'client', 'D', 'Europe/London', 'en', '08:00'),
               ('aa', 'client', 'W', 'Europe/London', 'en', null),
               ('ab', 'client', 'X', 'Europe/London', 'en', '06:00'),
               ('ac', 'client', 'I', 'Europe/London', 'en', '08:00')) v(x, r, n, tz, loc, t);
create function pg_temp.id(name text) returns uuid language sql as $$
  select id from public.profiles where full_name = name and id::text like '00000000-0000-4000-8000-0000000043%'
$$;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on)
select pg_temp.id('C'), pg_temp.id(n), s, '2026-12-01',
       case when s = 'invited' then null else date '2026-12-01' end,
       case when s = 'ended' then date '2027-01-05' end
  from (values ('L', 'active'), ('M', 'active'), ('P', 'paused'), ('E', 'ended'), ('N', 'active'), ('O', 'active'),
               ('V', 'active'), ('R', 'active'), ('D', 'active'), ('W', 'active'), ('X', 'active'), ('I', 'invited')) v(n, s);
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id(n), 'health_data', true, '2026-12'
  from unnest(array['L', 'M', 'P', 'E', 'O', 'V', 'R', 'D', 'W', 'X', 'I', 'C']) n;
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('N'), 'health_data', false, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('X'), 'reminders', false, '2026-12');
insert into public.client_settings (client_id, reminders_enabled)
select pg_temp.id(n), n <> 'O' from unnest(array['L', 'M', 'P', 'E', 'N', 'O', 'V', 'R', 'D', 'W', 'X', 'I']) n
on conflict (client_id) do update set reminders_enabled = excluded.reminders_enabled;

-- One practice due every day from 2027-01-01, in a live programme for each client.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
values ('00000000-0000-4000-8000-0000000043f0', pg_temp.id('C'), 'yoga', 'Flow', 'Flujo', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
select ('00000000-0000-4000-8000-0000000043' || substr(x, 1, 1) || 'e')::uuid, pg_temp.id('C'), pg_temp.id(n), 'P',
       '2027-01-01', '2027-12-31', 'active'
  from (values ('1', 'L'), ('2', 'M'), ('3', 'P'), ('4', 'E'), ('5', 'N'), ('6', 'O'), ('7', 'V'), ('8', 'R'), ('9', 'D'),
               ('a', 'W'), ('b', 'X'), ('c', 'I')) v(x, n);
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from)
select ('00000000-0000-4000-8000-0000000043' || substr(p.id::text, 35, 1) || 'd')::uuid, p.id,
       '00000000-0000-4000-8000-0000000043f0', 'daily', '2027-01-01'
  from public.programmes p where p.coach_id = pg_temp.id('C');

-- A device each, except V; the coach has one too.
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.id(n), 'https://fcm.googleapis.com/fcm/send/remind-' || n, 'B' || repeat('A', 86), repeat('A', 22)
  from unnest(array['C', 'L', 'M', 'P', 'E', 'N', 'O', 'R', 'D', 'W', 'X', 'I']) n;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values (pg_temp.id('L'), 'https://fcm.googleapis.com/fcm/send/remind-L2', 'B' || repeat('B', 86), repeat('B', 22));
insert into public.rest_days (client_id, local_date) values (pg_temp.id('R'), '2027-01-11');
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, client_generated_id)
select pg_temp.id('D'), i.id, '2027-01-11', 'Europe/London', 'done', gen_random_uuid()
  from public.programme_items i join public.programmes p on p.id = i.programme_id where p.client_id = pg_temp.id('D');

-- What a run at `at` claims, as the service role: name, kind, local date, language, left, devices.
create function pg_temp.claim(at text) returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  select coalesce(string_agg(format('%s %s %s %s %s %s', p.full_name, c.kind, c.local_date, c.locale, c.left_count,
                                    jsonb_array_length(c.devices)), '; ' order by p.full_name, c.kind), '')
    into out
    from public.claim_reminders(at::timestamptz) c join public.profiles p on p.id = c.user_id;
  reset role;
  return out;
end $$;

-- Who may call it.
select ok(not has_function_privilege('anon', 'public.claim_reminders(timestamptz, integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.claim_reminders(timestamptz, integer)', 'execute')
          and has_function_privilege('service_role', 'public.claim_reminders(timestamptz, integer)', 'execute'),
  'only the service role claims reminders');
select ok(not has_function_privilege('service_role', 'app.call_send_reminders()', 'execute')
          and not has_function_privilege('authenticated', 'app.call_send_reminders()', 'execute'),
  'only pg_cron (as owner) asks the function to run');
select ok(not has_function_privilege('anon', 'app.due_items_core(uuid, date, date, boolean, boolean)', 'execute')
          and not has_function_privilege('service_role', 'app.due_items_core(uuid, date, date, boolean, boolean)', 'execute'),
  'due_items_core: neither anon nor the service role (due_items and claim_reminders use it)');
select is((select schedule from cron.job where jobname = 'send-reminders'), '4,19,34,49 * * * *',
  'it runs every 15 minutes');

-- Monday 11 January 2027 (GMT).
select is(pg_temp.claim('2027-01-11 06:04Z'), 'X daily 2027-01-11 en 1 1',
  'Gentle reminders is the only switch: an old withdrawn reminders consent row doesn''t silence X (DECISIONS 2026-12-16)');
select is(pg_temp.claim('2027-01-11 07:59Z'), '', 'a minute before 08:00 London: nobody');
select is(pg_temp.claim('2027-01-11 08:04Z'), 'L daily 2027-01-11 en 1 2',
  'at 08:04 only L: active, consent, reminders on, a device (both of them), something left; nobody else');
select is((select count(*) from public.notification_log where user_id = pg_temp.id('L') and local_date = '2027-01-11'),
  1::bigint, 'logged before it is returned');
select is(pg_temp.claim('2027-01-11 08:19Z'), '', 'the next run sends nothing again');
select is(pg_temp.claim('2027-01-11 08:59Z'), '', 'nor the last one in the hour');
select is(pg_temp.claim('2027-01-11 20:34Z'), 'M daily 2027-01-11 es 1 1', 'M at 21:34 in Madrid, in Spanish');
select is(pg_temp.claim('2027-01-11 21:30Z'), '', 'and only in that hour');

-- What send-reminders gets for each device: its id, address and keys, nothing else.
create function pg_temp.devices(at text) returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  select string_agg(k, ',' order by k) into out
    from public.claim_reminders(at::timestamptz) c, jsonb_array_elements(c.devices) d, jsonb_object_keys(d) k;
  reset role;
  return out;
end $$;
select is(pg_temp.devices('2027-01-12 20:34Z'), 'auth,endpoint,id,p256dh', 'each device comes with its address and keys only');

-- A late run still sends, inside the hour; not after it.
delete from public.notification_log where user_id = pg_temp.id('L');
select is(pg_temp.claim('2027-01-11 09:01Z'), '', 'past the hour: nothing (the day''s chance has gone)');
select is(pg_temp.claim('2027-01-11 08:58Z'), 'L daily 2027-01-11 en 1 2', 'a run late in the hour still sends');

-- Practices left counts what's not ticked.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, client_generated_id)
values (pg_temp.id('L'), '00000000-0000-4000-8000-00000000431d', '2027-01-12', 'Europe/London', 'partial', gen_random_uuid());
select is(pg_temp.claim('2027-01-12 08:04Z'), 'D daily 2027-01-12 en 1 1; R daily 2027-01-12 en 1 1',
  'a practice done partly counts as done: nothing left for L, no reminder (D and R, done and resting only on the 11th, get theirs)');
insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
values ('00000000-0000-4000-8000-00000000431e', '00000000-0000-4000-8000-0000000043f0', 'daily', '2027-01-13'),
       ('00000000-0000-4000-8000-00000000431e', '00000000-0000-4000-8000-0000000043f0', 'weekdays', '2027-01-13');
select is(pg_temp.claim('2027-01-13 08:04Z'), 'D daily 2027-01-13 en 1 1; L daily 2027-01-13 en 3 2; R daily 2027-01-13 en 1 1',
  'three practices left, said as three');

-- Across the clock change (Sunday 28 March 2027, 01:00 GMT → 02:00 BST): 08:00 BST is 07:00 Z.
select is(pg_temp.claim('2027-03-29 06:59Z'), '', 'the day after the change: 07:59 BST is too early');
select is(pg_temp.claim('2027-03-29 07:04Z'), 'D daily 2027-03-29 en 1 1; L daily 2027-03-29 en 3 2; R daily 2027-03-29 en 1 1',
  'and 08:04 BST sends');
select is(pg_temp.claim('2027-03-28 07:04Z'), 'D daily 2027-03-28 en 1 1; L daily 2027-03-28 en 2 2; R daily 2027-03-28 en 1 1',
  'on the day itself too (a Sunday: weekdays off)');

-- A reminder time in the night of the change that doesn't exist (01:30 London on 28 March) still
-- sends once, an hour later in clock terms.
update public.profiles set reminder_time = '01:30' where id = pg_temp.id('W');
select is(pg_temp.claim('2027-03-28 01:34Z'), 'W daily 2027-03-28 en 1 1', 'a reminder time skipped by the clock change still sends');
select is(pg_temp.claim('2027-03-28 02:04Z'), '', 'once');
-- When the clock goes back (31 October), 01:30 comes twice: it sends once, the second time.
select is(pg_temp.claim('2027-10-31 00:34Z'), '', 'a reminder time that comes twice: not the first time (BST)');
select is(pg_temp.claim('2027-10-31 01:34Z'), 'W daily 2027-10-31 en 1 1', 'but the second (GMT), once');

-- Weekly reflection: Sunday 17 January from 18:00 London, unless written.
update public.profiles set reminder_time = null where id = pg_temp.id('W');
-- A week whose programme the coach ended on Wednesday still had something in it.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
values ('00000000-0000-4000-8000-0000000043fe', pg_temp.id('C'), pg_temp.id('W'), 'Old', '2026-12-14', '2026-12-16', 'ended');
insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
values ('00000000-0000-4000-8000-0000000043fe', '00000000-0000-4000-8000-0000000043f0', 'daily', '2026-12-14');
select is(pg_temp.claim('2026-12-20 18:04Z'), 'W reflection 2026-12-20 en 0 1',
  'a week whose programme ended mid-week still gets its reflection reminder');
select is(pg_temp.claim('2027-01-17 16:59Z'), '', 'not before 18:00 on Sunday (17:59 in Madrid)');
select is(pg_temp.claim('2026-12-27 18:04Z'), '', 'nor for a week with nothing due in it (the programmes start in January)');
insert into public.reflections (client_id, week_start, mood) values (pg_temp.id('M'), '2027-01-11', 4);
select is(pg_temp.claim('2027-01-17 18:04Z'),
  'D reflection 2027-01-17 en 0 1; L reflection 2027-01-17 en 0 2; R reflection 2027-01-17 en 0 1; W reflection 2027-01-17 en 0 1; X reflection 2027-01-17 en 0 1',
  'at 18:04 every client who may get reminders and hasn''t written the week''s reflection (M has; W needs no reminder time)');
select is(pg_temp.claim('2027-01-17 18:19Z'), '', 'once');
select is(pg_temp.claim('2027-01-18 18:04Z'), '', 'and only on Sunday');

-- Withdrawing health-data consent stops them; agreeing again brings them back.
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('L'), 'health_data', false, '2026-12');
select is(pg_temp.claim('2027-01-14 08:04Z'), 'D daily 2027-01-14 en 1 1; R daily 2027-01-14 en 1 1',
  'L withdrew health-data consent: no reminder (logging is paused)');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('L'), 'health_data', true, '2026-12');
select is(pg_temp.claim('2027-01-14 08:19Z'), 'L daily 2027-01-14 en 3 2', 'and agreeing again brings them back');

-- A run with its clock far ahead finds nothing of today's to claim again, and clears nothing.
do $$ begin perform pg_temp.claim('2099-01-01 00:00Z'); end $$;
select is(pg_temp.claim('2027-01-14 08:34Z'), '', 'a run with a clock far ahead doesn''t clear the log (nothing sent twice)');

-- Each comes with when it stops being true: two hours on, or the client's midnight if sooner; the
-- reflection at the end of Sunday.
create function pg_temp.expiry(at text) returns text language plpgsql as $$
declare
  out text;
begin
  set local role service_role;
  select string_agg(format('%s %s %s', p.full_name, c.kind, to_char(c.expires_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')),
                    '; ' order by p.full_name, c.kind)
    into out
    from public.claim_reminders(at::timestamptz) c join public.profiles p on p.id = c.user_id;
  reset role;
  return out;
end $$;
select is(pg_temp.expiry('2027-01-15 08:04Z'),
  'D daily 2027-01-15 10:04; L daily 2027-01-15 10:04; R daily 2027-01-15 10:04', 'a daily reminder keeps for two hours');
update public.profiles set reminder_time = '23:30' where id = pg_temp.id('M');
select is(pg_temp.expiry('2027-01-15 22:34Z'), 'M daily 2027-01-15 23:00', 'or until midnight (in Madrid), if sooner');
select is(pg_temp.expiry('2027-01-24 18:04Z'),
  'D reflection 2027-01-25 00:00; L reflection 2027-01-25 00:00; R reflection 2027-01-25 00:00; W reflection 2027-01-25 00:00; X reflection 2027-01-25 00:00',
  'the reflection keeps until Sunday ends');

-- Never past the client's midnight: a reminder at 23:45 has only its quarter of an hour.
update public.profiles set reminder_time = '23:45' where id = pg_temp.id('M');
select is(pg_temp.claim('2027-01-16 23:04Z'), '', 'at 00:04 in Madrid, yesterday''s reminder isn''t sent');
select is(pg_temp.claim('2027-01-16 22:49Z'), 'M daily 2027-01-16 es 1 1', 'at 23:49 it was');
update public.profiles set reminder_time = '23:52' where id = pg_temp.id('M');
select is(pg_temp.claim('2027-01-19 22:49Z'), 'M daily 2027-01-19 es 1 1',
  'a time after 23:45 (23:52) counts as 23:45, so a run before midnight still sends it');

-- At most max_rows a call (at least one); reminders already claimed don't use up the limit.
create function pg_temp.claimed(at text, n integer) returns integer language plpgsql as $$
declare
  out integer;
begin
  set local role service_role;
  select count(*) into out from public.claim_reminders(at::timestamptz, n);
  reset role;
  return out;
end $$;
select is(array[pg_temp.claimed('2027-01-31 18:04Z', 2), pg_temp.claimed('2027-01-31 18:05Z', 0),
                pg_temp.claimed('2027-01-31 18:06Z', 5), pg_temp.claimed('2027-01-31 18:07Z', 5)],
  array[2, 1, 2, 0], 'five due, claimed two, then one (a limit of 0 means 1), then the last two, then none');

-- Nothing for a programme that isn't live, and the log keeps only what's still needed.
select is(pg_temp.claim('2028-01-10 08:04Z'), '', 'after the programme ends: no daily reminder');
insert into public.notification_log (user_id, kind, local_date, ref_id, sent_at) values
  (pg_temp.id('N'), 'daily', '2026-01-01', null, now() - interval '15 days'),
  (pg_temp.id('N'), 'daily', '2026-01-02', null, now() - interval '13 days'),
  (pg_temp.id('N'), 'session_1h', '2026-01-03', gen_random_uuid(), now() - interval '31 days'),
  (pg_temp.id('N'), 'session_1h', '2026-01-04', gen_random_uuid(), now() - interval '29 days');
do $$ begin perform pg_temp.claim('2027-03-01 12:00Z'); end $$;
select is((select array_agg(local_date order by local_date)::text from public.notification_log where user_id = pg_temp.id('N')),
  '{2026-01-02,2026-01-04}',
  'a run clears, by when they were sent, daily and weekly rows over two weeks old and session rows over 30 days old');
select is((select count(*) from public.notification_log where user_id = pg_temp.id('C')), 0::bigint, 'never the coach');

-- The usage panel counts its calls.
set local role service_role;
select lives_ok($$ select public.note_usage('function', 'send-reminders') $$, 'send-reminders'' calls are counted');
reset role;

-- The job asks the function to run only with its address and secret in Vault.
create temp table queued_before as select coalesce(max(id), 0) as id from net.http_request_queue;
do $$ begin perform app.call_send_reminders(); end $$;
select is((select count(*) from net.http_request_queue where id > (select id from queued_before)), 0::bigint,
  'without its address and secret in Vault, the job asks nothing');
do $$ begin
  perform vault.create_secret('https://project.example.test/', 'project_url');
  perform vault.create_secret('a-shared-secret-of-at-least-thirty-two-characters', 'cron_secret');
  perform app.call_send_reminders();
end $$;
select is(
  (select method::text || ' ' || url || ' ' || (headers ->> 'x-cron-secret') from net.http_request_queue
    where id > (select id from queued_before)),
  'POST https://project.example.test/functions/v1/send-reminders a-shared-secret-of-at-least-thirty-two-characters',
  'with them, it posts to the function with the shared secret');

select * from finish();
rollback;
