-- Usage panel: Edge Functions count emails and calls (note_usage, service role only); a coach at
-- AAL2 reads the project's figures (usage_summary); nobody else does either, and nobody reaches
-- the counts directly. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000039c0', 'c@usage.example.test'),
  ('00000000-0000-4000-8000-0000000039a1', 'a@usage.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000039c0', 'coach', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000039a1', 'client', 'A', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000039c0', '00000000-0000-4000-8000-0000000039a1', 'active', current_date - 3);

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
create function pg_temp.utc() returns date language sql as $$ select (now() at time zone 'UTC')::date $$;
grant execute on function pg_temp.utc() to public;

-- Start from known counts: last month, earlier this month (when today isn't the 1st), and a day
-- past the 400 kept.
delete from app.usage_counts;
insert into app.usage_counts (day, kind, name, count) values
  (date_trunc('month', pg_temp.utc())::date - 1, 'email', 'invite', 50),
  (date_trunc('month', pg_temp.utc())::date - 1, 'function', 'invite-client', 70),
  (pg_temp.utc() - 401, 'function', 'voice-note-url', 9);
insert into app.usage_counts (day, kind, name, count)
  select date_trunc('month', pg_temp.utc())::date, k, n, c
    from (values ('email', 'invite', 4), ('function', 'invite-client', 6)) v(k, n, c)
   where date_trunc('month', pg_temp.utc())::date < pg_temp.utc();
-- Two more files: 1000 and 2345 bytes.
create temp table files_before as
  select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint as bytes from storage.objects;
grant select on files_before to public;
insert into storage.objects (bucket_id, name, metadata) values
  ('voice-notes', '00000000-0000-4000-8000-0000000039a1/one.webm', '{"size": 1000}'),
  ('voice-notes', '00000000-0000-4000-8000-0000000039a1/two.webm', '{"size": 2345}');

-- Nobody but the service role counts.
set local role anon;
select throws_ok($$ select public.note_usage('function', 'invite-client') $$, '42501', null,
  'anon cannot count');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039a1', 'aal2');
select throws_ok($$ select public.note_usage('function', 'invite-client') $$, '42501', null,
  'a client cannot count');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039c0', 'aal2');
select throws_ok($$ select public.note_usage('email', 'invite') $$, '42501', null,
  'the coach cannot count');
-- ...and nobody reaches the counts directly.
select throws_ok($$ select count(*) from app.usage_counts $$, '42501', null,
  'the coach cannot read the counts');
select throws_ok($$ insert into app.usage_counts values (current_date, 'email', 'invite', 1) $$, '42501', null,
  'the coach cannot write the counts');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039a1', 'aal1');
select throws_ok($$ delete from app.usage_counts $$, '42501', null, 'a client cannot delete the counts');
reset role;
set local role anon;
select throws_ok($$ update app.usage_counts set count = 1 $$, '42501', null, 'anon cannot change the counts');
reset role;

set local role service_role;
select lives_ok($$ select public.note_usage('function', 'invite-client') $$, 'the service role counts a call');
select lives_ok($$ select public.note_usage('function', 'invite-client') $$, 'and another');
select lives_ok($$ select public.note_usage('email', 'invite', 3) $$, 'and three emails at once');
select throws_ok($$ select public.note_usage('email', 'invite', 0) $$, '22023', null, 'a count of nothing is refused');
select throws_ok($$ select public.note_usage('email', 'invite', 1001) $$, '22023', null, 'so is a huge one');
select throws_ok($$ select public.note_usage('email', 'invite', null) $$, '22023', null, 'and an unknown one');
select throws_ok($$ select public.note_usage('sms', 'invite') $$, '23514', null, 'only emails and calls are counted');
select throws_ok($$ select public.note_usage('email', 'Ana Ruiz') $$, '23514', null,
  'only the known functions and emails are counted, so no name fits');
select throws_ok($$ select public.note_usage('email', 'ana-ruiz') $$, '23514', null,
  'nor a slug-shaped one');
select throws_ok($$ select public.note_usage('function', 'ana-ruiz-example-com') $$, '23514', null,
  'nor an address-shaped one');
select throws_ok($$ select public.note_usage('email', 'invite-client') $$, '23514', null,
  'a known name counts only as its own kind');
select throws_ok($$ select count(*) from app.usage_counts $$, '42501', null,
  'the service role counts only through note_usage');
reset role;

select is((select count from app.usage_counts where day = pg_temp.utc() and kind = 'function' and name = 'invite-client'),
  2::bigint, 'calls add up per day and name');
select is((select count from app.usage_counts where day = pg_temp.utc() and kind = 'email' and name = 'invite'),
  3::bigint, 'emails too');
select is((select count(*) from app.usage_counts where day < pg_temp.utc() - 400), 0::bigint,
  'counts older than 400 days go');

-- Reading the figures: a coach at AAL2 only.
set local role anon;
select throws_ok($$ select * from public.usage_summary() $$, '42501', null, 'anon cannot read usage');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039a1', 'aal2');
select throws_ok($$ select * from public.usage_summary() $$, '42501', null, 'a client cannot read usage');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039a1', 'aal1');
select throws_ok($$ select * from public.usage_summary() $$, '42501', null, 'nor at AAL1');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039ff', 'aal2');
select throws_ok($$ select * from public.usage_summary() $$, '42501', null, 'nor a token whose account is gone');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039c0', 'aal1');
select throws_ok($$ select * from public.usage_summary() $$, '42501', null, 'the coach needs AAL2');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000039c0', 'aal2');
select is(
  (select row(storage_bytes, emails_today, emails_month, calls_today, calls_month, counted_since)::text
     from public.usage_summary()),
  row(ceil(((select bytes from files_before) + 3345) / 1048576.0)::bigint * 1048576, 3::bigint,
      3 + case when date_trunc('month', pg_temp.utc())::date < pg_temp.utc() then 4 else 0 end::bigint,
      2::bigint,
      2 + case when date_trunc('month', pg_temp.utc())::date < pg_temp.utc() then 6 else 0 end::bigint,
      date_trunc('month', pg_temp.utc())::date - 1)::text,
  'the coach reads storage (in whole MiB), emails and calls today and this month, and since when they were counted');
select ok((select database_bytes >= pg_database_size(current_database())
                  and database_bytes < pg_database_size(current_database()) + 1048576
                  and database_bytes % 1048576 = 0 from public.usage_summary()),
  'and the database size, rounded up to whole MiB');
reset role;
-- A file the storage server never sized doesn't break the figures.
insert into storage.objects (bucket_id, name, metadata) values
  ('voice-notes', '00000000-0000-4000-8000-0000000039a1/odd.webm', '{"size": "unknown"}');
select pg_temp.as_('00000000-0000-4000-8000-0000000039c0', 'aal2');
select lives_ok($$ select * from public.usage_summary() $$, 'an unsized file is left out of the figures');
reset role;

-- What the figures are: nothing per client can be added without this failing.
select is(pg_get_function_result('public.usage_summary()'::regprocedure),
  'TABLE(database_bytes bigint, storage_bytes bigint, emails_today bigint, emails_month bigint, calls_today bigint, calls_month bigint, counted_since date)',
  'usage_summary returns project figures only');
-- Who holds what, pinned.
select table_privs_are('app', 'usage_counts', 'anon', array[]::text[], 'anon holds nothing on the counts');
select table_privs_are('app', 'usage_counts', 'authenticated', array[]::text[], 'authenticated holds nothing on the counts');
select table_privs_are('app', 'usage_counts', 'service_role', array[]::text[], 'service_role holds nothing on the counts');
select function_privs_are('public', 'note_usage', array['text', 'text', 'integer'], 'authenticated', array[]::text[],
  'authenticated cannot count');
select function_privs_are('public', 'note_usage', array['text', 'text', 'integer'], 'service_role', array['EXECUTE'],
  'the service role can');
select function_privs_are('public', 'usage_summary', array[]::text[], 'anon', array[]::text[], 'anon cannot read usage');

select * from finish();
rollback;
