-- todays_items, consistency and export_my_data (brief §8, §15): the worked example
-- src/shared/cadence.test.ts also checks, who sees what through them, and what the export holds.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);

-- Coach C, unlinked coach C2. A and B active with consent, N active without, W active and withdrew
-- consent, I invited, E ended (consent), U unlinked.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000005c0', 'coach@today.example.test'),
  ('00000000-0000-4000-8000-0000000005c9', 'coach2@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b1', 'a@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b2', 'b@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b3', 'n@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b4', 'w@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b5', 'i@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b7', 'e@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b6', 'u@today.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000005c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000005c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000005b1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000005b2', 'client', 'Bea'),
  ('00000000-0000-4000-8000-0000000005b3', 'client', 'Noa'),
  ('00000000-0000-4000-8000-0000000005b4', 'client', 'Wen'),
  ('00000000-0000-4000-8000-0000000005b5', 'client', 'Ivo'),
  ('00000000-0000-4000-8000-0000000005b7', 'client', 'Eli'),
  ('00000000-0000-4000-8000-0000000005b6', 'client', 'Uma');
insert into public.client_settings (client_id)
select id from public.profiles where role = 'client' and id::text like '00000000-0000-4000-8000-0000000005%';
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'active', '2026-10-01'),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'active', '2026-10-01'),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b3', 'active', '2026-10-01');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b4', 'active', '2026-10-01', null),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b5', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b7', 'ended', '2026-10-01', '2026-12-01');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000005b1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000005b2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000005b7', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000005b4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000005b5', 'health_data', true, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000005b4', 'health_data', false, '2026-12');
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000005f1', '00000000-0000-4000-8000-0000000005c0', 'meditation', 'Sit', 'Sentarse', 10),
  ('00000000-0000-4000-8000-0000000005f2', '00000000-0000-4000-8000-0000000005c0', 'breathwork', 'Breathe', 'Respirar', 5),
  ('00000000-0000-4000-8000-0000000005f3', '00000000-0000-4000-8000-0000000005c0', 'mobility', 'Walk', 'Caminar', 20),
  ('00000000-0000-4000-8000-0000000005f4', '00000000-0000-4000-8000-0000000005c0', 'mantra', 'Chant', 'Cantar', 10),
  ('00000000-0000-4000-8000-0000000005f5', '00000000-0000-4000-8000-0000000005c0', 'strength', 'Lift', 'Levantar', 15),
  -- Only in A's draft, and only in the coach's library: neither is A's to export.
  ('00000000-0000-4000-8000-0000000005f6', '00000000-0000-4000-8000-0000000005c0', 'yoga', 'Draft only', 'Solo borrador', 15);
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min, is_template) values
  ('00000000-0000-4000-8000-0000000005f9', '00000000-0000-4000-8000-0000000005c0', 'yoga', 'Library', 'Biblioteca', 15, true);
