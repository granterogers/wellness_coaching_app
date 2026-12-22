-- The read policies on programme items and practices test membership of the caller's sets
-- (app.coach_programmes, app.client_programmes, app.client_practices). Those sets hold exactly what
-- the rules allow, checked against an oracle written from the rules (not from the helpers) for every
-- person here at both AALs, a token whose account is gone and anon, and again after links end, are
-- withdrawn or go: a coach owns their own programmes, at AAL2; a client sees theirs once out of
-- draft, from a coach they are or were linked to (not a withdrawn invite). Reading the tables as the
-- API does: one coach never reads another's items, and a withdrawn invite's programme is hidden.
-- The policies keep their shape (permissive, SELECT, authenticated) and use the sets. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

create function pg_temp.act(who uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims',
                    case when who is null then '{"role":"anon"}'
                         else json_build_object('sub', who, 'role', 'authenticated', 'aal', aal)::text end, true)
$$;
grant execute on function pg_temp.act(uuid, text) to public;

-- A second coach with a client and a live programme, beside the seeded coach.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000004902', 'coach2@pps.example.test'),
  ('00000000-0000-4000-8000-000000004903', 'client2@pps.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-000000004902', 'coach', 'Coach 2'),
  ('00000000-0000-4000-8000-000000004903', 'client', 'Client 2');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-000000004902', '00000000-0000-4000-8000-000000004903', 'active', current_date - 5);
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000049f2', '00000000-0000-4000-8000-000000004902', 'yoga', 'B', 'B', 5);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000049e2', '00000000-0000-4000-8000-000000004902',
   '00000000-0000-4000-8000-000000004903', 'B', current_date - 5, current_date + 20, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000049d2', '00000000-0000-4000-8000-0000000049e2',
   '00000000-0000-4000-8000-0000000049f2', 'daily', current_date - 5);

-- Everyone who might call: the seeded people, the second coach and client, and a token whose account
-- is gone (…4901 has no account).
create temp table actor (id uuid, aal text);
insert into actor
select x.id, a.aal
  from (select id from public.profiles
         where id::text like '11111111-1111-4111-8111-%' or id::text like '00000000-0000-4000-8000-00000000490%'
        union all select '00000000-0000-4000-8000-000000004901'::uuid) x
 cross join (values ('aal1'), ('aal2')) a(aal);
grant all on actor to public;

-- What each set holds, and what the rules allow, for the current caller.
create view pg_temp.by_set as
  select 'coach_programmes' as helper, s as row_id from app.coach_programmes() s
  union all select 'client_programmes', s from app.client_programmes() s
  union all select 'client_practices', s from app.client_practices() s;
create view pg_temp.rule_client_programmes as
  select p.id from public.programmes p
   where p.client_id = (select auth.uid()) and p.status <> 'draft'
     and exists (select 1 from public.coach_clients cc
                  where cc.client_id = p.client_id and cc.coach_id = p.coach_id
                    and cc.status in ('invited', 'active', 'paused', 'ended'));
create view pg_temp.by_rule as
  select 'coach_programmes' as helper, p.id as row_id from public.programmes p
   where p.coach_id = (select auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles pr where pr.id = p.coach_id and pr.role = 'coach')
  union all select 'client_programmes', id from pg_temp.rule_client_programmes
  union all select distinct 'client_practices', i.practice_id from public.programme_items i
   where i.programme_id in (select id from pg_temp.rule_client_programmes);
grant select on pg_temp.by_set, pg_temp.rule_client_programmes, pg_temp.by_rule to public;

-- Rows where a set and the rules disagree, for every actor (and anon).
create function pg_temp.disagreements() returns table (helper text, who uuid, who_aal text, row_id uuid)
language plpgsql as $$
declare
  a record;
begin
  for a in select x.id, x.aal from actor x union all select null, null loop
    perform pg_temp.act(a.id, a.aal);
    return query
      select d.helper, a.id, a.aal, d.row_id
        from ((select * from pg_temp.by_set except all select * from pg_temp.by_rule)
              union all (select * from pg_temp.by_rule except all select * from pg_temp.by_set)) d;
  end loop;
end
$$;
grant execute on function pg_temp.disagreements() to public;

select is_empty($$ select * from pg_temp.disagreements() $$, 'the sets match the rules over the seed and a second coach');

select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
select ok(exists (select 1 from app.coach_programmes())
          and '00000000-0000-4000-8000-0000000049e2' not in (select app.coach_programmes()),
          'a coach at AAL2 owns their programmes, not another coach''s');
select is_empty($$ select * from app.client_programmes() $$, 'the coach sees no programme as a client');
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal1');
select is_empty($$ select * from app.coach_programmes() $$, 'the coach at AAL1 owns nothing');

select pg_temp.act('11111111-1111-4111-8111-000000000105', 'aal1');
select set_eq($$ select * from app.client_programmes() $$,
              $$ values ('33333333-3333-4333-8333-000000000105'::uuid), ('33333333-3333-4333-8333-000000000115') $$,
              'a client sees their live and ended programmes');
