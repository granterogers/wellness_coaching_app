-- todays_items, consistency and export_my_data (brief §8, §15): the worked example
-- src/shared/cadence.test.ts also checks, who sees what through them, and what the export holds.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

-- Coach C, unlinked coach C2. A and B active with consent, N active without, U unlinked.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000005c0', 'coach@today.example.test'),
  ('00000000-0000-4000-8000-0000000005c9', 'coach2@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b1', 'a@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b2', 'b@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b3', 'n@today.example.test'),
  ('00000000-0000-4000-8000-0000000005b6', 'u@today.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000005c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000005c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000005b1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000005b2', 'client', 'Bea'),
  ('00000000-0000-4000-8000-0000000005b3', 'client', 'Noa'),
  ('00000000-0000-4000-8000-0000000005b6', 'client', 'Uma');
insert into public.client_settings (client_id)
select id from public.profiles where role = 'client' and id::text like '00000000-0000-4000-8000-0000000005%';
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'active', '2026-10-01'),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'active', '2026-10-01'),
  ('00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b3', 'active', '2026-10-01');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000005b1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000005b2', 'health_data', true, '2026-12');
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000005f1', '00000000-0000-4000-8000-0000000005c0', 'meditation', 'Sit', 'Sentarse', 10),
  ('00000000-0000-4000-8000-0000000005f2', '00000000-0000-4000-8000-0000000005c0', 'breathwork', 'Breathe', 'Respirar', 5),
  ('00000000-0000-4000-8000-0000000005f3', '00000000-0000-4000-8000-0000000005c0', 'mobility', 'Walk', 'Caminar', 20),
  ('00000000-0000-4000-8000-0000000005f4', '00000000-0000-4000-8000-0000000005c0', 'mantra', 'Chant', 'Cantar', 10),
  ('00000000-0000-4000-8000-0000000005f5', '00000000-0000-4000-8000-0000000005c0', 'strength', 'Lift', 'Levantar', 15);
-- The worked example: week of Monday 2 November 2026. A's programme starts on the Tuesday; an
-- earlier one, with the same practice, ended on the Monday; a draft never shows. da runs alongside
-- 4a/4b with the same practice on Tuesdays: a separate slot, so its ticks don't count for them.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000005e1', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'A', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'B', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000005e3', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b3', 'N', '2026-11-03', '2027-03-31', 'active'),
  ('00000000-0000-4000-8000-0000000005e4', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'Before', '2026-11-01', '2026-11-02', 'ended'),
  ('00000000-0000-4000-8000-0000000005e5', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b1', 'Draft', '2026-11-03', '2026-11-30', 'draft');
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
  ('00000000-0000-4000-8000-0000000005d6', '00000000-0000-4000-8000-0000000005e5', '00000000-0000-4000-8000-0000000005f1', 'daily', null, null, 'morning', 1, '2026-11-03', null);
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d1', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054a', '2026-11-03', 'UTC', 'partial', '2026-11-03 12:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d1', '2026-11-05', 'UTC', 'done', '2026-11-05 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054b', '2026-11-06', 'UTC', 'done', '2026-11-06 12:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005da', '2026-11-03', 'UTC', 'done', '2026-11-03 12:30Z', gen_random_uuid()),
  -- A third that week, past the two asked for.
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-00000000054b', '2026-11-08', 'UTC', 'done', '2026-11-08 12:00Z', gen_random_uuid()),
  -- The same practice in the programme that ended: not counted towards this one's week.
  ('00000000-0000-4000-8000-0000000005b1', '00000000-0000-4000-8000-0000000005d5', '2026-11-02', 'UTC', 'done', '2026-11-02 08:00Z', gen_random_uuid()),
  -- B's and N's ticks, for the cross-client checks.
  ('00000000-0000-4000-8000-0000000005b2', '00000000-0000-4000-8000-0000000005d7', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000005b3', '00000000-0000-4000-8000-0000000005d8', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid());
insert into public.rest_days (client_id, local_date) values
  ('00000000-0000-4000-8000-0000000005b1', '2026-11-07'),
  ('00000000-0000-4000-8000-0000000005b2', '2026-11-04');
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
          '(5,6)', 'consistency: 5 of 6 days (the ended programme''s Monday counts), the rest day left out');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-10-31', '2026-10-31')),
          '(0,0)', 'a day with nothing due isn''t scheduled');
