-- Supplement amounts (RLS re-audit of 20270118000000_supplements.sql; 20270119000000_supplement_amounts.sql):
-- revise_programme_item refuses an amount in one language only; a started supplement keeps its
-- Spanish amount as well as its English one; nobody but the coach of an open link at AAL2 changes an
-- amount (client, ended link, AAL1); the API roles' column privileges on practices and items are
-- pinned; and app.is_supplement_item, which consistency and the roster use to leave supplement ticks
-- out whoever reads, answers a boolean and nothing else. Fixtures follow 056. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- Coach C. A active with C (consent), E ended with C.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000057c0', 'c@amounts.example.test'),
  ('00000000-0000-4000-8000-0000000057a1', 'a@amounts.example.test'),
  ('00000000-0000-4000-8000-0000000057a3', 'e@amounts.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000057c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000057a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000057a3', 'client', 'E');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000057c0', '00000000-0000-4000-8000-0000000057a1', 'active', current_date - 30, null),
  ('00000000-0000-4000-8000-0000000057c0', '00000000-0000-4000-8000-0000000057a3', 'ended', current_date - 120, current_date - 5);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000057a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000057a3', 'health_data', true, '2026-12');
-- Consent comes before anything recorded: date the grants back.
set local session_replication_role = replica;
update public.consents set granted_at = now() - interval '200 days' where user_id::text like '00000000-0000-4000-8000-0000000057%';
set local session_replication_role = origin;

-- C's magnesium s1, practice p1 (yoga) and vitamin D s2.
insert into public.practices (id, coach_id, type, title_en, title_es, instructions_en, instructions_es, duration_min, amount_en, amount_es) values
  ('00000000-0000-4000-8000-0000000057f1', '00000000-0000-4000-8000-0000000057c0', 'supplement', 'Magnesium', 'Magnesio',
   '', '', null, '200 mg', '200 mg'),
  ('00000000-0000-4000-8000-0000000057f2', '00000000-0000-4000-8000-0000000057c0', 'yoga', 'Flow', 'Flujo', '', '', 10, null, null),
  ('00000000-0000-4000-8000-0000000057f3', '00000000-0000-4000-8000-0000000057c0', 'supplement', 'Vitamin D3', 'Vitamina D3',
   '', '', null, '1000 IU', '1000 UI');

-- L: the clients' today (London). g1 A's live programme, g5 A's draft, g3 E's (ended).
create function pg_temp.l() returns date language sql stable as $$ select (now() at time zone 'Europe/London')::date $$;
grant execute on function pg_temp.l() to public;
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000057e1', '00000000-0000-4000-8000-0000000057c0', '00000000-0000-4000-8000-0000000057a1', 'Calm', pg_temp.l() - 10, pg_temp.l() + 80, 'active'),
  ('00000000-0000-4000-8000-0000000057e5', '00000000-0000-4000-8000-0000000057c0', '00000000-0000-4000-8000-0000000057a1', 'Next', pg_temp.l() + 90, pg_temp.l() + 120, 'draft'),
  ('00000000-0000-4000-8000-0000000057e3', '00000000-0000-4000-8000-0000000057c0', '00000000-0000-4000-8000-0000000057a3', 'Done', pg_temp.l() - 100, pg_temp.l() - 5, 'ended');