select is_empty($$ select * from app.coach_programmes() $$, 'a client owns no programme');
select pg_temp.act('11111111-1111-4111-8111-000000000101', 'aal1');
select set_eq($$ select * from app.client_practices() $$,
              $$ select distinct i.practice_id from public.programme_items i
                  where i.programme_id = '33333333-3333-4333-8333-000000000101' $$,
              'a client sees the practices in their programme');
select pg_temp.act('11111111-1111-4111-8111-000000000103', 'aal1');
select is_empty($$ select * from app.client_programmes() $$, 'a draft stays hidden from its client');
select is_empty($$ select * from app.client_practices() $$, 'and so do its practices');
select pg_temp.act('00000000-0000-4000-8000-000000004901', 'aal2');
select is_empty($$ select * from app.client_programmes() union all select * from app.coach_programmes()
                   union all select * from app.client_practices() $$, 'a token whose account is gone sees nothing');
select pg_temp.act(null, null);
select is_empty($$ select * from app.client_programmes() union all select * from app.coach_programmes()
                   union all select * from app.client_practices() $$, 'anon sees nothing');

-- Through the tables, as the API reads them.
select pg_temp.act('00000000-0000-4000-8000-000000004902', 'aal2');
set local role authenticated;
select isnt_empty($$ select 1 from public.programme_items where id = '00000000-0000-4000-8000-0000000049d2' $$,
                  'control: the second coach reads their own item');
reset role;
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
set local role authenticated;
select is_empty($$ select 1 from public.programme_items where id = '00000000-0000-4000-8000-0000000049d2' $$,
                'another coach at AAL2 reads none of their items');
reset role;
-- The seeded invite's programme published, then the invite withdrawn (which ends the programme).
update public.programmes set status = 'active' where id = '33333333-3333-4333-8333-000000000103';
select pg_temp.act('11111111-1111-4111-8111-000000000103', 'aal1');
set local role authenticated;
select isnt_empty($$ select 1 from public.programme_items where programme_id = '33333333-3333-4333-8333-000000000103' $$,
                  'control: an invitee reads their published programme''s items');
reset role;
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
set local role authenticated;
select public.set_client_status('11111111-1111-4111-8111-000000000103', 'withdrawn');
reset role;
select pg_temp.act('11111111-1111-4111-8111-000000000103', 'aal1');
set local role authenticated;
select is_empty($$ select 1 from public.programme_items where programme_id = '33333333-3333-4333-8333-000000000103'
                   union all select 1 from public.practices $$,
                'once the invite is withdrawn, its programme''s items and practices are hidden');
reset role;

-- A link ending, and a link gone. No API path leaves a client with programmes and no link row (an
-- account deletion takes both), so the row is removed directly: the sets must still follow the link.
select pg_temp.act('11111111-1111-4111-8111-000000000001', 'aal2');
set local role authenticated;
select public.set_client_status('11111111-1111-4111-8111-000000000106', 'ended');
reset role;
set local session_replication_role = replica;
delete from public.coach_clients where client_id = '11111111-1111-4111-8111-000000000107';
set local session_replication_role = origin;
select is_empty($$ select * from pg_temp.disagreements() $$,
                'the sets match the rules after a link ends, is withdrawn or goes');
select pg_temp.act('11111111-1111-4111-8111-000000000107', 'aal1');
select is_empty($$ select * from app.client_programmes() $$, 'with the link gone, its programmes are hidden');

-- The policies' shape, and that they use the sets.
select is((select string_agg(format('%s %s %s %s %s', policyname, cmd, roles, permissive, coalesce(with_check, '-')),
                             '; ' order by policyname::text)
             from pg_policies where schemaname = 'public'
              and policyname in ('programme_items_select_coach', 'programme_items_select_client', 'practices_select_client')),
          'practices_select_client SELECT {authenticated} PERMISSIVE -; '
          || 'programme_items_select_client SELECT {authenticated} PERMISSIVE -; '
          || 'programme_items_select_coach SELECT {authenticated} PERMISSIVE -',
          'the three read policies are permissive, SELECT only, for authenticated');
select ok(not has_function_privilege('anon', 'app.client_practices()', 'execute')
          and not has_function_privilege('anon', 'app.client_programmes()', 'execute')
          and not has_function_privilege('anon', 'app.coach_programmes()', 'execute'),
          'anon cannot call the set helpers');
select ok((select qual ~ '^\(programme_id IN \( *SELECT app\.coach_programmes\(\)' from pg_policies
            where tablename = 'programme_items' and policyname = 'programme_items_select_coach'),
          'items: the coach''s policy tests membership of the coach''s set');
select ok((select qual ~ '^\(programme_id IN \( *SELECT app\.client_programmes\(\)' from pg_policies
            where tablename = 'programme_items' and policyname = 'programme_items_select_client'),
          'items: the client''s policy tests membership of the client''s set');
select ok((select qual ~ '^\(id IN \( *SELECT app\.client_practices\(\)' from pg_policies
            where tablename = 'practices' and policyname = 'practices_select_client'),
          'practices: the client''s policy tests membership of the client''s set');

select * from finish();
rollback;
