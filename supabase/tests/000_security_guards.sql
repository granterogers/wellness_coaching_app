-- Generic guards that every future migration must satisfy (brief §2, §6), and a self-test proving
-- each guard catches a violation (so none can pass vacuously on an empty schema). Each guard is a
-- query in a pg_temp function; the real assertion and the self-test share it. The file rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- Allow-lists (each entry needs a docs/TEST_CHANGES.md line saying why). Entries are
-- schema.name(identity arguments), argument names included, so renaming an argument fails closed.
-- A function that SETs role or session_authorization counts as SECURITY DEFINER in every guard.
-- public.keepalive(): returns only now(), called by the keep-alive workflow with the anon key.
create function pg_temp.anon_callable_allowed() returns text[] language sql as $$
  select '{public.keepalive()}'::text[]
$$;

create function pg_temp.g_tables_without_rls() returns bigint language sql as $$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'app') and c.relkind in ('r', 'p') and not c.relrowsecurity
$$;
create function pg_temp.g_tables_without_policy() returns bigint language sql as $$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'app') and c.relkind in ('r', 'p')
     and not exists (select 1 from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname)
$$;
create function pg_temp.g_permissive_policies() returns bigint language sql as $$
  select count(*) from pg_policies
   where schemaname in ('public', 'app', 'storage')
     and (qual = 'true' or with_check = 'true' or roles && '{public,anon}'::name[])
$$;
create function pg_temp.g_definer_without_search_path() returns bigint language sql as $$
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (p.prosecdef or exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c ~* '^(role|session_authorization)='))
     and n.nspname not in ('pg_catalog', 'information_schema')
     and p.proowner = 'postgres'::regrole
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c in ('search_path=', 'search_path=""'))
$$;
create function pg_temp.g_views_without_invoker() returns bigint language sql as $$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'app') and c.relkind = 'v'
     and not coalesce((select o.option_value::boolean from pg_options_to_table(c.reloptions) o
                        where o.option_name = 'security_invoker'), false)
$$;
create function pg_temp.g_exposed_matviews() returns bigint language sql as $$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'graphql_public') and c.relkind in ('m', 'f')
     and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'))
