-- send-reminders' choice of who is due (claim_reminders): the daily reminder in the hour after each
-- client's own reminder time, in their own zone (across a clock change too), only with practices
-- left and not on a rest day; the weekly reflection on Sunday from 18:00 unless written; only while
-- coaching is active, with health-data consent, Gentle reminders on, no withdrawn reminders consent
-- and a device; never a coach; each claimed once, logged before it is returned. Only the service
-- role may call it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- Coach C. Clients, all due at 08:00 London unless said: L (the one who gets reminders), M (Madrid,
-- 21:30, Spanish), P (paused), E (ended), N (no health consent), O (Gentle reminders off), V (no
-- device), R (rest day on the 11th), D (everything done on the 11th), W (no reminder time),
-- X (withdrew the reminders consent), I (still an invite).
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
               ('ab', 'client', 'X', 'Europe/London', 'en', '08:00'),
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
select is((select schedule from cron.job where jobname = 'send-reminders'), '4,19,34,49 * * * *',
  'it runs every 15 minutes');

-- Monday 11 January 2027 (GMT).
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

-- Weekly reflection: Sunday 17 January from 18:00 London, unless written.
update public.profiles set reminder_time = null where id = pg_temp.id('W');
select is(pg_temp.claim('2027-01-17 16:59Z'), '', 'not before 18:00 on Sunday (17:59 in Madrid)');
insert into public.reflections (client_id, week_start, mood) values (pg_temp.id('M'), '2027-01-11', 4);
select is(pg_temp.claim('2027-01-17 18:04Z'),
  'D reflection 2027-01-17 en 0 1; L reflection 2027-01-17 en 0 2; R reflection 2027-01-17 en 0 1; W reflection 2027-01-17 en 0 1',
  'at 18:04 every client who may get reminders and hasn''t written the week''s reflection (M has; W needs no reminder time)');
select is(pg_temp.claim('2027-01-17 18:19Z'), '', 'once');
select is(pg_temp.claim('2027-01-18 18:04Z'), '', 'and only on Sunday');

-- Nothing for a programme that isn't live, and the log keeps only what's still needed.
select is(pg_temp.claim('2028-01-10 08:04Z'), '', 'after the programme ends: no daily reminder');
insert into public.notification_log (user_id, kind, local_date, ref_id, sent_at) values
  (pg_temp.id('L'), 'session_1h', '2027-01-20', gen_random_uuid(), '2027-01-20 10:00Z'),
  (pg_temp.id('L'), 'session_1h', '2027-02-25', gen_random_uuid(), '2027-02-25 10:00Z');
do $$ begin perform pg_temp.claim('2027-03-01 12:00Z'); end $$;
select is((select array_agg(local_date order by local_date)::text from public.notification_log where user_id = pg_temp.id('L')),
  '{2027-02-25}', 'a run clears daily and weekly rows over two weeks old, and session rows over 30 days old');
select is((select count(*) from public.notification_log where user_id = pg_temp.id('C')), 0::bigint, 'never the coach');

select * from finish();
rollback;
