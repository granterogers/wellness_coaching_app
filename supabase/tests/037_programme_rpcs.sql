-- The programme editor's RPCs: revise_programme_item, end_programme_item and start_programme. They
-- run as the caller, so the policies and guards decide who; these check the versioning and dates,
-- and that nobody else gets through them. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(103);

-- Coach C, coach D. A active with C, E ended with C, B active with D.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000037c0', 'c@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037d0', 'd@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037a1', 'a@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037a4', 'e@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037a2', 'b@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037a5', 'f@prgrpc.example.test'),
  ('00000000-0000-4000-8000-0000000037a6', 'g@prgrpc.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000037c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000037d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000037a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000037a4', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000037a2', 'client', 'B'),
  ('00000000-0000-4000-8000-0000000037a5', 'client', 'F'),
  ('00000000-0000-4000-8000-0000000037a6', 'client', 'G');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a4', 'ended', current_date - 120, current_date - 5),
  ('00000000-0000-4000-8000-0000000037d0', '00000000-0000-4000-8000-0000000037a2', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a6', 'active', current_date - 20, null);

-- f1, f2 C's practices; f3 D's.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000037f1', '00000000-0000-4000-8000-0000000037c0', 'breathwork', 'Box', 'Caja', 5),
  ('00000000-0000-4000-8000-0000000037f2', '00000000-0000-4000-8000-0000000037c0', 'yoga', 'Flow', 'Flujo', 10),
  ('00000000-0000-4000-8000-0000000037f3', '00000000-0000-4000-8000-0000000037d0', 'yoga', 'Sun', 'Sol', 10);

-- "Today" below is app.latest_today() (t): started means valid_from <= t.
-- g1 A's live programme, g2 A's draft, g3 E's (ended with the link), g4 B's with D, g5 E's draft
-- left from before the ending.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1', 'Calm', app.latest_today() - 10, app.latest_today() + 80, 'active'),
  ('00000000-0000-4000-8000-0000000037e2', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1', 'Next', app.latest_today() + 1, app.latest_today() + 60, 'draft'),
  ('00000000-0000-4000-8000-0000000037e3', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a4', 'Done', app.latest_today() - 100, app.latest_today() - 5, 'ended'),
  ('00000000-0000-4000-8000-0000000037e4', '00000000-0000-4000-8000-0000000037d0', '00000000-0000-4000-8000-0000000037a2', 'Calm', app.latest_today() - 10, app.latest_today() + 80, 'active'),
  ('00000000-0000-4000-8000-0000000037e5', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a4', 'Later', app.latest_today() + 1, app.latest_today() + 30, 'draft'),
  -- g6 F's draft (F has no live programme), g7 F's draft already over, g8 A's ended programme while
  -- the link is open, g9 G's live programme ending today.
  ('00000000-0000-4000-8000-0000000037e6', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'First', (now() at time zone 'Europe/London')::date, (now() at time zone 'Europe/London')::date + 30, 'draft'),
  ('00000000-0000-4000-8000-0000000037e7', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'Past', app.latest_today() - 10, app.latest_today() - 1, 'draft'),
  ('00000000-0000-4000-8000-0000000037e8', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1', 'Before', app.latest_today() - 60, app.latest_today() - 30, 'ended'),
  ('00000000-0000-4000-8000-0000000037e9', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a6', 'Last', app.latest_today() - 10, app.latest_today(), 'active');
-- In g1: d1 started, open; d2 starts in 5 days; d4 a version that ended; d7 started, stops
-- tomorrow; d8 started, stops in 30 days; d9 started, open. d3 in the draft, d5 in E's, d6 in B's.
insert into public.programme_items (id, programme_id, practice_id, cadence, sort_order, valid_from, valid_to) values
  ('00000000-0000-4000-8000-0000000037d1', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 3, app.latest_today() - 10, null),
  ('00000000-0000-4000-8000-0000000037d2', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 4, app.latest_today() + 5, null),
  ('00000000-0000-4000-8000-0000000037d4', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 5, app.latest_today() - 10, app.latest_today() - 2),
  ('00000000-0000-4000-8000-0000000037d7', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 6, app.latest_today() - 10, app.latest_today() + 1),
  ('00000000-0000-4000-8000-0000000037d8', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 7, app.latest_today() - 10, app.latest_today() + 30),
  ('00000000-0000-4000-8000-0000000037d9', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 8, app.latest_today() - 10, null),
  ('00000000-0000-4000-8000-0000000037d3', '00000000-0000-4000-8000-0000000037e2', '00000000-0000-4000-8000-0000000037f1', 'daily', 0, app.latest_today() + 1, null),
  ('00000000-0000-4000-8000-0000000037d5', '00000000-0000-4000-8000-0000000037e3', '00000000-0000-4000-8000-0000000037f1', 'daily', 0, app.latest_today() - 100, null),
  ('00000000-0000-4000-8000-0000000037d6', '00000000-0000-4000-8000-0000000037e4', '00000000-0000-4000-8000-0000000037f3', 'daily', 0, app.latest_today() - 10, null),
  ('00000000-0000-4000-8000-0000000037da', '00000000-0000-4000-8000-0000000037e8', '00000000-0000-4000-8000-0000000037f1', 'daily', 0, app.latest_today() - 60, null),
  ('00000000-0000-4000-8000-0000000037db', '00000000-0000-4000-8000-0000000037e9', '00000000-0000-4000-8000-0000000037f1', 'daily', 0, app.latest_today() - 10, null);

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create table pg_temp.made (k text primary key, id uuid);
grant all on pg_temp.made to public;

-- Nobody else gets through: another coach, the coach at AAL1, the client (who reads the item), the
-- coach of an ended link, and anon.
select pg_temp.as_('00000000-0000-4000-8000-0000000037d0', 'aal2');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'another coach can''t change the item');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '42501', null, 'another coach can''t end the item');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$,
  '42501', null, 'another coach can''t start the draft');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal1');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'the coach at AAL1 can''t change the item');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '42501', null, 'the coach at AAL1 can''t end the item');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$,
  '42501', null, 'the coach at AAL1 can''t start the draft');
select pg_temp.as_('00000000-0000-4000-8000-0000000037a1', 'aal2');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000037d1'), 1,
  'control: the client reads the item');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'the client can''t change their item');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '42501', null, 'the client can''t end their item');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$,
  '42501', null, 'the client can''t start a programme');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d5', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'an ended link''s items don''t change');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d5') $$,
  '42501', null, 'an ended link''s items don''t end');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e5') $$,
  '42501', null, 'an ended link''s draft doesn''t start');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d6', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'the coach can''t change another coach''s item');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037da', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'an ended programme''s items don''t change, the link open or not');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037da') $$,
  '42501', null, 'an ended programme''s items don''t end');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e8') $$,
  '42501', null, 'an ended programme doesn''t start again');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal1');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
                    values ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a4', 'X',
                            current_date, current_date + 5, 'active') $$,
  '42501', 'new row violates row-level security policy for table "programmes"',
  'at AAL1 a live programme for an ended client gets RLS''s answer: nothing about the link');