-- d1 A's magnesium before bed (started), d2 A's flow (started), d3 magnesium in the draft, d5 E's.
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, amount_en, amount_es, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000057d1', '00000000-0000-4000-8000-0000000057e1', '00000000-0000-4000-8000-0000000057f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() - 10),
  ('00000000-0000-4000-8000-0000000057d2', '00000000-0000-4000-8000-0000000057e1', '00000000-0000-4000-8000-0000000057f2', 'daily', 'morning', null, null, 1, pg_temp.l() - 10),
  ('00000000-0000-4000-8000-0000000057d3', '00000000-0000-4000-8000-0000000057e5', '00000000-0000-4000-8000-0000000057f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() + 90),
  ('00000000-0000-4000-8000-0000000057d5', '00000000-0000-4000-8000-0000000057e3', '00000000-0000-4000-8000-0000000057f1', 'daily', 'before_bed', '200 mg', '200 mg', 1, pg_temp.l() - 100);

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(uuid, text) to public;
-- Amount writes as the caller, counting the rows changed.
create function pg_temp.set_item_amount(item uuid, en text, es text) returns integer language sql as $$
  with changed as (update public.programme_items set amount_en = en, amount_es = es where id = item returning 1)
  select count(*)::int from changed
$$;
grant execute on function pg_temp.set_item_amount(uuid, text, text) to public;
create function pg_temp.set_library_amount(practice uuid, en text, es text) returns integer language sql as $$
  with changed as (update public.practices set amount_en = en, amount_es = es where id = practice returning 1)
  select count(*)::int from changed
$$;
grant execute on function pg_temp.set_library_amount(uuid, text, text) to public;
-- An item's amounts and versions, read as postgres.
create function pg_temp.amounts(item uuid) returns text language sql security definer as $$
  select row(amount_en, amount_es)::text from public.programme_items where id = item
$$;
grant execute on function pg_temp.amounts(uuid) to public;
create function pg_temp.versions(item uuid) returns integer language sql security definer as $$
  select count(*)::int from public.programme_items where replaces = item
$$;
grant execute on function pg_temp.versions(uuid) to public;

-- ------------------------------------------------------------- an amount in one language only
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal2');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d3', null,
  '00000000-0000-4000-8000-0000000057f3', 'daily', null, null, 'before_bed', '2 mg', null) $$,
  '22023', null, 'an amount in one language only is refused');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d3', null,
  '00000000-0000-4000-8000-0000000057f3', 'daily', null, null, 'with_food', '400 mg') $$,
  '22023', null, 'the auditor''s swap to vitamin D with only the English amount is refused');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d3', null,
  '00000000-0000-4000-8000-0000000057f3', 'daily', null, null, 'with_food', null, '400 mg') $$,
  '22023', null, 'and with only the Spanish amount');
select is(pg_temp.amounts('00000000-0000-4000-8000-0000000057d3'), '("200 mg","200 mg")',
  'the draft''s item is unchanged');
select is((select practice_id from public.programme_items where id = '00000000-0000-4000-8000-0000000057d3'),
  '00000000-0000-4000-8000-0000000057f1'::uuid, 'still magnesium, not swapped');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d1',
  '00000000-0000-4000-8000-0000000057b1', '00000000-0000-4000-8000-0000000057f1', 'daily', null, null, 'before_bed',
  '300 mg') $$, '22023', null, 'a started supplement given one amount: refused too');
select is(pg_temp.versions('00000000-0000-4000-8000-0000000057d1'), 0, 'and no new version was added');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d2', null,
  '00000000-0000-4000-8000-0000000057f2', 'daily', null, null, 'evening', '1') $$,
  '22023', null, 'a practice given one amount: refused');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000057d3', null,
  '00000000-0000-4000-8000-0000000057f3', 'daily', null, null, 'with_food', '400 IU', '400 UI'),
  '00000000-0000-4000-8000-0000000057d3'::uuid, 'both amounts given: the swap is made');
select is(pg_temp.amounts('00000000-0000-4000-8000-0000000057d3'), '("400 IU","400 UI")', 'with both amounts');
select is(public.revise_programme_item('00000000-0000-4000-8000-0000000057d3', null,
  '00000000-0000-4000-8000-0000000057f1', 'daily', null, null, 'before_bed'),
  '00000000-0000-4000-8000-0000000057d3'::uuid, 'neither amount given: still allowed');
select is(pg_temp.amounts('00000000-0000-4000-8000-0000000057d3'), '("200 mg","200 mg")',
  'from the library, in both languages');

reset role;
-- Someone who may not change the item hears "not allowed" first, whatever the amounts.
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal1');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d1', null,
  '00000000-0000-4000-8000-0000000057f1', 'daily', null, null, 'before_bed', '300 mg') $$,
  '42501', null, 'the coach at AAL1 with one amount: not allowed, before the amounts are looked at');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057a1', 'aal1');
select throws_ok($$ select public.revise_programme_item('00000000-0000-4000-8000-0000000057d1', null,
  '00000000-0000-4000-8000-0000000057f1', 'daily', null, null, 'before_bed', null, '300 mg') $$,
  '42501', null, 'nor the client');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal2');

-- -------------------------------------------------------- a started item keeps its Spanish amount
select throws_ok($$ update public.programme_items set amount_es = '400 mg' where id = '00000000-0000-4000-8000-0000000057d1' $$,
  '23514', null, 'a started supplement keeps its Spanish amount too');
select throws_ok($$ update public.programme_items set amount_en = '400 mg', amount_es = '400 mg'
  where id = '00000000-0000-4000-8000-0000000057d1' $$, '23514', null, 'and both together');
