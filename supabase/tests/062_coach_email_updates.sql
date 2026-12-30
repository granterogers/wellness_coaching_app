-- The coach's email updates (20270124000000_coach_email_updates.sql, DECISIONS 2026-12-29): only the
-- coach at AAL2 reads and changes their own settings, through RPCs (nobody reaches the tables, and the
-- code's hash never comes back); every address needs a code made by the service role only (the
-- sign-in address too: only re-saving the address already confirmed needs none), five tries, 15
-- minutes, five codes an hour; five test emails a day. A first
-- sign-in and a finished setup are noted once per link. pg_cron queues each coach's summary once a
-- local day after their time, only to a confirmed address and only with an open link, reading the
-- roster as the coach through RLS (the same rows the coach area reads, consent respected, role and
-- identity restored after), and one alert a run for the events of the kinds turned on; the service
-- role claims (deletes) each email once, dropping one whose switch went off, and filters what it
-- claims as things stand then (unheard notes by their consents too); one dropped unsent after 30
-- minutes gives its news back to the next alert and summary (20270125000000_coach_email_followups.sql).
-- Caps (10 codes a day, an alert an hour, eight a day), clocks and zones,
-- AAL1 and cross-coach refusals too. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(150);

-- Coach C (London) and coach Z (Madrid, Spanish). C's clients: A active (consent and screening),
-- D active (consent withdrawn), N active (nothing answered yet), P paused (consent and screening),
-- B invited (signs in below), I invited, E ended, W withdrawn. Z's client K, active.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000062' || x)::uuid, x || '@coachmail.example.test'
  from unnest(array['c0', 'c1', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']) x;
-- Auth confirmed the coaches' sign-in addresses (every sign-in code does).
update auth.users set email_confirmed_at = now() where id in ('00000000-0000-4000-8000-0000000062c0', '00000000-0000-4000-8000-0000000062c1');
update auth.users set email = 'Coach.C@CoachMail.example.test' where id = '00000000-0000-4000-8000-0000000062c0';
insert into public.profiles (id, role, full_name, timezone, locale)
select ('00000000-0000-4000-8000-0000000062' || x)::uuid, r, n, tz, loc
  from (values ('c0', 'coach', 'Cora Coach', 'Europe/London', 'en'), ('c1', 'coach', 'Zoe Coach', 'Europe/Madrid', 'es'),
               ('a1', 'client', 'Ana One', 'Europe/London', 'en'), ('a2', 'client', 'Dee Two', 'Europe/London', 'en'),
               ('a3', 'client', 'Ned Three', 'Europe/London', 'en'), ('a4', 'client', 'Bea Four', 'Europe/London', 'en'),
               ('a5', 'client', 'Ivy Five', 'Europe/London', 'en'), ('a6', 'client', 'Eve Six', 'Europe/London', 'en'),
               ('a7', 'client', 'Wyn Seven', 'Europe/London', 'en'), ('a8', 'client', 'Kai Eight', 'Europe/Madrid', 'es'),
               ('a9', 'client', 'Pia Nine', 'Europe/London', 'en')) v(x, r, n, tz, loc);
-- Both coaches have their authenticator (the coach area needs it; so do the emails).
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
select gen_random_uuid(), ('00000000-0000-4000-8000-0000000062' || x)::uuid, 'totp', 'verified', now(), now()
  from unnest(array['c0', 'c1']) x;
create function pg_temp.id(name text) returns uuid language sql as $$
  select id from public.profiles where full_name like name || ' %' and id::text like '00000000-0000-4000-8000-0000000062%'
$$;
grant execute on function pg_temp.id(text) to public;
create function pg_temp.as_(name text, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(name), 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(text, text) to public;
create function pg_temp.london(t time) returns timestamptz language sql as $$
  select ((now() at time zone 'Europe/London')::date + t) at time zone 'Europe/London'
$$;
grant execute on function pg_temp.london(time) to public;

insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on)
select pg_temp.id(c), pg_temp.id(n), s,
       case when s in ('invited', 'withdrawn') then null else current_date - 10 end,
       case when s = 'ended' then current_date - 2 end
  from (values ('Cora', 'Ana', 'active'), ('Cora', 'Dee', 'active'), ('Cora', 'Ned', 'active'),
               ('Cora', 'Bea', 'invited'), ('Cora', 'Ivy', 'invited'), ('Cora', 'Eve', 'ended'),
               ('Cora', 'Wyn', 'withdrawn'), ('Cora', 'Pia', 'paused'), ('Zoe', 'Kai', 'active')) v(c, n, s);
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id(n), 'health_data', g, '2026-12'
  from (values ('Ana', true), ('Dee', true), ('Dee', false), ('Kai', true), ('Pia', true)) v(n, g);
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
select pg_temp.id(n), false, false, false, '2026-12' from unnest(array['Ana', 'Kai', 'Pia']) n;

-- ---------------------------------------------------------------------------------------------
-- Nobody reaches the tables; who may call what
-- ---------------------------------------------------------------------------------------------
select ok(not exists (
  select 1 from unnest(array['app.coach_email_settings', 'app.coach_events', 'app.coach_outbox']) t,
                unnest(array['anon', 'authenticated', 'service_role']) r,
                unnest(array['select', 'insert', 'update', 'delete']) p
   where has_table_privilege(r, t, p)), 'no API role holds any privilege on the three tables');
select ok((select bool_and(c.relrowsecurity) from pg_class c
            where c.oid in ('app.coach_email_settings'::regclass, 'app.coach_events'::regclass, 'app.coach_outbox'::regclass)),
  'the three tables have RLS on');
select ok(not exists (
  select 1 from unnest(array['public.coach_email_settings()', 'public.set_coach_email_settings(boolean,time,boolean,boolean)',
                             'public.request_coach_email_code(text)',
                             'public.confirm_coach_email(text)', 'public.coach_test_email()']) f
   where not has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute')),
  'the coach''s RPCs: authenticated may call them (they check the coach inside), anon may not');
select hasnt_function('public', 'use_sign_in_email_for_updates', 'no shortcut to the sign-in address: it needs a code too');
select ok(not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
   where has_function_privilege(r, 'app.coach_news_back(app.coach_outbox[])', 'execute')),
  'no API role may give news back (only the queue and the claim, as their owner)');
select ok(not exists (
  select 1 from unnest(array['public.issue_coach_email_code(uuid)', 'public.claim_coach_emails(integer)']) f
   where has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute')
      or not has_function_privilege('service_role', f, 'execute')),
  'issuing a code and claiming the emails: the service role only');
select ok(not exists (
  select 1 from unnest(array['app.coach_digest_facts(uuid,date,timestamptz)', 'app.queue_coach_emails(timestamptz)',
                             'app.call_coach_notify()', 'app.note_setup_done(uuid)', 'app.coach_digest_starts(uuid)',
                             'app.coach_payload_now(uuid,text,jsonb,boolean,boolean)', 'app.plain_email(text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
   where has_function_privilege(r, f, 'execute')),
  'the summary''s reader, the queue, the cron call and the event helper: no API role');
select is((select schedule from cron.job where jobname = 'coach-notify'), '1,16,31,46 * * * *',
  'pg_cron calls coach-notify every 15 minutes');

-- ---------------------------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------------------------
select pg_temp.as_('Cora', 'aal2');
select is((select row(address, sign_in_address, daily_digest, digest_time, on_first_signin, on_setup_done, timezone)::text
             from public.coach_email_settings()),
          row(null::text, 'coach.c@coachmail.example.test', false, time '07:30', false, false, 'Europe/London')::text,
  'before any save: no address, everything off, 07:30, the sign-in address and zone');
select throws_ok($$ select * from app.coach_email_settings $$, '42501', null, 'the coach cannot read the table');
select throws_ok($$ update app.coach_email_settings set address = 'x@example.test' $$, '42501', null,
  'the coach cannot write the table');
select lives_ok($$ select public.set_coach_email_settings(true, time '06:45:59', true, false) $$,
  'the coach saves their switches');
select is((select row(daily_digest, digest_time, on_first_signin, on_setup_done)::text from public.coach_email_settings()),
          row(true, time '06:45', true, false)::text, 'saved, the time to the minute');
select throws_ok($$ select public.set_coach_email_settings(null, time '07:00', true, true) $$, '22023', null,
  'every setting is needed');
reset role;
select pg_temp.as_('Cora', 'aal1');
select throws_ok($$ select * from public.coach_email_settings() $$, '42501', null, 'the coach at AAL1: refused');
select throws_ok($$ select public.set_coach_email_settings(true, time '07:00', true, true) $$, '42501', null,
  'the coach at AAL1 cannot save');
select throws_ok($$ select public.confirm_coach_email('123456') $$, '42501', null, 'nor confirm a code');
select throws_ok($$ select * from public.request_coach_email_code('x@example.test') $$, '42501', null,
  'nor ask for a code');
select throws_ok($$ select public.confirm_coach_email('123456') $$, '42501', null, 'nor confirm one');
select throws_ok($$ select * from public.coach_test_email() $$, '42501', null, 'nor ask for a test');
reset role;

-- Turning the summary on after today's time has passed: the first comes at the next time.
delete from app.coach_email_settings where coach_id = pg_temp.id('Cora');
insert into app.coach_email_settings (coach_id, address, digest_time) values (pg_temp.id('Cora'), 'start@example.test', '00:00');
select pg_temp.as_('Cora', 'aal2');
select public.set_coach_email_settings(true, time '00:00', false, false);
reset role;
select is((select last_digest_on from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
          (now() at time zone 'Europe/London')::date, 'turned on after its time: today counts as done');
update app.coach_email_settings set last_digest_on = last_digest_on - 1 where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select public.set_coach_email_settings(true, time '00:00', true, false);
reset role;
select is((select last_digest_on from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
          (now() at time zone 'Europe/London')::date - 1, 'changing another switch leaves the day alone');
delete from app.coach_email_settings where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select public.set_coach_email_settings(true, time '06:45:59', true, false);
reset role;
select pg_temp.as_('Ana', 'aal2');
select throws_ok($$ select * from public.coach_email_settings() $$, '42501', null, 'a client: refused');
select throws_ok($$ select public.set_coach_email_settings(true, time '07:00', true, true) $$, '42501', null,
  'a client cannot save settings');
select throws_ok($$ select * from public.request_coach_email_code('x@example.test') $$, '42501', null,
  'a client cannot ask for a code');
select throws_ok($$ select public.confirm_coach_email('123456') $$, '42501', null, 'a client cannot confirm');
select throws_ok($$ select * from public.coach_test_email() $$, '42501', null, 'a client cannot ask for a test');
reset role;
set local role anon;
select throws_ok($$ select * from public.coach_email_settings() $$, '42501', null, 'anon: refused');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Address: every one confirmed with a code, the sign-in address too
-- ---------------------------------------------------------------------------------------------
-- Auth confirmed Zoe's sign-in address, which proves nothing with autoconfirm on: it needs a code.
select pg_temp.as_('Zoe', 'aal2');
select is((select result from public.request_coach_email_code('c1@coachmail.example.test')), 'code',
  'the sign-in address needs a code too, though Auth confirmed it');
reset role;
set local role service_role;
create temp table code_z as select * from public.issue_coach_email_code(pg_temp.id('Zoe'));
reset role;
grant select on code_z to public;
select pg_temp.as_('Zoe', 'aal2');
select is(public.confirm_coach_email((select code from code_z)), 'confirmed', 'its code confirms it');
select is((select address from public.coach_email_settings()), 'c1@coachmail.example.test', 'and the emails go there');
reset role;

select pg_temp.as_('Cora', 'aal2');
select throws_ok($$ select * from public.request_coach_email_code('not an address') $$, '22023', null,
  'an address that isn''t one: refused');
select throws_ok($$ select * from public.request_coach_email_code('ana@exämple.test') $$, '22023', null,
  'nor one outside plain ASCII');
select is((select row(result, coach_id, locale)::text from public.request_coach_email_code(' COACH.C@coachmail.example.test ')),
          row('code', pg_temp.id('Cora'), 'en')::text, 'typing the sign-in address: it waits for its code');
reset role;
set local role service_role;
create temp table code_c as select * from public.issue_coach_email_code(pg_temp.id('Cora'));
reset role;
grant select on code_c to public;
-- That code doesn't count towards the five an hour below.
update app.coach_email_settings set codes_sent = 0 where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select is(public.confirm_coach_email((select code from code_c)), 'confirmed', 'its code confirms it');
select is((select address from public.coach_email_settings()), 'coach.c@coachmail.example.test', 'confirmed, in lower case');
select is((select row(result, coach_id, locale)::text from public.request_coach_email_code('Other@Example.test')),
          row('code', pg_temp.id('Cora'), 'en')::text, 'another address waits for its code');
select is((select row(address, pending_address, code_expires_at)::text from public.coach_email_settings()),
          row('coach.c@coachmail.example.test', 'other@example.test', null::timestamptz)::text,
  'the confirmed address stays until the new one is confirmed');
select throws_ok($$ select * from public.issue_coach_email_code(pg_temp.id('Cora')) $$, '42501', null,
  'the coach cannot make (and so read) the code');
reset role;

set local role service_role;
create temp table code_1 as select * from public.issue_coach_email_code(pg_temp.id('Cora'));
reset role;
grant select on code_1 to public;
select ok((select code ~ '^[0-9]{6}$' and address = 'other@example.test' and expires_at = now() + interval '15 minutes'
             from code_1), 'the service role makes six digits for the address asked for, for 15 minutes');
select ok((select code_hash = sha256(convert_to(pg_temp.id('Cora')::text || ':' || (select code from code_1), 'UTF8'))
             from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
  'only its hash is kept');
set local role service_role;
select is((select count(*)::int from public.issue_coach_email_code(pg_temp.id('Cora'))), 0,
  'one code a request: asking the service role again makes none');
select is((select count(*)::int from public.issue_coach_email_code(pg_temp.id('Zoe'))), 0,
  'nor for a coach who asked for none');
reset role;

select pg_temp.as_('Zoe', 'aal2');
select is(public.confirm_coach_email((select code from code_1)), 'none', 'Cora''s code means nothing to Zoe');
select is((select row(address, pending_address)::text from public.coach_email_settings()),
          row('c1@coachmail.example.test', null::text)::text, 'and Zoe sees only her own settings');
reset role;
select ok((select code_hash is not null from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
  'Cora''s code still waits');
select pg_temp.as_('Cora', 'aal2');
select is(public.confirm_coach_email('000000' || ''), case when (select code from code_1) = '000000' then 'confirmed' else 'wrong' end,
  'a wrong code: wrong');
select is(public.confirm_coach_email((select code from code_1)), 'confirmed', 'the right code: confirmed');
select is((select row(address, pending_address)::text from public.coach_email_settings()),
          row('other@example.test', null::text)::text, 'the new address gets the emails');
select is(public.confirm_coach_email((select code from code_1)), 'none', 'a code works once');
reset role;

-- Five wrong tries end a code; an old request gets no code; an expired code says so.
select pg_temp.as_('Cora', 'aal2');
select is((select result from public.request_coach_email_code('third@example.test')), 'code', 'a second address');
reset role;
set local role service_role;
select is((select count(*)::int from public.issue_coach_email_code(pg_temp.id('Cora'))), 1, 'its code made');
reset role;
select pg_temp.as_('Cora', 'aal2');
select is(array[public.confirm_coach_email('abc'), public.confirm_coach_email('abc'), public.confirm_coach_email('abc'),
                public.confirm_coach_email('abc'), public.confirm_coach_email('abc')],
          array['wrong', 'wrong', 'wrong', 'wrong', 'too_many'], 'the fifth wrong try ends the code');
select is(public.confirm_coach_email('abc'), 'none', 'and no code is waiting');
select is((select address from public.coach_email_settings()), 'other@example.test', 'the confirmed address is unchanged');
select is((select result from public.request_coach_email_code('third@example.test')), 'code', 'asking again');
reset role;
update app.coach_email_settings set pending_requested_at = now() - interval '3 minutes' where coach_id = pg_temp.id('Cora');
set local role service_role;
select is((select count(*)::int from public.issue_coach_email_code(pg_temp.id('Cora'))), 0,
  'a request older than two minutes gets no code');
reset role;
update app.coach_email_settings set pending_requested_at = now() where coach_id = pg_temp.id('Cora');
set local role service_role;
create temp table code_2 as select * from public.issue_coach_email_code(pg_temp.id('Cora'));
reset role;
grant select on code_2 to public;
update app.coach_email_settings set code_expires_at = now() - interval '1 second' where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select is(public.confirm_coach_email((select code from code_2)), 'expired', 'after 15 minutes: expired, even the right code');
reset role;

-- Five codes an hour.
select pg_temp.as_('Cora', 'aal2');
select is(array(select (public.request_coach_email_code('n' || g || '@example.test')).result from generate_series(1, 3) g),
          array['code', 'code', 'too_many'], 'five codes an hour, then too many');
select is((select result from public.request_coach_email_code('other@example.test')), 'confirmed',
  'the address already confirmed still needs no code');
select is((select row(address, pending_address)::text from public.coach_email_settings()),
          row('other@example.test', null::text)::text, 'and saving it again ends the code that was waiting');
reset role;
update app.coach_email_settings set codes_window_from = now() - interval '61 minutes' where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select is((select result from public.request_coach_email_code('later@example.test')), 'code', 'an hour on, codes again');
-- A code belongs to its address: asking for another one ends it.
select is((select result from public.request_coach_email_code('x1@example.test')), 'code', 'a code for x1');
reset role;
set local role service_role;
create temp table code_x as select * from public.issue_coach_email_code(pg_temp.id('Cora'));
reset role;
grant select on code_x to public;
select pg_temp.as_('Cora', 'aal2');
select is((select result from public.request_coach_email_code('y1@example.test')), 'code', 'then one for y1');
select is(public.confirm_coach_email((select code from code_x)), 'none', 'x1''s code confirms nothing');
select is((select address from public.coach_email_settings()), 'other@example.test', 'and the address is unchanged');
reset role;
-- Ten codes a day, whatever the hour.
update app.coach_email_settings set codes_sent = 0, codes_window_from = now(), codes_today = 10,
       codes_day = (now() at time zone 'UTC')::date where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select is((select result from public.request_coach_email_code('z1@example.test')), 'too_many', 'ten codes a day, then too many');
reset role;
update app.coach_email_settings set codes_day = codes_day - 1 where coach_id = pg_temp.id('Cora');
select pg_temp.as_('Cora', 'aal2');
select is((select result from public.request_coach_email_code('z1@example.test')), 'code', 'the next day, codes again');
reset role;

-- Test emails: none without an address, five a day.
select pg_temp.as_('Zoe', 'aal2');
select is((select row(result, coach_id, address, locale, sent_today)::text from public.coach_test_email()),
          row('ok', pg_temp.id('Zoe'), 'c1@coachmail.example.test', 'es', 1)::text, 'a test to the confirmed address');
select is(array(select (public.coach_test_email()).result from generate_series(1, 5)),
          array['ok', 'ok', 'ok', 'ok', 'too_many'], 'five tests a day');
reset role;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000062c2', 'c2@coachmail.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000062c2', 'coach', 'Yan Coach');
select pg_temp.as_('Yan', 'aal2');
select is((select result from public.coach_test_email()), 'no_address', 'no address: no test');
select is((select sign_in_address from public.coach_email_settings()), 'c2@coachmail.example.test',
  'the sign-in address is offered to fill in, confirmed by Auth or not');
select is((select result from public.request_coach_email_code('c2@coachmail.example.test')), 'code', 'it needs a code');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------
select is((select array_agg(p.full_name || ':' || e.kind order by p.full_name, e.kind)
             from app.coach_events e join public.profiles p on p.id = e.client_id
            where e.coach_id in (pg_temp.id('Cora'), pg_temp.id('Zoe'))),
          array['Ana One:setup_done', 'Dee Two:setup_done', 'Kai Eight:setup_done', 'Pia Nine:setup_done'],
  'setup finished: consent and a screening (Ana, Kai, Pia), or consent answered no (Dee); Ned has answered nothing');
select pg_temp.as_('Bea', 'aal1');
select public.activate_my_membership();
reset role;
select is((select array_agg(e.kind) from app.coach_events e where e.client_id = pg_temp.id('Bea')),
          array['first_signin'], 'Bea''s first sign-in is noted for her coach');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Bea'), 'health_data', true, '2026-12');
select is((select count(*)::int from app.coach_events e where e.client_id = pg_temp.id('Bea') and e.kind = 'setup_done'), 0,
  'agreeing is not yet finished: the screening comes next');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version)
values (pg_temp.id('Bea'), false, false, false, '2026-12');
select is((select count(*)::int from app.coach_events e where e.client_id = pg_temp.id('Bea') and e.kind = 'setup_done'), 1,
  'the screening finishes it');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Bea'), 'health_data', false, '2026-12');
select pg_temp.as_('Bea', 'aal1');
select public.activate_my_membership();
reset role;
select is((select count(*)::int from app.coach_events e where e.client_id = pg_temp.id('Bea')), 2,
  'once per link: withdrawing, or signing in again, notes nothing more');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Eve'), 'health_data', false, '2026-12');
select is((select count(*)::int from app.coach_events e where e.client_id = pg_temp.id('Eve')), 0,
  'nothing is noted for an ended link');

-- ---------------------------------------------------------------------------------------------
-- The summary's facts: the coach area's rows, read as the coach
-- ---------------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"marker": true}', true);
create temp table facts as
  select app.coach_digest_facts(pg_temp.id('Cora'), (now() at time zone 'Europe/London')::date, now() - interval '1 day') as f;
grant select on facts to public;
select is(current_user::text, 'postgres', 'the reader gives the role back');
select is(current_setting('request.jwt.claims', true), '{"marker": true}', 'and the identity it had');
select set_config('request.jwt.claims', '', true);
select is((select array_agg(c ->> 'full_name' order by c ->> 'full_name') from facts, jsonb_array_elements(f -> 'clients') c),
          array['Ana One', 'Bea Four', 'Dee Two', 'Ivy Five', 'Ned Three', 'Pia Nine'],
  'every open link (active, paused, invited), never an ended or withdrawn one, nor another coach''s');
select pg_temp.as_('Cora', 'aal2');
select is(
  (select f -> 'clients' from facts),
  (select jsonb_agg(jsonb_build_object(
            'client_id', s.client_id, 'full_name', s.full_name, 'timezone', s.timezone, 'status', s.status,
            'invited_at', s.invited_at,
            'started_on', s.started_on, 'today', s.today, 'programme_id', s.programme_id,
            'programme_starts_on', s.programme_starts_on, 'programme_ends_on', s.programme_ends_on,
            'health_consent', s.health_consent, 'sees_logs', s.sees_logs, 'last_active_at', s.last_active_at,
            'days', s.days, 'unheard_voice_notes', s.unheard_voice_notes, 'health_updated', s.health_updated,
            'member_since', s.member_since,
            'unread_messages', s.unread_messages,
            'setup_done', (select (c ->> 'setup_done')::boolean from facts, jsonb_array_elements(f -> 'clients') c
                            where c ->> 'full_name' = s.full_name),
            'sessions_today', '[]'::jsonb) order by s.full_name, s.client_id)
     from public.coach_client_summary s
    where s.coach_id = pg_temp.id('Cora') and s.status in ('invited', 'active', 'paused')),
  'each client''s facts are the very row the coach reads on their roster');
reset role;
select is((select jsonb_object_agg(c ->> 'full_name', c -> 'setup_done') from facts, jsonb_array_elements(f -> 'clients') c),
          '{"Ana One": true, "Bea Four": true, "Dee Two": true, "Ivy Five": false, "Ned Three": false, "Pia Nine": true}'::jsonb,
  'setup finished as the coach can tell it; an invite never has');
select is((select row(c -> 'sees_logs', c -> 'last_active_at', jsonb_array_length(c -> 'days'))::text
             from facts, jsonb_array_elements(f -> 'clients') c where c ->> 'full_name' = 'Dee Two'),
          row('false'::jsonb, 'null'::jsonb, 0)::text, 'consent withdrawn: no activity and no days, as on the roster');
select is((select array_agg(e ->> 'full_name' || ':' || (e ->> 'kind') order by e ->> 'full_name', e ->> 'kind')
             from facts, jsonb_array_elements(f -> 'events') e),
          array['Ana One:setup_done', 'Bea Four:first_signin', 'Bea Four:setup_done', 'Dee Two:setup_done',
                'Pia Nine:setup_done'],
  'the first sign-ins and finished setups since then, open links only');

-- Sessions on the coach's day.
set local session_replication_role = replica;
insert into public.sessions (coach_id, client_id, starts_at, ends_at, status)
select pg_temp.id('Cora'), pg_temp.id('Ana'), pg_temp.london(t), pg_temp.london(t) + interval '1 hour', st
  from (values (time '10:00', 'scheduled'), (time '12:00', 'cancelled'), (time '16:00', 'scheduled')) v(t, st);
set local session_replication_role = origin;
select is((select (c -> 'sessions_today')
             from jsonb_array_elements(app.coach_digest_facts(pg_temp.id('Cora'), (now() at time zone 'Europe/London')::date,
                                                              now()) -> 'clients') c
            where c ->> 'full_name' = 'Ana One'),
          jsonb_build_array(pg_temp.london(time '10:00'), pg_temp.london(time '16:00')),
  'today''s scheduled sessions with each client, by the coach''s clock');
select is(app.coach_digest_facts(pg_temp.id('Ana'), current_date, now()), null, 'nothing for someone who isn''t a coach');
select is((select c ->> 'status' from facts, jsonb_array_elements(f -> 'clients') c where c ->> 'full_name' = 'Pia Nine'),
          'paused', 'a paused client is in it, as paused');
-- A read that fails gives back the role and identity too (the reader's exception path).
revoke select on public.sessions from authenticated;
select set_config('request.jwt.claims', '{"marker": 2}', true);
select is(app.coach_digest_facts(pg_temp.id('Cora'), current_date, now()), null, 'a failed read: null');
select is(current_user::text, 'postgres', 'the role given back after a failure');
select is(current_setting('request.jwt.claims', true), '{"marker": 2}', 'and the identity');
select set_config('request.jwt.claims', '', true);
grant select on public.sessions to authenticated;

-- ---------------------------------------------------------------------------------------------
-- The queue
-- ---------------------------------------------------------------------------------------------
delete from app.coach_outbox;
update app.coach_events set alerted_at = now() where coach_id in (pg_temp.id('Cora'), pg_temp.id('Zoe'));
update app.coach_email_settings set last_digest_on = null where coach_id = pg_temp.id('Cora');
-- Cora: summary at 06:45, alerts for first sign-ins only. Zoe: confirmed, summary off.
select is(app.queue_coach_emails(pg_temp.london(time '06:40')), 0, 'before the coach''s time: nothing');
select is(app.queue_coach_emails(pg_temp.london(time '06:46')), 1, 'after it: one email waits');
select is((select row(kind, local_date)::text from app.coach_outbox where coach_id = pg_temp.id('Cora')),
          row('digest', (now() at time zone 'Europe/London')::date)::text, 'Cora''s summary, for her local date');
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'once a day: later runs queue no other');
-- A summary at 23:55: the last run before midnight is at 23:46, so it goes then.
update app.coach_email_settings set digest_time = '23:55', last_digest_on = last_digest_on - 1
 where coach_id = pg_temp.id('Cora');
delete from app.coach_outbox;
select is(app.queue_coach_emails(pg_temp.london(time '23:31')), 0, 'a time after 23:45: not before 23:45');
select is(app.queue_coach_emails(pg_temp.london(time '23:46')), 1, 'but at the last run of the day, 23:46');
update app.coach_email_settings set digest_time = '06:45' where coach_id = pg_temp.id('Cora');
update app.coach_email_settings set last_digest_on = last_digest_on - 1 where coach_id = pg_temp.id('Cora');
update app.coach_email_settings set address = null where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'no summary without a confirmed address');
update app.coach_email_settings set address = 'other@example.test' where coach_id = pg_temp.id('Cora');

insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000062c3', 'c3@coachmail.example.test');
insert into public.profiles (id, role, full_name) values ('00000000-0000-4000-8000-0000000062c3', 'coach', 'Xia Coach');
insert into app.coach_email_settings (coach_id, address, daily_digest, digest_time)
values ('00000000-0000-4000-8000-0000000062c3', 'x@example.test', true, '00:00');
create function pg_temp.xia_day() returns date language sql as $$
  select last_digest_on from app.coach_email_settings where coach_id = '00000000-0000-4000-8000-0000000062c3'
$$;
grant execute on function pg_temp.xia_day() to public;
select app.queue_coach_emails(pg_temp.london(time '23:59'));
select is(pg_temp.xia_day(), null, 'a coach without a verified authenticator gets no summary');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), '00000000-0000-4000-8000-0000000062c3', 'totp', 'verified', now(), now());
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 2, 'a coach with no clients gets no summary (Cora''s waits)');
select ok(pg_temp.xia_day() is not null, 'but their day is done, so it isn''t worked out again every run');

-- Clocks and zones, with Xia (no clients, so only the day done moves); Cora's summary off meanwhile.
update app.coach_email_settings set daily_digest = false where coach_id = pg_temp.id('Cora');
update app.coach_email_settings set digest_time = '01:30', last_digest_on = '2027-03-27'
 where coach_id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-03-28 00:46+00');
select is(pg_temp.xia_day(), date '2027-03-27', 'spring forward, 01:30 doesn''t exist in London: not at 00:46 GMT');
select app.queue_coach_emails('2027-03-28 01:01+00');
select is(pg_temp.xia_day(), date '2027-03-28', 'it goes at the first run after, 02:01 BST');
update app.coach_email_settings set last_digest_on = '2027-10-30' where coach_id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-10-31 00:31+00');
select app.queue_coach_emails('2027-10-31 01:31+00');
select is((select row(last_digest_on, last_digest_at)::text from app.coach_email_settings
            where coach_id = '00000000-0000-4000-8000-0000000062c3'),
          row(date '2027-10-31', timestamptz '2027-10-31 00:31+00')::text,
  'autumn: 01:30 comes twice in London, the summary once (01:31 BST, not 01:31 GMT)');
update public.profiles set timezone = 'Asia/Kathmandu' where id = '00000000-0000-4000-8000-0000000062c3';
update app.coach_email_settings set digest_time = '07:30', last_digest_on = null where coach_id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-01-10 01:31+00');
select is(pg_temp.xia_day(), null, 'Kathmandu (+05:45): not at 07:16');
select app.queue_coach_emails('2027-01-10 01:46+00');
select is(pg_temp.xia_day(), date '2027-01-10', 'at 07:31');
update public.profiles set timezone = 'Europe/London' where id = '00000000-0000-4000-8000-0000000062c3';
update app.coach_email_settings set last_digest_on = null where coach_id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-01-10 07:31+00');
update public.profiles set timezone = 'America/Los_Angeles' where id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-01-10 15:31+00');
select is((select last_digest_at from app.coach_email_settings where coach_id = '00000000-0000-4000-8000-0000000062c3'),
          timestamptz '2027-01-10 07:31+00', 'moving west the same day: no second summary');
update public.profiles set timezone = 'Pacific/Auckland' where id = '00000000-0000-4000-8000-0000000062c3';
select app.queue_coach_emails('2027-01-10 18:31+00');
select is(pg_temp.xia_day(), date '2027-01-11', 'moving east into the next day: that day''s summary');
update app.coach_email_settings set daily_digest = true where coach_id = pg_temp.id('Cora');
delete from app.coach_outbox;

-- Alerts: Ned signs in for the first time (as if invited), then finishes setting up.
delete from app.coach_outbox;
update public.coach_clients set status = 'invited', started_on = null where client_id = pg_temp.id('Ivy');
delete from app.coach_events where client_id = pg_temp.id('Ivy');
select pg_temp.as_('Ivy', 'aal1');
select public.activate_my_membership();
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Ivy'), 'health_data', false, '2026-12');
select is(app.queue_coach_emails(now() + interval '1 minute'), 1, 'one alert for Cora');
select is((select array_agg(e ->> 'kind') from app.coach_outbox o, jsonb_array_elements(o.payload -> 'events') e
            where o.kind = 'alert'),
          array['first_signin'], 'carrying the first sign-in only: finished setups are off for her');
select ok((select alerted_at is not null from app.coach_events where client_id = pg_temp.id('Ivy') and kind = 'first_signin'),
  'the sign-in is marked as alerted');
select is(app.queue_coach_emails(now() + interval '2 minutes'), 1, 'the next run alerts nothing more');
update app.coach_email_settings set on_setup_done = true where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(now() + interval '16 minutes'), 1, 'one alert an hour: the finished setup waits');
select is(app.queue_coach_emails(now() + interval '61 minutes'), 2, 'an hour on, it goes');
update app.coach_events set alerted_at = null where client_id = pg_temp.id('Ivy') and kind = 'setup_done';
update app.coach_email_settings set last_alert_at = null, alerts_today = 8,
       alerts_day = ((now() + interval '62 minutes') at time zone 'Europe/London')::date where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(now() + interval '62 minutes'), 2, 'eight alerts a day, then they wait');