reset role;
set local role anon;
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$,
  '42501', null, 'anon can''t start a programme');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'morning') $$,
  '42501', null, 'anon can''t change an item');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '42501', null, 'anon can''t end an item');
reset role;
select is((select string_agg(concat_ws(':', id, time_of_day, valid_to), ',' order by id) from public.programme_items
            where id in ('00000000-0000-4000-8000-0000000037d1', '00000000-0000-4000-8000-0000000037d5', '00000000-0000-4000-8000-0000000037d6')),
  '00000000-0000-4000-8000-0000000037d1:anytime,00000000-0000-4000-8000-0000000037d5:anytime,00000000-0000-4000-8000-0000000037d6:anytime',
  'nothing changed');

-- A started item: end-dated tomorrow, and a new version from tomorrow keeps its place.
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
insert into pg_temp.made values ('d1v2', public.revise_programme_item('00000000-0000-4000-8000-0000000037d1',
  '00000000-0000-4000-8000-0000000037c1',
  '00000000-0000-4000-8000-0000000037f2', 'specific_days', '{1,3}', null, 'morning'));
select isnt((select id from pg_temp.made where k = 'd1v2'), '00000000-0000-4000-8000-0000000037d1'::uuid,
  'a started item''s change is a new version');
select is((select valid_to from public.programme_items where id = '00000000-0000-4000-8000-0000000037d1'), app.latest_today() + 1,
  'the old version stops after today');
