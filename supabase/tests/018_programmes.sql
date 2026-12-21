-- Practices, programmes, versioned items and completions (brief §6, §8): who reads and writes
-- what, the lifecycle triggers, and record_completion's idempotent upsert. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(89);

-- Coach C, second coach C2. A active with consent, N active without consent, I invited, P paused
-- (consent), E ended (consent), W withdrawn, U a client with no link.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000003c0', 'coach@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003c9', 'coach2@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a1', 'active@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a2', 'noconsent@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a3', 'invited@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a4', 'ended@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a5', 'withdrawn@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a6', 'unlinked@prg.example.test'),
  ('00000000-0000-4000-8000-0000000003a7', 'paused@prg.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000003c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000003c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000003a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000003a2', 'client', 'Noa'),
  ('00000000-0000-4000-8000-0000000003a3', 'client', 'Ivy'),
  ('00000000-0000-4000-8000-0000000003a4', 'client', 'Eli'),
  ('00000000-0000-4000-8000-0000000003a5', 'client', 'Wil'),
  ('00000000-0000-4000-8000-0000000003a6', 'client', 'Uma'),
  ('00000000-0000-4000-8000-0000000003a7', 'client', 'Pia');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a1', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a2', 'active', current_date - 20, null),
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a3', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a4', 'ended', current_date - 120, current_date - 5),
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a5', 'withdrawn', null, null),
  ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a7', 'paused', current_date - 20, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000003a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000003a4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000003a7', 'health_data', true, '2026-12');

-- p1 C's practice, p2 C2's, p3 C's archived one.
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min, archived_at) values
  ('00000000-0000-4000-8000-0000000003f1', '00000000-0000-4000-8000-0000000003c0', 'breathwork', 'Box breathing', 'Respiración cuadrada', 5, null),
  ('00000000-0000-4000-8000-0000000003f2', '00000000-0000-4000-8000-0000000003c9', 'yoga', 'Sun salute', 'Saludo al sol', 10, null),
  ('00000000-0000-4000-8000-0000000003f3', '00000000-0000-4000-8000-0000000003c0', 'mantra', 'Old mantra', 'Mantra antiguo', 5, now());
-- g1 A's active programme, g2 W's (from before the withdrawal), g3 E's ended one, g4 N's, g7 P's.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a1', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a5', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a4', 'Done', current_date - 100, current_date - 5, 'ended'),
  ('00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a2', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000003e7', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a7', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a1', 'Earlier', current_date - 60, current_date - 30, 'ended'),
  -- Left active when E's coaching ended (as before ending coaching ended programmes).
  ('00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a4', 'Left', current_date - 10, current_date + 80, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000003d1', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000003d2', '00000000-0000-4000-8000-0000000003e2', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000003d3', '00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 100),
  ('00000000-0000-4000-8000-0000000003d4', '00000000-0000-4000-8000-0000000003e4', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000003d7', '00000000-0000-4000-8000-0000000003e7', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000003d5', '00000000-0000-4000-8000-0000000003e5', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000003d6', '00000000-0000-4000-8000-0000000003e6', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 60),
  ('00000000-0000-4000-8000-0000000003d8', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date - 10);
-- A tick from A's earlier, ended programme.
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
values ('00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-0000000003d6', current_date - 40, 'UTC', 'done',
        now() - interval '40 days', gen_random_uuid());

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- A tick for item d1 (or another item) on a day relative to today, with a fresh or given id.
create function pg_temp.tick(item uuid, days_ago int, status text, cgid uuid default gen_random_uuid())
returns bigint language sql as $$
  select (public.record_completion(item, current_date - days_ago, 'UTC', status, now(), cgid)).id
$$;
-- Rows a statement changed (RLS filters an UPDATE or DELETE silently).
create function pg_temp.affected(statement text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.tick(uuid, int, text, uuid), pg_temp.affected(text) to public;

-- ---------------------------------------------------------------- practices
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select lives_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min)
  values ('00000000-0000-4000-8000-0000000003c0', 'yoga', 'Twist', 'Torsión', 8) $$,
  'the coach at AAL2 adds a practice');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min, media_url)
  values ('00000000-0000-4000-8000-0000000003c0', 'yoga', 'Twist', 'Torsión', 8, 'javascript:alert(1)') $$,
  '23514', null, 'media links are https only');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min)
  values ('00000000-0000-4000-8000-0000000003c9', 'yoga', 'Twist', 'Torsión', 8) $$,
  '42501', null, 'the coach cannot add a practice for another coach');
