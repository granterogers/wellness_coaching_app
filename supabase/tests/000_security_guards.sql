-- Generic guards that every future migration must satisfy (brief §2, §6).
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

select is(
  (select count(*) from pg_tables where schemaname in ('public', 'app') and not rowsecurity),
  0::bigint,
  'every table in public/app has RLS enabled'
);

select is(
  (select count(*)
     from pg_tables t
    where t.schemaname = 'public'
      and not exists (select 1 from pg_policies p where p.schemaname = t.schemaname and p.tablename = t.tablename)),
  0::bigint,
  'every public table has at least one explicit policy'
);

select is(
  (select count(*)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app')
      and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c in ('search_path=', 'search_path=""'))),
  0::bigint,
  'every SECURITY DEFINER function sets search_path to empty'
);

select is(
  (select count(*)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and not coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false)),
  0::bigint,
  'every public view uses security_invoker'
);

select is(
  (select count(*)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app')
      and has_function_privilege('anon', p.oid, 'execute')),
  0::bigint,
  'anon cannot execute any public/app function'
);

select * from finish();
rollback;