select is((select concat_ws('|', practice_id, cadence, days_of_week, time_of_day, sort_order, valid_from = app.latest_today() + 1, valid_to)
             from public.programme_items where id = (select id from pg_temp.made where k = 'd1v2')),
  '00000000-0000-4000-8000-0000000037f2|specific_days|{1,3}|morning|3|t',
  'the new version: the change, the same place, from tomorrow, open-ended');
select is((select id from pg_temp.made where k = 'd1v2'), '00000000-0000-4000-8000-0000000037c1'::uuid,
  'the new version takes the id made on the device');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', '00000000-0000-4000-8000-0000000037c1',
            '00000000-0000-4000-8000-0000000037f2', 'specific_days', '{1,3}', null, 'morning'),
  '00000000-0000-4000-8000-0000000037c1'::uuid, 'sent again after a lost answer, the change lands once');
select is((select count(*)::int from public.programme_items where programme_id = '00000000-0000-4000-8000-0000000037e1'), 7,
  'no second version');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'anytime') $$,
  '23514', null, 'the replaced version takes nothing, not even what it already says');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000037d9', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'anytime'),
  '00000000-0000-4000-8000-0000000037d9'::uuid, 'a current version sent what it already says changes nothing');
select is((select count(*)::int from public.programme_items where programme_id = '00000000-0000-4000-8000-0000000037e1'), 7,
  'no version added for nothing');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d1', null, '00000000-0000-4000-8000-0000000037f1', 'daily', null, null, 'evening') $$,
  '23514', null, 'the old version, stopping tomorrow, takes no change (the new one does)');
select is(public.revise_programme_item((select id from pg_temp.made where k = 'd1v2'), null, '00000000-0000-4000-8000-0000000037f2', 'times_per_week', null, 3::smallint, 'evening'),
  (select id from pg_temp.made where k = 'd1v2'), 'the new version, not started yet, changes in place');
select is((select concat_ws('|', cadence, times_per_week, time_of_day) from public.programme_items where id = (select id from pg_temp.made where k = 'd1v2')),
  'times_per_week|3|evening', 'with the change');
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '23514', null, 'the replaced version can''t be ended (its new version would keep running)');
select is((select valid_to from public.programme_items where id = (select id from pg_temp.made where k = 'd1v2')), null::date,
  'the new version still runs, until it is taken out itself');
select is((select replaces from public.programme_items where id = '00000000-0000-4000-8000-0000000037c1'), '00000000-0000-4000-8000-0000000037d1'::uuid,
  'the new version names the one it replaces');
update public.programme_items set sort_order = 9 where id = '00000000-0000-4000-8000-0000000037c1';
select throws_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d1') $$,
  '23514', null, 'still refused once the new version has moved in the list');
insert into public.programme_items (id, programme_id, practice_id, cadence, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000037b3', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', 6, app.latest_today() + 1);
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d7') $$,
  'an item stopping tomorrow is already out, though another starts then in its place');
select is((select valid_to - app.latest_today() from public.programme_items where id = '00000000-0000-4000-8000-0000000037d7'), 1,
  'it keeps its end');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2, '00000000-0000-4000-8000-0000000037d6') $$,
  '23514', 'a version replaces one in its programme that stops the day it starts',
  'a version can''t name another coach''s item');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 1, '00000000-0000-4000-8000-0000000037d3') $$,
  '23514', 'a version replaces one in its programme that stops the day it starts',
  'nor one in another programme');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 1, '00000000-0000-4000-8000-0000000037d1') $$,
  '23505', null, 'a version is replaced once');
select throws_ok($$ update public.programme_items set replaces = null where id = '00000000-0000-4000-8000-0000000037c1' $$,
  '42501', null, 'which version an item replaces is written once');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from, valid_to) values
  ('00000000-0000-4000-8000-0000000037b4', '00000000-0000-4000-8000-0000000037e2', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 1, app.latest_today() + 2),
  ('00000000-0000-4000-8000-0000000037b5', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 1, app.latest_today() + 3),
  ('00000000-0000-4000-8000-0000000037b7', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() - 1, app.latest_today() + 5);
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2, '00000000-0000-4000-8000-0000000037b4') $$,
  '23514', 'a version replaces one in its programme that stops the day it starts',
  'one stopping that day in another of the coach''s programmes isn''t replaced either');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2, '00000000-0000-4000-8000-0000000037d9') $$,
  '23514', 'a version replaces one in its programme that stops the day it starts',
  'nor one that doesn''t stop the day the new one starts');
