-- 90-day simulation (brief §19.2 layer 11): one client through a full programme, against the real
-- functions, with time moved by hand. A few seconds, so it runs with the other pgTAP files (full
-- lane) rather than in the heavy lane, and test-integrity watches it. Its pure-rules half is
-- src/shared/simulation.test.ts.
--
-- Postgres's guards read the real clock, so the 90 days are a past window, chosen so that a UK clock
-- change falls on day 31 (spring or autumn, by the time of year it runs). Ticks go through
-- record_completion with the client's JWT at their simulated times (the guards allow past days), and
-- the move is saved as the client. Writes whose RPCs take "now" from the clock (the coach's revision,
-- rest days, reflections, the ending) are made as postgres at their simulated time, in the shape
-- those RPCs leave; the client's own write path for rest days and reflections is 030's and 040's to
-- check, not this file's. Every 15 minutes (:04, :19, :34, :49, as the cron job) claim_reminders runs
-- at that time; retention runs at simulated times after the ending. Not simulated: the reminder log's
-- pruning (it goes by the real clock), and which local day a tick falls on (ticks name their day; the
-- shared half checks that).
--
-- What is expected comes from the scenario below and the rules in ARCHITECTURE.md and the brief,
-- worked out here without calling the functions under test.
--
-- The client (Europe/London, reminder at 19:00, push on, consents given) has a 90-day programme:
-- - a morning practice, daily, revised on day 45 at 12:00 London to Monday, Wednesday and Friday (a new
--   version from the day after the latest date on earth then, as revise_programme_item does: day 47);
-- - an evening practice on weekdays.
-- They do the morning one at 08:00 except every 7th day, and the evening one at 18:00 on even days and
-- 21:00 on odd days (so after the reminder); nothing on days 21-25 and 74-75 (gaps); rest days 11, 34
-- and 62; a reflection at 17:00 on Sundays of even ISO weeks; on day 61 at 20:30 London time they move
-- to New York (events after that are New York time).
begin;
-- Local seed only: never against a real database (it would hold real people's reminder rows).
do $$ begin
  if not exists (select 1 from auth.users where id = '11111111-1111-4111-8111-000000000001' and email = 'coach@example.test') then
    raise exception 'the 90-day simulation runs only against the local seed';
  end if;
end $$;
select plan(22);

-- The window: day 1 is 30 days before the latest UK clock change that leaves all 90 days in the past.
create temp table k as
with changes as (
  select d::date as day from generate_series(current_date - 500, current_date - 70, interval '1 day') d
   where ((d::date + time '12:00') at time zone 'Europe/London') - ((d::date + time '12:00') at time zone 'UTC')
      <> (((d::date - 1) + time '12:00') at time zone 'Europe/London') - (((d::date - 1) + time '12:00') at time zone 'UTC'))
select '00000000-0000-4000-8000-0000000090a1'::uuid as client,
       '11111111-1111-4111-8111-000000000001'::uuid as coach,
       '00000000-0000-4000-8000-0000000090b1'::uuid as programme,
       '00000000-0000-4000-8000-0000000090c1'::uuid as item_a1,
       '00000000-0000-4000-8000-0000000090c2'::uuid as item_a2,
       '00000000-0000-4000-8000-0000000090c3'::uuid as item_b,
       max(day) - 30 as day1,
       max(day) as clock_change
  from changes;
-- The move: day 61, 20:30 London.
alter table k add column move_at timestamptz;
update k set move_at = ((day1 + 60) + time '20:30') at time zone 'Europe/London';
grant select on k to public;

-- The zone in effect at an instant, and the instant a local time falls on for a local date (null
-- when that local time didn't happen there: before the move in New York, after it in London).
create function pg_temp.zone_at(t timestamptz) returns text language sql stable
as $$ select case when t < (select move_at from k) then 'Europe/London' else 'America/New_York' end $$;
create function pg_temp.local_instant(d date, h time) returns timestamptz language sql stable
as $$
  select case when ((d + h) at time zone 'Europe/London') < (select move_at from k)
              then (d + h) at time zone 'Europe/London'
              when ((d + h) at time zone 'America/New_York') >= (select move_at from k)
              then (d + h) at time zone 'America/New_York' end
$$;
-- The first cron run at or after an instant.
create function pg_temp.next_run(t timestamptz) returns timestamptz language sql stable
as $$
  select min(r) from (values (0), (1), (2), (3), (4)) v (n),
    lateral (select date_trunc('hour', t) + make_interval(mins => 4 + 15 * v.n) as r) x
   where r >= t
$$;
create function pg_temp.dn(n integer) returns date language sql stable as $$ select (select day1 from k) + n - 1 $$;
grant execute on all functions in schema pg_temp to public;

-- The client, signed in, with everything a reminder needs.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, last_sign_in_at, confirmation_token, recovery_token, email_change,
                        email_change_token_new, email_change_token_current, reauthentication_token, phone_change,
                        phone_change_token)
select '00000000-0000-0000-0000-000000000000', client, 'authenticated', 'authenticated', 'sim-90d@example.test',
       (day1 - 7)::timestamptz, '{"provider":"email","providers":["email"]}', '{}', (day1 - 7)::timestamptz,
       (day1 - 7)::timestamptz, (day1 - 6)::timestamptz, '', '', '', '', '', '', '', ''
  from k;
insert into public.profiles (id, role, full_name, timezone, locale, reminder_time, created_at)
select client, 'client', 'Sim Client', 'Europe/London', 'en', time '19:00', (day1 - 7)::timestamptz from k;
insert into public.client_settings (client_id, rest_days_per_week, reminders_enabled) select client, 2, true from k;
insert into public.consents (user_id, kind, granted, policy_version)
select client, kind, true, '2026-12' from k, unnest(array['health_data', 'voice_notes', 'reminders']) kind;
-- Given when they joined, before the 90 days (logging is open only from consent).
update public.consents set granted_at = (select day1 - 7 from k)::timestamptz where user_id = (select client from k);
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select client, 'https://fcm.googleapis.com/fcm/send/sim-90d', 'B' || repeat('A', 86), repeat('A', 22) from k;
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
select coach, client, 'active', (day1 - 7)::timestamptz, day1 - 6 from k;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
select programme, coach, client, 'Ninety days', day1, day1 + 89, 'active' from k;
insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, time_of_day, sort_order, valid_from)
select item_a1, programme, '22222222-2222-4222-8222-000000000001'::uuid, 'daily', null::smallint[], 'morning', 1, day1 from k
union all
select item_b, programme, '22222222-2222-4222-8222-000000000002'::uuid, 'weekdays', null::smallint[], 'evening', 2, day1 from k;

