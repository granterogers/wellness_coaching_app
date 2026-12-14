-- Versioned health screenings (coach decision 2026-12-14): updates are new versions, nothing is
-- changed or deleted, the coach reads every version under the same consent rules, and the
-- coach's "seen" marker for the "Health info updated" flag moves only through mark_health_seen.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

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
select lives_ok($$ insert into public.screenings (client_id, client_generated_id, has_injury, has_condition, is_pregnant, details, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000002', false, false, true, 'Pregnant, 12 weeks', '2026-12') $$,
  'client updates their screening (a new version)');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 2::bigint,
  'both versions are kept');
select results_eq($$ select is_pregnant, details from public.current_screenings
  where client_id = '00000000-0000-4000-8000-0000000000a1' $$, $$ values (true, 'Pregnant, 12 weeks') $$,
  'current_screenings shows the latest version');
select throws_ok($$ insert into public.screenings (client_id, client_generated_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', '33333333-3333-4333-8333-000000000002', true, true, true, '2026-12') $$,
  '23505', null, 'a replayed write is a duplicate, not a third version');
select throws_ok($$ update public.screenings set details = 'changed' $$, '42501', null,
  'a client cannot change a version');
select throws_ok($$ delete from public.screenings $$, '42501', null, 'a client cannot delete a version');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version, created_at)
  values ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12', '2020-01-01') $$, '42501', null,
  'a client cannot backdate a version');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000b2', false, false, false, '2026-12') $$, '42501', null,
  'a client cannot add a version to someone else''s screening');
select is((select count(*) from public.current_screenings), 1::bigint,
  'a client sees only their own current screening');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1') $$, '42501', null,
  'a client cannot move the coach''s seen marker');
select throws_ok($$ update public.coach_clients set health_seen_at = now() $$, '42501', null,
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
select is((select health_seen_at from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000000a1'),
  null::timestamptz, 'nothing has been seen yet');
select lives_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1') $$,
  'coach marks a client''s health information as seen');
select ok((select health_seen_at > now() - interval '1 minute' from public.coach_clients
  where client_id = '00000000-0000-4000-8000-0000000000a1'), 'the seen marker is set');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000b2') $$, '42501', null,
  'an invited client''s health information cannot be marked seen');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000d4') $$, '42501', null,
  'a client who withdrew consent cannot be marked seen');
select throws_ok($$ insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000000a1', false, false, false, '2026-12') $$, '42501', null,
  'the coach cannot record a screening for a client');

reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c0', 'aal1');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1') $$, '42501', null,
  'a coach without TOTP cannot mark seen');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000000c9', 'aal2');
select is((select count(*) from public.screenings) + (select count(*) from public.current_screenings), 0::bigint,
  'an unlinked coach sees no screening');
select throws_ok($$ select public.mark_health_seen('00000000-0000-4000-8000-0000000000a1') $$, '42501', null,
  'an unlinked coach cannot mark seen');
reset role;

-- ---------------------------------------------------------------- deletion still works
select lives_ok($$ delete from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1' $$,
  'account deletion and retention can remove versions (the trigger blocks only changes)');
select is((select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint,
  'every version is gone after deletion');

select * from finish();
rollback;
