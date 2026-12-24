-- The practice library's writes: an id made on the device lands once, and the archive time is the
-- database's. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000036c0', 'c@library.example.test'),
  ('00000000-0000-4000-8000-0000000036d0', 'd@library.example.test'),
  ('00000000-0000-4000-8000-0000000036a1', 'a@library.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000036c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000036d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000036a1', 'client', 'A');

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;

-- Coach C adds a practice with an id of their own making; sent again, it is a duplicate key.
select pg_temp.as_('00000000-0000-4000-8000-0000000036c0', 'aal2');
select lives_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'Flow', 'Flujo', 10) $$,
  'the coach adds a practice with an id made on the device');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'Flow', 'Flujo', 10) $$,
  '23505', null, 'the same save sent again lands once (a duplicate key)');
select is((select count(*)::int from public.practices where coach_id = '00000000-0000-4000-8000-0000000036c0'), 1,
  'one practice');

-- The device's clock is not believed: archiving stamps now(), again keeps the first, restoring clears.
update public.practices set archived_at = '2001-01-01T00:00:00Z' where id = '00000000-0000-4000-8000-0000000036e1';
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e1'), now(),
  'archiving stamps the database''s time, not the one sent');
-- pgTAP runs in one transaction (now() doesn't move), so the first time is set in the past, as the
-- owner may (migrations, seed), before the coach archives again.
reset role;
update public.practices set archived_at = '2020-01-01T00:00:00Z' where id = '00000000-0000-4000-8000-0000000036e1';
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e1'),
  '2020-01-01T00:00:00Z'::timestamptz, 'the owner (migrations, seed) may set any archive time');
select pg_temp.as_('00000000-0000-4000-8000-0000000036c0', 'aal2');
update public.practices set archived_at = '2030-01-01T00:00:00Z' where id = '00000000-0000-4000-8000-0000000036e1';
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e1'),
  '2020-01-01T00:00:00Z'::timestamptz, 'archiving an archived practice keeps its first time');
update public.practices set archived_at = null where id = '00000000-0000-4000-8000-0000000036e1';
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e1'), null::timestamptz,
  'restoring clears it');

-- Choosing the id gives nobody else's practice: not another coach's name, not a client's, not AAL1.
select pg_temp.as_('00000000-0000-4000-8000-0000000036d0', 'aal2');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e2', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'Flow', 'Flujo', 10) $$,
  '42501', null, 'a coach can''t add a practice in another coach''s name');
select pg_temp.as_('00000000-0000-4000-8000-0000000036a1', 'aal2');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e3', '00000000-0000-4000-8000-0000000036a1', 'yoga', 'Flow', 'Flujo', 10) $$,
  '23514', null, 'a client can''t add a practice (the guard refuses before RLS)');
select pg_temp.as_('00000000-0000-4000-8000-0000000036c0', 'aal1');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e4', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'Flow', 'Flujo', 10) $$,
  '42501', null, 'the coach at AAL1 can''t add a practice');

-- Outsiders sending an id that exists get the same answer as with a fresh one: never told it's taken.
select pg_temp.as_('00000000-0000-4000-8000-0000000036d0', 'aal2');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'X', 'X', 10) $$,
  '42501', null, 'another coach sending an existing id in its owner''s name: refused, not told it exists');
select pg_temp.as_('00000000-0000-4000-8000-0000000036a1', 'aal2');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'X', 'X', 10) $$,
  '42501', null, 'a client sending an existing id in the coach''s name: 42501, not 23505');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036a1', 'yoga', 'X', 'X', 10) $$,
  '23514', null, 'a client sending an existing id in their own name: the guard, not 23505');
select pg_temp.as_('00000000-0000-4000-8000-0000000036c0', 'aal1');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'X', 'X', 10) $$,
  '42501', null, 'the coach at AAL1 resending their own id: 42501, not 23505');
-- Accepted (DECISIONS 2026-12-21): a coach at AAL2 who already knows a uuid learns only that it is
-- taken, as with any key chosen by its writer, and still reads nothing of it.
select pg_temp.as_('00000000-0000-4000-8000-0000000036d0', 'aal2');
select throws_ok(
  $$ insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
     values ('00000000-0000-4000-8000-0000000036e1', '00000000-0000-4000-8000-0000000036d0', 'yoga', 'X', 'X', 10) $$,
  '23505', null, 'accepted: a coach at AAL2 who knows a uuid learns only that it is taken');
select is((select count(*)::int from public.practices where id = '00000000-0000-4000-8000-0000000036e1'), 0,
  'and still can''t read it');

-- service_role is stamped too, on insert and on update.
reset role;
set local role service_role;
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min, archived_at)
  values ('00000000-0000-4000-8000-0000000036e5', '00000000-0000-4000-8000-0000000036c0', 'yoga', 'S', 'S', 10,
          '2001-01-01T00:00:00Z');
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e5'), now(),
  'service_role insert: the archive time is the database''s');
update public.practices set archived_at = null where id = '00000000-0000-4000-8000-0000000036e5';
update public.practices set archived_at = '2001-01-01T00:00:00Z' where id = '00000000-0000-4000-8000-0000000036e5';
select is((select archived_at from public.practices where id = '00000000-0000-4000-8000-0000000036e5'), now(),
  'service_role update: stamped');

reset role;
select * from finish();
rollback;
