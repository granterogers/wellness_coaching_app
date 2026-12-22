-- Lock order (migration 20270116000000): a coach writing for an open link locks the client's
-- profile (key share) before the link (share), the order an account deletion takes them in, so the
-- two can't deadlock. Nobody else locks the profile. Row locks are read with pgrowlocks (dropped
-- with the rollback).
begin;
select plan(15);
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

-- Fixtures: a coach with no link to Ana, and a client whose link with the coach has ended.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000054c0', 'c@lockorder.example.test'),
  ('00000000-0000-4000-8000-0000000054a1', 'a@lockorder.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000054c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000054a1', 'client', 'A');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000054a1', 'ended', current_date - 120, current_date - 5);
-- The rows locked so far (the fixture's own foreign keys hold some profiles); nothing may add to them.
create table pg_temp.baseline as
  select (select count(*) from pgrowlocks('public.profiles')) as profiles,
         (select count(*) from pgrowlocks('public.coach_clients')) as links;
grant select on pg_temp.baseline to public;
create function pg_temp.none_locked() returns boolean language sql as $$
  select (select count(*) from pgrowlocks('public.profiles')) = b.profiles
     and (select count(*) from pgrowlocks('public.coach_clients')) = b.links
    from pg_temp.baseline b
$$;
grant execute on function pg_temp.none_locked() to public;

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

-- Nobody else locks anything (the savepoint released the coach's locks): a coach with no link to
-- the client, the coach at AAL1, the coach of an ended link, and a client naming themselves.
select ok(pg_temp.none_locked(), 'the savepoint let the coach''s locks go');

select pg_temp.as_('00000000-0000-4000-8000-0000000054c0', 'aal2');
select is(app.lock_open_link('00000000-0000-4000-8000-0000000054c0', '11111111-1111-4111-8111-000000000101'),
  false, 'a coach with no link to the client gets no lock');
select is(app.lock_link_for_session('00000000-0000-4000-8000-0000000054c0', '11111111-1111-4111-8111-000000000101'),
  false, 'nor through the session helper');
reset role;
select ok(pg_temp.none_locked(), 'and nothing is locked for them');

select pg_temp.as_('11111111-1111-4111-8111-000000000001', 'aal1');
select is(app.lock_open_link('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  false, 'the coach at AAL1 gets no lock');
reset role;
select ok(pg_temp.none_locked(), 'and nothing is locked');

select pg_temp.as_('11111111-1111-4111-8111-000000000001', 'aal2');
select is(app.lock_open_link('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000054a1'),
  false, 'the coach of an ended link gets no lock');
select is(app.lock_link_for_session('11111111-1111-4111-8111-000000000001', '00000000-0000-4000-8000-0000000054a1'),
  false, 'nor through the session helper');
reset role;
select ok(pg_temp.none_locked(), 'and nothing is locked');

select pg_temp.as_('11111111-1111-4111-8111-000000000102', 'aal2');
select is(app.lock_open_link('11111111-1111-4111-8111-000000000102', '11111111-1111-4111-8111-000000000101'),
  false, 'a client naming themselves as coach gets no lock');
select is(app.lock_link_for_session('11111111-1111-4111-8111-000000000001', '11111111-1111-4111-8111-000000000101'),
  false, 'nor by naming the coach');
reset role;
select ok(pg_temp.none_locked(), 'and nothing is locked for them');

select * from finish();
rollback;
