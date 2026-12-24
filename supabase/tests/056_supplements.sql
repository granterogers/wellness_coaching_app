-- Supplements (DECISIONS 2026-12-23): practices of type 'supplement' with an amount (English and
-- Spanish), in programmes as items with the client's amount and a time of day, ticked through record_completion. Checks
-- their shape, versioning, ticks (taken, never partly, no feeling), that no practice figure counts
-- them, supplement_days for every reader (and nobody else), consent, the ended link, export and
-- account deletion. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(66);

-- Coach C, coach D. A active with C (consent), P active with C (consent withdrawn), E ended with C,
-- B active with D.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000056c0', 'c@supp.example.test'),
  ('00000000-0000-4000-8000-0000000056d0', 'd@supp.example.test'),
  ('00000000-0000-4000-8000-0000000056a1', 'a@supp.example.test'),
  ('00000000-0000-4000-8000-0000000056a2', 'p@supp.example.test'),
  ('00000000-0000-4000-8000-0000000056a3', 'e@supp.example.test'),
  ('00000000-0000-4000-8000-0000000056a4', 'b@supp.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000056c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000056d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000056a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000056a2', 'client', 'P'),
  ('00000000-0000-4000-8000-0000000056a3', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000056a4', 'client', 'B');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a1', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a2', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a3', 'ended', current_date - 120, current_date - 5),
  ('00000000-0000-4000-8000-0000000056d0', '00000000-0000-4000-8000-0000000056a4', 'active', current_date - 30, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000056a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000056a2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000056a3', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000056a4', 'health_data', true, '2026-12');
-- Consent comes before anything recorded: date the grants back.
set local session_replication_role = replica;
update public.consents set granted_at = now() - interval '200 days' where user_id::text like '00000000-0000-4000-8000-0000000056%';
set local session_replication_role = origin;
-- P withdraws: logging pauses, and C no longer reads what P records.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000056a2', 'health_data', false, '2026-12');

-- C's supplement s1 and practice p1; D's supplement s3.
insert into public.practices (id, coach_id, type, title_en, title_es, instructions_en, instructions_es, duration_min, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000056f1', '00000000-0000-4000-8000-0000000056c0', 'supplement', 'Magnesium', 'Magnesio',
   'An hour before bed.', 'Una hora antes de dormir.', null, '200 mg', '200 mg'),
  ('00000000-0000-4000-8000-0000000056f2', '00000000-0000-4000-8000-0000000056c0', 'yoga', 'Flow', 'Flujo', '', '', 10, null, null),
  ('00000000-0000-4000-8000-0000000056f3', '00000000-0000-4000-8000-0000000056d0', 'supplement', 'Zinc', 'Zinc', '', '', null, '1 tablet', '1 comprimido'),
  ('00000000-0000-4000-8000-0000000056f4', '00000000-0000-4000-8000-0000000056c0', 'supplement', 'Melatonin', 'Melatonina',
   '', '', null, '1 mg', '1 mg');

-- L: the clients' today (London). g1 A's live programme, g5 A's draft, g2 P's, g3 E's (ended), g4 B's.
create function pg_temp.l() returns date language sql stable as $$ select (now() at time zone 'Europe/London')::date $$;
grant execute on function pg_temp.l() to public;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000056e1', '00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a1', 'Calm', pg_temp.l() - 10, pg_temp.l() + 80, 'active'),
  ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a1', 'Next', pg_temp.l() + 90, pg_temp.l() + 120, 'draft'),
  ('00000000-0000-4000-8000-0000000056e2', '00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a2', 'Calm', pg_temp.l() - 10, pg_temp.l() + 80, 'active'),
  ('00000000-0000-4000-8000-0000000056e3', '00000000-0000-4000-8000-0000000056c0', '00000000-0000-4000-8000-0000000056a3', 'Done', pg_temp.l() - 100, pg_temp.l() - 5, 'ended'),
  ('00000000-0000-4000-8000-0000000056e4', '00000000-0000-4000-8000-0000000056d0', '00000000-0000-4000-8000-0000000056a4', 'Calm', pg_temp.l() - 10, pg_temp.l() + 80, 'active');
