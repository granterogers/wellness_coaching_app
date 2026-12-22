-- app.is_valid_timezone (migration 20270115000000): the same answers as the original check (an IANA
-- name or UTC this server knows, never posix/ or right/ internals, POSIX strings or abbreviations),
-- now from a table of names with the original check behind it.
begin;
select plan(13);

-- The original rule, written out.
create function pg_temp.original(tz text) returns boolean language sql stable as $$
  select tz is not null
     and tz ~ '^(UTC|[A-Z][A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$'
     and tz !~ '^(posix|right)/'
     and exists (select 1 from pg_catalog.pg_timezone_names n where n.name = tz)
$$;
create temp table inputs as
select n.name as tz from pg_catalog.pg_timezone_names n
union
select x from unnest(array[
  'UTC', 'Etc/UTC', 'Etc/GMT+5', 'Europe/London', 'America/Argentina/Buenos_Aires', 'Pacific/Kiritimati',
  'europe/london', 'Europe/LONDON', 'EUROPE/London', 'posix/Europe/London', 'right/Europe/London',
  'XYZ-14', 'EST', 'EST5EDT', 'GMT', 'Factory', 'localtime', 'posixrules', 'Europe/Nowhere', 'Europe/',
  '/London', 'Europe//London', 'Europe/London ', ' Europe/London', 'Europe/London,M3.2.0', '',
  'Europe/London;drop', 'Asia/Kolkata', 'Asia/Calcutta', 'US/Pacific']) x;

select is_empty($$ select tz from inputs where app.is_valid_timezone(tz) is distinct from pg_temp.original(tz) $$,
  'the same answer as the original check for every zone the server lists and every odd string');
select is(app.is_valid_timezone(null), false, 'no zone is no zone');
select set_eq($$ select name from app.known_timezones $$,
  $$ select tz from inputs where pg_temp.original(tz) $$,
  'the table holds exactly the names the original check accepts');
select ok(app.is_valid_timezone('Europe/London') and app.is_valid_timezone('UTC')
          and not app.is_valid_timezone('Europe/LONDON') and not app.is_valid_timezone('posix/Europe/London'),
          'common cases');

-- A zone the table doesn't hold (as after a tzdata update adds one) still passes, by the old check.
delete from app.known_timezones where name = 'Asia/Kolkata';
select is(app.is_valid_timezone('Asia/Kolkata'), true, 'a known zone missing from the table still passes');
-- A name the table holds that the server no longer resolves (as after tzdata drops one) is refused.
insert into app.known_timezones (name) values ('Europe/Nowhere');
select is(app.is_valid_timezone('Europe/Nowhere'), false, 'a name the server no longer knows is refused, table or not');

-- As a client, whose triggers run as the caller: the check reads the table through its definer
-- rights, and the client can't read the table themselves.
select is((select prosecdef from pg_proc where oid = 'app.is_valid_timezone(text)'::regprocedure), true,
          'the check runs with definer rights');
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-000000000101","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select lives_ok($$ update public.profiles set timezone = 'Europe/Madrid'
                    where id = '11111111-1111-4111-8111-000000000101' $$,
                'a client saves a zone the table holds');
select lives_ok($$ update public.profiles set timezone = 'Asia/Kolkata'
                    where id = '11111111-1111-4111-8111-000000000101' $$,
                'and one it doesn''t, by the old check');
select throws_ok($$ update public.profiles set timezone = 'Europe/Nowhere'
                     where id = '11111111-1111-4111-8111-000000000101' $$,
                 null, null, 'but not one the server doesn''t know');
select throws_ok($$ select 1 from app.known_timezones $$, '42501', null, 'and can''t read the table');
reset role;

select ok(not has_table_privilege('authenticated', 'app.known_timezones', 'select')
          and not has_table_privilege('anon', 'app.known_timezones', 'select')
          and not has_table_privilege('service_role', 'app.known_timezones', 'select'),
          'the API roles can''t read the table directly');
select ok(not has_function_privilege('anon', 'app.is_valid_timezone(text)', 'execute')
          and has_function_privilege('authenticated', 'app.is_valid_timezone(text)', 'execute')
          and has_function_privilege('service_role', 'app.is_valid_timezone(text)', 'execute'),
          'the check runs for signed-in callers (their triggers), not anon');

select * from finish();
rollback;
