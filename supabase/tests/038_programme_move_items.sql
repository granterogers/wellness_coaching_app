-- A programme that hasn't started takes its practices with it when its start moves
-- (programmes_move_items): each one shifts by the same days, both ends; a started one's practices
-- never move, and nobody moves anything they couldn't write. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000038c0', 'c@prgmove.example.test'),
  ('00000000-0000-4000-8000-0000000038c1', 'c1@prgmove.example.test'),
  ('00000000-0000-4000-8000-0000000038c2', 'c2@prgmove.example.test'),
  ('00000000-0000-4000-8000-0000000038a1', 'a@prgmove.example.test'),
  ('00000000-0000-4000-8000-0000000038a2', 'a2@prgmove.example.test'),
  ('00000000-0000-4000-8000-0000000038a3', 'a3@prgmove.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000038c0', 'coach', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000038c1', 'coach', 'C1', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000038c2', 'coach', 'C2', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000038a1', 'client', 'A', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000038a2', 'client', 'A2', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000038a3', 'client', 'A3', 'Europe/London');
-- c0 coaches a1 and a2; c2 coached a1 before (ended); c1 coaches nobody here.
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000038c2', '00000000-0000-4000-8000-0000000038a1', 'ended', current_date - 60, current_date - 30),
  ('00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a1', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a2', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a3', 'active', current_date - 20, null);
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000038f1', '00000000-0000-4000-8000-0000000038c0', 'breathwork', 'Box', 'Caja', 5);

-- t = app.latest_today(); the client's (London) today is never later than t.
-- e1: a draft from t + 40, with d1 from its start, d2 from t + 45, and d3 from t + 40 to t + 42.
-- e4: a draft from t + 40, with d6 [40, 45) and d7 [45, open), d7 a version replacing d6.
-- e2: a1's live programme from t + 5, with d4 from its start and d5 from t + 10.
-- e5: a2's live programme from t + 5, with d8 already started (t - 1) and d9 from its start.
-- e7: a2's draft from t + 40, to start once e5 has ended.
-- e6: a3's live programme from t + 5, with d10 started (t - 1 to t + 1) and d11, its next version.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000038e1', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a1', 'Next', app.latest_today() + 40, app.latest_today() + 90, 'draft'),
  ('00000000-0000-4000-8000-0000000038e4', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a1', 'Later', app.latest_today() + 40, app.latest_today() + 90, 'draft'),
  ('00000000-0000-4000-8000-0000000038e2', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a1', 'Soon', app.latest_today() + 5, app.latest_today() + 60, 'active'),
  ('00000000-0000-4000-8000-0000000038e5', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a2', 'Soon too', app.latest_today() + 5, app.latest_today() + 60, 'active'),
  ('00000000-0000-4000-8000-0000000038e7', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a2', 'After', app.latest_today() + 40, app.latest_today() + 90, 'draft'),
  ('00000000-0000-4000-8000-0000000038e6', '00000000-0000-4000-8000-0000000038c0', '00000000-0000-4000-8000-0000000038a3', 'Under way', app.latest_today() + 5, app.latest_today() + 60, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from, valid_to) values
  ('00000000-0000-4000-8000-0000000038d1', '00000000-0000-4000-8000-0000000038e1', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 40, null),
  ('00000000-0000-4000-8000-0000000038d2', '00000000-0000-4000-8000-0000000038e1', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 45, null),
  ('00000000-0000-4000-8000-0000000038d3', '00000000-0000-4000-8000-0000000038e1', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 40, app.latest_today() + 42),
  ('00000000-0000-4000-8000-0000000038d6', '00000000-0000-4000-8000-0000000038e4', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 40, app.latest_today() + 45),
  ('00000000-0000-4000-8000-0000000038d4', '00000000-0000-4000-8000-0000000038e2', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 5, null),
  ('00000000-0000-4000-8000-0000000038d5', '00000000-0000-4000-8000-0000000038e2', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 10, null),
  ('00000000-0000-4000-8000-0000000038d8', '00000000-0000-4000-8000-0000000038e5', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() - 1, null),
  ('00000000-0000-4000-8000-0000000038d9', '00000000-0000-4000-8000-0000000038e5', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 5, null),
  ('00000000-0000-4000-8000-0000000038da', '00000000-0000-4000-8000-0000000038e6', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() - 1, app.latest_today() + 1),
  ('00000000-0000-4000-8000-0000000038dc', '00000000-0000-4000-8000-0000000038e7', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 40, null);
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from, valid_to, replaces) values
  ('00000000-0000-4000-8000-0000000038d7', '00000000-0000-4000-8000-0000000038e4', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 45, null, '00000000-0000-4000-8000-0000000038d6'),
  ('00000000-0000-4000-8000-0000000038db', '00000000-0000-4000-8000-0000000038e6', '00000000-0000-4000-8000-0000000038f1', 'daily', app.latest_today() + 1, null, '00000000-0000-4000-8000-0000000038da');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
-- An item's days as offsets from t: "from|to" (to empty when open-ended).
create function pg_temp.days(item uuid) returns text language sql as $$
  select concat_ws('|', valid_from - app.latest_today(), coalesce((valid_to - app.latest_today())::text, ''))
    from public.programme_items where id = item;
$$;
grant execute on function pg_temp.days(uuid) to public;
create function pg_temp.london() returns int language sql as $$
  select (now() at time zone 'Europe/London')::date - app.latest_today();
$$;
grant execute on function pg_temp.london() to public;

-- Nobody else moves anything: another coach, the coach at AAL1, the client, a former coach.
select pg_temp.as_('00000000-0000-4000-8000-0000000038c1', 'aal2');
select lives_ok($$ update public.programmes set starts_on = app.latest_today() + 41 where id = '00000000-0000-4000-8000-0000000038e1' $$, 'another coach: no error, no row');
select pg_temp.as_('00000000-0000-4000-8000-0000000038c0', 'aal1');
select lives_ok($$ update public.programmes set starts_on = app.latest_today() + 41 where id = '00000000-0000-4000-8000-0000000038e1' $$, 'the coach at AAL1: no row');
select pg_temp.as_('00000000-0000-4000-8000-0000000038a1', 'aal2');
select lives_ok($$ update public.programmes set starts_on = app.latest_today() + 41 where id = '00000000-0000-4000-8000-0000000038e1' $$, 'the client: no row');
select pg_temp.as_('00000000-0000-4000-8000-0000000038c2', 'aal2');
select lives_ok($$ update public.programmes set starts_on = app.latest_today() + 41 where id = '00000000-0000-4000-8000-0000000038e1' $$, 'a former coach: no row');
reset role;
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d1'), '40|', 'nobody else moved anything');
select is((select starts_on - app.latest_today() from public.programmes where id = '00000000-0000-4000-8000-0000000038e1'),
  40, 'nor the programme''s start');
set local role anon;
select throws_ok($$ update public.programmes set starts_on = current_date where id = '00000000-0000-4000-8000-0000000038e1' $$,
  '42501', null, 'anon can''t write programmes');
reset role;

select pg_temp.as_('00000000-0000-4000-8000-0000000038c0', 'aal2');
-- The same start again moves nothing.
update public.programmes set starts_on = starts_on where id = '00000000-0000-4000-8000-0000000038e1';
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d2'), '45|', 'the same start moves nothing');
-- A draft moved earlier, to the client's today: every practice shifts by as many days.
update public.programmes set starts_on = (now() at time zone 'Europe/London')::date
 where id = '00000000-0000-4000-8000-0000000038e1';
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d1'), pg_temp.london() || '|',
  'a draft moved earlier takes the practice from its start along');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d2'), (pg_temp.london() + 5) || '|', 'one beginning later keeps its place in the plan');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d3'), pg_temp.london() || '|' || (pg_temp.london() + 2), 'one taken out keeps its length');
-- Moved later: the same.
update public.programmes set starts_on = app.latest_today() + 43 where id = '00000000-0000-4000-8000-0000000038e1';
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d1'), '43|', 'moved later, it follows the new start');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d2'), '48|', 'and the rest keep their places');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d3'), '43|45', 'and their lengths');

