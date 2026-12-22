-- The coach's health-data read policies (completions, feedback, rest days, reflections, screenings)
-- test app.coach_open_health_clients() before the row-by-row helper. That only speeds them up if
-- every client in the set also passes the helper, for every row, whatever its date: checked here for
-- every person at both AALs and anon, with links active, paused, ended (rows from before and after
-- the end) and an invite, consent given and withdrawn, and a second coach. The set holds the coach's
-- open links with consent and nothing else, and the policies keep their shape. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

create function pg_temp.act(who uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims',
                    case when who is null then '{"role":"anon"}'
                         else json_build_object('sub', who, 'role', 'authenticated', 'aal', aal)::text end, true)
$$;
grant execute on function pg_temp.act(uuid, text) to public;

-- A second coach with a client who consented and logged.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000005002', 'coach2@chr.example.test'),
  ('00000000-0000-4000-8000-000000005003', 'client2@chr.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-000000005002', 'coach', 'Coach 2'),
  ('00000000-0000-4000-8000-000000005003', 'client', 'Client 2');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-000000005002', '00000000-0000-4000-8000-000000005003', 'active', current_date - 5);
insert into public.consents (user_id, kind, granted, policy_version)
values ('00000000-0000-4000-8000-000000005003', 'health_data', true, '2026-12');
insert into public.rest_days (client_id, local_date)
values ('00000000-0000-4000-8000-000000005003', current_date - 1);

-- A third coach whose invite to Lucía was withdrawn; an invite from the second coach to a client who
-- consented and logged; and Ana's link with the second coach, ended in 2025 (rest days in and after).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000005004', 'coach3@chr.example.test'),
  ('00000000-0000-4000-8000-000000005005', 'invitee@chr.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-000000005004', 'coach', 'Coach 3'),
  ('00000000-0000-4000-8000-000000005005', 'client', 'Invitee');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on) values
  ('00000000-0000-4000-8000-000000005002', '11111111-1111-4111-8111-000000000101', 'ended', '2025-01-01',
   '2025-01-06', '2025-06-30'),
  ('00000000-0000-4000-8000-000000005004', '11111111-1111-4111-8111-000000000102', 'withdrawn', now(), null, null),
  ('00000000-0000-4000-8000-000000005002', '00000000-0000-4000-8000-000000005005', 'invited', now(), null, null);
insert into public.consents (user_id, kind, granted, policy_version)
values ('00000000-0000-4000-8000-000000005005', 'health_data', true, '2026-12');
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-000000005005', current_date, now()),
  ('11111111-1111-4111-8111-000000000101', '2025-03-01', '2025-03-01'),
  ('11111111-1111-4111-8111-000000000101', '2025-09-01', '2025-09-01');

-- The seeded coach pauses Priya and ends Tomás; Tomás then has a rest day after the end.
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
set local role authenticated;
select public.set_client_status('11111111-1111-4111-8111-000000000104', 'paused');
select public.set_client_status('11111111-1111-4111-8111-000000000106', 'ended');
reset role;
insert into public.rest_days (client_id, local_date, created_at)
values ('11111111-1111-4111-8111-000000000106', current_date + 1, now() + interval '1 day');

create temp table actor (id uuid, aal text);
insert into actor
select x.id, a.aal
  from (select id from public.profiles
         where id::text like '11111111-1111-4111-8111-%' or id::text like '00000000-0000-4000-8000-00000000500%'
 union all select '00000000-0000-4000-8000-0000000050ff'::uuid  -- a token whose account is gone
 ) x
 cross join (values ('aal1'), ('aal2')) a(aal);
grant all on actor to public;

-- Rows whose client is in the set but which the helper the policy keeps would refuse, per table.
create function pg_temp.escapes() returns table (tbl text, who uuid, who_aal text, n bigint)
language plpgsql as $$
declare
  a record;