-- What waits goes in the next summary, and no alert repeats it.
update app.coach_email_settings set last_digest_on = (now() at time zone 'Europe/London')::date - 1,
       last_digest_at = now() - interval '1 day' where coach_id = pg_temp.id('Cora');
delete from app.coach_outbox;
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'the summary is queued');
select ok((select (o.payload -> 'events') @> jsonb_build_array(jsonb_build_object('kind', 'setup_done', 'full_name', 'Ivy Five'))
             from app.coach_outbox o where o.kind = 'digest'), 'carrying the finished setup that waited');
select ok((select alerted_at is not null from app.coach_events where client_id = pg_temp.id('Ivy') and kind = 'setup_done'),
  'which is marked, so no alert repeats it');
update app.coach_email_settings set alerts_today = 0, last_alert_at = null where coach_id = pg_temp.id('Cora');
update app.coach_events set alerted_at = null, occurred_at = now() - interval '2 days' where client_id = pg_temp.id('Ivy');
delete from app.coach_outbox;
select is(app.queue_coach_emails(now() + interval '4 minutes'), 0, 'an event older than a day is never alerted');

-- ---------------------------------------------------------------------------------------------
-- Claiming
-- ---------------------------------------------------------------------------------------------
update app.coach_events set alerted_at = null, occurred_at = now() where client_id = pg_temp.id('Ivy');
select is(app.queue_coach_emails(now() + interval '5 minutes'), 1, 'an alert waits');
insert into app.coach_outbox (coach_id, kind, local_date, payload)
values (pg_temp.id('Zoe'), 'digest', current_date, '{"clients": [], "events": []}');
select pg_temp.as_('Cora', 'aal2');
select throws_ok($$ select * from public.claim_coach_emails(10) $$, '42501', null, 'the coach cannot claim');
reset role;
set local role service_role;
select is((select array_agg(row(kind, address, locale, timezone, full_name)::text) from public.claim_coach_emails(10)),
          array[row('alert', 'other@example.test', 'en', 'Europe/London', 'Cora Coach')::text],
  'the service role claims the alert, with the address, language and zone; Zoe''s summary is dropped (off)');
