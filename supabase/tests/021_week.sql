-- week_items (brief §8, the Week screen): each day matches todays_items, programmes that ended
-- still show for the days they ran, and who sees what through it. Uses 020_today's worked example.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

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
  -- Only in A's draft.
  ('00000000-0000-4000-8000-0000000005f6', '00000000-0000-4000-8000-0000000005c0', 'yoga', 'Draft only', 'Solo borrador', 15);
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

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- A week as day:item:status:rest strings, in the order week_items returns it.
create function pg_temp.week(client uuid, from_day date, to_day date) returns text[] language sql as $$
  select coalesce(array_agg(w.day || ':' || right(w.item_id::text, 2) || ':' || coalesce(w.status, '-') || ':' || w.rest_day
                            order by w.ordinality), '{}')
    from public.week_items(client, from_day, to_day) with ordinality w
$$;
-- The same, one todays_items call per day (only programmes still live).
create function pg_temp.days(client uuid, from_day date, to_day date) returns text[] language sql as $$
  select coalesce(array_agg(d::date || ':' || right(t.item_id::text, 2) || ':' || coalesce(t.status, '-') || ':' || t.rest_day
                            order by d, t.ordinality), '{}')
    from pg_catalog.generate_series(from_day, to_day, interval '1 day') d,
         public.todays_items(client, d::date) with ordinality t
$$;
grant execute on function pg_temp.week(uuid, date, date), pg_temp.days(uuid, date, date) to public;

-- ---------------------------------------------------------------------------------------------
-- As A
select pg_temp.login('00000000-0000-4000-8000-0000000005b1');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'),
          pg_temp.days('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'),
          'each day is exactly that day''s list, ticks and rest day included');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-02'),
          '{2026-11-02:d5:done:false}'::text[], 'an ended programme still shows on the days it ran');
select is((select count(*) from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08') w
            where w.title_en = 'Draft only'), 0::bigint, 'a draft never shows');
select ok((select bool_and(w.rest_day = (w.day = '2026-11-07'))
             from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-02', '2026-11-08') w),
          'the rest-day flag on its day only');
select is((select row(type, title_en, title_es, time_of_day)::text
             from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-03') limit 1),
          '(meditation,Sit,Sentarse,morning)', 'practice details come along');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b2', '2026-11-02', '2026-11-08'), '{}'::text[],
          'A doesn''t see B''s week');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-08', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 31 days', 'a backwards range is refused');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-01', '2026-12-02')$$,
  '22023', 'pick a range of 1 to 31 days', 'more than 31 days is refused');
select lives_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-01', '2026-12-01')$$,
  '31 days is fine');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', null, '2026-11-02')$$,
  '22023', 'pick a range of 1 to 31 days', 'a missing date is refused');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '-infinity', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 31 days', 'an endless range is refused');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-02', null)$$,
  '22023', 'pick a range of 1 to 31 days', 'a missing end is refused');
select throws_ok($$select * from public.week_items('00000000-0000-4000-8000-0000000005b1', '2026-11-02', 'infinity')$$,
  '22023', 'pick a range of 1 to 31 days', 'an endless end is refused');

-- ---------------------------------------------------------------------------------------------
-- The coach
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'),
          pg_temp.days('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'),
          'the coach sees a consenting client''s week as the client does');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b3', '2026-11-03', '2026-11-04'),
          '{2026-11-03:d8:-:false,2026-11-04:d8:-:false}'::text[],
          'without consent: the plan, no ticks, no rest day');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b4', '2026-11-03', '2026-11-03'),
          '{2026-11-03:dc:-:false}'::text[], 'consent withdrawn later: the same');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'), '{}'::text[],
          'the coach without MFA sees nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c9', 'aal2');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09'), '{}'::text[],
          'another coach sees nothing');

-- ---------------------------------------------------------------------------------------------
-- Without consent nothing hidden is read; other kinds of link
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
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b3', '2026-11-03', '2026-11-09'),
          (select array_agg(d::date || ':' || i || ':-:false' order by d, i)
             from generate_series('2026-11-03'::date, '2026-11-09', '1 day') d, unnest(array['d8', 'd9']) i),
          'without consent a met once-a-week quota stays due all week');
reset role;
select is((select row(pg_temp.reads('public.completions') - ticks, pg_temp.reads('public.rest_days') - rests)::text from reads0),
          '(0,0)', 'and week_items never reads the client''s ticks or rest days');
update reads0 set ticks = pg_temp.reads('public.completions'), rests = pg_temp.reads('public.rest_days');
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select pg_temp.week('00000000-0000-4000-8000-0000000005b1', '2026-11-03', '2026-11-09');
reset role;
select ok((select pg_temp.reads('public.completions') > ticks and pg_temp.reads('public.rest_days') > rests from reads0),
          'with consent the same call reads both');
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b5', '2026-11-03', '2026-11-04'),
          '{2026-11-03:dd:-:false,2026-11-04:dd:-:false}'::text[], 'an invited client: the plan, no tick, no rest day');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b7', '2026-11-03', '2026-11-04'),
          '{2026-11-03:de:-:true,2026-11-04:de:done:false}'::text[], 'an ended client with consent: read-only history');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b6', '2026-11-03', '2026-11-30'), '{}'::text[],
          'an unlinked client: nothing');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Ended programmes' last days. E's programme ran to its planned end (30 November, unticked): that
