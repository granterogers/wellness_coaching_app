-- Health-data consent and screenings need an invited, active or paused coach link (rls-auditor L2
-- on PR #14); ended clients are read-only. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

-- Coach C, second coach C2. I invited, A active, P paused, E ended, W withdrawn, U a client
-- profile with no link, V withdrawn by C2 after an ended coaching with C.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002c9', 'coach2@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b7', 'former@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b1', 'invited@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b2', 'active@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b3', 'paused@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b4', 'ended@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b5', 'withdrawn@lhr.example.test'),
  ('00000000-0000-4000-8000-0000000002b6', 'unlinked@lhr.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000002c0', 'coach', 'Coach', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002c9', 'coach', 'Coach Two', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b7', 'client', 'Vic', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b1', 'client', 'Ivy', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b2', 'client', 'Ana', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b3', 'client', 'Pia', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b4', 'client', 'Eli', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b5', 'client', 'Wil', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000002b6', 'client', 'Uma', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b1', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b2', 'active', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b3', 'paused', '2026-11-02', null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b4', 'ended', '2026-09-01', '2026-11-30'),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b5', 'withdrawn', null, null),
  ('00000000-0000-4000-8000-0000000002c0', '00000000-0000-4000-8000-0000000002b7', 'ended', '2026-06-01', '2026-08-31'),
  ('00000000-0000-4000-8000-0000000002c9', '00000000-0000-4000-8000-0000000002b7', 'withdrawn', null, null);
-- Consent given earlier, so the link check is what's tested: W and V while their invites were
-- open, E during coaching, U before the link went away.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000002b5', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000002b7', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000002b4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000002b6', 'health_data', true, '2026-12');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
$$;
create function pg_temp.grant_health(uid uuid) returns void language sql as $$
  insert into public.consents (user_id, kind, granted, policy_version) values (uid, 'health_data', true, '2026-12');
$$;
create function pg_temp.screen(uid uuid) returns void language sql as $$
  insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values (uid, false, false, false, '2026-12');
$$;
grant execute on function pg_temp.grant_health(uuid), pg_temp.screen(uuid) to public;

-- ---------------------------------------------------------------- linked clients may record
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b1');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b1') $$,
  'an invited client can grant health-data consent (onboarding)');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b1') $$,
  'an invited client can record a screening');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b2');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b2') $$,
  'an active client can grant health-data consent');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b2') $$,
  'an active client can record a screening');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b3');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b3') $$,
  'a paused client can grant health-data consent');
reset role;
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b3') $$,
  'a paused client can record a screening');

-- ---------------------------------------------------------------- ended clients are read-only
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b4');
select throws_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b4') $$, '42501', null,
  'an ended client cannot record a new screening, even with consent');
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b4') $$, '42501', null,
  'an ended client cannot grant health-data consent');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b4', 'health_data', false, '2026-12') $$,
  'an ended client can still withdraw consent');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b7');
select throws_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b7') $$, '42501', null,
  'an old ended link does not reopen recording after another coach withdrew an invite');

-- ---------------------------------------------------------------- withdrawn and unlinked may not
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b5');
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b5') $$, '42501', null,
  'a withdrawn invitee cannot grant health-data consent');
select throws_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b5') $$, '42501', null,
  'a withdrawn invitee cannot record a screening, even with consent given before the withdrawal');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b5', 'health_data', false, '2026-12') $$,
  'a withdrawn invitee can still withdraw consent');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b5', 'reminders', true, '2026-12') $$,
  'reminder consent holds no health information and is unaffected');
select lives_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b5', 'voice_notes', true, '2026-12') $$,
  'voice-note consent is unaffected (voice notes themselves are gated where they are stored)');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000002b6');
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b6') $$, '42501', null,
  'a client with no link cannot grant health-data consent');
select throws_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b6') $$, '42501', null,
  'a client with no link cannot record a screening, even with consent');
select throws_ok($$ insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000002b1', 'health_data', true, '2026-12') $$, '42501', null,
  'nobody can grant consent for someone else');

-- ---------------------------------------------------------------- re-invited: open again
reset role;
update public.coach_clients set status = 'invited'
 where client_id = '00000000-0000-4000-8000-0000000002b5';
select pg_temp.login('00000000-0000-4000-8000-0000000002b5');
select lives_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002b5') $$,
  'once re-invited, the client can grant health-data consent again');
select lives_ok($$ select pg_temp.screen('00000000-0000-4000-8000-0000000002b5') $$,
  'once re-invited, the client can record a screening');

-- ---------------------------------------------------------------- the coach account
reset role;
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8000-0000000002c0',
  'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
select throws_ok($$ select pg_temp.grant_health('00000000-0000-4000-8000-0000000002c0') $$, '42501', null,
  'the coach account has no client link, so it records no health-data consent');

-- ---------------------------------------------------------------- the helper itself
reset role;
select is(
  (select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint c
    where c.conrelid = 'public.coach_clients'::regclass and c.conname = 'coach_clients_status_check'),
  'CHECK ((status = ANY (ARRAY[''invited''::text, ''withdrawn''::text, ''active''::text, ''paused''::text, ''ended''::text])))',
  'coach_clients.status has the five statuses app.i_am_linked was written for (a new one needs a decision there)');
select is(
  (select proconfig from pg_catalog.pg_proc where oid = 'app.i_am_linked()'::regprocedure),
  array['search_path=""'], 'app.i_am_linked pins an empty search_path');

select * from finish();
rollback;
