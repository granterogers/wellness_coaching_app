-- The booking link clients see only once the sync has found it (my_booking_link), and when the
-- coach saved theirs (coach_booking_link's saved_at). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

-- Coach C with A (active); coach D (no link) with X (active).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000045c0', 'c@found.example.test'), ('00000000-0000-4000-8000-0000000045d0', 'd@found.example.test'),
  ('00000000-0000-4000-8000-0000000045a1', 'a@found.example.test'), ('00000000-0000-4000-8000-0000000045a6', 'x@found.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000045c0', 'coach', 'C'), ('00000000-0000-4000-8000-0000000045d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000045a1', 'client', 'A'), ('00000000-0000-4000-8000-0000000045a6', 'client', 'X');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000045c0', '00000000-0000-4000-8000-0000000045a1', 'active', now() - interval '40 days', current_date - 30),
  ('00000000-0000-4000-8000-0000000045d0', '00000000-0000-4000-8000-0000000045a6', 'active', now() - interval '40 days', current_date - 30);

create function pg_temp.as_(uid text, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', ('00000000-0000-4000-8000-0000000045' || uid)::uuid,
                                                            'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(text, text) to public;

select ok(not has_function_privilege('anon', 'public.coach_booking_link()', 'execute')
          and not has_function_privilege('service_role', 'public.coach_booking_link()', 'execute')
          and has_function_privilege('authenticated', 'public.coach_booking_link()', 'execute'),
  'coach_booking_link: signed-in callers only, as before');

select pg_temp.as_('c0', 'aal2');
do $$ begin perform public.set_booking_link('https://calendly.com/c/coaching'); end $$;
select is((select booking_url || ' ' || connected || ' ' || (saved_at = now()) from public.coach_booking_link()),
  'https://calendly.com/c/coaching false true', 'the coach reads their link, not yet found, and when they saved it');
select pg_temp.as_('a1', 'aal1');
select is(public.my_booking_link(), null, 'A isn''t offered a link the sync hasn''t found');
reset role;
update public.booking_links set updated_at = now() - interval '1 hour' where coach_id = '00000000-0000-4000-8000-0000000045c0';
select pg_temp.as_('c0', 'aal2');
do $$ begin perform public.set_booking_link('https://calendly.com/c/coaching/'); end $$;
select is((select saved_at from public.coach_booking_link()), now() - interval '1 hour', 'saving the same link keeps when it was saved');
do $$ begin perform public.set_booking_link('https://calendly.com/c/first'); perform public.set_booking_link('https://calendly.com/c/coaching'); end $$;
select is((select saved_at from public.coach_booking_link()), now(), 'a new link moves it');

reset role;
set local role service_role;
do $$ begin perform public.calendly_set_event_type('00000000-0000-4000-8000-0000000045c0', 'https://api.calendly.com/event_types/E45'); end $$;
reset role;
select pg_temp.as_('a1', 'aal1');
select is(public.my_booking_link(), 'https://calendly.com/c/coaching', 'once found, A is');
select pg_temp.as_('a6', 'aal1');
select is(public.my_booking_link(), null, 'X, whose coach has no link, isn''t');

select pg_temp.as_('c0', 'aal2');
select is((select connected from public.coach_booking_link()), true, 'the coach sees it found');
do $$ begin perform public.set_booking_link('https://calendly.com/c/other'); end $$;
select pg_temp.as_('a1', 'aal1');
select is(public.my_booking_link(), null, 'a new link is withheld again until the sync finds it');
select pg_temp.as_('c0', 'aal1');
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'the coach at AAL1 reads nothing');
select pg_temp.as_('a1', 'aal1');
select is((select count(*) from public.coach_booking_link()), 0::bigint, 'nor does a client');

select * from finish();
rollback;