select throws_ok($$ insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037b9', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2, '00000000-0000-4000-8000-0000000037b9') $$,
  '23514', 'a version replaces one in its programme that stops the day it starts',
  'nor itself');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from, replaces) values
  ('00000000-0000-4000-8000-0000000037b6', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 3, '00000000-0000-4000-8000-0000000037b5'),
  ('00000000-0000-4000-8000-0000000037b8', '00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 5, '00000000-0000-4000-8000-0000000037b7');
delete from public.programme_items where id = '00000000-0000-4000-8000-0000000037b5';
select is((select replaces from public.programme_items where id = '00000000-0000-4000-8000-0000000037b6'), null::uuid,
  'a version whose predecessor (not started) is deleted stays, naming none');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037b7', null, '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime') $$,
  '23505', null, 'a change to a version that already has a successor is refused');
select pg_temp.as_('00000000-0000-4000-8000-0000000037a1', 'aal1');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from, replaces)
                    values ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 1, '00000000-0000-4000-8000-0000000037d7') $$,
  '42501', 'new row violates row-level security policy for table "programme_items"',
  'a client naming their own item gets RLS''s answer');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');

-- A started item with a planned end keeps it; one already stopping by tomorrow, or ended, takes none.
insert into pg_temp.made values ('d8v2', public.revise_programme_item('00000000-0000-4000-8000-0000000037d8', null,
  '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime'));
select is((select valid_to - app.latest_today() from public.programme_items where id = (select id from pg_temp.made where k = 'd8v2')), 30,
  'the new version keeps the planned end');
select is((select valid_to - app.latest_today() from public.programme_items where id = '00000000-0000-4000-8000-0000000037d8'), 1,
  'and the old one stops after today');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037db', null, '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime') $$,
  '23514', null, 'a programme ending today takes no change from tomorrow');
reset role;
update public.programmes set ends_on = app.latest_today() + 1 where id = '00000000-0000-4000-8000-0000000037e9';
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select isnt(public.revise_programme_item('00000000-0000-4000-8000-0000000037db', null, '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime'),
  '00000000-0000-4000-8000-0000000037db'::uuid, 'one ending tomorrow takes it, for its last day');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d7', null, '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime') $$,
  '23514', null, 'an item stopping tomorrow takes no change');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d4', null, '00000000-0000-4000-8000-0000000037f1', 'weekdays', null, null, 'anytime') $$,
  '23514', null, 'a version that ended takes no change');

-- Not started yet, or in a draft: changed in place, as the guards check.
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000037d2', null, '00000000-0000-4000-8000-0000000037f2', 'weekdays', null, null, 'evening'),
  '00000000-0000-4000-8000-0000000037d2'::uuid, 'an item starting later changes in place');
select is((select concat_ws('|', practice_id, cadence, time_of_day, valid_from - app.latest_today()) from public.programme_items where id = '00000000-0000-4000-8000-0000000037d2'),
  '00000000-0000-4000-8000-0000000037f2|weekdays|evening|5', 'with the change and its start');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000037d3', null, '00000000-0000-4000-8000-0000000037f2', 'daily', null, null, 'morning'),
  '00000000-0000-4000-8000-0000000037d3'::uuid, 'a draft''s item changes in place');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d2', null, '00000000-0000-4000-8000-0000000037f3', 'daily', null, null, 'morning') $$,
  '23514', null, 'another coach''s practice is refused');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d9', null, '00000000-0000-4000-8000-0000000037f3', 'daily', null, null, 'morning') $$,
  '23514', null, 'another coach''s practice is refused for a new version too');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000037d2', null, '00000000-0000-4000-8000-0000000037f1', 'specific_days', null, null, 'morning') $$,
  '23514', null, 'specific days need days');

-- Ending: not started → gone; started → stops after today, once.
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d2') $$, 'ending an item starting later');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000037d2'), 0,
  'it is deleted');
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d9') $$, 'ending a started item');
select is((select valid_to from public.programme_items where id = '00000000-0000-4000-8000-0000000037d9'), app.latest_today() + 1,
  'it stops after today');
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d9') $$,
  'sent again after a lost answer, it lands once');