-- Later and back again: the plan as it was, versions still joined.
update public.programmes set starts_on = app.latest_today() + 50 where id = '00000000-0000-4000-8000-0000000038e4';
update public.programmes set starts_on = app.latest_today() + 40 where id = '00000000-0000-4000-8000-0000000038e4';
select results_eq($$ select valid_from - app.latest_today(), valid_to - app.latest_today() from public.programme_items
                     where programme_id = '00000000-0000-4000-8000-0000000038e4' order by valid_from, id $$,
  $$ values (40, 45), (45, null::int) $$, 'moved later and back, a draft''s plan is as it was');
select is((select count(*)::int from public.programme_items n join public.programme_items o on o.id = n.replaces
            where n.programme_id = '00000000-0000-4000-8000-0000000038e4' and o.valid_to <> n.valid_from), 0,
  'a version still starts the day the one it replaces stops');

-- A live programme that hasn't started, moved earlier to the client's today.
update public.programmes set starts_on = (now() at time zone 'Europe/London')::date
 where id = '00000000-0000-4000-8000-0000000038e2';
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d4'), pg_temp.london() || '|', 'a live programme not started yet takes its practices along');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d5'), (pg_temp.london() + 5) || '|', 'all of them');
-- Now it has started: its start no longer moves, and nothing moves with it.
select throws_ok($$ update public.programmes set starts_on = app.latest_today() + 2
                    where id = '00000000-0000-4000-8000-0000000038e2' $$,
  '23514', 'a started programme keeps its start date', 'a started programme keeps its start');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d4'), pg_temp.london() || '|', 'and its practices stay');

