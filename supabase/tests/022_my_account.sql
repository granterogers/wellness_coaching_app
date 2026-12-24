-- my_account (delete-account): the caller's own id and role, from their JWT, and nothing about
-- anyone else; not callable without a session or by the service role. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000006c0', 'coach@account.example.test'),
  ('00000000-0000-4000-8000-0000000006b1', 'a@account.example.test'),
  ('00000000-0000-4000-8000-0000000006b2', 'b@account.example.test'),
  ('00000000-0000-4000-8000-0000000006b9', 'noprofile@account.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000006c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000006b1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000006b2', 'client', 'Bea');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b1', 'active', '2026-10-01');

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;

select is((select prosecdef from pg_proc where oid = 'public.my_account()'::regprocedure), false,
  'my_account runs with the caller''s rights');

select pg_temp.login('00000000-0000-4000-8000-0000000006b1');
select results_eq($$ select id, role from public.my_account() $$,
  $$ values ('00000000-0000-4000-8000-0000000006b1'::uuid, 'client'::text) $$,
  'a client gets their own id and role, and only theirs');
reset role;

-- The coach can read Ana's profile, but my_account still answers only for the coach.
select pg_temp.login('00000000-0000-4000-8000-0000000006c0', 'aal2');
select results_eq($$ select id, role from public.my_account() $$,
  $$ values ('00000000-0000-4000-8000-0000000006c0'::uuid, 'coach'::text) $$,
  'the coach is told they are the coach (delete-account then refuses)');
reset role;

select pg_temp.login('00000000-0000-4000-8000-0000000006b9');
select is_empty($$ select * from public.my_account() $$, 'someone with no profile gets nothing');
reset role;

select set_config('request.jwt.claims', null, true);
set local role anon;
select throws_ok($$ select * from public.my_account() $$, '42501', null, 'not without a session');
reset role;

set local role service_role;
select throws_ok($$ select * from public.my_account() $$, '42501', null,
  'not the service role either: it has no caller to name');
reset role;

select ok(not has_function_privilege('public', 'public.my_account()', 'execute'),
  'PUBLIC cannot run it');

select * from finish();
rollback;
