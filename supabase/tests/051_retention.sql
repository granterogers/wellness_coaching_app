-- Retention (brief §15; migration 20270114000000): accounts past 12 months, the export reminder 30
-- days before (claimed, then confirmed sent), and the deletion itself. Every case is its own fake
-- person, judged at chosen times through the app.* functions (the public ones read the clock only);
-- "today" is London's, as the people's own zone, so nothing depends on the hour the test runs.
begin;
select plan(56);

create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/London')::date
$$;
grant execute on function pg_temp.today() to public;
create function pg_temp.person(id uuid, tz text, signed_in boolean, made timestamptz default now() - interval '3 years')
returns void language sql as $$
  insert into auth.users (id, email, last_sign_in_at, created_at)
  values (id, id::text || '@ret.example.test', case when signed_in then made + interval '1 day' end, made);
  insert into public.profiles (id, role, full_name, timezone, created_at)
  values (id, 'client', 'Ret ' || left(id::text, 4), tz, made);
$$;
create function pg_temp.ended(coach uuid, client uuid, ended date) returns void language sql as $$
  insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on)
  values (coach, client, 'ended', ended - 200, ended - 180, ended);
$$;
-- What a run claims at a time, as action:user.
create function pg_temp.claim(at timestamptz) returns setof text language sql as $$
  select action || ':' || coalesce(user_id::text, '') from app.retention_claim(at, 200)
$$;
create function pg_temp.due(who uuid, at timestamptz) returns date language sql as $$
  select due_on from app.retention_plan(at) where client_id = who
$$;
create function pg_temp.deletable(who uuid, at timestamptz) returns boolean language sql as $$
  select deletable from app.retention_plan(at) where client_id = who
$$;
-- Rows anywhere in public or app that name the person (by client_id or user_id), plus the profile.
create function pg_temp.rows_about(who uuid) returns integer language plpgsql as $$
declare
  c record;
  n integer;
  total integer := (select count(*)::int from public.profiles where id = who);
begin
  for c in select table_schema, table_name, column_name from information_schema.columns
            where table_schema in ('public', 'app') and column_name in ('client_id', 'user_id')
              and data_type = 'uuid'
              and (table_schema, table_name) in (select table_schema, table_name from information_schema.tables
                                                  where table_type = 'BASE TABLE') loop
    execute format('select count(*)::int from %I.%I where %I = $1', c.table_schema, c.table_name, c.column_name)
      into n using who;
    total := total + n;
  end loop;
  return total;
end
$$;
create function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;

-- Two coaches (the seeded one, and a second).
insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000005102', 'coach2@ret.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-000000005102', 'coach', 'Coach 2');

-- A: coaching ended 400 days ago, signed in: due already; reminded now.
select pg_temp.person('00000000-0000-4000-8000-0000000051a1', 'Europe/London', true);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051a1', pg_temp.today() - 400);
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values ('00000000-0000-4000-8000-0000000051a1', 'https://fcm.googleapis.com/fcm/send/retention-test',
        'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', 'tBHItJI5svbpez7KI4CCXg');
insert into public.notification_log (user_id, kind, local_date) values ('00000000-0000-4000-8000-0000000051a1', 'daily', pg_temp.today() - 401);
insert into public.coach_notes (coach_id, client_id, body)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051a1', 'note');
-- B: ended 10 days ago, signed in: due a year on.
select pg_temp.person('00000000-0000-4000-8000-0000000051b1', 'Europe/London', true);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051b1', pg_temp.today() - 10);
-- C: an expired link with coach 2 (and a programme from it), coached now by the seeded coach.
select pg_temp.person('00000000-0000-4000-8000-0000000051c1', 'Europe/London', true);
select pg_temp.ended('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000051c1', pg_temp.today() - 500);
insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
values ('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000051c1', 'Old plan',
        pg_temp.today() - 600, pg_temp.today() - 520, 'ended');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051c1', 'active', now() - interval '60 days',
        pg_temp.today() - 59);
