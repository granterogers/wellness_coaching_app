-- Lock order (migration 20270116000000): a coach writing for an open link locks the client's
-- profile (key share) before the link (share), the order an account deletion takes them in, so the
-- two can't deadlock. Nobody else locks the profile. Row locks are read with pgrowlocks (dropped
-- with the rollback).
begin;
select plan(6);
create extension if not exists pgrowlocks;

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
-- The lock modes held on a row (locks taken after a savepoint belong to a subtransaction, whose pid
-- pgrowlocks doesn't report; nothing else in this test locks these rows).
create function pg_temp.locks(rel regclass, keycol text, id uuid) returns text[] language plpgsql as $$
declare
  got text[];
begin
  execute format('select coalesce(array_agg(m order by m), ''{}'') from pgrowlocks(%L) l, unnest(l.modes) m
                   where l.locked_row in (select ctid from %s where %I = %L)', rel::text, rel, keycol, id)
    into got;
  return got;
end $$;

savepoint before_locks;
-- The coach (AAL2) and Ana, an active link in the seed.
select pg_temp.as_('11111111-1111-4111-8111-000000000001', 'aal2');
select is(app.lock_open_link('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  true, 'the coach locks their open link');
reset role;
select is(pg_temp.locks('public.profiles', 'id', '11111111-1111-4111-8111-000000000101'), array['For Key Share'],
  'the client''s profile is held (key share), as a deletion would need it');
select is(pg_temp.locks('public.coach_clients', 'client_id', '11111111-1111-4111-8111-000000000101'), array['For Share'],
  'and the link (share)');
rollback to savepoint before_locks;

-- Someone without the link locks nothing (the savepoint released the coach's locks).
select pg_temp.as_('11111111-1111-4111-8111-000000000102', 'aal2');
select is(app.lock_open_link('11111111-1111-4111-8111-000000000102', '11111111-1111-4111-8111-000000000101'),
  false, 'a client naming themselves as coach gets no lock');
select is(app.lock_link_for_session('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  false, 'nor by naming the coach');
reset role;
select is((select count(*) from pgrowlocks('public.profiles')), 0::bigint,
  'and no profile is locked for them');

select * from finish();
rollback;