-- day still shows, as consistency counts it.
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is(pg_temp.week('00000000-0000-4000-8000-0000000005b7', '2026-11-30', '2026-11-30'),
          '{2026-11-30:de:-:false}'::text[], 'a programme that ran to its end still shows its unticked last day');
select is((select count(distinct day)::int from public.week_items('00000000-0000-4000-8000-0000000005b7', '2026-11-24', '2026-11-30')),
          (select scheduled_days from public.consistency('00000000-0000-4000-8000-0000000005b7', '2026-11-24', '2026-11-30')),
          'the Week draws every day consistency counts as scheduled');
-- The coach ends B's and N's current programmes early, today (dated from today, so this never
-- goes stale). B ticked one of two practices today; N (no consent) too, hidden from the coach.
reset role;
-- One live programme each: the November ones make way (nothing after this reads them).
delete from public.completions where client_id in ('00000000-0000-4000-8000-0000000005b2', '00000000-0000-4000-8000-0000000005b3');
delete from public.programmes where id in ('00000000-0000-4000-8000-0000000005e2', '00000000-0000-4000-8000-0000000005e3');
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000005ea', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b2', 'B now', current_date - 5, current_date + 60, 'active'),
  ('00000000-0000-4000-8000-0000000005eb', '00000000-0000-4000-8000-0000000005c0', '00000000-0000-4000-8000-0000000005b3', 'N now', current_date - 5, current_date + 60, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000005ea', '00000000-0000-4000-8000-0000000005f1', 'daily', 'morning', 1, current_date - 5),
  ('00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000005ea', '00000000-0000-4000-8000-0000000005f2', 'daily', 'evening', 1, current_date - 5),
  ('00000000-0000-4000-8000-0000000005a3', '00000000-0000-4000-8000-0000000005eb', '00000000-0000-4000-8000-0000000005f1', 'daily', 'morning', 1, current_date - 5);
create temp table now_days on commit drop as
  select pr.id as client, (now() at time zone pr.timezone)::date as day from public.profiles pr
   where pr.id in ('00000000-0000-4000-8000-0000000005b2', '00000000-0000-4000-8000-0000000005b3');
grant select on now_days to public;
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
select n.client, i.id, n.day, 'UTC', 'done', now(), gen_random_uuid()
  from now_days n
  join (values ('00000000-0000-4000-8000-0000000005b2'::uuid, '00000000-0000-4000-8000-0000000005a1'::uuid),
               ('00000000-0000-4000-8000-0000000005b3'::uuid, '00000000-0000-4000-8000-0000000005a3'::uuid)) i(client, id)
    on i.client = n.client;
update public.programmes set status = 'ended'
 where id in ('00000000-0000-4000-8000-0000000005ea', '00000000-0000-4000-8000-0000000005eb');
select pg_temp.login('00000000-0000-4000-8000-0000000005b2');
select is((select pg_temp.week(client, day - 1, day) from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          (select array[(day - 1) || ':a1:-:false', (day - 1) || ':a2:-:false', day || ':a1:done:false']
             from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          'ended early today: the Week keeps today''s tick and drops what can''t be ticked any more');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0', 'aal2');
select is((select pg_temp.week(client, day - 1, day) from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          (select array[(day - 1) || ':a1:-:false', (day - 1) || ':a2:-:false', day || ':a1:done:false']
             from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          'the coach with consent sees the same');
select is((select pg_temp.week(client, day - 1, day) from now_days where client = '00000000-0000-4000-8000-0000000005b3'),
          (select array[(day - 1) || ':a3:-:false'] from now_days where client = '00000000-0000-4000-8000-0000000005b3'),
          'without consent the hidden tick changes nothing: the day reads as if nothing were ticked');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c0');
select is((select pg_temp.week(client, day - 1, day) from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          '{}'::text[], 'the coach without MFA still sees nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000005c9', 'aal2');
select is((select pg_temp.week(client, day - 1, day) from now_days where client = '00000000-0000-4000-8000-0000000005b2'),
          '{}'::text[], 'another coach still sees nothing');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Privileges
reset role;
select ok(not has_function_privilege('anon', 'public.week_items(uuid, date, date)', 'execute')
  and not has_function_privilege('service_role', 'public.week_items(uuid, date, date)', 'execute')
  and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                   where p.oid = 'public.week_items(uuid,date,date)'::regprocedure and a.grantee = 0),
          'neither anon, PUBLIC nor anything that bypasses RLS runs it');
select ok(has_function_privilege('authenticated', 'public.week_items(uuid, date, date)', 'execute'),
          'signed-in people run it');
select ok((select not prosecdef and 'search_path=""' = any (proconfig) from pg_proc
            where oid = 'public.week_items(uuid,date,date)'::regprocedure),
          'it runs as the caller, with an empty search_path');

select * from finish();
rollback;