-- The worked example: week of Monday 2 November 2026. A's programme starts on the Tuesday; an
-- earlier one, with the same practice, ended on the Monday; a draft never shows. da runs alongside
-- 4a/4b with the same practice on Tuesdays: a separate slot, so its ticks don't count for them.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'A', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'B', '2026-11-03', '2027-03-31', 'active'),
  ('00000000-0000-4000-8000-0000000005e3', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b3', 'N', '2026-11-03', '2027-03-31', 'active'),
  ('00000000-0000-4000-8000-0000000005e4', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'Before', '2026-11-01', '2026-11-02', 'ended'),
  ('00000000-0000-4000-8000-0000000005e5', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'Draft', '2026-11-03', '2026-11-30', 'draft'),
  ('00000000-0000-4000-8000-0000000005e6', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b4', 'W', '2026-11-03', '2027-03-31', 'active'),
  ('00000000-0000-4000-8000-0000000005e7', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b5', 'I', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000005e8', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b7', 'E', '2026-11-03', '2026-11-30', 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, times_per_week, time_of_day, sort_order, valid_from, valid_to) values
  ('00000000-0000-4000-8000-0000000005d0', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f5', 'specific_days', '{7}', null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d1', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d2', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f2', 'weekdays', null, null, 'evening', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d3', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f3', 'specific_days', '{1,3,5}', null, 'afternoon', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-00000000054a', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f4', 'times_per_week', null, 2, 'anytime', 1, '2026-11-03', '2026-11-06'),
  ('00000000-0000-4000-8000-00000000054b', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f4', 'times_per_week', null, 2, 'anytime', 2, '2026-11-06', null),
  ('00000000-0000-4000-8000-0000000005da', '00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005f4', 'specific_days', '{2}', null, 'anytime', 3, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d7', '00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d8', '00000000-0000-4000-8000-0000000005e3', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005d5', '00000000-0000-4000-8000-0000000005e4', '00000000-0000-4000-8000-0000000005f4', 'daily', null, null, 'morning', 1, '2026-11-01', null),
  ('00000000-0000-4000-8000-0000000005d6', '00000000-0000-4000-8000-0000000005e5', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005db', '00000000-0000-4000-8000-0000000005e5', '00000000-0000-4000-8000-0000000005f6', 'daily', null, null, 'evening', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005dc', '00000000-0000-4000-8000-0000000005e6', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005dd', '00000000-0000-4000-8000-0000000005e7', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null),
  ('00000000-0000-4000-8000-0000000005de', '00000000-0000-4000-8000-0000000005e8', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null);
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d1', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054a', '2026-11-03', 'UTC', 'partial', '2026-11-03 12:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d1', '2026-11-05', 'UTC', 'done', '2026-11-05 08:00Z', gen_random_uuid()),
  -- The Sundays practice done on a Wednesday: not listed that day, but the day counts as practised.
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d0', '2026-11-04', 'UTC', 'done', '2026-11-04 18:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054b', '2026-11-06', 'UTC', 'done', '2026-11-06 12:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005da', '2026-11-03', 'UTC', 'done', '2026-11-03 12:30Z', gen_random_uuid()),
  -- A third that week, past the two asked for.
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054b', '2026-11-08', 'UTC', 'done', '2026-11-08 12:00Z', gen_random_uuid()),
  -- The same practice in the programme that ended: not counted towards this one's week.
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d5', '2026-11-02', 'UTC', 'done', '2026-11-02 08:00Z', gen_random_uuid()),
  -- B's and N's ticks, for the cross-client checks.
  ('00000000-0000-4000-8000-0000000005b2', '00000000-0000-4000-8000-0000000005d7', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b3', '00000000-0000-4000-8000-0000000005d8', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b4', '00000000-0000-4000-8000-0000000005dc', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b5', '00000000-0000-4000-8000-0000000005dd', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b7', '00000000-0000-4000-8000-0000000005de', '2026-11-04', 'UTC', 'done', '2026-11-04 08:00Z', gen_random_uuid());
insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000005b1', '2026-11-07'),
  ('00000000-0000-4000-8000-0000000005b2', '2026-11-04'),
  ('00000000-0000-4000-8000-0000000005b3', '2026-11-03'),
  ('00000000-0000-4000-8000-0000000005b4', '2026-11-03'),
  ('00000000-0000-4000-8000-0000000005b5', '2026-11-03'),
  ('00000000-0000-4000-8000-0000000005b7', '2026-11-03');
-- An ended link's coach reads only what was recorded while they coached: date that row inside the link.
update public.rest_days set created_at = '2026-11-03 07:00Z' where client_id = '00000000-0000-4000-8000-0000000005b7';
insert into public.reflections (client_id, week_start, mood) values
  ('00000000-0000-4000-8000-0000000005b2', '2026-11-02', 4);

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- The day's list as short names, in the order todays_items returns it.
create function pg_temp.today(client uuid, day date) returns text[] language sql as $$
  select coalesce(array_agg(right(t.item_id::text, 2) order by t.ordinality), '{}')
    from public.todays_items(client, day) with ordinality t
$$;
grant execute on function pg_temp.today(uuid, date) to public;

-- ---------------------------------------------------------------------------------------------
-- The worked example, as A
select pg_temp.login('00000000-0000-4000-8000-0000000005b1');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-02'), '{}'::text[], 'nothing before the programme starts (the ended one doesn''t show)');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03'), '{d1,d2,4a,da}'::text[], 'Tuesday: daily, weekdays, twice a week, Tuesdays');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-04'), '{d1,d3,d2,4a}'::text[], 'Wednesday adds Mon/Wed/Fri, morning to evening (the other programme''s and the Tuesday slot''s ticks don''t count)');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-05'), '{d1,d2,4a}'::text[], 'twice a week: one of two so far');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-06'), '{d1,d3,d2,4b}'::text[], 'ticked today, so it stays (new version, old ticks count)');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-07'), '{d1}'::text[], 'twice already this week');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-08'), '{d0,d1,4b}'::text[], 'Sunday: same slot and order break ties by id; a tick past the quota stays listed');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-09'), '{d1,d3,d2,4b}'::text[], 'a new week');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-12-01'), '{}'::text[], 'nothing after it ends');