-- d1 A's magnesium before bed (started), d2 A's flow (started), d3 magnesium in the draft, d4 P's,
-- d5 E's, d6 B's zinc.
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000056d1', '00000000-0000-4000-8000-0000000056e1', '00000000-0000-4000-8000-0000000056f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() - 10),
  ('00000000-0000-4000-8000-0000000056d2', '00000000-0000-4000-8000-0000000056e1', '00000000-0000-4000-8000-0000000056f2', 'daily', 'morning', null, null, 1, pg_temp.l() - 10),
  ('00000000-0000-4000-8000-0000000056d3', '00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() + 90),
  ('00000000-0000-4000-8000-0000000056d4', '00000000-0000-4000-8000-0000000056e2', '00000000-0000-4000-8000-0000000056f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() - 10),
  ('00000000-0000-4000-8000-0000000056d5', '00000000-0000-4000-8000-0000000056e3', '00000000-0000-4000-8000-0000000056f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() - 100),
  ('00000000-0000-4000-8000-0000000056d6', '00000000-0000-4000-8000-0000000056e4', '00000000-0000-4000-8000-0000000056f3', 'daily', 'with_food', '1 tablet', '1 comprimido', 1, pg_temp.l() - 10);
-- What E took while coached, and what P took before withdrawing.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('00000000-0000-4000-8000-0000000056a3', '00000000-0000-4000-8000-0000000056d5', pg_temp.l() - 20, 'Europe/London', 'done', now() - interval '20 days', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000056a2', '00000000-0000-4000-8000-0000000056d4', pg_temp.l() - 3, 'Europe/London', 'done', now() - interval '3 days', gen_random_uuid());

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
-- Undo today's magnesium tick as the caller (the app's untick).
create function pg_temp.undo_today() returns integer language sql as $$
  with gone as (delete from public.completions where programme_item_id = '00000000-0000-4000-8000-0000000056d1'
                   and scheduled_for = pg_temp.l() returning 1)
  select count(*)::int from gone
$$;
grant execute on function pg_temp.undo_today() to public;

-- ------------------------------------------------------------------------------------------ shape
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal2');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es) values
  ('00000000-0000-4000-8000-0000000056c0', 'supplement', 'Iron', 'Hierro') $$,
  '23514', null, 'a supplement needs an amount');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000056c0', 'supplement', 'Iron', 'Hierro', 5, '1 tablet', '1 comprimido') $$,
  '23514', null, 'a supplement has no minutes');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000056c0', 'yoga', 'Flow', 'Flujo', 5, '1 tablet', '1 comprimido') $$,
  '23514', null, 'a practice has no amount');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, amount_en) values
  ('00000000-0000-4000-8000-0000000056c0', 'supplement', 'Iron', 'Hierro', '1 tablet') $$,
  '23514', null, 'a supplement needs its amount in both languages');
select lives_ok($$ insert into public.practices (coach_id, type, title_en, title_es, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000056c0', 'supplement', 'Iron', 'Hierro', '1 tablet', '1 comprimido') $$,
  'the coach adds a supplement to their library');
select throws_ok($$ update public.practices set type = 'yoga', duration_min = 5, amount_en = null, amount_es = null
  where id = '00000000-0000-4000-8000-0000000056f1' $$, '23514', null, 'a supplement never becomes a practice');
select throws_ok($$ update public.practices set type = 'supplement', duration_min = null, amount_en = '1', amount_es = '1'
  where id = '00000000-0000-4000-8000-0000000056f2' $$, '23514', null, 'a practice never becomes a supplement');
select lives_ok($$ update public.practices set amount_en = '250 mg', amount_es = '250 mg' where id = '00000000-0000-4000-8000-0000000056f1' $$,
  'the library''s usual amount can be corrected');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f1', 'daily', 'before_bed', pg_temp.l() + 90) $$,
  '23514', 'a supplement needs an amount', 'a supplement''s item needs an amount');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, times_per_week, amount_en, amount_es, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f1', 'times_per_week', 3, '1', '1', pg_temp.l() + 90) $$,
  '23514', null, 'a supplement is not "n times a week"');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, amount_en, amount_es, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f2', 'daily', '1', '1', pg_temp.l() + 90) $$,
  '23514', null, 'a practice''s item has no amount');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f2', 'daily', 'before_bed', pg_temp.l() + 90) $$,
  '23514', null, 'before bed is a supplement''s time, not a practice''s');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, amount_en, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f1', 'weekdays', 'with_food', '200 mg', pg_temp.l() + 90) $$,
  '23514', 'a supplement needs an amount', 'a supplement''s item needs its amount in both languages');