select is((select valid_to from public.programme_items where id = '00000000-0000-4000-8000-0000000037d9'), app.latest_today() + 1,
  'still stopping after today');
-- The editor's usual "take out" after a change made today: the new version, not started, goes,
-- and the old one stops after today, so the practice is out from tomorrow.
select lives_ok($$ select public.end_programme_item((select id from pg_temp.made where k = 'd8v2')) $$,
  'taking out a version made today');
select is((select count(*)::int from public.programme_items where id = (select id from pg_temp.made where k = 'd8v2')), 0,
  'it is deleted');
select is((select valid_to - app.latest_today() from public.programme_items where id = '00000000-0000-4000-8000-0000000037d8'), 1,
  'and the old version still stops after today');
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d4') $$,
  'a version that ended, with nothing after it, is already out');
select is((select valid_to - app.latest_today() from public.programme_items where id = '00000000-0000-4000-8000-0000000037d4'), -2,
  'it keeps its end');
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000037d3') $$, 'ending a draft''s item');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000037d3'), 0,
  'it is deleted');

-- Ids made on the device: a resend is a duplicate key. As with practices (DECISIONS 2026-12-21),
-- another coach at AAL2 who already knows a uuid learns it is taken, and nothing else; a client
-- is refused before the key is checked.
select lives_ok($$ insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from)
                   values ('00000000-0000-4000-8000-0000000037b1', '00000000-0000-4000-8000-0000000037e1',
                           '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2) $$,
  'the coach adds an item with an id made on the device');
select throws_ok($$ insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from)
                    values ('00000000-0000-4000-8000-0000000037b1', '00000000-0000-4000-8000-0000000037e1',
                            '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2) $$,
  '23505', null, 'sent again, it lands once');
select lives_ok($$ insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on)
                   values ('00000000-0000-4000-8000-0000000037b2', '00000000-0000-4000-8000-0000000037c0',
                           '00000000-0000-4000-8000-0000000037a1', 'Spring', current_date + 90, current_date + 120) $$,
  'the coach adds a draft with an id made on the device');
select throws_ok($$ insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on)
                    values ('00000000-0000-4000-8000-0000000037b2', '00000000-0000-4000-8000-0000000037c0',
                            '00000000-0000-4000-8000-0000000037a1', 'Spring', current_date + 90, current_date + 120) $$,
  '23505', null, 'sent again, it lands once');
select pg_temp.as_('00000000-0000-4000-8000-0000000037d0', 'aal2');
select throws_ok($$ insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from)
                    values ('00000000-0000-4000-8000-0000000037b1', '00000000-0000-4000-8000-0000000037e4',
                            '00000000-0000-4000-8000-0000000037f3', 'daily', app.latest_today() + 2) $$,
  '23505', null, 'another coach sending a taken item id into their own programme: a duplicate key, no more');
select throws_ok($$ insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on)
                    values ('00000000-0000-4000-8000-0000000037b2', '00000000-0000-4000-8000-0000000037d0',
                            '00000000-0000-4000-8000-0000000037a2', 'X', current_date, current_date + 10) $$,
  '23505', null, 'another coach sending a taken programme id for their own client: a duplicate key');
select is((select count(*)::int from public.programme_items where programme_id = '00000000-0000-4000-8000-0000000037e4'), 1,
  'and their programme is unchanged');
select pg_temp.as_('00000000-0000-4000-8000-0000000037a1', 'aal2');
select throws_ok($$ insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from)
                    values ('00000000-0000-4000-8000-0000000037b1', '00000000-0000-4000-8000-0000000037e1',
                            '00000000-0000-4000-8000-0000000037f1', 'daily', app.latest_today() + 2) $$,
  '42501', null, 'the client sending a taken item id: 42501, not 23505');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');

-- Going live locks the link (the lock itself is checked by hand with two sessions, TESTING.md): the
-- helper takes only the caller's own open link.
select is(app.lock_open_link('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1'), true,
  'the coach locks their open link');
select is(app.lock_open_link('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a4'), false,
  'not an ended one');
select is(app.lock_open_link('00000000-0000-4000-8000-0000000037d0', '00000000-0000-4000-8000-0000000037a2'), false,
  'nor another coach''s (and isn''t told it''s open)');