-- The scenario, as events in time.
create temp table events (at timestamptz not null, kind text not null, item uuid, day date, tz text, done boolean default false);
grant select, update on events to public;
insert into events (at, kind, item, day, tz)
-- Morning practice: 08:00, not every 7th day, not in the gap or on rest days; the version due that day.
select pg_temp.local_instant(pg_temp.dn(n), time '08:00'), 'tick',
       case when n < 47 then (select item_a1 from k) else (select item_a2 from k) end, pg_temp.dn(n),
       pg_temp.zone_at(pg_temp.local_instant(pg_temp.dn(n), time '08:00'))
  from generate_series(1, 90) n
 where n % 7 <> 0 and n not between 21 and 25 and n not in (74, 75, 11, 34, 62)
   and (n < 47 or extract(isodow from pg_temp.dn(n)) in (1, 3, 5))
union all
-- Evening practice: weekdays, 18:00 on even days, 21:00 on odd days.
select pg_temp.local_instant(pg_temp.dn(n), case when n % 2 = 0 then time '18:00' else time '21:00' end), 'tick',
       (select item_b from k), pg_temp.dn(n),
       pg_temp.zone_at(pg_temp.local_instant(pg_temp.dn(n), case when n % 2 = 0 then time '18:00' else time '21:00' end))
  from generate_series(1, 90) n
 where extract(isodow from pg_temp.dn(n)) <= 5 and n not between 21 and 25 and n not in (74, 75, 11, 34, 62)
union all
select pg_temp.local_instant(pg_temp.dn(n), time '07:00'), 'rest', null, pg_temp.dn(n), null
  from unnest(array[11, 34, 62]) n