select is(pg_temp.set_item_amount('00000000-0000-4000-8000-0000000057d3', '250 mg', '250 mg'), 1,
  'control: the coach changes a draft item''s amounts directly');
select is(pg_temp.set_library_amount('00000000-0000-4000-8000-0000000057f1', '250 mg', '250 mg'), 1,
  'control: and the library''s');
reset role;

-- -------------------------------------------------------------- nobody else changes an amount
select pg_temp.as_('00000000-0000-4000-8000-0000000057a1', 'aal1');
select is(pg_temp.set_item_amount('00000000-0000-4000-8000-0000000057d1', '5 g', '5 g'), 0,
  'a client can''t change their item''s amount');
select is(pg_temp.set_library_amount('00000000-0000-4000-8000-0000000057f1', '5 g', '5 g'), 0,
  'nor the library''s');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057a1', 'aal2');
select is(pg_temp.set_item_amount('00000000-0000-4000-8000-0000000057d3', '5 g', '5 g'), 0,
  'nor a draft item''s, at AAL2');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal2');
select is(pg_temp.set_item_amount('00000000-0000-4000-8000-0000000057d5', '5 g', '5 g'), 0,
  'the coach can''t change the amount on an ended link''s item');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal1');
select is(pg_temp.set_library_amount('00000000-0000-4000-8000-0000000057f1', '5 g', '5 g'), 0,
  'the coach at AAL1 can''t change the library''s amount');
select is(pg_temp.set_item_amount('00000000-0000-4000-8000-0000000057d3', '5 g', '5 g'), 0,
  'nor an item''s');
reset role;
select is((select array[pg_temp.amounts('00000000-0000-4000-8000-0000000057d1'), pg_temp.amounts('00000000-0000-4000-8000-0000000057d3'),
                        pg_temp.amounts('00000000-0000-4000-8000-0000000057d5'),
                        (select row(amount_en, amount_es)::text from public.practices where id = '00000000-0000-4000-8000-0000000057f1')]),
  array['("200 mg","200 mg")', '("250 mg","250 mg")', '("200 mg","200 mg")', '("250 mg","250 mg")'],
  'every amount is as the coach left it');

-- ---------------------------------------------------------------------------- column privileges
select set_eq($$ select column_name::text from information_schema.column_privileges
                  where table_schema = 'public' and table_name = 'practices' and grantee = 'authenticated'
                    and privilege_type = 'INSERT' $$,
  array['id', 'coach_id', 'type', 'title_en', 'title_es', 'instructions_en', 'instructions_es', 'duration_min', 'media_url',
        'is_template', 'amount_en', 'amount_es',
        -- guided practices (059)
        'illustration', 'timer', 'daypart', 'breath_pattern', 'benefits_en', 'benefits_es', 'research', 'audio_path',
        -- demo videos (064)
        'video_path'],
  'authenticated inserts exactly these practices columns');
select set_eq($$ select column_name::text from information_schema.column_privileges
                  where table_schema = 'public' and table_name = 'practices' and grantee = 'authenticated'
                    and privilege_type = 'UPDATE' $$,
  array['type', 'title_en', 'title_es', 'instructions_en', 'instructions_es', 'duration_min', 'media_url', 'is_template',
        'archived_at', 'amount_en', 'amount_es',
        -- guided practices (059)
        'illustration', 'timer', 'daypart', 'breath_pattern', 'benefits_en', 'benefits_es', 'research', 'audio_path',
        -- demo videos (064)
        'video_path'],
  'authenticated updates exactly these practices columns');
select set_eq($$ select column_name::text from information_schema.column_privileges
                  where table_schema = 'public' and table_name = 'programme_items' and grantee = 'authenticated'
                    and privilege_type = 'INSERT' $$,
  array['id', 'programme_id', 'practice_id', 'cadence', 'days_of_week', 'times_per_week', 'time_of_day', 'sort_order',
        'valid_from', 'valid_to', 'replaces', 'amount_en', 'amount_es'],
  'authenticated inserts exactly these programme_items columns');
select set_eq($$ select column_name::text from information_schema.column_privileges
                  where table_schema = 'public' and table_name = 'programme_items' and grantee = 'authenticated'
                    and privilege_type = 'UPDATE' $$,
  array['practice_id', 'cadence', 'days_of_week', 'times_per_week', 'time_of_day', 'sort_order', 'valid_from', 'valid_to',
        'amount_en', 'amount_es'],
  'authenticated updates exactly these programme_items columns');