-- D: an invite withdrawn, sent 13 months ago, never signed in: goes with no reminder.
select pg_temp.person('00000000-0000-4000-8000-0000000051d1', 'Europe/London', false);
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051d1', 'withdrawn', now() - interval '13 months');
-- E: no link at all (the invite was deleted), never signed in, made 8 days ago; E2 made 3 days ago.
select pg_temp.person('00000000-0000-4000-8000-0000000051e1', 'Europe/London', false, now() - interval '8 days');
select pg_temp.person('00000000-0000-4000-8000-0000000051e2', 'Europe/London', false, now() - interval '3 days');
-- E3: no link, made at a fixed time: due a week of its own days on.
select pg_temp.person('00000000-0000-4000-8000-0000000051e3', 'Europe/London', false, '2026-12-01 12:00 Europe/London');
-- F: sign-in accounts with no profile, 8 and 2 days old.
insert into auth.users (id, email, created_at) values
  ('00000000-0000-4000-8000-0000000051f1', 'f1@ret.example.test', now() - interval '8 days'),
  ('00000000-0000-4000-8000-0000000051f2', 'f2@ret.example.test', now() - interval '2 days');
-- G: two ended links, one expired (coach 2), one 100 days ago: the account waits for the newer.
select pg_temp.person('00000000-0000-4000-8000-0000000051a7', 'Europe/London', true);
select pg_temp.ended('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000051a7', pg_temp.today() - 600);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051a7', pg_temp.today() - 100);
-- K, L: never signed in, due on the same calendar day, in time zones 25 hours apart.
select pg_temp.person('00000000-0000-4000-8000-0000000051b2', 'Pacific/Kiritimati', false);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051b2', date '2025-06-30');
select pg_temp.person('00000000-0000-4000-8000-0000000051b3', 'Pacific/Pago_Pago', false);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000051b3', date '2025-06-30');
-- P: expired link with coach 2 and a paused link now; I: expired link and an open invite now.
select pg_temp.person('00000000-0000-4000-8000-0000000052a1', 'Europe/London', true);
select pg_temp.ended('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000052a1', pg_temp.today() - 500);
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052a1', 'paused', now() - interval '60 days',
        pg_temp.today() - 59);
select pg_temp.person('00000000-0000-4000-8000-0000000052a2', 'Europe/London', false);
select pg_temp.ended('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000052a2', pg_temp.today() - 500);
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052a2', 'invited', now() - interval '2 days');
-- N (never signed in) and R (signed in): ended 2025-03-10, so due 2026-03-11.
select pg_temp.person('00000000-0000-4000-8000-0000000052b1', 'Europe/London', false);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052b1', date '2025-03-10');
select pg_temp.person('00000000-0000-4000-8000-0000000052c1', 'Europe/London', true);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052c1', date '2025-03-10');
-- Q: ended 400 days ago, signed in, with a confirmed reminder for an earlier due day only.
select pg_temp.person('00000000-0000-4000-8000-0000000052d1', 'Europe/London', true);
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052d1', pg_temp.today() - 400);
insert into app.retention_reminders (client_id, due_on, claimed_at, sent_at)
values ('00000000-0000-4000-8000-0000000052d1', pg_temp.today() - 400, now() - interval '200 days', now() - interval '200 days');
-- W1: a withdrawn invite from 13 months ago and a later ended link; W2: a withdrawn invitee who signed in.
select pg_temp.person('00000000-0000-4000-8000-0000000052e1', 'Europe/London', true);
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000052e1', 'withdrawn', now() - interval '13 months');
select pg_temp.ended('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052e1', pg_temp.today() - 100);
select pg_temp.person('00000000-0000-4000-8000-0000000052e2', 'Europe/London', true);
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052e2', 'withdrawn', now() - interval '13 months');

-- W3: an invite sent half an hour after London's midnight (the previous day in UTC), then withdrawn.
select pg_temp.person('00000000-0000-4000-8000-0000000052e3', 'Europe/London', false);
insert into public.coach_clients (coach_id, client_id, status, invited_at)
values ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000052e3', 'withdrawn', '2025-07-01 00:30 Europe/London');
-- Q also has an unconfirmed claim for another due day.
insert into app.retention_reminders (client_id, due_on, claimed_at)
values ('00000000-0000-4000-8000-0000000052d1', pg_temp.today() - 399, now() - interval '100 days');

-- 1. The rules, as the plan sees them.
select is(pg_temp.due('00000000-0000-4000-8000-0000000051b1', now()),
          (pg_temp.today() - 10 + interval '12 months' + interval '1 day')::date,
          'an ended link''s client is due the day after 12 months from its end');
