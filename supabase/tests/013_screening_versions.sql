-- Versioned health screenings (coach decision 2026-12-14): updates are new versions, nothing is
-- changed or deleted, the coach reads every version under the same consent rules, and the
-- coach's "seen" marker for the "Health info updated" flag lives in a coach-only table and moves
-- only through mark_health_seen, up to the version the coach actually saw.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);

-- Coach C, second coach C2. Clients: A active and consented; I invited and consented; W active,
-- consent withdrawn.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach@scr.example.test'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach2@scr.example.test'),
  ('00000000-0000-4000-8000-0000000000a1', 'a@scr.example.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'i@scr.example.test'),
  ('00000000-0000-4000-8000-0000000000d4', 'w@scr.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000000c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000000c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000000a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000000b2', 'client', 'Ivo'),
  ('00000000-0000-4000-8000-0000000000d4', 'client', 'Wen');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a1', 'active', '2026-11-02'),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000b2', 'invited', null),
  ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000d4', 'active', '2026-11-02');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000b2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000000d4', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-0000000000b2', false, false, false, '2026-12'),
  ('00000000-0000-4000-8000-0000000000d4', false, false, false, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000d4', 'health_data', false, '2026-12');

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;

-- ---------------------------------------------------------------- client: versions
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
select lives_ok($$ insert into public.screenings (client_id, client_generated_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000001', false, false, false, '2026-12') $$,
  'client records their first screening');
select throws_ok($$ insert into public.screenings (client_id, client_generated_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000009', false, false, true, '2026-12') $$,
  'PT409', null, 'an update must name the version it replaces');
select lives_ok($$ insert into public.screenings (client_id, client_generated_id, based_on_id, has_injury, has_condition, is_pregnant, details, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000002',
          (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'),
          false, false, true, 'Pregnant, 12 weeks', '2026-12') $$,
  'client updates their screening (a new version)');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 2::bigint,
  'both versions are kept');
select results_eq($$ select is_pregnant, details from public.current_screenings
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, $$ values (true, 'Pregnant, 12 weeks') $$,
  'current_screenings shows the latest version');
select throws_ok($$ insert into public.screenings (client_id, client_generated_id, based_on_id, has_injury, has_condition, is_pregnant, details, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000002',
          (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'),
          false, false, true, 'Pregnant, 12 weeks', '2026-12') $$,
  '23505', null, 'a retried write is reported as already saved, not as a conflict or a third version');
select throws_ok($$ insert into public.screenings (client_id, client_generated_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000003',
          (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'),
          false, false, false, '2026-12') $$,
  'PT409', null, 'a stale edit from another device is refused');
select results_eq($$ select is_pregnant from public.current_screenings
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, $$ values (true) $$,
  'after the refused stale edit the latest version is still current');
select throws_ok($$ insert into public.screenings (client_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version)
  select '00000000-0000-4000-8000-0000000000a1', (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'),
         false, false, v, '2026-12' from (values (true), (false)) t(v) $$,
  'PT409', null, 'two versions based on the same version cannot both land');
select throws_ok($$ insert into public.screenings (client_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', (select max(id) + 1000 from public.screenings), false, false, false, '2026-12') $$,
  'PT409', null, 'a version based on an id that is not your current one is refused, whoever''s it is');
select throws_ok($$ update public.screenings set details = 'changed' $$, '42501', null,
  'a client cannot change a version');
select throws_ok($$ delete from public.screenings $$, '42501', null, 'a client cannot delete a version');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version, created_at)
  values ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12', '2020-01-01') $$, '42501', null,
  'a client cannot backdate a version');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', false, false, false, '2026-12') $$, '42501', null,
  'a client cannot add a version to someone else''s screening');
reset role;
-- Ivo's real latest id, read as the owner so the next write uses the correct base.
select set_config('test.ivo_latest', (select max(id)::text from public.screenings
  where client_id = '00000000-0000-4000-8000-0000000000b2'), true);
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
select throws_ok($$ insert into public.screenings (client_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', current_setting('test.ivo_latest')::bigint, false, false, false, '2026-12') $$,
  '42501', null, 'even with the right base, writing for someone else is refused the same way');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000c9', false, false, false, '2026-12') $$, '42501', null,
  'writing for someone without any screening is refused the same way (no existence oracle)');
select is((select count(*) from public.current_screenings), 1::bigint,
  'a client sees only their own current screening');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1',
  (select max(id) from public.screenings)) $$, '42501', null, 'a client cannot move the coach''s seen marker');
select throws_ok($$ insert into public.coach_health_reviews (coach_id, client_id, seen_screening_id)
  values ('00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-0000000000a1', 1) $$, '42501', null,
  'a client cannot write the seen marker directly');

-- ---------------------------------------------------------------- even the service role cannot change a version
reset role;
select throws_ok($$ update public.screenings set details = 'changed'
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, '42501', null,
  'versions are immutable for everyone');

-- ---------------------------------------------------------------- coach
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 2::bigint,
  'coach reads every version of a consented client''s screening');
select results_eq($$ select is_pregnant from public.current_screenings
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, $$ values (true) $$,
  'coach reads the current version');
select is((select count(*) from public.current_screenings where client_id = '00000000-0000-4000-8000-0000000000b2'), 0::bigint,
  'coach sees no current screening for an invited client');
select is((select count(*) from public.current_screenings where client_id = '00000000-0000-4000-8000-0000000000d4')
  + (select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000d4'), 0::bigint,
  'coach sees no version once consent is withdrawn');
select is((select count(*) from public.coach_health_reviews), 0::bigint, 'nothing has been seen yet');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1',
  (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1')) $$,
  'coach marks the first version as seen');
select ok((select (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1')
  > seen_screening_id from public.coach_health_reviews where client_id = '00000000-0000-4000-8000-0000000000a1'),
  'a version newer than the one seen still raises the flag');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1',
  (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1')) $$,
  'coach marks the latest version as seen');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1',
  (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1')) $$,
  'an older open tab marking an earlier version');
select is((select seen_screening_id from public.coach_health_reviews where client_id = '00000000-0000-4000-8000-0000000000a1'),
  (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'),
  'the seen marker never moves backwards');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1',
  (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000b2')) $$, '42501', null,
  'a version of another client cannot be marked seen');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000b2', 1) $$, '42501', null,
  'an invited client''s health information cannot be marked seen');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000d4', 1) $$, '42501', null,
  'a client who withdrew consent cannot be marked seen');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12') $$, '42501', null,
  'the coach cannot record a screening for a client');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal1');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1', 1) $$, '42501', null,
  'a coach without TOTP cannot mark seen');