select lives_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, valid_from)
  values ('00000000-0000-4000-8000-0000000056e5', '00000000-0000-4000-8000-0000000056f1', 'weekdays', 'with_food', '200 mg', '200 mg', pg_temp.l() + 90) $$,
  'the coach adds a supplement to a draft: weekdays, with food, an amount');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, amount_en, amount_es, valid_from)
  values ('00000000-0000-4000-8000-0000000056e4', '00000000-0000-4000-8000-0000000056f1', 'daily', '1', '1', pg_temp.l() + 1) $$,
  '42501', null, 'another coach''s client''s programme: refused');
select throws_ok($$ update public.programme_items set amount_en = '400 mg' where id = '00000000-0000-4000-8000-0000000056d1' $$,
  '23514', null, 'a started supplement keeps its amount: a change is a new version');
reset role;

-- ---------------------------------------------------------------------------------------- ticks
select pg_temp.as_('00000000-0000-4000-8000-0000000056a1', 'aal1');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000056d1', pg_temp.l(), 'Europe/London',
  'partial', now(), gen_random_uuid()) $$, '23514', null, 'a supplement is never taken partly');
create table pg_temp.tick as select * from public.record_completion('00000000-0000-4000-8000-0000000056d1', pg_temp.l(),
  'Europe/London', 'done', now(), '00000000-0000-4000-8000-0000000056b1');
select is((select status from pg_temp.tick), 'done', 'the client ticks a supplement taken');
select is((public.record_completion('00000000-0000-4000-8000-0000000056d1', pg_temp.l(), 'Europe/London', 'done', now(),
  '00000000-0000-4000-8000-0000000056b1')).id, (select id from pg_temp.tick), 'sent again, it lands once');
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  select id, client_id, 3, gen_random_uuid() from pg_temp.tick $$, '23514', null, 'a supplement has no feeling to log');
select lives_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000056d1', pg_temp.l() - 1, 'Europe/London',
  'done', now() - interval '1 day', gen_random_uuid()) $$, 'and yesterday''s');
select throws_ok($$ insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at,
  client_generated_id) values ('00000000-0000-4000-8000-0000000056a1', '00000000-0000-4000-8000-0000000056d1', pg_temp.l() - 2,
  'Europe/London', 'partial', now() - interval '2 days', gen_random_uuid()) $$, '23514', null,
  'nor partly by a direct insert');
select is(pg_temp.undo_today(), 1, 'not taken after all: undone');
select lives_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000056d1', pg_temp.l(), 'Europe/London',
  'done', now(), gen_random_uuid()) $$, 'and taken again');

-- ------------------------------------------------------------------------------ never a practice
select is((select count(*)::int from public.todays_items('00000000-0000-4000-8000-0000000056a1', pg_temp.l())), 1,
  'todays_items lists the practice, not the supplement (the orbit)');
select is((select count(*)::int from public.week_items('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 6, pg_temp.l())
            where practice_id = '00000000-0000-4000-8000-0000000056f1'), 0, 'week_items has no supplement (the rings)');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 1, pg_temp.l() - 1)), '(0,1)',
  'a day with only a supplement taken is not a day practised');
select is((select row(due, done)::text from public.progress_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 1, pg_temp.l() - 1)),
  '(1,0)', 'progress_days (points, levels, streaks) counts the practice only');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal2');
select is((select last_active_at from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000056a1'), null,
  'a supplement taken is not activity on the roster (no flag kept away)');
select is((select (select sum((d ->> 'due')::int) from jsonb_array_elements(days) d) from public.coach_client_summary
            where client_id = '00000000-0000-4000-8000-0000000056a1'), 11::bigint, 'the roster''s days count the practice only');
reset role;

-- ------------------------------------------------------------------------------ supplement_days
select pg_temp.as_('00000000-0000-4000-8000-0000000056a1', 'aal1');
select is((select array_agg(row(day - pg_temp.l(), amount_en, time_of_day, taken)::text order by day)
             from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 2, pg_temp.l())),
  array['(-2,"200 mg",before_bed,f)', '(-1,"200 mg",before_bed,t)', '(0,"200 mg",before_bed,t)'],
  'the client reads their supplements, day by day, taken or not');