select is((select count(*) from public.practices where coach_id = '00000000-0000-4000-8000-0000000003c9'), 0::bigint,
  'the coach does not see another coach''s practices');
select throws_ok($$ update public.practices set duration_min = 60 where id = '00000000-0000-4000-8000-0000000003f1' $$,
  '23514', null, 'a practice in a started programme keeps its length');
select lives_ok($$ update public.practices set title_en = 'Box breath' where id = '00000000-0000-4000-8000-0000000003f1' $$,
  '…but its title can be corrected');
select is(pg_temp.affected($$ update public.practices set title_en = 'Mine' where id = '00000000-0000-4000-8000-0000000003f2' $$),
  0::bigint, 'the coach cannot change another coach''s practice');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal1');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min)
  values ('00000000-0000-4000-8000-0000000003c0', 'yoga', 'Twist', 'Torsión', 8) $$,
  '42501', null, 'the coach without TOTP cannot add a practice');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a1', 'aal2');
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min)
  values ('00000000-0000-4000-8000-0000000003a1', 'yoga', 'Twist', 'Torsión', 8) $$,
  '23514', null, 'a client cannot add a practice (only a coach owns one)');
select is((select count(*) from public.practices), 1::bigint,
  'a client reads only the practice in their programme');
reset role;
select throws_ok($$ insert into public.practices (coach_id, type, title_en, title_es, duration_min)
  values ('00000000-0000-4000-8000-0000000003a1', 'yoga', 'Twist', 'Torsión', 8) $$,
  '23514', null, 'a practice always belongs to a coach (even for the owner)');

-- ---------------------------------------------------------------- programmes
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select lives_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a3', 'First', current_date, current_date + 90) $$,
  'the coach writes a draft programme for an invited client');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a4', 'More', current_date, current_date + 90) $$,
  '42501', null, 'not for an ended client (read-only)');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a5', 'More', current_date, current_date + 90) $$,
  '42501', null, 'not for a withdrawn invite');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a6', 'More', current_date, current_date + 90) $$,
  '42501', null, 'not for a client who isn''t linked');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a1', 'Two', current_date + 1, current_date + 90, 'active') $$,
  '23505', null, 'one active programme per client');
select throws_ok($$ update public.programmes set status = 'draft' where id = '00000000-0000-4000-8000-0000000003e1' $$,
  '23514', null, 'an active programme does not go back to draft');
select throws_ok($$ delete from public.programmes where id = '00000000-0000-4000-8000-0000000003e1' $$,
  '42501', null, 'an active programme is ended, not deleted');
select throws_ok($$ update public.programmes set starts_on = current_date - 2 where id = '00000000-0000-4000-8000-0000000003e1' $$,
  '23514', null, 'a started programme keeps its start date');
select throws_ok($$ update public.programmes set ends_on = current_date - 3 where id = '00000000-0000-4000-8000-0000000003e1' $$,
  '23514', null, 'a programme can''t end before today');
select lives_ok($$ update public.programmes set ends_on = current_date + 100 where id = '00000000-0000-4000-8000-0000000003e1' $$,
  'a programme can be extended');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on, status)
  values ('00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a3', 'Old', current_date, current_date, 'ended') $$,
  '23514', null, 'a programme is not created ended');
select is(pg_temp.affected($$ update public.programmes set title = 'Late edit'
  where id = '00000000-0000-4000-8000-0000000003e3' $$), 0::bigint,
  'an ended client''s programme cannot be edited');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c9', 'aal2');