-- A live programme not started yet, holding a practice that has: only the one not started moves.
select lives_ok($$ update public.programmes set starts_on = app.latest_today() + 3
                   where id = '00000000-0000-4000-8000-0000000038e5' $$, 'the move goes through');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d8') || ' ' || pg_temp.days('00000000-0000-4000-8000-0000000038d9'),
  '-1| 3|', 'the started practice stays; the other moves');
-- One holding the next version of a started practice: the two stay joined, so it doesn't move.
select throws_ok($$ update public.programmes set starts_on = app.latest_today() + 3
                    where id = '00000000-0000-4000-8000-0000000038e6' $$,
  '23514', 'a practice in this programme is under way: change it on its own',
  'a version not started can''t move away from the started one it follows');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038db'), '1|', 'and it stays');
reset role;

-- Ending a programme and moving its start in one write is refused, even for the service role.
set local role service_role;
select throws_ok($$ update public.programmes set status = 'ended', starts_on = app.latest_today() - 30
                    where id = '00000000-0000-4000-8000-0000000038e5' $$,
  '23514', 'move a programme''s start on its own, not as it starts or ends', 'ending a programme doesn''t move its start');
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d9'), '3|', 'and none of its practices moved');
update public.programmes set status = 'ended' where id = '00000000-0000-4000-8000-0000000038e5';
reset role;
-- So is starting a draft and moving its start (a2 has no live programme now).
select pg_temp.as_('00000000-0000-4000-8000-0000000038c0', 'aal2');
select throws_ok($$ update public.programmes set status = 'active', starts_on = (now() at time zone 'Europe/London')::date
                    where id = '00000000-0000-4000-8000-0000000038e7' $$,
  '23514', 'move a programme''s start on its own, not as it starts or ends', 'a draft is moved, then started: not both in one write');
reset role;
update public.programmes set status = 'ended' where id = '00000000-0000-4000-8000-0000000038e2';
-- e1 moves to t + 5 (its practices shift with it: d2 to t + 10), then goes live.
update public.programmes set starts_on = app.latest_today() + 5, ends_on = app.latest_today() + 60
 where id = '00000000-0000-4000-8000-0000000038e1';
update public.programmes set status = 'active' where id = '00000000-0000-4000-8000-0000000038e1';
-- The service role can't move a live start into days already over, taking practices with it.
set local role service_role;
select throws_ok($$ update public.programmes set starts_on = app.latest_today() - 10
                    where id = '00000000-0000-4000-8000-0000000038e1' $$,
  '23514', 'a programme starts today or later', 'not even the service role backdates a live start');
reset role;
select is(pg_temp.days('00000000-0000-4000-8000-0000000038d2'), '10|', 'and nothing moved');

select * from finish();
rollback;