select throws_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-11-08', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 401 days', 'a backwards range is refused');
select throws_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-01-01', '2027-02-06')$$,
  '22023', 'pick a range of 1 to 401 days', 'an over-long range is refused');
select lives_ok($$select * from public.consistency('00000000-0000-4000-8000-0000000005b1', '2026-01-01', '2027-02-05')$$,
  '401 days is fine');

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
          '(5,6)', 'and their consistency');
select is((select array_agg(coalesce(status, '-'))
             from public.todays_items('00000000-0000-4000-8000-0000000005b3', '2026-11-03')),
          '{-}'::text[], 'without consent the coach sees their own programme but no ticks');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000005b3', '2026-11-02', '2026-11-08')),
          '(,)', 'and no consistency, rather than a false 0');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03'), '{}'::text[], 'the coach without MFA sees nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c9', 'aal2');
select is(pg_temp.today('00000000-0000-4000-8000-0000000005b1', '2026-11-03'), '{}'::text[], 'another coach sees nothing');

-- ---------------------------------------------------------------------------------------------
-- export_my_data
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005b1');
create temp table ex on commit drop as select public.export_my_data() as j;
grant select on ex to public;
select is((select array_agg(k order by k) from ex, jsonb_object_keys(j) k),
          '{coaching,completions,consents,exported_at,feedback,practices,profile,programme_items,programmes,reflections,rest_days,screenings,settings,voice_notes}'::text[],
          'the export''s sections (nothing coach-only)');
select is((select j->'profile'->>'full_name' from ex), 'Ana', 'A''s own profile');
select is((select jsonb_array_length(j->'completions') from ex), 7, 'A''s seven ticks, nobody else''s');
select is((select jsonb_array_length(j->'programmes') from ex), 2, 'A''s programmes, not the draft');
select is((select jsonb_array_length(j->'programme_items') from ex), 8, 'every version of their items');
select is((select jsonb_array_length(j->'practices') from ex), 5, 'the practices in them');
select ok((select bool_and(not (p ? 'coach_id') and not (p ? 'is_template')) from ex, jsonb_array_elements(j->'practices') p),
          'practices without the coach''s library fields');
select is((select row(jsonb_array_length(j->'rest_days'), jsonb_array_length(j->'reflections'), jsonb_array_length(j->'consents'))::text from ex),
          '(1,0,1)', 'A''s rest day and consent; B''s reflection isn''t there');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005b6');
select is((select row(public.export_my_data()->'profile'->>'full_name', jsonb_array_length(public.export_my_data()->'programmes'))::text),
          '(Uma,0)', 'an unlinked client gets their own profile and nothing else');

-- ---------------------------------------------------------------------------------------------
-- Programme lifecycle that the rules lean on
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
update public.programmes set status = 'ended' where id = '00000000-0000-4000-8000-0000000005e3';
reset role;
select is((select ends_on from public.programmes where id = '00000000-0000-4000-8000-0000000005e3'),
          (now() at time zone 'Europe/London')::date, 'ending a programme early brings its end to the client''s today');

-- ---------------------------------------------------------------------------------------------
-- Privileges
reset role;
select ok(not has_function_privilege('anon', 'public.export_my_data()', 'execute')
  and not has_function_privilege('anon', 'public.todays_items(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.consistency(uuid, date, date)', 'execute')
  and not has_function_privilege('anon', 'app.due_items(uuid, date, boolean)', 'execute'), 'anon runs none of them');
select ok(not exists (select 1 from pg_proc where proname in ('export_my_data', 'todays_items', 'consistency', 'due_items')
                       and prosecdef), 'all run as the caller, under their RLS');
select ok(not has_function_privilege('service_role', 'public.export_my_data()', 'execute'),
          'export is for the signed-in person only');

select * from finish();
rollback;