union all
-- Reflections: Sundays of even ISO weeks, at 17:00, for the week ending that day.
select pg_temp.local_instant(pg_temp.dn(n), time '17:00'), 'reflection', null, pg_temp.dn(n) - 6, null
  from generate_series(1, 90) n
 where extract(isodow from pg_temp.dn(n)) = 7 and extract(week from pg_temp.dn(n))::int % 2 = 0
union all
select (pg_temp.dn(45) + time '12:00') at time zone 'Europe/London', 'revise', null,
       (((pg_temp.dn(45) + time '12:00') at time zone 'Europe/London') at time zone 'Etc/GMT-14')::date + 1, null
union all
select move_at, 'move', null, null, 'America/New_York' from k;

-- The run: every 15 minutes from day 1's first run to the end of day 90 in New York.
create temp table claimed (run_at timestamptz, kind text, local_date date, left_count integer, expires_at timestamptz);
grant select, insert on claimed to public;
do $$
declare
  c uuid := (select client from k);
  t timestamptz;
  e record;
begin
  for t in select generate_series(pg_temp.next_run(pg_temp.dn(1)::timestamp at time zone 'Europe/London'),
                                  (pg_temp.dn(91)::timestamp at time zone 'America/New_York'), interval '15 minutes')
  loop
    for e in select ctid, * from events where not done and at <= t order by at loop
      case e.kind
        when 'tick' then
          perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
          execute 'set local role authenticated';
          if current_user <> 'authenticated' or auth.uid() is distinct from c then
            raise exception 'not running as the client';
          end if;
          perform public.record_completion(e.item, e.day, e.tz, 'done', e.at, gen_random_uuid());
          execute 'reset role';
          perform set_config('request.jwt.claims', '', true);
        when 'rest' then
          insert into public.rest_days (client_id, local_date, created_at) values (c, e.day, e.at);
        when 'reflection' then
          insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values (c, e.day, 4, e.at, e.at);
        when 'revise' then
          -- revise_programme_item's shape: the started version stops, a new one starts.
          update public.programme_items set valid_to = e.day where id = (select item_a1 from k);
          insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, time_of_day, sort_order,
                                              valid_from, replaces)
          select item_a2, programme, '22222222-2222-4222-8222-000000000001', 'specific_days', '{1,3,5}', 'morning', 1, e.day,
                 item_a1 from k;
        when 'move' then
          -- As the client, as the app saves it (Me).
          perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
          execute 'set local role authenticated';
          update public.profiles set timezone = e.tz where id = c;
          execute 'reset role';
          perform set_config('request.jwt.claims', '', true);
      end case;
      update events set done = true where ctid = e.ctid;
    end loop;
    insert into claimed select t, r.kind, r.local_date, r.left_count, r.expires_at
      from public.claim_reminders(t, 1000) r where r.user_id = c;
  end loop;
end
$$;

select is((select count(*) from events where not done), 0::bigint, 'every event of the 90 days was applied');
select results_eq(
  $$ select valid_from, replaces from public.programme_items where id = (select item_a2 from k) $$,
  $$ select pg_temp.dn(47), (select item_a1 from k) $$,
  'scenario self-check: the revision (written here in revise_programme_item''s shape) starts on day 47 and names the version it replaces, which the replaces trigger accepts');

-- Expected: what's due each day, by the cadences (rest days included), and what's done by when.
create temp table due as
select pg_temp.dn(n) as day, n, i.item
  from generate_series(1, 90) n
  cross join lateral (values
    (case when n < 47 then (select item_a1 from k)
          when extract(isodow from pg_temp.dn(n)) in (1, 3, 5) then (select item_a2 from k) end),
    (case when extract(isodow from pg_temp.dn(n)) <= 5 then (select item_b from k) end)) i (item)
 where i.item is not null;
grant select on due to public;

-- Daily reminders: on each day not a rest day, at the first run after 19:00 local, with what is still
-- to do then, when something is.
select bag_eq(
  $$ select local_date, run_at, left_count from claimed where kind = 'daily' $$,
  $$ select d.day, pg_temp.next_run(pg_temp.local_instant(d.day, time '19:00')),
            count(*) filter (where not exists (
              select 1 from events e where e.kind = 'tick' and e.item = d.item and e.day = d.day
                 and e.at <= pg_temp.next_run(pg_temp.local_instant(d.day, time '19:00'))))::int
       from due d
      where d.n not in (11, 34, 62)
      group by d.day
     having count(*) filter (where not exists (
              select 1 from events e where e.kind = 'tick' and e.item = d.item and e.day = d.day
                 and e.at <= pg_temp.next_run(pg_temp.local_instant(d.day, time '19:00')))) > 0 $$,
  'one daily reminder on each day with something left at 19:00 local, never on a rest day, with what was left');