select is((select array_agg(coalesce(status, '-') order by ordinality)
             from public.todays_items('00000000-0000-4000-8000-0000000005b1', '2026-11-03') with ordinality),
          '{done,-,partial,done}'::text[], 'each item carries the day''s tick');
select ok((select bool_and(rest_day) from public.todays_items('00000000-0000-4000-8000-0000000005b1', '2026-11-07'))
          and not (select bool_or(rest_day) from public.todays_items('00000000-0000-4000-8000-0000000005b1', '2026-11-06')),
          'the rest-day flag');
select is((select row(type, title_en, title_es, duration_min, time_of_day, cadence)::text
             from public.todays_items('00000000-0000-4000-8000-0000000005b1', '2026-11-03') limit 1),
          '(meditation,Sit,Sentarse,10,morning,daily)', 'practice details come along');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08')),
          '(6,6)', 'consistency: 6 of 6 days (the ended programme''s Monday and an off-day tick count), the rest day left out');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-10-31', '2026-10-31')),
          '(0,0)', 'a day with nothing due isn''t scheduled');
select throws_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-08', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 91 days', 'a backwards range is refused');
select throws_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-08-09', '2026-11-08')$$,
  '22023', 'pick a range of 1 to 91 days', 'an over-long range is refused');
select lives_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-08-10', '2026-11-08')$$,
  '91 days is fine');
select throws_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '-infinity', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 91 days', 'an endless range is refused');

-- ---------------------------------------------------------------------------------------------
-- Through RLS: nobody sees anyone else's
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b2', '2026-11-03'), '{}'::text[], 'A doesn''t see B''s day');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b2', '2026-11-02', '2026-11-08')),
          '(,)', 'or B''s consistency');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is((select array_agg(coalesce(status, '-') order by ordinality)
             from public.todays_items('00000000-0000-4000-8000-0000000005b1', '2026-11-03') with ordinality),
          '{done,-,partial,done}'::text[], 'the coach sees a consenting client''s day and ticks');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08')),
          '(6,6)', 'and their consistency');
select is((select array_agg(coalesce(status, '-'))
             from public.todays_items('00000000-0000-4000-8000-0000000005b3', '2026-11-03')),
          '{-}'::text[], 'without consent the coach sees their own programme but no ticks');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b3', '2026-11-02', '2026-11-08')),
          '(,)', 'and no consistency, rather than a false 0');
select ok(not (select bool_or(rest_day) from public.todays_items('00000000-0000-4000-8000-0000000005b3', '2026-11-03')),
          'or rest day');
select is((select array_agg(coalesce(status, '-') || rest_day::text)
             from public.todays_items('00000000-0000-4000-8000-0000000005b4', '2026-11-03')),
          '{-false}'::text[], 'consent withdrawn later: the plan, no tick, no rest day');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b4', '2026-11-02', '2026-11-08')),
          '(,)', 'and no consistency');
select is((select array_agg(coalesce(status, '-') || rest_day::text)
             from public.todays_items('00000000-0000-4000-8000-0000000005b5', '2026-11-03')),
          '{-false}'::text[], 'an invited client: the plan, no tick, no rest day');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b5', '2026-11-02', '2026-11-08')),
          '(,)', 'and no consistency');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b7', '2026-11-02', '2026-11-08')),
          '(1,5)', 'an ended client with consent: still readable, rest day left out');

-- Without consent the coach's Today never reads the client's ticks, so even its timing can't say
-- whether there are any (a twice-a-week item met in hidden ticks still shows as due).
reset role;
insert into public.programme_items (id, programme_id, practice_id, cadence, times_per_week, time_of_day, sort_order, valid_from)
values ('00000000-0000-4000-8000-0000000005d9', '00000000-0000-4000-8000-0000000005e3', '00000000-0000-4000-8000-0000000005f2',
        'times_per_week', 1, 'anytime', 2, '2026-11-03');
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
values ('00000000-0000-4000-8000-0000000005b3', '00000000-0000-4000-8000-0000000005d9', '2026-11-03', 'UTC', 'done',
        '2026-11-03 09:00Z', gen_random_uuid());