select is((select count(*)::int from public.claim_coach_emails(10)), 0, 'claimed emails are gone: never sent twice');
reset role;
select is((select count(*)::int from app.coach_outbox), 0, 'the outbox is empty');

-- What was queued is sent as things stand when it is claimed.
insert into app.coach_outbox (coach_id, kind, local_date, payload, queued_at)
values (pg_temp.id('Cora'), 'alert', current_date,
        jsonb_build_object('events', jsonb_build_array(jsonb_build_object('client_id', pg_temp.id('Ivy'), 'kind', 'first_signin',
                                                                         'full_name', 'Ivy Five', 'occurred_at', now()))),
        now() - interval '31 minutes');
set local role service_role;
select is((select count(*)::int from public.claim_coach_emails(10)), 0, 'an email queued over 30 minutes ago is dropped');
reset role;
insert into app.coach_outbox (coach_id, kind, local_date, payload)
values (pg_temp.id('Cora'), 'alert', current_date,
        jsonb_build_object('events', jsonb_build_array(
          jsonb_build_object('client_id', pg_temp.id('Ivy'), 'kind', 'first_signin', 'full_name', 'Ivy Five', 'occurred_at', now()),
          jsonb_build_object('client_id', pg_temp.id('Ivy'), 'kind', 'setup_done', 'full_name', 'Ivy Five', 'occurred_at', now()))));