select is(pg_temp.due('00000000-0000-4000-8000-0000000051d1', now()),
          (((now() - interval '13 months') at time zone 'Europe/London')::date + interval '12 months' + interval '1 day')::date,
          'a withdrawn invite''s client is due the day after 12 months from the local day it was sent');
select is(pg_temp.due('00000000-0000-4000-8000-0000000052e3', now()), date '2026-07-02',
          'the invite''s day is the client''s own (sent 1 July in London, 30 June in UTC)');
select ok(not pg_temp.deletable('00000000-0000-4000-8000-0000000051e3', '2026-12-07 23:30 Europe/London')
          and pg_temp.deletable('00000000-0000-4000-8000-0000000051e3', '2026-12-08 00:30 Europe/London'),
          'an account with no link goes on the 7th of its own days after it was made, not before');
select is(pg_temp.due('00000000-0000-4000-8000-0000000052e1', now()),
          (pg_temp.today() - 100 + interval '12 months' + interval '1 day')::date,
          'an expired withdrawn invite beside a later ended link: the later one decides');
select is(pg_temp.due('00000000-0000-4000-8000-0000000051a7', now()),
          (pg_temp.today() - 100 + interval '12 months' + interval '1 day')::date,
          'with two ended links, the later one decides');
select ok(pg_temp.due('00000000-0000-4000-8000-0000000051c1', now() + interval '5 years') is null
          and pg_temp.due('00000000-0000-4000-8000-0000000052a1', now() + interval '5 years') is null
          and pg_temp.due('00000000-0000-4000-8000-0000000052a2', now() + interval '5 years') is null
          and pg_temp.due('11111111-1111-4111-8111-000000000103', now() + interval '5 years') is null,
          'an active, paused or invited link beside an expired one keeps the client from ever being due');
select is((select count(*)::int from app.retention_plan(now() + interval '20 years') pl
            join public.profiles p on p.id = pl.client_id where p.role <> 'client'), 0,
          'the coach is never in the plan');
select ok(pg_temp.deletable('00000000-0000-4000-8000-0000000051b2', '2026-07-01 00:30+14')
          and not pg_temp.deletable('00000000-0000-4000-8000-0000000051b3', '2026-07-01 00:30+14'),
          'due on the client''s own calendar day: Kiritimati''s 1 July comes a day before Pago Pago''s');
select ok(not pg_temp.deletable('00000000-0000-4000-8000-0000000052b1', '2026-03-10 23:30 Europe/London')
          and pg_temp.deletable('00000000-0000-4000-8000-0000000052b1', '2026-03-11 00:30 Europe/London'),
          'with no reminder needed, an account goes on its due day, not the evening before');
select is(pg_temp.deletable('00000000-0000-4000-8000-0000000052c1', now()), false,
          'someone who signed in and was never reminded may not go (false, not unknown)');

-- 2. R: the reminder from 30 days before the due day, never 31; confirmed, the account goes 30 days on.
select ok('remind:00000000-0000-4000-8000-0000000052c1' not in (select * from pg_temp.claim('2026-02-08 12:00 Europe/London')),
          'no reminder 31 days before the due day');
select ok('remind:00000000-0000-4000-8000-0000000052c1' in (select * from pg_temp.claim('2026-02-09 00:30 Europe/London')),
          'the reminder 30 days before');
select is(pg_temp.deletable('00000000-0000-4000-8000-0000000052c1', '2026-05-01 12:00 Europe/London'), false,
          'a claimed reminder never confirmed sent lets nobody go');
select lives_ok($$ select app.retention_reminder_sent('00000000-0000-4000-8000-0000000052c1', '2026-03-11',
                                                       '2026-02-09 00:31 Europe/London') $$,
                'the send is confirmed');
select ok(not pg_temp.deletable('00000000-0000-4000-8000-0000000052c1', '2026-03-10 23:30 Europe/London')
          and pg_temp.deletable('00000000-0000-4000-8000-0000000052c1', '2026-03-11 00:30 Europe/London'),
          'and the account may go on the 30th local day after it, not the evening before');
select lives_ok($$ select public.claim_reminders() $$, 'the daily reminders'' clean-up runs');
select ok(pg_temp.deletable('00000000-0000-4000-8000-0000000052c1', now()),
          'and leaves the retention reminder in place');