create function pg_temp.reads(rel regclass) returns bigint language sql as $$
  select seq_scan + coalesce(idx_scan, 0) from pg_stat_xact_user_tables where relid = rel
$$;
grant execute on function pg_temp.reads(regclass) to public;
create temp table reads0 on commit drop as
  select pg_temp.reads('public.completions') as ticks, pg_temp.reads('public.rest_days') as rests;
grant select on reads0 to public;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b3', '2026-11-04'), '{d8,d9}'::text[],
          'without consent a met twice-a-week quota isn''t revealed');
select pg_temp.today('00000000-0000-4000-8000-0000000005b3', '2026-11-03');
reset role;
select is((select row(pg_temp.reads('public.completions') - ticks, pg_temp.reads('public.rest_days') - rests)::text from reads0),
          '(0,0)', 'and the client''s ticks and rest days are never read');
-- The counters do move when the coach may read them, so the check above means something.
update reads0 set ticks = pg_temp.reads('public.completions'), rests = pg_temp.reads('public.rest_days');
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03');
reset role;
select ok((select pg_temp.reads('public.completions') > ticks and pg_temp.reads('public.rest_days') > rests from reads0),
          'with consent the same call reads both');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03'), '{}'::text[], 'the coach without MFA sees nothing');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08')), '(,)', 'nor consistency');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c9', 'aal2');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03'), '{}'::text[], 'another coach sees nothing');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08')), '(,)', 'nor consistency');

-- ---------------------------------------------------------------------------------------------
-- export_my_data
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005b1');
create temp table ex on commit drop as select public.export_my_data() as j;
grant select on ex to public;
select is((select array_agg(k order by k) from ex, jsonb_object_keys(j) k),
          '{checkin_answers,checkin_questions,coaching,completions,consents,exported_at,feedback,messages,practices,profile,programme_items,programmes,reflections,rest_days,screenings,sessions,settings,voice_notes}'::text[],
          'the export''s sections (nothing coach-only)');
select is((select j->'profile'->>'full_name' from ex), 'Ana', 'A''s own profile');
select is((select jsonb_array_length(j->'completions') from ex), 8, 'A''s eight ticks, nobody else''s');
select is((select jsonb_array_length(j->'programmes') from ex), 2, 'A''s programmes, not the draft');
select is((select jsonb_array_length(j->'programme_items') from ex), 8, 'every version of their items');
select is((select jsonb_array_length(j->'practices') from ex), 5, 'the practices in them');
select ok((select bool_and(not (p ? 'coach_id') and not (p ? 'is_template')) from ex, jsonb_array_elements(j->'practices') p),
          'practices without the coach''s library fields');
select ok((select bool_and(p->>'title_en' not in ('Draft only', 'Library')) from ex, jsonb_array_elements(j->'practices') p),
          'nor practices only in a draft or the library');
select is((select row(jsonb_array_length(j->'rest_days'), jsonb_array_length(j->'reflections'), jsonb_array_length(j->'consents'))::text from ex),
          '(1,0,1)', 'A''s rest day and consent; B''s reflection isn''t there');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005b6');
select is((select row(public.export_my_data()->'profile'->>'full_name', jsonb_array_length(public.export_my_data()->'programmes'))::text),
          '(Uma,0)', 'an unlinked client gets their own profile and nothing else');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is((select jsonb_array_length(public.export_my_data()->'programmes') + jsonb_array_length(public.export_my_data()->'completions')
                + jsonb_array_length(public.export_my_data()->'rest_days')),
          0, 'the coach''s own export holds no client''s rows');