select is((select count(*) from public.programmes), 0::bigint, 'another coach sees none of these programmes');
select is(pg_temp.affected($$ update public.programmes set title = 'Mine' $$), 0::bigint,
  'and changes none of them');
select is((select count(*) from public.completions), 0::bigint, 'nor reads any tick on them');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a6');
select throws_ok($$ insert into public.programmes (coach_id, client_id, title, starts_on, ends_on)
  values ('00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-0000000003a5', 'x', current_date, current_date) $$,
  '42501', null, 'inserting a programme does not reveal anyone''s role');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003f1', 'daily', current_date) $$,
  '42501', null, 'nor whether a programme exists');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a3');
select is((select count(*) from public.programmes), 0::bigint, 'a client does not see a draft');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a5');
select is((select count(*) from public.programmes) + (select count(*) from public.programme_items)
  + (select count(*) from public.practices), 0::bigint,
  'a withdrawn invitee sees no programme, item or practice');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a4');
select is((select count(*) from public.programmes), 2::bigint, 'an ended client still reads their programmes');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a1');
select is((select count(*) from public.programme_items), 3::bigint, 'a client reads the items in their programmes');
select is(pg_temp.affected('delete from public.programme_items'), 0::bigint, 'a client cannot delete items');
select is(pg_temp.affected($$ update public.programmes set title = 'Mine'
  where id = '00000000-0000-4000-8000-0000000003e1' $$), 0::bigint, 'a client cannot change a programme');

-- ---------------------------------------------------------------- items
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select lives_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, days_of_week, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'specific_days', '{1,3,5}', current_date) $$,
  'the coach adds an item on specific days');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f2', 'daily', current_date) $$,
  '23514', null, 'not with another coach''s practice');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f3', 'daily', current_date) $$,
  '23514', null, 'not with an archived practice');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'specific_days', current_date) $$,
  '23514', null, 'specific days need the days');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, days_of_week, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'specific_days', '{0,8}', current_date) $$,
  '23514', null, 'days are ISO weekdays 1–7');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e3', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date) $$,
  '42501', null, 'not in an ended programme');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a1');
select throws_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'daily', current_date) $$,
  '42501', null, 'a client cannot add items');

-- ---------------------------------------------------------------- completions
select lives_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 1, 'partial',
  '00000000-0000-4000-8000-00000000c001') $$, 'a client records a partial tick');
select is(pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 1, 'partial', '00000000-0000-4000-8000-00000000c001'),
  (select id from public.completions where client_generated_id = '00000000-0000-4000-8000-00000000c001'),
  'replaying the same tick returns the same row');
select lives_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 1, 'done') $$,
  'a done tick from another device for the same day');
select results_eq($$ select status, count(*) over () from public.completions
  where programme_item_id = '00000000-0000-4000-8000-0000000003d1' $$,
  $$ values ('done'::text, 1::bigint) $$, 'it merges into one row, now done');
select lives_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 1, 'partial') $$,
  'a late partial replay is accepted');
select is((select status from public.completions where programme_item_id = '00000000-0000-4000-8000-0000000003d1'),
  'done', '…and done stays done');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', -2, 'done') $$,
  '23514', null, 'a day that hasn''t started cannot be ticked');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 11, 'done') $$,
  '23514', null, 'a day before the item applies cannot be ticked');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d4', 1, 'done') $$,
  '23514', null, 'another client''s item cannot be ticked');
select throws_ok($$ update public.completions set scheduled_for = current_date - 2 $$,
  '42501', null, 'a client changes only a tick''s status and time');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d1', 3, 'done',
  '00000000-0000-4000-8000-00000000c001') $$, '22023', null,
  'a client_generated_id reused for another day is refused, not answered with the old row');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000003d1', current_date - 2,
  'UTC', 'done', '1970-01-01', gen_random_uuid()) $$, '23514', null, 'completed_at cannot predate the day');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000003d1', current_date - 2,
  'UTC', 'done', now() + interval '1 hour', gen_random_uuid()) $$, '23514', null, 'nor be in the future');