update app.coach_email_settings set on_first_signin = false where coach_id = pg_temp.id('Cora');
set local role service_role;
select is((select array_agg(e ->> 'kind') from public.claim_coach_emails(10) c, jsonb_array_elements(c.payload -> 'events') e),
          array['setup_done'], 'a kind turned off since it was queued is left out');
reset role;
update app.coach_email_settings set on_first_signin = true where coach_id = pg_temp.id('Cora');

update app.coach_email_settings set last_digest_on = last_digest_on - 1 where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'Cora''s summary is queued');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Ana'), 'health_data', false, '2026-12');
set local role service_role;
create temp table claimed_1 as select * from public.claim_coach_emails(10);
reset role;
select is((select row(c -> 'sees_logs', c -> 'last_active_at', jsonb_array_length(c -> 'days'))::text
             from claimed_1, jsonb_array_elements(payload -> 'clients') c where c ->> 'full_name' = 'Ana One'),
          row('false'::jsonb, 'null'::jsonb, 0)::text,
  'consent withdrawn after the summary was queued: nothing about Ana''s practice goes');

update app.coach_email_settings set last_digest_on = last_digest_on - 1 where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'Cora''s summary is queued again');
update public.coach_clients set status = 'ended', ends_on = current_date where client_id = pg_temp.id('Pia');
delete from auth.users where id = pg_temp.id('Ana');
set local role service_role;
create temp table claimed_2 as select * from public.claim_coach_emails(10);
reset role;
select is((select count(*)::int from claimed_2), 1, 'it goes');
select ok((select payload::text not like '%Ana One%' and payload::text not like '%Pia Nine%' from claimed_2),
  'without an account deleted or a link ended since: no name, no line');