-- ---------------------------------------------------------------------------------------------
-- Programme lifecycle that the rules lean on (its own programmes, dated from today)
reset role;
update public.programmes set status = 'ended'
 where id in ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-0000000005e6');
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'B now', current_date - 5, current_date + 60, 'active'),
  ('00000000-0000-4000-8000-0000000005a4', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b4', 'W now', current_date - 5, current_date + 60, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000005a7', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000005f1', 'daily', 'morning', 1, current_date - 5),
  ('00000000-0000-4000-8000-0000000005a8', '00000000-0000-4000-8000-0000000005a4', '00000000-0000-4000-8000-0000000005f1', 'daily', 'morning', 1, current_date - 5);
-- B (consent) and W (withdrew it) both logged tomorrow (London) from a device ahead of their zone.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('00000000-0000-4000-8000-0000000005b2', '00000000-0000-4000-8000-0000000005a7',
   (now() at time zone 'Europe/London')::date + 1, 'Pacific/Kiritimati', 'done', now(), gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b4', '00000000-0000-4000-8000-0000000005a8',
   (now() at time zone 'Europe/London')::date + 1, 'Pacific/Kiritimati', 'done', now(), gen_random_uuid());
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
update public.programmes set status = 'ended'
 where id in ('00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000005e1');
select public.set_client_status('00000000-0000-4000-8000-0000000005b4', 'ended');
reset role;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000005ef', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'Later', current_date + 10, current_date + 40, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000005df', '00000000-0000-4000-8000-0000000005ef', '00000000-0000-4000-8000-0000000005f1', 'daily', 'morning', 1, current_date + 10);
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
update public.programmes set status = 'ended' where id = '00000000-0000-4000-8000-0000000005ef';
reset role;
select is((select ends_on from public.programmes where id = '00000000-0000-4000-8000-0000000005a2'),
          (now() at time zone 'Europe/London')::date, 'ending a programme early brings its end to the client''s today');
select is((select ends_on from public.programmes where id = '00000000-0000-4000-8000-0000000005a4'),
          (now() at time zone 'Europe/London')::date,
          'ending coaching does the same, and a hidden tick ahead doesn''t move it (nothing to read off ends_on)');
select is((select ends_on from public.programmes where id = '00000000-0000-4000-8000-0000000005e1'),
          '2026-11-30'::date, 'a programme past its end keeps it');
select is((select ends_on - starts_on from public.programmes where id = '00000000-0000-4000-8000-0000000005ef'),
          -1, 'one ended before it started ends the day before');
select is((select count(*) from app.due_items('00000000-0000-4000-8000-0000000005b1', current_date + 10, current_date + 10, true)),
          0::bigint, 'so it is never due');
select throws_ok($$insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
                   values ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b6', 'X', current_date, current_date - 1, 'draft')$$,
  '23514', null, 'only an ended programme may end the day before it starts');
select throws_ok($$insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
                   values ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b6', 'X', current_date, current_date - 2, 'ended')$$,
  '23514', null, 'and no earlier than that');

-- ---------------------------------------------------------------------------------------------
-- Privileges
reset role;
select ok(not has_function_privilege('anon', 'public.export_my_data()', 'execute')
  and not has_function_privilege('anon', 'public.todays_items(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.consistency(uuid, date, date)', 'execute')
  and not has_function_privilege('anon', 'app.due_items(uuid, date, date, boolean)', 'execute'), 'anon runs none of them');
select ok(has_function_privilege('authenticated', 'public.export_my_data()', 'execute')
  and has_function_privilege('authenticated', 'public.todays_items(uuid, date)', 'execute')
  and has_function_privilege('authenticated', 'public.consistency(uuid, date, date)', 'execute')
  and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                   where p.proname in ('export_my_data', 'todays_items', 'consistency', 'due_items', 'sees_logs')
                     and a.grantee = 0), 'signed-in people run them; PUBLIC runs none');
select ok(not exists (select 1 from pg_proc where proname in ('export_my_data', 'todays_items', 'consistency', 'due_items',
                                                             'sees_logs', 'programmes_settle_end')
                       and prosecdef), 'all run as the caller, under their RLS');
select ok((select bool_and('search_path=""' = any (proconfig)) from pg_proc
            where oid in ('app.due_items(uuid,date,date,boolean)'::regprocedure, 'public.todays_items(uuid,date)'::regprocedure,
                          'public.consistency(uuid,date,date)'::regprocedure, 'public.export_my_data()'::regprocedure,
                          'app.sees_logs(uuid)'::regprocedure,
                          'app.programmes_settle_end()'::regprocedure)), 'all with an empty search_path');
select ok(not has_function_privilege('service_role', 'public.export_my_data()', 'execute')
  and not has_function_privilege('service_role', 'public.todays_items(uuid, date)', 'execute')
  and not has_function_privilege('service_role', 'public.consistency(uuid, date, date)', 'execute')
  and not has_function_privilege('service_role', 'app.due_items(uuid, date, date, boolean)', 'execute'),
          'nothing that bypasses RLS runs them');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = 'app.programmes_settle_end()'::regprocedure and a.grantee <> p.proowner),
          'the end-day rule is the trigger''s alone (nobody can call it to read ticks)');

select * from finish();
rollback;