begin
  for a in select x.id, x.aal from actor x union all select null, null loop
    perform pg_temp.act(a.id, a.aal);
    return query
      select 'completions', a.id, a.aal, count(*) from public.completions c
       where c.client_id in (select app.coach_open_health_clients()) and not app.coach_reads_health(c.client_id)
      union all
      select 'feedback', a.id, a.aal, count(*) from public.feedback f
       where f.client_id in (select app.coach_open_health_clients())
         and not app.coach_reads_health(f.client_id, f.created_at)
      union all
      select 'rest_days', a.id, a.aal, count(*) from public.rest_days r
       where r.client_id in (select app.coach_open_health_clients())
         and not app.coach_reads_health(r.client_id, r.created_at)
      union all
      select 'reflections', a.id, a.aal, count(*) from public.reflections x
       where x.client_id in (select app.coach_open_health_clients())
         and not app.coach_reads_health(x.client_id, x.updated_at)
      union all
      select 'screenings', a.id, a.aal, count(*) from public.screenings s
       where s.client_id in (select app.coach_open_health_clients())
         and not app.coach_reads_health(s.client_id, s.created_at);
  end loop;
end
$$;
grant execute on function pg_temp.escapes() to public;

select is_empty($$ select * from pg_temp.escapes() where n > 0 $$,
                'every row whose client is in the set passes the helper, for every caller and table');

-- What the set holds.
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
select set_eq($$ select * from app.coach_open_health_clients() $$,
              $$ select cc.client_id from public.coach_clients cc
                  where cc.coach_id = '11111111-1111-4111-8111-000000000001' and cc.status in ('active', 'paused')
                    and app.has_health_consent(cc.client_id) $$,
              'the coach''s set: their active and paused clients who consented');
select ok('11111111-1111-4111-8111-000000000104' in (select app.coach_open_health_clients()),
          'a paused client is in the set');
select ok('11111111-1111-4111-8111-000000000106' not in (select app.coach_open_health_clients()),
          'an ended client is not (their window is the helper''s to judge)');
select ok('11111111-1111-4111-8111-000000000107' not in (select app.coach_open_health_clients()),
          'a client without health-data consent is not');
select ok('11111111-1111-4111-8111-000000000103' not in (select app.coach_open_health_clients()),
          'an invite is not');
select ok('00000000-0000-4000-8000-000000005003' not in (select app.coach_open_health_clients()),
          'another coach''s client is not');
select pg_temp.act('00000000-0000-4000-8000-000000005002', 'aal2');
select ok('00000000-0000-4000-8000-000000005005' not in (select app.coach_open_health_clients()),
          'an invite whose client consented is not in the set');
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal1');
select is_empty($$ select * from app.coach_open_health_clients() $$, 'the coach at AAL1 has an empty set');
select pg_temp.act('11111111-1111-4111-8111-000000000101', 'aal2');
select is_empty($$ select * from app.coach_open_health_clients() $$, 'a client has an empty set');
select pg_temp.act(null, null);
select is_empty($$ select * from app.coach_open_health_clients() $$, 'anon has an empty set');

-- Through the tables: an ended client's rows from after the end stay hidden, and those inside an ended
-- link's window still show (the fallback to the row-by-row helper).
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
set local role authenticated;
select is((select count(*)::int from public.rest_days
            where client_id = '11111111-1111-4111-8111-000000000106' and created_at > now()), 0,
          'an ended client''s rest day from after the end stays hidden');
select is((select count(*)::int from public.rest_days where client_id = '00000000-0000-4000-8000-000000005003'), 0,
          'another coach''s client''s rest day stays hidden');
select pg_temp.act('00000000-0000-4000-8000-000000005002', 'aal2');
select is((select count(*)::int from public.rest_days
            where client_id = '11111111-1111-4111-8111-000000000101' and local_date = '2025-03-01'), 1,
          'a former coach still reads a rest day from inside the ended link''s window');