-- ---------------------------------------------------------------------------------------------
-- No news lost: an email dropped unsent gives its first sign-ins and finished setups back
-- ---------------------------------------------------------------------------------------------
delete from app.coach_outbox;
update app.coach_events set alerted_at = null, occurred_at = now() - interval '1 hour' where client_id = pg_temp.id('Ivy');
update app.coach_email_settings set last_digest_on = (now() at time zone 'Europe/London')::date - 1,
       last_digest_at = now() - interval '1 day', last_alert_at = null, alerts_today = 0
 where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(pg_temp.london(time '23:59')), 1, 'Cora''s summary is queued, carrying Ivy''s news');
update app.coach_outbox set queued_at = now() - interval '31 minutes';
set local role service_role;
select is((select count(*)::int from public.claim_coach_emails(10)), 0, 'claimed over 30 minutes on: dropped');
reset role;
select is((select count(*)::int from app.coach_events where client_id = pg_temp.id('Ivy') and alerted_at is null), 2,
  'its first sign-in and finished setup are no longer marked as alerted');
select is((select last_digest_at from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
          now() - interval '1 day', 'and the next summary starts where the dropped one did');
select is(app.queue_coach_emails(now() + interval '1 minute'), 1, 'so the next run alerts them');
select is((select array_agg(e ->> 'kind' order by e ->> 'kind')
             from app.coach_outbox o, jsonb_array_elements(o.payload -> 'events') e where o.kind = 'alert'),
          array['first_signin', 'setup_done'], 'both of them');
-- Never claimed at all: the queue clears it, and gives its news back the same way.
update app.coach_outbox set queued_at = now() - interval '31 minutes';
update app.coach_email_settings set last_alert_at = null where coach_id = pg_temp.id('Cora');
select is(app.queue_coach_emails(now() + interval '2 minutes'), 1, 'an alert left waiting is cleared, and its news alerted again');
select is((select row(o.marked_at, cardinality(o.event_ids))::text from app.coach_outbox o),
          row(now() + interval '2 minutes', 2)::text, 'in a fresh alert');
-- Two summaries dropped in a row step back past both; one queued before a later summary leaves it be.
delete from app.coach_outbox;
update app.coach_email_settings set last_digest_at = now() - interval '1 hour' where coach_id = pg_temp.id('Cora');
insert into app.coach_outbox (coach_id, kind, local_date, payload, queued_at, marked_at, prior_digest_at)
values (pg_temp.id('Cora'), 'digest', current_date - 1, '{"clients": [], "events": []}', now() - interval '2 hours',
        now() - interval '2 hours', now() - interval '3 hours'),
       (pg_temp.id('Cora'), 'digest', current_date, '{"clients": [], "events": []}', now() - interval '1 hour',
        now() - interval '1 hour', now() - interval '2 hours');
set local role service_role;
select count(*) from public.claim_coach_emails(10);
reset role;
select is((select last_digest_at from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
          now() - interval '3 hours', 'two summaries dropped in a row: the next starts where the first did');
insert into app.coach_outbox (coach_id, kind, local_date, payload, queued_at, marked_at, prior_digest_at)
values (pg_temp.id('Cora'), 'digest', current_date - 2, '{"clients": [], "events": []}', now() - interval '1 hour',
        now() - interval '5 hours', now() - interval '6 hours');
set local role service_role;
select count(*) from public.claim_coach_emails(10);
reset role;
select is((select last_digest_at from app.coach_email_settings where coach_id = pg_temp.id('Cora')),
          now() - interval '3 hours', 'one dropped after a later summary was queued leaves the later one''s start');
delete from app.coach_outbox;

-- ---------------------------------------------------------------------------------------------
-- Unheard notes counted again when claimed, by their consents as they stand then
-- ---------------------------------------------------------------------------------------------
-- Kai (Zoe's client, health-data consent) agreed to voice and video notes and sent two voice notes
-- and one video note, none heard yet.
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id('Kai'), k, true, '2026-12' from unnest(array['voice_notes', 'video_notes']) k;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
select pg_temp.id('Kai'), pg_temp.id('Kai') || '/' || gen_random_uuid() || '.' || x, 10, m, gen_random_uuid(),
       now() - interval '1 hour'
  from (values ('m4a', 'audio/mp4'), ('m4a', 'audio/mp4'), ('mp4', 'video/mp4')) v(x, m);
create function pg_temp.kai_notes(queued integer) returns jsonb language sql as $$
  select c -> 'unheard_voice_notes'
    from jsonb_array_elements(app.coach_payload_now(pg_temp.id('Zoe'), 'digest',
           jsonb_build_object('clients', jsonb_build_array(jsonb_build_object(
             'client_id', pg_temp.id('Kai'), 'full_name', 'Kai Eight', 'health_consent', true, 'sees_logs', true,
             'unheard_voice_notes', queued)), 'events', '[]'::jsonb), false, false) -> 'clients') c
$$;
select is(pg_temp.kai_notes(3), '3'::jsonb, 'all three still allowed: the count as queued');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Kai'), 'video_notes', false, '2026-12');
select is(pg_temp.kai_notes(3), '2'::jsonb, 'video notes withdrawn since: the video note is no longer counted');
select is(pg_temp.kai_notes(1), '1'::jsonb, 'never more than were counted when it was queued');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Kai'), 'health_data', false, '2026-12');
select is(pg_temp.kai_notes(3), '0'::jsonb, 'health-data consent withdrawn since: no notes counted');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Kai'), 'health_data', true, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('Kai'), 'voice_notes', false, '2026-12');
select is(pg_temp.kai_notes(3), '0'::jsonb, 'voice notes withdrawn since: none left to count');

-- ---------------------------------------------------------------------------------------------
-- Gone with the account or the link; the usage counts
-- ---------------------------------------------------------------------------------------------
delete from public.coach_clients where coach_id = pg_temp.id('Cora') and client_id = pg_temp.id('Ivy');
select is((select count(*)::int from app.coach_events where client_id = pg_temp.id('Ivy')), 0, 'a deleted link takes its events');
select ok((select bool_and(c.confdeltype = 'c') from pg_constraint c
            where c.contype = 'f' and c.conrelid in ('app.coach_email_settings'::regclass, 'app.coach_outbox'::regclass)),
  'settings and queued emails go with the coach''s account');
select lives_ok($$ select public.note_usage('function', 'coach-notify'), public.note_usage('email', 'coach') $$,
  'coach-notify''s calls and emails are counted');

select * from finish();
rollback;