select is((select count(*)::int from information_schema.column_privileges
            where table_schema = 'public' and table_name in ('practices', 'programme_items') and grantee in ('anon', 'PUBLIC'))
          + (select count(*)::int from information_schema.table_privileges
              where table_schema = 'public' and table_name in ('practices', 'programme_items') and grantee in ('anon', 'PUBLIC')),
  0, 'anon (and PUBLIC) holds no privilege on practices or programme_items, table or column');

-- -------------------------------------------------------------------- revise_programme_item, kept
select ok((select not prosecdef and 'search_path=""' = any (proconfig) from pg_proc
            where oid = 'public.revise_programme_item(uuid,uuid,uuid,text,smallint[],smallint,text,text,text)'::regprocedure),
  'revise_programme_item still runs as the caller, with an empty search_path');
select ok(has_function_privilege('authenticated', 'public.revise_programme_item(uuid,uuid,uuid,text,smallint[],smallint,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.revise_programme_item(uuid,uuid,uuid,text,smallint[],smallint,text,text,text)', 'execute')
  and not has_function_privilege('service_role', 'public.revise_programme_item(uuid,uuid,uuid,text,smallint[],smallint,text,text,text)', 'execute'),
  'and only signed-in people call it');

-- ------------------------------------------------------------------------- app.is_supplement_item
select ok((select prosecdef and provolatile = 's' and 'search_path=""' = any (proconfig) and prorettype = 'boolean'::regtype
             from pg_proc where oid = 'app.is_supplement_item(uuid)'::regprocedure),
  'is_supplement_item: SECURITY DEFINER, stable, empty search_path, a boolean');
select ok(has_function_privilege('authenticated', 'app.is_supplement_item(uuid)', 'execute')
  and not has_function_privilege('anon', 'app.is_supplement_item(uuid)', 'execute')
  and not has_function_privilege('service_role', 'app.is_supplement_item(uuid)', 'execute')
  and not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                   where p.oid = 'app.is_supplement_item(uuid)'::regprocedure and a.grantee = 0),
  'only signed-in people call it (not anon, service_role or PUBLIC)');
select pg_temp.as_('00000000-0000-4000-8000-0000000057a1', 'aal1');
select is(array[app.is_supplement_item('00000000-0000-4000-8000-0000000057d1'), app.is_supplement_item('00000000-0000-4000-8000-0000000057d2'),
                app.is_supplement_item(gen_random_uuid()), app.is_supplement_item(null)],
  array[true, false, false, false], 'true for a supplement''s item; false for a practice''s, an unknown id and null');

-- Consistency and the roster still leave out a supplement's tick, and count a practice's.
select lives_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000057d1', pg_temp.l() - 1, 'Europe/London',
  'done', now() - interval '1 day', gen_random_uuid()) $$, 'A takes yesterday''s magnesium');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000057a1', pg_temp.l() - 1, pg_temp.l() - 1)), '(0,1)',
  'a supplement taken is not a day practised');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal2');
select is((select last_active_at from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000057a1'), null,
  'nor activity on the roster');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057a1', 'aal1');
select lives_ok($$ select public.record_completion('00000000-0000-4000-8000-0000000057d2', pg_temp.l() - 1, 'Europe/London',
  'done', now() - interval '1 day', gen_random_uuid()) $$, 'A does yesterday''s flow');
select is((select row(practised_days, scheduled_days)::text
             from public.consistency('00000000-0000-4000-8000-0000000057a1', pg_temp.l() - 1, pg_temp.l() - 1)), '(1,1)',
  'a practice done is a day practised');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000057c0', 'aal2');
select isnt((select last_active_at from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000057a1'), null,
  'and activity on the roster');
reset role;

-- The helper answers without the reader's RLS: E (ended with C) can't read A's item, yet gets the same boolean.
select pg_temp.as_('00000000-0000-4000-8000-0000000057a3', 'aal2');
select is((select count(*)::int from public.programme_items where id = '00000000-0000-4000-8000-0000000057d1'), 0,
  'E can''t read A''s item');
select is(app.is_supplement_item('00000000-0000-4000-8000-0000000057d1'), true,
  'is_supplement_item doesn''t depend on the reader''s RLS (and says nothing but the boolean)');
reset role;

select * from finish();
rollback;