select is((select row(title_en, title_es, note_en, note_es)::text
             from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l(), pg_temp.l())),
  '(Magnesium,Magnesio,"An hour before bed.","Una hora antes de dormir.")', 'with the coach''s note in both languages');
select throws_ok($$ select * from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 31, pg_temp.l()) $$,
  '22023', null, 'at most 31 days');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a4', pg_temp.l() - 6, pg_temp.l())), 0,
  'another client reads nothing');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal2');
select is((select array_agg(taken order by day) from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 2, pg_temp.l())),
  array[false, true, true], 'the coach reads what was taken (adherence)');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a4', pg_temp.l() - 6, pg_temp.l())), 0,
  'another coach''s client: nothing');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a2', pg_temp.l() - 6, pg_temp.l())), 7,
  'withdrawn consent: the coach still reads the plan');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a2', pg_temp.l() - 6, pg_temp.l())
            where taken is not null), 0, 'but never whether it was taken (null, not a false "no")');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a3', pg_temp.l() - 21, pg_temp.l() - 19)
            where taken), 1, 'an ended link: the coach reads what was taken while coached');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal1');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 6, pg_temp.l())), 0,
  'the coach at AAL1 reads nothing');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056d0', 'aal2');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 6, pg_temp.l())), 0,
  'another coach reads nothing');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$ select * from public.supplement_days('00000000-0000-4000-8000-0000000056a1', pg_temp.l() - 6, pg_temp.l()) $$,
  '42501', null, 'anon can''t call supplement_days');
reset role;

-- ------------------------------------------------------------------------ consent and the ended link
select pg_temp.as_('00000000-0000-4000-8000-0000000056a2', 'aal1');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000056d4', pg_temp.l(), 'Europe/London',
  'done', now(), gen_random_uuid()) $$, '42501', null, 'withdrawn consent pauses logging supplements');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a2', pg_temp.l() - 3, pg_temp.l() - 3)
            where taken), 1, 'the client still reads their own');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056a3', 'aal1');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000056d5', pg_temp.l() - 6, 'Europe/London',
  'done', now(), gen_random_uuid()) $$, '23514', null, 'an ended client''s supplements are history: no new tick');
select is((select count(*)::int from public.completions where programme_item_id = '00000000-0000-4000-8000-0000000056d5'), 1,
  'and they still read what they took');
reset role;

-- -------------------------------------------------------------------------------- the editor's RPCs
select pg_temp.as_('00000000-0000-4000-8000-0000000056d0', 'aal2');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000056d1', null,
  '00000000-0000-4000-8000-0000000056f1', 'daily', null, null, 'before_bed', '300 mg') $$, '42501', null,
  'another coach can''t change the amount');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal1');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000056d1', null,
  '00000000-0000-4000-8000-0000000056f1', 'daily', null, null, 'before_bed', '300 mg') $$, '42501', null,
  'nor the coach at AAL1');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal2');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000056d1', '00000000-0000-4000-8000-0000000056b2',
  '00000000-0000-4000-8000-0000000056f1', 'daily', null, null, 'before_bed', '300 mg', '300 mg'),
  '00000000-0000-4000-8000-0000000056b2'::uuid, 'a new amount for a supplement under way is a new version');
select is((select row(i.amount_en, i.valid_from = app.latest_today() + 1, o.valid_to = i.valid_from)::text
             from public.programme_items i join public.programme_items o on o.id = i.replaces
            where i.id = '00000000-0000-4000-8000-0000000056b2'), '("300 mg",t,t)',
  'from tomorrow, joined to the one it replaces');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000056d3', null,
  '00000000-0000-4000-8000-0000000056f1', 'daily', null, null, 'on_waking'), '00000000-0000-4000-8000-0000000056d3'::uuid,
  'a change before it starts is made in place');
select is((select row(amount_en, amount_es, time_of_day)::text from public.programme_items where id = '00000000-0000-4000-8000-0000000056d3'),
  '("200 mg","200 mg",on_waking)', 'no amount given keeps the amount');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000056d3', null,
  '00000000-0000-4000-8000-0000000056f4', 'daily', null, null, 'before_bed'), '00000000-0000-4000-8000-0000000056d3'::uuid,
  'swapped for another supplement, with no amount given');