select is((select count(*)::int from public.rest_days
            where client_id = '11111111-1111-4111-8111-000000000101' and local_date = '2025-09-01'), 0,
          'a former coach doesn''t read a rest day from after the link ended');
reset role;

-- The policies' shape.
select is((select string_agg(format('%s %s %s %s', policyname, cmd, roles, permissive), '; ' order by policyname::text)
             from pg_policies where schemaname = 'public'
              and policyname in ('completions_select_coach', 'feedback_select_coach', 'rest_days_select_coach',
                                 'reflections_select_coach', 'screenings_select_coach')),
          'completions_select_coach SELECT {authenticated} PERMISSIVE; feedback_select_coach SELECT {authenticated} PERMISSIVE; '
          || 'reflections_select_coach SELECT {authenticated} PERMISSIVE; rest_days_select_coach SELECT {authenticated} PERMISSIVE; '
          || 'screenings_select_coach SELECT {authenticated} PERMISSIVE',
          'the five read policies are permissive, SELECT only, for authenticated');
select is((select count(*)::int from pg_policies where schemaname = 'public'
            and policyname in ('completions_select_coach', 'feedback_select_coach', 'rest_days_select_coach',
                               'reflections_select_coach', 'screenings_select_coach')
            and qual ~ 'is_coach\(\)'
            and qual ~ '\(client_id IN \( *SELECT app\.coach_open_health_clients\(\).*\)\) OR app\.coach_reads_health\(client_id'),
          5, 'each asks the set first, then the helper, behind the AAL2 coach check');

-- What every person reads through the five tables, under these policies and then under the ones they
-- replaced (restored here, inside the rolled-back transaction): the same rows.
create temp table seen (phase text, who uuid, aal text, tbl text, r text);
grant all on seen to public;
create function pg_temp.snap(phase text) returns void language plpgsql as $$
declare
  a record;
begin
  for a in select * from actor loop
    perform pg_temp.act(a.id, a.aal);
    set local role authenticated;
    insert into seen select phase, a.id, a.aal, 'completions', t.id::text from public.completions t;
    insert into seen select phase, a.id, a.aal, 'feedback', t.id::text from public.feedback t;
    insert into seen select phase, a.id, a.aal, 'rest_days', t.client_id || ' ' || t.local_date || ' ' || t.created_at
      from public.rest_days t;
    insert into seen select phase, a.id, a.aal, 'reflections', t.id::text from public.reflections t;
    insert into seen select phase, a.id, a.aal, 'screenings', t.id::text from public.screenings t;
    reset role;
  end loop;
end
$$;
grant execute on function pg_temp.snap(text) to public;
select pg_temp.snap('new');
alter policy completions_select_coach on public.completions
  using ((select app.is_coach()) and app.coach_reads_health(client_id)
         and exists (select 1 from public.programme_items i join public.programmes p on p.id = i.programme_id
                      where i.id = completions.programme_item_id and p.coach_id = (select auth.uid())));
alter policy feedback_select_coach on public.feedback
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
alter policy rest_days_select_coach on public.rest_days
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
alter policy reflections_select_coach on public.reflections
  using ((select app.is_coach()) and app.coach_reads_health(client_id, updated_at));
alter policy screenings_select_coach on public.screenings
  using ((select app.is_coach()) and app.coach_reads_health(client_id, created_at));
select pg_temp.snap('old');
select is_empty($$ (select who, aal, tbl, r from seen where phase = 'new'
                    except all select who, aal, tbl, r from seen where phase = 'old')
                   union all
                   (select who, aal, tbl, r from seen where phase = 'old'
                    except all select who, aal, tbl, r from seen where phase = 'new') $$,
                'every person reads the same rows as under the policies these replaced, in all five tables');
select is((select count(distinct tbl)::int from seen
            where phase = 'new' and who = '11111111-1111-4111-8111-000000000001' and aal = 'aal2'), 5,
          'the comparison has rows: the coach reads some in each of the five tables');

select * from finish();
rollback;
