-- invite_client (coach AAL2 only, idempotent re-invite, never touches accepted clients) and the
-- three hardening items in the same migration. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(55);

-- Coach C, second coach C2. Accounts: N new (no profile), I invited, W withdrawn, A active,
-- P paused, E ended, X with an open invite from C2, Q accepted C2 then ended (profile edited).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000001c0', 'coach@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001c9', 'coach2@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b1', 'new@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b2', 'invited@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b3', 'withdrawn@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b4', 'active@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b5', 'paused@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b6', 'ended@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b7', 'other@inv.example.test'),
  ('00000000-0000-4000-8000-0000000001b8', 'former@inv.example.test');
insert into public.profiles (id, role, full_name, locale, timezone) values
  ('00000000-0000-4000-8000-0000000001c0', 'coach', 'Coach', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001c9', 'coach', 'Coach Two', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b2', 'client', 'Ivy', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b3', 'client', 'Wil', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b4', 'client', 'Ana', 'es', 'Europe/Madrid'),
  ('00000000-0000-4000-8000-0000000001b5', 'client', 'Pia', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b6', 'client', 'Eli', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b7', 'client', 'Oti', 'en', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000001b8', 'client', 'Quinn (edited)', 'es', 'Atlantic/Cape_Verde');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b2', 'invited', now() - interval '5 days', null, null),
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b3', 'withdrawn', now() - interval '9 days', null, null),
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b4', 'active', now() - interval '30 days', '2026-11-16', null),
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b5', 'paused', now() - interval '30 days', '2026-11-16', null),
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b6', 'ended', now() - interval '90 days', '2026-09-14', '2026-11-30'),
  ('00000000-0000-4000-8000-0000000001c9', '00000000-0000-4000-8000-0000000001b7', 'invited', now(), null, null),
  ('00000000-0000-4000-8000-0000000001c9', '00000000-0000-4000-8000-0000000001b8', 'ended', now() - interval '200 days', '2026-04-06', '2026-08-31');

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
create function pg_temp.coach() returns void language sql as $$
  select pg_temp.login('00000000-0000-4000-8000-0000000001c0', 'aal2');
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
$$;
create function pg_temp.inv(email text, nm text default 'Someone', loc text default 'en',
  tz text default 'Europe/London') returns jsonb language sql as $$
  select public.invite_client(email, nm, loc, tz)
$$;
-- Helpers run as the owner; only inv is called while acting as someone else.
grant execute on function pg_temp.inv(text, text, text, text) to public;

-- ---------------------------------------------------------------- who may call it
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000001c0', 'aal1');
select throws_ok($$ select pg_temp.inv('new@inv.example.test') $$, '42501', null,
  'a coach without TOTP (AAL1) cannot invite');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000001b4', 'aal2');
select throws_ok($$ select pg_temp.inv('new@inv.example.test') $$, '42501', null,
  'a client cannot invite, even at AAL2');
reset role;
set local role anon;
select throws_ok($$ select public.invite_client('new@inv.example.test', 'N', 'en', 'Europe/London') $$,
  '42501', null, 'anon cannot call invite_client');
reset role;
select pg_temp.svc();
select throws_ok($$ select pg_temp.inv('new@inv.example.test') $$, '42501', null,
  'the service role is not a coach (the Edge Function must pass the coach''s own JWT)');
reset role;
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000001b1'), 0::bigint,
  'refused calls created nothing');

-- ---------------------------------------------------------------- input checks
reset role;
select pg_temp.coach();
select throws_ok($$ select pg_temp.inv('not-an-email') $$, '22023', null, 'an address without @ is refused');
select throws_ok($$ select pg_temp.inv('a b@example.test') $$, '22023', null, 'an address with a space is refused');
select throws_ok($$ select pg_temp.inv(null) $$, '22023', null, 'a missing address is refused');
select throws_ok($$ select pg_temp.inv(repeat('a', 250) || '@x.example') $$, '22023', null,
  'an address over 254 characters is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', '   ') $$, '22023', null, 'a blank name is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', repeat('n', 121)) $$, '22023', null,
  'a name over 120 characters is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', E'\t\n ') $$, '22023', null,
  'a name of only tabs and line breaks is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', 'N', 'fr') $$, '22023', null,
  'a language other than en/es is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', 'N', 'en', 'Mars/Olympus') $$, '22023', null,
  'an unknown time zone is refused');
select throws_ok($$ select pg_temp.inv('new@inv.example.test', 'N', 'en', 'XYZ-14') $$, '22023', null,
  'a POSIX time zone string is refused');

-- ---------------------------------------------------------------- new invites
select is(pg_temp.inv('nobody@inv.example.test') ->> 'result', 'no_user',
  'an email with no account yet asks the caller to create it');
select is(pg_temp.inv('  New@Inv.Example.TEST ', E'  Nia\t\nOkafor ', 'es', 'Asia/Kolkata') ->> 'result', 'invited',
  'an account without a profile is invited (address trimmed, case ignored, whitespace tidied)');