-- 3. Now: reminders to A, Q (whose only reminder was for an earlier due day) and W2; the accounts
-- that need none, and R, go.
create temp table run1 as select * from app.retention_claim(now(), 200);
select set_eq($$ select action || ':' || coalesce(user_id::text, '') from run1 $$,
  array['remind:00000000-0000-4000-8000-0000000051a1', 'remind:00000000-0000-4000-8000-0000000052d1',
        'remind:00000000-0000-4000-8000-0000000052e2',
        'delete:00000000-0000-4000-8000-0000000051d1', 'delete:00000000-0000-4000-8000-0000000051e1',
        'delete:00000000-0000-4000-8000-0000000051f1', 'delete:00000000-0000-4000-8000-0000000051b2',
        'delete:00000000-0000-4000-8000-0000000051b3', 'delete:00000000-0000-4000-8000-0000000052b1',
        'delete:00000000-0000-4000-8000-0000000052c1', 'delete:00000000-0000-4000-8000-0000000051e3',
        'delete:00000000-0000-4000-8000-0000000052e3'],
  'now: three reminders, and the accounts that may go');
select is((select concat_ws(',', email, locale, name, due_on, delete_on) from run1
            where user_id = '00000000-0000-4000-8000-0000000051a1'),
          concat_ws(',', '00000000-0000-4000-8000-0000000051a1@ret.example.test', 'en', 'Ret 0000',
                    (pg_temp.today() - 400 + interval '12 months' + interval '1 day')::date, pg_temp.today() + 30),
          'the reminder carries the address, language, name, due day and the day it will happen (30 days on)');