select isnt((select amount_en from public.programme_items where id = '00000000-0000-4000-8000-0000000056d3'), '200 mg',
  'a different supplement never takes the amount of the one it replaces');
select is((select row(amount_en, amount_es)::text from public.programme_items where id = '00000000-0000-4000-8000-0000000056d3'),
  '("1 mg","1 mg")', 'it starts from its usual amount in the library');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000056d3', null,
  '00000000-0000-4000-8000-0000000056f1', 'daily', null, null, 'on_waking', '1 capsule', '1 cápsula'),
  '00000000-0000-4000-8000-0000000056d3'::uuid, 'swapped back with the amounts given');
select is((select row(amount_en, amount_es)::text from public.programme_items where id = '00000000-0000-4000-8000-0000000056d3'),
  '("1 capsule","1 cápsula")', 'the amounts given win');
select lives_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000056d2',
  '00000000-0000-4000-8000-0000000056b3', '00000000-0000-4000-8000-0000000056f2', 'daily', null, null, 'morning', '1', '1') $$,
  'a practice given an amount keeps none');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000056b3' or
            (id = '00000000-0000-4000-8000-0000000056d2' and amount_en is not null)), 0, 'unchanged, and no amount on it');
select lives_ok($$ select public.end_programme_item('00000000-0000-4000-8000-0000000056d3') $$, 'a supplement taken out');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000056d3'), 0,
  'not yet started: gone');
reset role;

-- The server's own writes don't get round it either.
set local role service_role;
select throws_ok($$ insert into public.feedback (completion_id, client_id, mood, client_generated_id)
  select c.id, c.client_id, 3, gen_random_uuid() from public.completions c
   where c.programme_item_id = '00000000-0000-4000-8000-0000000056d1' and c.scheduled_for = pg_temp.l() - 1 $$, '23514', 'a supplement has no feeling to log',
  'service_role can''t log a feeling on a supplement either');
reset role;

-- A day logging was closed all day is never "not taken": P withdrew three days ago and gives
-- consent again now; C reads the two days between as unknown.
set local session_replication_role = replica;
update public.consents set withdrawn_at = now() - interval '3 days'
 where user_id = '00000000-0000-4000-8000-0000000056a2' and not granted;
set local session_replication_role = origin;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000056a2', 'health_data', true, '2026-12');
select pg_temp.as_('00000000-0000-4000-8000-0000000056c0', 'aal2');
select is((select count(*)::int from public.supplement_days('00000000-0000-4000-8000-0000000056a2', pg_temp.l() - 2, pg_temp.l() - 1)
            where taken is false), 0, 'days logging was paused are never "not taken"');
select is((select array_agg(taken order by day) from public.supplement_days('00000000-0000-4000-8000-0000000056a2',
            pg_temp.l() - 3, pg_temp.l())), array[true, null, null, false],
  'taken before the pause, unknown while paused, open again today');
reset role;

-- ---------------------------------------------------------------------- export and the account's end
select pg_temp.as_('00000000-0000-4000-8000-0000000056a1', 'aal1');
select is((select array[(select count(*) from jsonb_array_elements(x -> 'programme_items') i
                          where i ->> 'amount_en' = '200 mg' and i ->> 'amount_es' = '200 mg'),
                        (select count(*) from jsonb_array_elements(x -> 'practices') p
                          where p ->> 'amount_en' = '250 mg' and p ->> 'amount_es' = '250 mg'),
                        (select count(*) from jsonb_array_elements(x -> 'completions') c
                          where c ->> 'programme_item_id' = '00000000-0000-4000-8000-0000000056d1')]
             from (select public.export_my_data() as x) e), array[1, 1, 2]::bigint[],
  'Download my data has the supplements, their amounts and what was taken');
reset role;
delete from auth.users where id = '00000000-0000-4000-8000-0000000056a1';
select is((select count(*)::int from public.completions where client_id = '00000000-0000-4000-8000-0000000056a1'), 0,
  'deleting the account takes what was taken with it');

select * from finish();
rollback;