select is((select count(*) from public.current_screenings) + (select count(*) from public.coach_health_reviews), 0::bigint,
  'a coach without TOTP sees no current screening and no seen markers');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c9', 'aal2');
select is((select count(*) from public.screenings) + (select count(*) from public.current_screenings)
  + (select count(*) from public.coach_health_reviews), 0::bigint,
  'an unlinked coach sees no screening and no other coach''s seen markers');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1', 1) $$, '42501', null,
  'an unlinked coach cannot mark seen');

select throws_ok($$ update public.coach_health_reviews set seen_screening_id = 1 $$, '42501', null,
  'the coach cannot write the seen marker directly (update)');
select throws_ok($$ delete from public.coach_health_reviews $$, '42501', null,
  'the coach cannot write the seen marker directly (delete)');

-- ---------------------------------------------------------------- client side of the marker
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000a1');
select is((select count(*) from public.coach_health_reviews), 0::bigint,
  'a client never sees when the coach opened their health information');
select throws_ok($$ select health_seen_at from public.coach_clients $$, '42703', null,
  'the seen marker is not on a row the client can read');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000b2');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint,
  'a client cannot read another client''s versions');
select lives_ok($$ insert into public.screenings (client_id, client_generated_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', '33333333-3333-4333-8333-000000000002',
          (select max(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000b2'),
          false, false, false, '2026-12') $$,
  'another client''s write id never collides with yours');
reset role;

-- ---------------------------------------------------------------- anon
set local role anon;
select throws_ok($$ select 1 from public.current_screenings $$, '42501', null, 'anon cannot read current screenings');
select throws_ok($$ select 1 from public.coach_health_reviews $$, '42501', null, 'anon cannot read seen markers');
reset role;

-- ---------------------------------------------------------------- deleting one version keeps the rest
select lives_ok($$ delete from public.screenings
  where id = (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1') $$,
  'one version can be deleted');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 1::bigint,
  'deleting the first version keeps the later ones');
select results_eq($$ select is_pregnant from public.current_screenings
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, $$ values (true) $$,
  'the current version survives');
select is((select count(*) from public.coach_health_reviews where client_id = '00000000-0000-4000-8000-0000000000a1'), 1::bigint,
  'the coach''s seen marker survives');
select throws_ok($$ update public.screenings set based_on_id = null, details = 'changed'
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, '42501', null,
  'clearing based_on_id cannot carry any other change');

-- ---------------------------------------------------------------- deletion still works
select lives_ok($$ delete from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1' $$,
  'account deletion and retention can remove versions (the trigger blocks only changes)');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint,
  'every version is gone after deletion');

select * from finish();
rollback;