select is((select count(*) from claimed c where c.kind = 'daily'
            and to_char(c.run_at at time zone pg_temp.zone_at(c.run_at), 'HH24:MI') <> '19:04'), 0::bigint,
          'every daily reminder went at 19:04 local, across the clock change and the move');
-- 19:04 London is 19:04 UTC in winter and 18:04 in summer: forward in March, back in October.
select results_eq(
  $$ select extract(hour from (select run_at from claimed c where c.kind = 'daily' and c.local_date < k.clock_change
                                order by c.local_date desc limit 1) at time zone 'UTC')::int,
            extract(hour from (select run_at from claimed c where c.kind = 'daily' and c.local_date > k.clock_change
                                order by c.local_date limit 1) at time zone 'UTC')::int
       from k $$,
  $$ select case when extract(month from clock_change) = 3 then 19 else 18 end,
            case when extract(month from clock_change) = 3 then 18 else 19 end from k $$,
  'either side of the clock change, the reminder moved by an hour in UTC, the right way');
select is((select count(*) from claimed c where c.kind = 'daily' and c.local_date = pg_temp.dn(61)), 1::bigint,
          'the day of the move had one reminder, not one per zone');

-- Reflection reminders: Sundays at the first run after 18:00 local, for a week unwritten by then.
select bag_eq(
  $$ select local_date, run_at from claimed where kind = 'reflection' $$,
  $$ select pg_temp.dn(n), pg_temp.next_run(pg_temp.local_instant(pg_temp.dn(n), time '18:00'))
       from generate_series(1, 90) n
      where extract(isodow from pg_temp.dn(n)) = 7
        and not exists (select 1 from events e where e.kind = 'reflection' and e.day = pg_temp.dn(n) - 6) $$,
  'a reflection reminder on each Sunday of an unwritten week, at 18:04 local');

-- Consistency and progress, as the client reads them.
select set_config('request.jwt.claims', json_build_object('sub', client, 'role', 'authenticated')::text, true) from k;
set local role authenticated;
select results_eq(
  $$ select day, due, done, rest from public.progress_days((select client from k), pg_temp.dn(1), pg_temp.dn(90)) order by day $$,
  $$ select pg_temp.dn(n),
            (select count(*)::int from due d where d.n = s.n),
            (select count(*)::int from events e where e.kind = 'tick' and e.day = pg_temp.dn(s.n)),
            s.n in (11, 34, 62)
       from generate_series(1, 90) s (n) order by 1 $$,
  'progress_days: due, done and rest each of the 90 days');
select results_eq(
  $$ select practised_days, scheduled_days from public.consistency((select client from k), pg_temp.dn(1), pg_temp.dn(90)) $$,
  $$ select count(distinct d.day) filter (where exists (select 1 from events e where e.kind = 'tick' and e.day = d.day))::int,
            count(distinct d.day)::int
       from due d where d.n not in (11, 34, 62) $$,
  'consistency over the 90 days: practised and scheduled days, rest days left out');
reset role;

-- Day 94, a Sunday, at 18:04: a reflection reminder for the week of days 88-94 (the programme's last
-- days, no reflection written) while coaching is open; none once it has ended.
savepoint before_end;
select is((select count(*) from public.claim_reminders(pg_temp.local_instant(pg_temp.dn(94), time '18:04'), 1000) r
            where r.user_id = (select client from k)), 1::bigint, 'while coaching is open, a reflection reminder on day 94');
rollback to savepoint before_end;
-- Coaching ends on day 90 (set_client_status's shape, though its trigger stamps ended_at with the real
-- time; retention reads ends_on); retention then runs at simulated times.
update public.programmes set status = 'ended' where id = (select programme from k);
update public.coach_clients set status = 'ended', ends_on = pg_temp.dn(90) where client_id = (select client from k);
select is((select count(*) from public.claim_reminders(pg_temp.local_instant(pg_temp.dn(94), time '18:04'), 1000) r
            where r.user_id = (select client from k)), 0::bigint, 'once coaching has ended, no reminders (day 94 again)');