-- Starting the draft ends the live one, in one step; only a draft starts.
select lives_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$, 'the coach starts the draft');
select is((select string_agg(status, ',' order by id) from public.programmes
            where id in ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037e2')),
  'ended,active', 'the live programme ended and the draft is live');
select lives_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e2') $$,
  'sent again after a lost answer, a live programme is left as it is');
select is((select string_agg(status, ',' order by id) from public.programmes
            where id in ('00000000-0000-4000-8000-0000000037e1', '00000000-0000-4000-8000-0000000037e2')),
  'ended,active', 'still the same two');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e1') $$,
  '42501', null, 'an ended programme doesn''t start');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e7') $$,
  '23514', null, 'a draft already over doesn''t start');
reset role;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000037ec', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'Backdated', (now() at time zone 'Europe/London')::date - 1, app.latest_today() + 20, 'draft'),
  ('00000000-0000-4000-8000-0000000037ed', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'Last day', (now() at time zone 'Europe/London')::date, app.latest_today(), 'draft');
update public.profiles set timezone = 'Europe/London' where id = '00000000-0000-4000-8000-0000000037a5';
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037ec') $$,
  '23514', 'a programme starts today or later', 'a draft starting before the client''s today doesn''t start');
select throws_ok($$ update public.programmes set status = 'active' where id = '00000000-0000-4000-8000-0000000037ec' $$,
  '23514', 'a programme starts today or later', 'nor by a direct write');
select lives_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037e6') $$,
  'a client with no live programme gets one');
select is((select status from public.programmes where id = '00000000-0000-4000-8000-0000000037e6'), 'active', 'it is live');
select lives_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037ed') $$,
  'a draft ending on the latest today still starts');
reset role;
update public.programmes set starts_on = app.latest_today() + 3, ends_on = app.latest_today() + 10
 where id = '00000000-0000-4000-8000-0000000037ed';
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select throws_ok($$ update public.programmes set starts_on = (now() at time zone 'Europe/London')::date - 2
                     where id = '00000000-0000-4000-8000-0000000037ed' $$,
  '23514', 'a programme starts today or later', 'a live programme not started yet can''t move its start into the past');
reset role;
select is((select status from public.programmes where id = '00000000-0000-4000-8000-0000000037e4'), 'active',
  'another coach''s client keeps their programme');

-- The link lock, with the helper replaced (rolled back with everything else). It is taken before
-- the live programme ends, in set_client_status's order (link, then programmes), so the two never
-- deadlock; and a programme refused the lock doesn't go live, by the RPC or by a direct write.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000037ea', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a1', 'Again', (now() at time zone 'Europe/London')::date, (now() at time zone 'Europe/London')::date + 30, 'draft');
create table pg_temp.seen (n serial, status text);
grant all on pg_temp.seen, pg_temp.seen_n_seq to public;
create or replace function app.lock_open_link(coach uuid, client uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into pg_temp.seen (status) select p.status from public.programmes p where p.id = '00000000-0000-4000-8000-0000000037e2';
  return true;
end $$;
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select public.start_programme('00000000-0000-4000-8000-0000000037ea');
reset role;
select is((select status from pg_temp.seen order by n limit 1), 'active',
  'start_programme locks the link while the live programme is still live (before ending it)');
create or replace function app.lock_open_link(coach uuid, client uuid) returns boolean
language sql security definer set search_path = '' as $$ select false $$;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000037eb', '00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a6', 'Next', current_date, current_date + 30, 'draft');
select pg_temp.as_('00000000-0000-4000-8000-0000000037c0', 'aal2');
select throws_ok($$ select public.start_programme('00000000-0000-4000-8000-0000000037eb') $$,
  '42501', 'not allowed', 'without the link lock the RPC doesn''t start it');
select throws_ok($$ update public.programmes set status = 'active' where id = '00000000-0000-4000-8000-0000000037eb' $$,
  '42501', 'coaching with this client isn''t open', 'nor does a direct write');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
                    values ('00000000-0000-4000-8000-0000000037c0', '00000000-0000-4000-8000-0000000037a5', 'X',
                            current_date, current_date + 5, 'active') $$,
  '42501', 'coaching with this client isn''t open', 'nor a programme added live');
reset role;

select * from finish();
rollback;
