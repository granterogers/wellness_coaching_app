-- App members (20270120000000_app_members.sql, DECISIONS 2026-12-24): only the coach of an open link
-- (active or paused), at AAL2, makes the client an app member or brings them back to coaching; the
-- date is the client's local today and survives saying it again; anyone else (the client, AAL1,
-- another coach, anon) is refused, as are invited, withdrawn and ended links; nobody writes the
-- column directly; ending a member's link keeps the date and closes it; the roster carries it, and
-- the client reads it on their own link. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- Coach C, coach D. Clients: A active with C, P paused with C, E ended with C, I invited by C,
-- W withdrawn by C.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000058c0', 'c@members.example.test'),
  ('00000000-0000-4000-8000-0000000058c1', 'd@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a1', 'a@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a2', 'p@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a3', 'e@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a4', 'i@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a5', 'w@members.example.test'),
  ('00000000-0000-4000-8000-0000000058a6', 'g@members.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000058c0', 'coach', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058c1', 'coach', 'D', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058a1', 'client', 'A', 'Pacific/Kiritimati'),
  ('00000000-0000-4000-8000-0000000058a2', 'client', 'P', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058a3', 'client', 'E', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058a4', 'client', 'I', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058a5', 'client', 'W', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000058a6', 'client', 'G', 'Pacific/Pago_Pago');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a1', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a2', 'paused', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a3', 'ended', current_date - 120, current_date - 5),
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a4', 'invited', null, null),
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a5', 'withdrawn', null, null),
  -- G started on Kiritimati's date (a day ahead of Pago Pago's, after moving west).
  ('00000000-0000-4000-8000-0000000058c0', '00000000-0000-4000-8000-0000000058a6', 'active',
   (now() at time zone 'Pacific/Kiritimati')::date, null);

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.since(client uuid) returns date language sql stable security definer as $$
  select cc.member_since from public.coach_clients cc
   where cc.coach_id = '00000000-0000-4000-8000-0000000058c0' and cc.client_id = client
$$;
grant execute on function pg_temp.since(uuid) to public;

-- The shape.
select has_column('public', 'coach_clients', 'member_since', 'coach_clients has member_since');
select col_type_is('public', 'coach_clients', 'member_since', 'date', 'member_since is a date');
select has_column('public', 'coach_client_summary', 'member_since', 'the roster carries member_since');
select throws_ok($$ insert into public.coach_clients (coach_id, client_id, status, member_since)
                    values ('00000000-0000-4000-8000-0000000058c1', '00000000-0000-4000-8000-0000000058a4', 'invited', current_date) $$,
  '23514', null, 'an invite is never a member');
select ok(not has_function_privilege('anon', 'public.set_app_member(uuid, boolean)', 'execute'), 'anon cannot call set_app_member');
select ok(has_function_privilege('authenticated', 'public.set_app_member(uuid, boolean)', 'execute'), 'signed-in users can call it (it decides)');
select ok(not has_column_privilege('authenticated', 'public.coach_clients', 'member_since', 'update')
          and not has_column_privilege('authenticated', 'public.coach_clients', 'member_since', 'insert'),
  'nobody writes member_since directly');

-- Who may not.
select pg_temp.as_('00000000-0000-4000-8000-0000000058a1', 'aal2');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true) $$, '42501', null,
  'a client cannot make themselves a member');
select pg_temp.as_('00000000-0000-4000-8000-0000000058c0', 'aal1');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true) $$, '42501', null,
  'the coach at AAL1 cannot');
select pg_temp.as_('00000000-0000-4000-8000-0000000058c1', 'aal2');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true) $$, '42501', null,
  'another coach cannot');
select pg_temp.as_('00000000-0000-4000-8000-0000000058c0', 'aal2');
select throws_ok($$ update public.coach_clients set member_since = current_date
                     where client_id = '00000000-0000-4000-8000-0000000058a1' $$, '42501', null,
  'the coach cannot write the column directly');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a3', true) $$, '22023', null,
  'an ended link cannot become a member');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a4', true) $$, '22023', null,
  'an invite cannot');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a5', true) $$, '22023', null,
  'a withdrawn invite cannot');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', null) $$, '22023', null,
  'membership is yes or no');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a9', true) $$, '42501', null,
  'nobody the coach has');

-- The coach's roster pulses once for a change, and not for saying it again.
create function pg_temp.pulses() returns int language sql stable security definer as $$
  select count(*)::int from realtime.messages where topic = 'roster:00000000-0000-4000-8000-0000000058c0'
$$;
grant execute on function pg_temp.pulses() to public;
reset role;
create temp table p0 as select pg_temp.pulses() as n;
grant select on p0 to public;
select pg_temp.as_('00000000-0000-4000-8000-0000000058c0', 'aal2');

-- The coach of an open link.
select lives_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true) $$,
  'the coach makes an active client a member');
select is(pg_temp.pulses() - (select n from p0), 1, 'a change pulses the coach''s roster once');
select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true);
select is(pg_temp.pulses() - (select n from p0), 1, 'saying it again sends nothing');
select public.set_app_member('00000000-0000-4000-8000-0000000058a6', true);
select is(pg_temp.since('00000000-0000-4000-8000-0000000058a6'), (now() at time zone 'Pacific/Kiritimati')::date,
  'never before the start date');
select is(pg_temp.pulses() - (select n from p0), 2, 'another client''s change pulses once more');
select is(pg_temp.since('00000000-0000-4000-8000-0000000058a1'), (now() at time zone 'Pacific/Kiritimati')::date,
  'from the client''s own today');
select is((select s.member_since from public.coach_client_summary s where s.client_id = '00000000-0000-4000-8000-0000000058a1'),
  (now() at time zone 'Pacific/Kiritimati')::date, 'the roster shows it to the coach');
reset role;
update public.coach_clients set member_since = current_date - 40 where client_id = '00000000-0000-4000-8000-0000000058a1';
select pg_temp.as_('00000000-0000-4000-8000-0000000058c0', 'aal2');
select public.set_app_member('00000000-0000-4000-8000-0000000058a1', true);
select is(pg_temp.since('00000000-0000-4000-8000-0000000058a1'), current_date - 40, 'saying it again keeps the date');
select lives_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a2', true) $$,
  'a paused client can be a member too');
select lives_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a2', false) $$,
  'and back to coaching');
select is(pg_temp.since('00000000-0000-4000-8000-0000000058a2'), null, 'back to coaching clears the date');

-- The client reads it on their own link.
select pg_temp.as_('00000000-0000-4000-8000-0000000058a1', 'aal1');
select is((select cc.member_since from public.coach_clients cc where cc.client_id = '00000000-0000-4000-8000-0000000058a1'),
  current_date - 40, 'the client reads their own membership');
select is((select cc.status from public.coach_clients cc where cc.client_id = '00000000-0000-4000-8000-0000000058a1'),
  'active', 'a member''s link stays open (the client keeps the app)');

-- Ending a member's link.
select pg_temp.as_('00000000-0000-4000-8000-0000000058c0', 'aal2');
select lives_ok($$ select public.set_client_status('00000000-0000-4000-8000-0000000058a1', 'ended') $$,
  'the coach ends a member''s link');
select is(pg_temp.since('00000000-0000-4000-8000-0000000058a1'), current_date - 40, 'the date stays on the ended link');
select throws_ok($$ select public.set_app_member('00000000-0000-4000-8000-0000000058a1', false) $$, '22023', null,
  'an ended membership no longer changes');

select * from finish();
rollback;