select ok(exists (select 1 from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000051c1'
                     and coach_id = '00000000-0000-4000-8000-000000005102')
          and (select count(*) from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000051a7') = 2,
          'a client who stays keeps their expired links (nothing about them is deleted)');
select pg_temp.as_user('00000000-0000-4000-8000-0000000051c1');
set local role authenticated;
select is((select count(*)::int from public.programmes), 1, 'and still reads the programme from one');
reset role;
select is_empty($$ select c from pg_temp.claim(now() + interval '5 hours') c where c like 'remind:%' $$,
  'a run within 6 hours claims no reminder again');
select is(pg_temp.deletable('00000000-0000-4000-8000-0000000051a1', now() + interval '60 days'), false,
          'an unconfirmed claim lets nobody go');
select is(app.retention_delete('00000000-0000-4000-8000-0000000052e2', now() + interval '60 days'), false,
          'and retention_delete refuses a signed-in account not reminded');
select app.retention_reminder_sent('00000000-0000-4000-8000-0000000052e2', d.due_on, now() + interval '1 minute')
  from run1 d where d.user_id = '00000000-0000-4000-8000-0000000052e2';

-- 4. A claim never confirmed is claimed again 6 hours on (the next day's run sends it again).
select ok('remind:00000000-0000-4000-8000-0000000051a1' in (select * from pg_temp.claim(now() + interval '7 hours')),
          'an unconfirmed claim is claimed again 6 hours on');
select lives_ok($$ select app.retention_reminder_sent('00000000-0000-4000-8000-0000000051a1',
  (pg_temp.today() - 400 + interval '12 months' + interval '1 day')::date, now() + interval '7 hours') $$,
  'then confirmed');
create temp table a_sent as
select (sent_at at time zone 'Europe/London')::date as d from app.retention_reminders
 where client_id = '00000000-0000-4000-8000-0000000051a1' and sent_at is not null;
grant select on a_sent to public;
select ok(not pg_temp.deletable('00000000-0000-4000-8000-0000000051a1', ((select d from a_sent) + 29 + time '23:30') at time zone 'Europe/London')
          and pg_temp.deletable('00000000-0000-4000-8000-0000000051a1', ((select d from a_sent) + 30 + time '00:30') at time zone 'Europe/London'),
          'A goes on the 30th local day after the confirmed reminder, not the evening before');
select is_empty($$ select c from pg_temp.claim(now() + interval '40 days') c
                    where c = 'remind:00000000-0000-4000-8000-0000000051a1' $$,
  'a confirmed reminder is never claimed again');

-- 5. Giving a claim back.
select lives_ok($$ select public.retention_reminder_failed('00000000-0000-4000-8000-0000000052d1',
  (pg_temp.today() - 400 + interval '12 months' + interval '1 day')::date) $$, 'a failed reminder gives its claim back');
select ok('remind:00000000-0000-4000-8000-0000000052d1' in (select * from pg_temp.claim(now() + interval '1 hour')),
          'and the next run sends it again');
select is((select count(*)::int from app.retention_reminders where client_id = '00000000-0000-4000-8000-0000000052d1'), 3,
          'the claims for other due days stay');
select public.retention_reminder_failed('00000000-0000-4000-8000-0000000052e2', d.due_on)
  from run1 d where d.user_id = '00000000-0000-4000-8000-0000000052e2';
select is((select count(*)::int from app.retention_reminders
            where client_id = '00000000-0000-4000-8000-0000000052e2' and sent_at is not null), 1,
          'a confirmed reminder can''t be given back');
select app.retention_reminder_sent('00000000-0000-4000-8000-0000000052e2', d.due_on, now() + interval '10 days')
  from run1 d where d.user_id = '00000000-0000-4000-8000-0000000052e2';
select ok((select sent_at < now() + interval '1 day' from app.retention_reminders
            where client_id = '00000000-0000-4000-8000-0000000052e2'),
          'nor confirmed again later (its 30 days never move)');
select app.retention_reminder_sent('00000000-0000-4000-8000-0000000051b1', pg_temp.today(), now());
select is((select count(*)::int from app.retention_reminders where client_id = '00000000-0000-4000-8000-0000000051b1'), 0,
          'confirming a reminder never claimed records nothing');

-- 6. B: reminded from 30 days before its due day, and goes on it once the reminder was sent.
create temp table b_due as select (pg_temp.today() - 10 + interval '12 months' + interval '1 day')::date as d;
grant select on b_due to public;
select ok('remind:00000000-0000-4000-8000-0000000051b1' not in
            (select * from pg_temp.claim(((select d from b_due) - 31 + time '12:00') at time zone 'Europe/London')),
          'no reminder 31 days before the due day');
select ok('remind:00000000-0000-4000-8000-0000000051b1' in
            (select * from pg_temp.claim(((select d from b_due) - 30 + time '00:30') at time zone 'Europe/London')),
          'the reminder 30 days before the due day');
select app.retention_reminder_sent('00000000-0000-4000-8000-0000000051b1', (select d from b_due),
                                   ((select d from b_due) - 30 + time '00:31') at time zone 'Europe/London');
select ok('delete:00000000-0000-4000-8000-0000000051b1' not in
            (select * from pg_temp.claim(((select d from b_due) - 1 + time '23:00') at time zone 'Europe/London'))
          and 'delete:00000000-0000-4000-8000-0000000051b1' in
            (select * from pg_temp.claim(((select d from b_due) + time '01:00') at time zone 'Europe/London')),
          'and the account goes on the due day');

-- 7. E2 (3 days old) and F2 (2 days old) wait their week.
select ok(not exists (select 1 from run1 where user_id in ('00000000-0000-4000-8000-0000000051e2',
                                                         '00000000-0000-4000-8000-0000000051f2')),
          'accounts with no link or profile are left for a week');
select ok('delete:00000000-0000-4000-8000-0000000051f2' in (select * from pg_temp.claim(now() + interval '6 days'))
          and 'delete:00000000-0000-4000-8000-0000000051e2' in (select * from pg_temp.claim(now() + interval '5 days')),
          'and go after it');

-- 8. The deletion: only what may go, only once its files are gone, and everything goes with it.
select is(app.retention_delete('00000000-0000-4000-8000-0000000051b1', now()), false, 'an account not due isn''t deleted');
select is(app.retention_delete('11111111-1111-4111-8111-000000000001', now() + interval '20 years'), false,
          'nor the coach''s, ever');
insert into storage.objects (bucket_id, name)
values ('voice-notes', '00000000-0000-4000-8000-0000000051d1/7d0e2a4c-1f3b-4c5d-8e6f-0a1b2c3d4e5f.m4a');
select ok(app.retention_may_delete('00000000-0000-4000-8000-0000000051d1', now())
          and not app.retention_delete('00000000-0000-4000-8000-0000000051d1', now()),
          'nor one whose voice-note files are still there');
-- (as the Storage API would remove it)
set local storage.allow_delete_query = 'true';
delete from storage.objects where name like '00000000-0000-4000-8000-0000000051d1/%';
reset storage.allow_delete_query;
select is(app.retention_delete('00000000-0000-4000-8000-0000000051d1', now()), true, 'once they''re gone, it is');
select is(pg_temp.rows_about('00000000-0000-4000-8000-0000000051d1'), 0, 'and nothing about the person is left');
select is(app.retention_delete('00000000-0000-4000-8000-0000000051d1', now()), false, 'deleting it again does nothing');
select is(app.retention_delete('00000000-0000-4000-8000-0000000051f1', now()), true, 'a week-old profile-less account goes');
select ok(pg_temp.rows_about('00000000-0000-4000-8000-0000000051a1') >= 6, 'A has rows of every kind before');
select is(app.retention_delete('00000000-0000-4000-8000-0000000051a1', now() + interval '7 hours' + interval '31 days'), true,
          'a reminded client goes 30 days after the reminder');
select ok(pg_temp.rows_about('00000000-0000-4000-8000-0000000051a1') = 0
          and not exists (select 1 from auth.users where id = '00000000-0000-4000-8000-0000000051a1'),
          'with their link, settings, devices, logs, reminders and the coach''s notes');
-- An invite that lands before the deletion keeps the account.
insert into public.coach_clients (coach_id, client_id, status)
values ('00000000-0000-4000-8000-000000005102', '00000000-0000-4000-8000-0000000051e1', 'invited');
select ok(not app.retention_may_delete('00000000-0000-4000-8000-0000000051e1', now())
          and not app.retention_delete('00000000-0000-4000-8000-0000000051e1', now()),
          'an invite sent since the run keeps the account');

-- 9. At most 20 reminders a run.
select pg_temp.person(('00000000-0000-4000-8000-0000000053' || lpad(i::text, 2, '0'))::uuid, 'Europe/London', true)
  from generate_series(1, 25) i;
select pg_temp.ended('11111111-1111-4111-8111-000000000001', ('00000000-0000-4000-8000-0000000053' || lpad(i::text, 2, '0'))::uuid,
                     pg_temp.today() - 400)
  from generate_series(1, 25) i;
select is((select count(*)::int from pg_temp.claim(now() + interval '2 hours') c where c like 'remind:%'), 20,
          'a run claims at most 20 reminders');

-- 10. Who may call what.
select ok(not has_function_privilege('anon', 'public.claim_retention(integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.claim_retention(integer)', 'execute')
          and has_function_privilege('service_role', 'public.claim_retention(integer)', 'execute')
          and not has_function_privilege('anon', 'public.retention_delete(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.retention_delete(uuid)', 'execute')
          and has_function_privilege('service_role', 'public.retention_delete(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.retention_reminder_sent(uuid, date)', 'execute')
          and not has_function_privilege('authenticated', 'public.retention_reminder_sent(uuid, date)', 'execute')
          and not has_function_privilege('anon', 'public.retention_reminder_failed(uuid, date)', 'execute')
          and not has_function_privilege('authenticated', 'public.retention_reminder_failed(uuid, date)', 'execute')
          and not has_function_privilege('anon', 'public.retention_may_delete(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.retention_may_delete(uuid)', 'execute'),
          'only the service role calls the retention functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'app'
              and p.proname in ('link_expires_on', 'retention_plan', 'retention_orphan', 'retention_may_delete',
                                'retention_claim', 'retention_reminder_sent', 'retention_delete', 'call_retention')
              and (has_function_privilege('anon', p.oid, 'execute')
                   or has_function_privilege('authenticated', p.oid, 'execute')
                   or has_function_privilege('service_role', p.oid, 'execute'))), 0,
          'no API role calls the versions that take a time');
select ok(not has_table_privilege('anon', 'app.retention_reminders', 'select')
          and not has_table_privilege('authenticated', 'app.retention_reminders', 'select')
          and not has_table_privilege('service_role', 'app.retention_reminders', 'select'),
          'nor reads the reminders');
select is((select count(*)::int from cron.job where jobname = 'retention' and schedule = '43 2 * * *'), 1,
          'it runs daily');

select * from finish();
rollback;