-- A refusal only the client's own path gives (as postgres this tick would land): proof the ticks
-- above ran as the client, and that an ended client can't log.
select set_config('request.jwt.claims', json_build_object('sub', client, 'role', 'authenticated')::text, true) from k;
set local role authenticated;
select throws_ok(
  $$ select public.record_completion((select item_a1 from k), pg_temp.dn(22), 'Europe/London', 'done',
                                     pg_temp.local_instant(pg_temp.dn(22), time '09:00'), gen_random_uuid()) $$,
  '23514', null, 'after the ending the client can''t tick, even a day of the gap');
reset role;
select set_config('request.jwt.claims', '', true);
-- Every row about the person: each uuid client_id or user_id column in public and app, and the profile.
create function pg_temp.rows_about(who uuid) returns integer language plpgsql as $$
declare
  c record;
  n integer;
  total integer := (select count(*)::int from public.profiles where id = who)
                 + (select count(*)::int from auth.users where id = who);
begin
  for c in select table_schema, table_name, column_name from information_schema.columns
            where table_schema in ('public', 'app') and column_name in ('client_id', 'user_id') and data_type = 'uuid'
              and (table_schema, table_name) in (select table_schema, table_name from information_schema.tables
                                                  where table_type = 'BASE TABLE') loop
    execute format('select count(*)::int from %I.%I where %I = $1', c.table_schema, c.table_name, c.column_name)
      into n using who;
    total := total + n;
  end loop;
  return total;
end
$$;
create temp table ret as
select (pg_temp.dn(90) + interval '12 months')::date + 1 as due_on;
grant select on ret to public;

select is(
  (select count(*) from app.retention_claim(((select due_on from ret) - 31 + time '21:00') at time zone 'America/New_York', 50) r
    where r.user_id = (select client from k)),
  0::bigint, 'no export reminder 31 days before the account is due, late that evening in New York (already the next day in UTC)');
select results_eq(
  $$ select r.action, r.due_on, r.delete_on
       from app.retention_claim(((select due_on from ret) - 30 + time '03:00') at time zone 'America/New_York', 50) r
      where r.user_id = (select client from k) $$,
  $$ values ('remind'::text, (select due_on from ret), (select due_on from ret)) $$,
  'the export reminder 30 days before, naming the day the account goes');
select lives_ok(
  $$ select app.retention_reminder_sent((select client from k), (select due_on from ret),
                                        ((select due_on from ret) - 30 + time '03:05') at time zone 'America/New_York') $$,
  'the reminder is confirmed once sent');
select ok(exists (select 1 from app.retention_reminders r where r.client_id = (select client from k) and r.sent_at is not null),
          'and the confirmation is stored');
select is(
  (select count(*) from app.retention_claim(((select due_on from ret) - 1 + time '21:00') at time zone 'America/New_York', 50) r
    where r.user_id = (select client from k) and r.action = 'delete'),
  0::bigint, 'the evening before the day in New York (the day already in UTC), the account is not due');
select is(app.retention_delete((select client from k), ((select due_on from ret) - 1 + time '21:00') at time zone 'America/New_York'),
          false, 'nor can it be deleted then');
select results_eq(
  $$ select r.action from app.retention_claim(((select due_on from ret) + time '03:00') at time zone 'America/New_York', 50) r
      where r.user_id = (select client from k) $$,
  $$ values ('delete'::text) $$,
  'on the day (30 days after the confirmed reminder), the account is due to go');
select ok(pg_temp.rows_about((select client from k))
          >= (select count(*) from events where kind in ('tick', 'rest', 'reflection')) + (select count(*) from claimed),
          'before: every tick, rest day, reflection and reminder of the 90 days is a row about the person');
select ok(app.retention_delete((select client from k), ((select due_on from ret) + time '03:00') at time zone 'America/New_York'),
          'on the day, the account is deleted');
-- A statement of its own: the deletion's own statement still sees the rows.
select is(pg_temp.rows_about((select client from k)), 0, 'and every row about the person went with it');

select * from finish(true);
rollback;