select throws_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000003d1', current_date - 2,
  'Mars/Olympus', 'done', now(), gen_random_uuid()) $$, '22023', null, 'the zone must be real');
select is(pg_temp.affected($$ delete from public.completions where programme_item_id = '00000000-0000-4000-8000-0000000003d6' $$),
  0::bigint, 'ticks in an ended programme are history');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a2');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d4', 1, 'done') $$,
  '42501', null, 'without health-data consent, no logging');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a4');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d5', 1, 'done') $$,
  '23514', null, 'an ended client is read-only');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a5');
select throws_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d2', 1, 'done') $$,
  '23514', null, 'a withdrawn invitee cannot tick');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a7');
select lives_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d7', 0, 'done') $$,
  'a paused client can still tick');
reset role;
select throws_ok($$ update public.completions set scheduled_for = current_date - 3
  where client_id = '00000000-0000-4000-8000-0000000003a1' $$,
  '23514', null, 'a tick''s day never changes, even for the owner');

-- ---------------------------------------------------------------- the coach and completions
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select is((select count(*) from public.completions where client_id = '00000000-0000-4000-8000-0000000003a1'),
  2::bigint, 'the coach reads a consenting client''s ticks');
select throws_ok($$ insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, client_generated_id)
  values ('00000000-0000-4000-8000-0000000003a1', '00000000-0000-4000-8000-0000000003d1', current_date - 3, 'UTC', 'done',
          gen_random_uuid()) $$, '42501', null, 'the coach cannot tick for a client');
select throws_ok($$ update public.programme_items set cadence = 'weekdays' where id = '00000000-0000-4000-8000-0000000003d1' $$,
  '23514', null, 'a started item is not edited');
select throws_ok($$ update public.programme_items set valid_to = current_date - 1 where id = '00000000-0000-4000-8000-0000000003d1' $$,
  '23514', 'valid_to cannot be before today', 'a started item ends after today');
select throws_ok($$ delete from public.programme_items where id = '00000000-0000-4000-8000-0000000003d8' $$,
  '23514', 'a started item is end-dated, not deleted', 'a started item is end-dated, not deleted');
select lives_ok($$ update public.programme_items set valid_to = current_date + 2, sort_order = 2
  where id = '00000000-0000-4000-8000-0000000003d1' $$, 'a started item is end-dated and reordered');
select lives_ok($$ insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
  values ('00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1', 'weekdays', current_date + 2) $$,
  'and its new version starts the day it stops');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal1');
select is((select count(*) from public.completions), 0::bigint, 'the coach without TOTP reads no ticks');
-- A tick from a zone ahead of the profile's: the item counts as started all the same.
reset role;
update public.profiles set timezone = 'Pacific/Pago_Pago' where id = '00000000-0000-4000-8000-0000000003a1';
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000003d9', '00000000-0000-4000-8000-0000000003e1', '00000000-0000-4000-8000-0000000003f1',
   'daily', (now() at time zone 'Pacific/Kiritimati')::date);
select pg_temp.login('00000000-0000-4000-8000-0000000003a1');
select lives_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000003d9',
  (now() at time zone 'Pacific/Kiritimati')::date, 'Pacific/Kiritimati', 'done', now(), gen_random_uuid()) $$,
  'a client ticks today from a zone ahead of their profile');
reset role;
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000003a1', 'health_data', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select is((select count(*) from public.completions where client_id = '00000000-0000-4000-8000-0000000003a1'),
  0::bigint, 'withdrawn consent hides the ticks from the coach');
select throws_ok($$ update public.programme_items set valid_to = current_date - 9
  where id = '00000000-0000-4000-8000-0000000003d8' $$,
  '23514', 'valid_to cannot be before today', 'withdrawn consent: an unticked item answers like a ticked one');
select throws_ok($$ update public.programme_items set valid_to = current_date - 9
  where id = '00000000-0000-4000-8000-0000000003d1' $$,
  '23514', 'valid_to cannot be before today', 'withdrawn consent: end-dating reveals no tick date');
