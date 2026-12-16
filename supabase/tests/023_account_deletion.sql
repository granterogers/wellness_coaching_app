-- Deleting a client's account (delete-account removes the auth user) takes every row of theirs and
-- nobody else's. Guards: every link to a person is a foreign key that cascades or sets null, so a
-- future table can neither keep a deleted client's data nor block the deletion. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Person columns: a uuid column named after a person, in a table (views are left out).
create function pg_temp.g_person_columns_without_fk() returns bigint language sql as $$
  select count(*) from information_schema.columns col
    join pg_class c on c.relname = col.table_name
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = col.table_schema
   where col.table_schema in ('public', 'app') and c.relkind in ('r', 'p') and col.data_type = 'uuid'
     and col.column_name in ('client_id', 'coach_id', 'user_id')
     and not exists (
       select 1 from pg_constraint k
         join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
        where k.contype = 'f' and k.conrelid = c.oid and a.attname = col.column_name
          and k.confdeltype in ('c', 'n'))
$$;
create function pg_temp.g_person_fks_that_block() returns bigint language sql as $$
  select count(*) from pg_constraint
   where contype = 'f' and confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
     and connamespace in ('public'::regnamespace, 'app'::regnamespace)
     and confdeltype not in ('c', 'n')
$$;

select is(pg_temp.g_person_columns_without_fk(), 0::bigint,
  'every client_id, coach_id and user_id column has a foreign key that cascades or sets null');
select is(pg_temp.g_person_fks_that_block(), 0::bigint,
  'no foreign key to a person blocks deleting them');

-- Self-test: each guard sees a violation.
create table public.zz_guard_probe (client_id uuid, coach_id uuid references public.profiles (id));
select ok(pg_temp.g_person_columns_without_fk() >= 1 and pg_temp.g_person_fks_that_block() >= 1,
  'the guards catch a person column without a foreign key and one that blocks deletion');
drop table public.zz_guard_probe;

-- Coach C; client A with two screening versions, a coach review, consents and settings, a started
-- programme with ticks, feedback, a voice note, a reflection, a rest day, and an ended link to an
-- earlier coach C2 (the rows whose guards refuse deletes from the API); client B the same.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000023c0', 'coach@del.example.test'),
  ('00000000-0000-4000-8000-0000000023c9', 'coach2@del.example.test'),
  ('00000000-0000-4000-8000-0000000023a1', 'a@del.example.test'),
  ('00000000-0000-4000-8000-0000000023b2', 'b@del.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000023c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000023c9', 'coach', 'Earlier coach'),
  ('00000000-0000-4000-8000-0000000023a1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000023b2', 'client', 'Bo');
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on) values
  ('00000000-0000-4000-8000-0000000023c9', '00000000-0000-4000-8000-0000000023a1', 'ended', '2026-01-05', '2026-06-30');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000023c0', '00000000-0000-4000-8000-0000000023a1', 'active', '2026-11-02'),
  ('00000000-0000-4000-8000-0000000023c0', '00000000-0000-4000-8000-0000000023b2', 'active', '2026-11-02');
insert into public.client_settings (client_id) values
  ('00000000-0000-4000-8000-0000000023a1'), ('00000000-0000-4000-8000-0000000023b2');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000023a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000023b2', 'health_data', true, '2026-12');
insert into public.screenings (client_id, has_injury, has_condition, is_pregnant, policy_version) values
  ('00000000-0000-4000-8000-0000000023a1', false, false, false, '2026-12'),
  ('00000000-0000-4000-8000-0000000023b2', false, false, false, '2026-12');
insert into public.screenings (client_id, based_on_id, has_injury, has_condition, is_pregnant, details, policy_version)
select '00000000-0000-4000-8000-0000000023a1', id, true, false, false, 'Knee', '2026-12' from public.screenings where client_id = '00000000-0000-4000-8000-0000000023a1';
insert into public.coach_health_reviews (coach_id, client_id, seen_screening_id)
select '00000000-0000-4000-8000-0000000023c0', client_id, max(id) from public.screenings
 where client_id in ('00000000-0000-4000-8000-0000000023a1', '00000000-0000-4000-8000-0000000023b2') group by client_id;

insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000023f1', '00000000-0000-4000-8000-0000000023c0', 'breathwork', 'Box breathing', 'Respiración cuadrada', 5);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000023e1', '00000000-0000-4000-8000-0000000023c0', '00000000-0000-4000-8000-0000000023a1', 'Calm', current_date - 10, current_date + 80, 'active'),
  ('00000000-0000-4000-8000-0000000023e2', '00000000-0000-4000-8000-0000000023c0', '00000000-0000-4000-8000-0000000023b2', 'Calm', current_date - 10, current_date + 80, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, valid_from) values
  ('00000000-0000-4000-8000-0000000023b1', '00000000-0000-4000-8000-0000000023e1', '00000000-0000-4000-8000-0000000023f1', 'daily', current_date - 10),
  ('00000000-0000-4000-8000-0000000023b3', '00000000-0000-4000-8000-0000000023e2', '00000000-0000-4000-8000-0000000023f1', 'daily', current_date - 10);
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id) values
  ('00000000-0000-4000-8000-0000000023a1', '00000000-0000-4000-8000-0000000023b1', current_date - 1, 'UTC', 'done', now(), gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000023b2', '00000000-0000-4000-8000-0000000023b3', current_date - 1, 'UTC', 'done', now(), gen_random_uuid());
insert into public.feedback (completion_id, client_id, mood, client_generated_id)
select id, client_id, 4, gen_random_uuid() from public.completions
 where client_id in ('00000000-0000-4000-8000-0000000023a1', '00000000-0000-4000-8000-0000000023b2');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id) values
  ('00000000-0000-4000-8000-0000000023a1', '00000000-0000-4000-8000-0000000023a1/00000000-0000-4000-8000-0000000023aa.m4a', 3, 'audio/mp4', gen_random_uuid()),
  ('00000000-0000-4000-8000-0000000023b2', '00000000-0000-4000-8000-0000000023b2/00000000-0000-4000-8000-0000000023bb.m4a', 3, 'audio/mp4', gen_random_uuid());
insert into public.reflections (client_id, week_start, mood) values
  ('00000000-0000-4000-8000-0000000023a1', date_trunc('week', current_date)::date, 3),
  ('00000000-0000-4000-8000-0000000023b2', date_trunc('week', current_date)::date, 3);
insert into public.rest_days (client_id, local_date) values ('00000000-0000-4000-8000-0000000023a1', current_date), ('00000000-0000-4000-8000-0000000023b2', current_date);

-- Postgres runs every cascade as the referencing table's owner, whoever deletes the user, so the
-- guards see the owner here just as they do when Auth deletes (tests/delete_account_test.ts does it
-- through Auth itself).
select lives_ok($$ delete from auth.users where id = '00000000-0000-4000-8000-0000000023a1' $$,
  'a client with screening versions, a review, a started programme, ticks and an ended link can be deleted');
select is(
  (select count(*) from public.profiles where id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.coach_clients where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.coach_health_reviews where client_id = '00000000-0000-4000-8000-0000000023a1'),
  0::bigint, '…and none of their rows is left');
select is(
  (select count(*) from public.programmes where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.programme_items where programme_id = '00000000-0000-4000-8000-0000000023e1')
  + (select count(*) from public.completions where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.feedback where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000023a1')
  + (select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000023a1'),
  0::bigint, '…including their programme, its items, ticks, feedback, voice notes, reflections and rest days');
select is(
  (select count(*) from public.programmes where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.programme_items where programme_id = '00000000-0000-4000-8000-0000000023e2')
  + (select count(*) from public.completions where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.feedback where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.voice_notes where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.reflections where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.rest_days where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.practices where id = '00000000-0000-4000-8000-0000000023f1'),
  8::bigint, 'another client keeps theirs, and the coach keeps the practice');
select is(
  (select count(*) from public.screenings where client_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.consents where user_id = '00000000-0000-4000-8000-0000000023b2')
  + (select count(*) from public.client_settings where client_id = '00000000-0000-4000-8000-0000000023b2'),
  3::bigint, 'another client keeps their screening, consent and settings');
select is(
  (select seen_screening_id from public.coach_health_reviews
    where client_id = '00000000-0000-4000-8000-0000000023b2'),
  (select id from public.screenings where client_id = '00000000-0000-4000-8000-0000000023b2'),
  '…and the coach keeps their review of that client');
select is(
  (select count(*) from public.coach_clients where coach_id = '00000000-0000-4000-8000-0000000023c0'),
  1::bigint, 'the coach keeps their other client');

select * from finish();
rollback;