$$;
create function pg_temp.g_anon_callable() returns bigint language sql as $$
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and has_function_privilege('anon', p.oid, 'execute')
     and format('%s.%s(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
         <> all (pg_temp.anon_callable_allowed())
$$;
create function pg_temp.g_authenticated_definer_not_listed() returns bigint language sql as $$
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app') and (p.prosecdef or exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c ~* '^(role|session_authorization)='))
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     and has_function_privilege('authenticated', p.oid, 'execute')
     and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'rpc:%'
$$;
-- TRUNCATE skips row triggers (the lifecycle and append-only guards); TRIGGER allows INSTEAD OF
-- triggers on views; REFERENCES is never needed. No API role holds any of them.
create function pg_temp.g_dangerous_table_privileges() returns bigint language sql as $$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
   where n.nspname in ('public', 'app') and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and (has_table_privilege(r.role, c.oid, 'truncate') or has_table_privilege(r.role, c.oid, 'trigger')
       or has_table_privilege(r.role, c.oid, 'references'))
$$;

-- 1. The real schema satisfies every guard.
select is(pg_temp.g_tables_without_rls(), 0::bigint, 'every table in public/app has RLS enabled');
select is(pg_temp.g_tables_without_policy(), 0::bigint, 'every table in public/app has an explicit policy');
select is(pg_temp.g_permissive_policies(), 0::bigint, 'no using(true)/with check(true) or public/anon-role policy');
select is(pg_temp.g_definer_without_search_path(), 0::bigint, 'every SECURITY DEFINER function sets search_path to empty');
select is(pg_temp.g_views_without_invoker(), 0::bigint, 'every view in public/app uses security_invoker');
select is(pg_temp.g_exposed_matviews(), 0::bigint, 'no materialized view or foreign table readable via the Data API');
select is(pg_temp.g_anon_callable(), 0::bigint, 'anon cannot execute any public/app function (outside the allow-list)');
select is(pg_temp.g_authenticated_definer_not_listed(), 0::bigint,
  'every authenticated-callable SECURITY DEFINER function is allow-listed (comment rpc:...)');
select is(pg_temp.g_dangerous_table_privileges(), 0::bigint,
  'no API role holds TRUNCATE, TRIGGER or REFERENCES on any public/app table or view');

select ok(public.keepalive() is not null, 'keepalive (anon allow-list) returns the current time');
select ok(not (select prosecdef from pg_proc where oid = 'public.keepalive()'::regprocedure),
  'keepalive (anon allow-list) is not SECURITY DEFINER');
select is((select proconfig from pg_proc where oid = 'public.keepalive()'::regprocedure),
  array['search_path=""'], 'keepalive (anon allow-list) sets nothing but search_path');
set local role anon;
select ok(public.keepalive() is not null, 'keepalive can be called as anon (the keep-alive workflow path)');
reset role;

-- 2. New functions get no EXECUTE by default (baseline default privileges).
create function public.zz_canary() returns int language sql as 'select 1';
select ok(not has_function_privilege('anon', 'public.zz_canary()', 'execute'), 'new function: not executable by anon by default');
select ok(not has_function_privilege('authenticated', 'public.zz_canary()', 'execute'),
  'new function: not executable by authenticated by default');
select ok(not has_function_privilege('authenticated', 'public.zz_canary()', 'execute')
  and pg_temp.g_anon_callable() = 0, 'the default-privilege canary leaves the anon guard at 0');
drop function public.zz_canary();
create table public.zz_canary_t (id int);
select is(pg_temp.g_dangerous_table_privileges(), 0::bigint,
  'new table: no TRUNCATE, TRIGGER or REFERENCES for API roles by default');
drop table public.zz_canary_t;
create table public.zz_canary_s (id bigint generated always as identity);
select ok(not has_table_privilege('authenticated', 'public.zz_canary_s', 'maintain')
      and not has_table_privilege('service_role', 'public.zz_canary_s', 'maintain'),
  'new table: no MAINTAIN for API roles by default');
select ok(not has_sequence_privilege('anon', 'public.zz_canary_s_id_seq', 'update')
      and not has_sequence_privilege('authenticated', 'public.zz_canary_s_id_seq', 'update')
      and not has_sequence_privilege('service_role', 'public.zz_canary_s_id_seq', 'update'),
  'new identity sequence: no setval for API roles by default');
drop table public.zz_canary_s;

-- 3. Self-test: each guard detects a planted violation.
-- Runs first, while every guard is at 0, so only the SET role clause can trip it.
create function public.zz_setrole() returns text language sql set search_path = '' set role = 'service_role'
  as 'select current_user::text';
grant execute on function public.zz_setrole() to authenticated;
select is(pg_temp.g_authenticated_definer_not_listed(), 1::bigint,
  'self-test: function that SETs role (definer-equivalent) is caught');
drop function public.zz_setrole();

create table public.zz_no_rls (id int);
select ok(pg_temp.g_tables_without_rls() > 0, 'self-test: table without RLS is caught');
select ok(pg_temp.g_tables_without_policy() > 0, 'self-test: table without a policy is caught');
alter table public.zz_no_rls enable row level security;
create policy zz_open on public.zz_no_rls for select to authenticated using (true);
select ok(pg_temp.g_permissive_policies() > 0, 'self-test: using(true) policy is caught');
drop policy zz_open on public.zz_no_rls;
create policy zz_public on public.zz_no_rls for select using (id = 1);
select ok(pg_temp.g_permissive_policies() > 0, 'self-test: policy without a TO role (public) is caught');

create function public.zz_definer() returns int language sql security definer as 'select 1';
select ok(pg_temp.g_definer_without_search_path() > 0, 'self-test: SECURITY DEFINER without search_path is caught');
grant execute on function public.zz_definer() to authenticated;
select ok(pg_temp.g_authenticated_definer_not_listed() > 0, 'self-test: unlisted authenticated SECURITY DEFINER is caught');
grant execute on function public.zz_definer() to anon;
select ok(pg_temp.g_anon_callable() > 0, 'self-test: anon-executable function is caught');

create function public.keepalive(t text) returns text language sql as 'select t';
grant execute on function public.keepalive(text) to anon;
create function app.keepalive() returns int language sql as 'select 1';
grant execute on function app.keepalive() to anon;
select is(pg_temp.g_anon_callable(), 3::bigint,
  'self-test: keepalive(text) and app.keepalive() are not covered by the allow-list (plus zz_definer)');
drop function public.keepalive(text);
drop function app.keepalive();

create view public.zz_view as select 1 as x;
select ok(pg_temp.g_views_without_invoker() > 0, 'self-test: view without security_invoker is caught');

create materialized view public.zz_mv as select 1 as x;
grant select on public.zz_mv to authenticated;
select ok(pg_temp.g_exposed_matviews() > 0, 'self-test: Data-API-readable materialized view is caught');

grant truncate on public.zz_no_rls to service_role;
select ok(pg_temp.g_dangerous_table_privileges() > 0, 'self-test: TRUNCATE for an API role is caught');

select * from finish();
rollback;