reset role;
select is((select row(role, full_name, locale, timezone)::text from public.profiles
            where id = '00000000-0000-4000-8000-0000000001b1'),
  row('client', 'Nia Okafor', 'es', 'Asia/Kolkata')::text, 'the new profile is a client with the details given');
select is((select row(status, started_on, ends_on)::text from public.coach_clients
            where coach_id = '00000000-0000-4000-8000-0000000001c0' and client_id = '00000000-0000-4000-8000-0000000001b1'),
  row('invited', null::date, null::date)::text, 'the new link is an open invite with no dates');
select is((select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000001b1'),
  1::bigint, 'the new client has a settings row with the defaults');
reset role;
select pg_temp.coach();
select is(pg_temp.inv('new@inv.example.test', 'Nia Okafor', 'es', 'Asia/Kolkata') - 'invited_at',
  jsonb_build_object('result', 'resent', 'client_id', '00000000-0000-4000-8000-0000000001b1',
    'full_name', 'Nia Okafor', 'locale', 'es'),
  'inviting the same person again resends: same account, the name and language the email uses');
reset role;
select is((select count(*) from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000001b1'),
  1::bigint, 'a re-invite never duplicates the link');
select is((select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000001b1'), 1::bigint,
  'a re-invite never duplicates the profile');

-- ---------------------------------------------------------------- open invites
reset role;
select pg_temp.coach();
select is(pg_temp.inv('invited@inv.example.test', 'Ivy Chen', 'es', 'Europe/Madrid') ->> 'result', 'resent',
  'an open invite is resent');
reset role;
select ok((select invited_at > now() - interval '1 minute' from public.coach_clients
            where client_id = '00000000-0000-4000-8000-0000000001b2'),
  'a resend restarts the invite clock (the "not accepted after 3 days" flag counts from it)');
select is((select row(full_name, locale, timezone)::text from public.profiles
            where id = '00000000-0000-4000-8000-0000000001b2'),
  row('Ivy Chen', 'es', 'Europe/Madrid')::text, 'a resend corrects details the client has not accepted yet');
reset role;
update public.coach_clients set invited_at = now() - interval '20 seconds'
 where client_id = '00000000-0000-4000-8000-0000000001b2';
select pg_temp.coach();
select is((pg_temp.inv('invited@inv.example.test', 'Ivy Chen', 'es', 'Europe/Madrid') ->> 'invited_at')::timestamptz,
  now() - interval '20 seconds',
  'a repeat within a minute keeps invited_at, so the email''s idempotency key repeats (one email)');
reset role;
select pg_temp.coach();
select is(pg_temp.inv('withdrawn@inv.example.test') ->> 'result', 'invited',
  'a withdrawn invite becomes an open invite again');
reset role;
select is((select status from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000001b3'),
  'invited', 'the same link row moves back to invited');

-- ---------------------------------------------------------------- refusals that change nothing
reset role;
select pg_temp.coach();
select is(pg_temp.inv('active@inv.example.test', 'Overwritten') ->> 'result', 'active',
  'an active client is reported, not re-invited');
select is(pg_temp.inv('paused@inv.example.test') ->> 'result', 'active', 'a paused client counts as active');
select is(pg_temp.inv('ended@inv.example.test') ->> 'result', 'ended', 'an ended client cannot be re-invited');
select is(pg_temp.inv('coach2@inv.example.test') ->> 'result', 'not_client', 'a coach cannot be invited');
select is(pg_temp.inv('coach@inv.example.test') ->> 'result', 'not_client', 'the coach cannot invite themself');
select is(pg_temp.inv('other@inv.example.test') ->> 'result', 'linked_elsewhere',
  'a client with an open invite from another coach is refused');
reset role;
select is((select row(full_name, locale, timezone)::text from public.profiles
            where id = '00000000-0000-4000-8000-0000000001b4'),
  row('Ana', 'es', 'Europe/Madrid')::text, 'an active client''s profile is untouched');
select is((select row(status, started_on)::text from public.coach_clients
            where client_id = '00000000-0000-4000-8000-0000000001b4'),
  row('active', '2026-11-16'::date)::text, 'an active client''s link is untouched');
select is((select row(status, ends_on)::text from public.coach_clients
            where client_id = '00000000-0000-4000-8000-0000000001b6'),
  row('ended', '2026-11-30'::date)::text, 'an ended link is untouched');
select is((select count(*) from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000001b7'),
  1::bigint, 'no second link was made for the other coach''s invitee');
reset role;
select pg_temp.coach();
select is(pg_temp.inv('former@inv.example.test', 'Quinn', 'en', 'Europe/London') ->> 'result', 'invited',
  'a client whose link with another coach ended can be invited');
reset role;
select is((select row(full_name, locale, timezone)::text from public.profiles
            where id = '00000000-0000-4000-8000-0000000001b8'),
  row('Quinn (edited)', 'es', 'Atlantic/Cape_Verde')::text,
  'details a client kept after accepting before are never overwritten by an invite');

-- A withdrawn invitee who signed in and edited their details keeps them when re-invited.
insert into auth.users (id, email, last_sign_in_at) values
  ('00000000-0000-4000-8000-0000000001b9', 'signedin@inv.example.test', now());
insert into public.profiles (id, role, full_name, locale, timezone) values
  ('00000000-0000-4000-8000-0000000001b9', 'client', 'Typo Name', 'en', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status) values
  ('00000000-0000-4000-8000-0000000001c0', '00000000-0000-4000-8000-0000000001b9', 'withdrawn');
select pg_temp.login('00000000-0000-4000-8000-0000000001b9');
update public.profiles set full_name = 'Rui Costa', locale = 'es', timezone = 'Europe/Lisbon'
 where id = '00000000-0000-4000-8000-0000000001b9';
reset role;
select pg_temp.coach();
select is(pg_temp.inv('signedin@inv.example.test', 'Typo Name', 'en', 'Europe/London') ->> 'result', 'invited',
  'a withdrawn invitee who has signed in can be invited again');
reset role;
select is((select row(full_name, locale, timezone)::text from public.profiles
            where id = '00000000-0000-4000-8000-0000000001b9'),
  row('Rui Costa', 'es', 'Europe/Lisbon')::text,
  'details a person set after signing in are never overwritten by a re-invite');

-- ---------------------------------------------------------------- hardening: service-role privileges
select ok(not has_table_privilege('service_role', 'public.coach_clients', 'truncate')
      and not has_table_privilege('service_role', 'public.screenings', 'truncate')
      and not has_table_privilege('service_role', 'public.profiles', 'truncate')
      and not has_table_privilege('service_role', 'public.consents', 'truncate')
      and not has_table_privilege('service_role', 'public.client_settings', 'truncate')
      and not has_table_privilege('service_role', 'public.coach_health_reviews', 'truncate'),
  'the service role cannot TRUNCATE (it would skip the row guards)');
select ok(not has_table_privilege('service_role', 'public.coach_clients', 'trigger')
      and not has_table_privilege('service_role', 'public.screenings', 'references'),
  'the service role has no TRIGGER or REFERENCES');
select ok(has_table_privilege('service_role', 'public.coach_clients', 'select, insert, update, delete')
      and has_table_privilege('service_role', 'public.screenings', 'select, insert, update, delete')
      and has_table_privilege('service_role', 'public.coach_health_reviews', 'select, insert, update, delete'),
  'the service role keeps row privileges');
select ok(not has_sequence_privilege('service_role', 'public.consents_id_seq', 'update')
      and not has_sequence_privilege('service_role', 'public.screenings_id_seq', 'update'),
  'the service role cannot setval() the identity sequences');
reset role;
select pg_temp.svc();
select throws_ok($$ truncate public.screenings $$, '42501', null, 'a service-role TRUNCATE is refused');

-- ---------------------------------------------------------------- hardening: ending dates
select throws_ok($$ update public.coach_clients set status = 'ended', ends_on = current_date - 2
  where client_id = '00000000-0000-4000-8000-0000000001b5' $$, '23514', null,
  'the service role cannot end a link with a back-dated end');
select throws_ok($$ update public.coach_clients set status = 'ended', ends_on = current_date + 2
  where client_id = '00000000-0000-4000-8000-0000000001b4' $$, '23514', null,
  'the service role cannot end a link with a far-future end (it would never reach retention)');
select lives_ok($$ update public.coach_clients set status = 'ended', ends_on = current_date - 1
  where client_id = '00000000-0000-4000-8000-0000000001b5' $$,
  'the service role can end a link dated yesterday (a client west of UTC)');
select lives_ok($$ update public.coach_clients set invited_at = invited_at
  where client_id = '00000000-0000-4000-8000-0000000001b6' $$,
  'a service-role update that leaves an ended link unchanged is not refused');

-- ---------------------------------------------------------------- hardening: screenings stay immutable
reset role;
insert into public.consents (user_id, kind, granted, policy_version)
  values ('00000000-0000-4000-8000-0000000001b4', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
  values ('00000000-0000-4000-8000-0000000001b4', false, false, false, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version, based_on_id)
  select '00000000-0000-4000-8000-0000000001b4', true, false, false, '2026-12', max(id)
    from public.screenings where client_id = '00000000-0000-4000-8000-0000000001b4';
reset role;
select pg_temp.svc();
select throws_ok($$ update public.screenings set based_on_id = null
  where client_id = '00000000-0000-4000-8000-0000000001b4' and based_on_id is not null $$, '42501', null,
  'a direct update clearing based_on_id is refused (only the foreign key action may)');
reset role;
select throws_ok($$ update public.screenings set based_on_id = null
  where client_id = '00000000-0000-4000-8000-0000000001b4' and based_on_id is not null $$, '42501', null,
  'even the table owner cannot clear based_on_id directly');
delete from public.screenings
 where id = (select min(id) from public.screenings where client_id = '00000000-0000-4000-8000-0000000001b4');
select is((select row(has_injury, based_on_id)::text from public.screenings
            where client_id = '00000000-0000-4000-8000-0000000001b4'),
  row(true, null::bigint)::text, 'deleting a version still clears the reference to it in the next version');

select * from finish();
rollback;