select throws_ok($$ delete from public.programme_items where id = '00000000-0000-4000-8000-0000000003d1' $$,
  '23514', 'a started item is end-dated, not deleted', 'withdrawn consent: deleting does not reveal ticks');
select throws_ok($$ delete from public.programme_items where id = '00000000-0000-4000-8000-0000000003d9' $$,
  '23514', 'a started item is end-dated, not deleted', 'an item ticked anywhere is started (no FK oracle)');
select throws_ok($$ update public.programme_items set cadence = 'weekdays' where id = '00000000-0000-4000-8000-0000000003d9' $$,
  '23514', null, 'an item ticked anywhere is not rewritten');
select throws_ok($$ update public.programmes set ends_on = (now() at time zone 'Pacific/Pago_Pago')::date
  where id = '00000000-0000-4000-8000-0000000003e1' $$, '23514', null, 'a programme does not end before a day already ticked');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c9', 'aal2');
select is(pg_temp.affected($$ update public.programme_items set sort_order = 9 $$)
  + pg_temp.affected($$ delete from public.programme_items $$), 0::bigint,
  'another coach changes and deletes none of these items');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a6');
select is((select count(*) from public.completions), 0::bigint, 'an unlinked client reads no one''s ticks');
reset role;
set local role service_role;
select throws_ok($$ update public.programme_items set valid_to = current_date - 5
  where id = '00000000-0000-4000-8000-0000000003d8' $$, '23514', null, 'the service role follows the item lock too');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a1');
select is((select count(*) from public.completions), 3::bigint, 'the client still reads their own ticks');
select is(pg_temp.affected('delete from public.completions'), 0::bigint,
  'and changes nothing while consent is withdrawn');

-- ---------------------------------------------------------------- ending coaching
-- P ticked yesterday from two devices; once coaching ends, the second device's replay still succeeds.
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a7');
select pg_temp.tick('00000000-0000-4000-8000-0000000003d7', 1, 'done', '00000000-0000-4000-8000-00000000c071');
select pg_temp.tick('00000000-0000-4000-8000-0000000003d7', 1, 'done', '00000000-0000-4000-8000-00000000c072');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select public.set_client_status('00000000-0000-4000-8000-0000000003a7', 'ended');
select is((select status from public.programmes where id = '00000000-0000-4000-8000-0000000003e7'), 'ended',
  'ending coaching ends the active programme');
reset role;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
  values ('00000000-0000-4000-8000-0000000003ea', '00000000-0000-4000-8000-0000000003c0', '00000000-0000-4000-8000-0000000003a3',
          'Ready', current_date, current_date + 90, 'active');
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select public.set_client_status('00000000-0000-4000-8000-0000000003a3', 'withdrawn');
select is((select status from public.programmes where id = '00000000-0000-4000-8000-0000000003ea'), 'ended',
  'withdrawing an invite ends its active programme');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003a7');
select lives_ok($$ select pg_temp.tick('00000000-0000-4000-8000-0000000003d7', 1, 'done',
  '00000000-0000-4000-8000-00000000c072') $$, 'a second device''s replay succeeds after coaching ends');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000003c0', 'aal2');
select is(pg_temp.affected($$ update public.programmes set status = 'active'
  where id = '00000000-0000-4000-8000-0000000003e7' $$), 0::bigint, 'an ended programme does not come back');

-- ---------------------------------------------------------------- account deletion
reset role;
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000003a1' $$,
  'deleting a client account works');
select is((select count(*) from public.programmes where client_id = '00000000-0000-4000-8000-0000000003a1')
  + (select count(*) from public.completions where client_id = '00000000-0000-4000-8000-0000000003a1'), 0::bigint,
  '…and removes their programmes and ticks');
select throws_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000003c0' $$,
  '42501', null, 'the coach account is not deleted through cascades (offboarding is a script)');

select * from finish();
rollback;
