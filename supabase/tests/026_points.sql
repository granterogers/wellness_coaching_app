-- Points (DECISIONS 2026-12-17): the coach's per-client game settings and progress_days, the
-- per-day counts the app scores. Who may set and read what, and that the counts match week_items.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(58);

-- Coach C, unlinked coach C2. A active with consent, P paused with consent, N active without
-- consent, W active and withdrew consent, I invited, E ended on 4 November (consent), U unlinked,
-- Z active with consent in Auckland (UTC+13 in November).
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000006c0', 'coach@points.example.test'),
  ('00000000-0000-4000-8000-0000000006c9', 'coach2@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b1', 'a@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b2', 'p@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b3', 'n@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b4', 'w@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b5', 'i@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b7', 'e@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b6', 'u@points.example.test'),
  ('00000000-0000-4000-8000-0000000006b8', 'z@points.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000006c0', 'coach', 'Coach'),
  ('00000000-0000-4000-8000-0000000006c9', 'coach', 'Coach Two'),
  ('00000000-0000-4000-8000-0000000006b1', 'client', 'Ana'),
  ('00000000-0000-4000-8000-0000000006b2', 'client', 'Pia'),
  ('00000000-0000-4000-8000-0000000006b3', 'client', 'Noa'),
  ('00000000-0000-4000-8000-0000000006b4', 'client', 'Wen'),
  ('00000000-0000-4000-8000-0000000006b5', 'client', 'Ivo'),
  ('00000000-0000-4000-8000-0000000006b7', 'client', 'Eli'),
  ('00000000-0000-4000-8000-0000000006b6', 'client', 'Uma'),
  ('00000000-0000-4000-8000-0000000006b8', 'client', 'Zoe');
-- P has no settings row yet: setting them creates it.
insert into public.client_settings (client_id)
select id from public.profiles where role = 'client' and id::text like '00000000-0000-4000-8000-0000000006%'
   and id <> '00000000-0000-4000-8000-0000000006b2';
insert into public.coach_clients (coach_id, client_id, status, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b1', 'active', '2026-10-01', null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b2', 'paused', '2026-10-01', null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b3', 'active', '2026-10-01', null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b4', 'active', '2026-10-01', null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b5', 'invited', null, null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b8', 'active', '2026-10-01', null, null),
  ('00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b7', 'ended', '2026-10-01', '2026-11-04', '2026-11-05 00:00Z'),
  -- Then C2 coaches E, from 10 November.
  ('00000000-0000-4000-8000-0000000006c9', '00000000-0000-4000-8000-0000000006b7', 'active', '2026-11-10', null, null);
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000006b1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b2', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b4', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b5', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b7', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b8', 'health_data', true, '2026-12');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000006b4', 'health_data', false, '2026-12');
-- A and E record voice notes, so agreed to them.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000006b1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000006b7', 'voice_notes', true, '2026-12');
-- Consent dates (consents_stamp stamps now(), so set them with triggers off): everyone agreed on
-- 1 October and W withdrew on 1 November. A paused logging from Tuesday 17 November (10:00) to
-- Thursday the 19th (15:00), London time.
set local session_replication_role = replica;
update public.consents set granted_at = '2026-10-01 09:00Z' where granted and user_id::text like '00000000-0000-4000-8000-0000000006%';
update public.consents set withdrawn_at = '2026-11-01 09:00Z' where not granted and user_id::text like '00000000-0000-4000-8000-0000000006%';
insert into public.consents (user_id, kind, granted, policy_version, granted_at, withdrawn_at) values
  ('00000000-0000-4000-8000-0000000006b1', 'health_data', false, '2026-12', null, '2026-11-17 10:00Z'),
  ('00000000-0000-4000-8000-0000000006b1', 'health_data', true, '2026-12', '2026-11-19 15:00Z', null),
  -- Z paused logging at 23:30 on the 17th, Auckland time, and agreed again exactly at midnight
  -- starting the 19th: the 18th was paused there (in UTC it would have reopened mid-day).
  ('00000000-0000-4000-8000-0000000006b8', 'health_data', false, '2026-12', null, '2026-11-17 10:30Z'),
  ('00000000-0000-4000-8000-0000000006b8', 'health_data', true, '2026-12', '2026-11-18 11:00Z', null);
set local session_replication_role = origin;
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000006f1', '00000000-0000-4000-8000-0000000006c0', 'meditation', 'Sit', 'Sentarse', 10),
  ('00000000-0000-4000-8000-0000000006f2', '00000000-0000-4000-8000-0000000006c0', 'breathwork', 'Breathe', 'Respirar', 5),
  ('00000000-0000-4000-8000-0000000006f3', '00000000-0000-4000-8000-0000000006c0', 'mobility', 'Walk', 'Caminar', 20),
  ('00000000-0000-4000-8000-0000000006f4', '00000000-0000-4000-8000-0000000006c0', 'mantra', 'Chant', 'Cantar', 10),
  ('00000000-0000-4000-8000-0000000006f5', '00000000-0000-4000-8000-0000000006c9', 'yoga', 'Flow', 'Fluir', 20);
-- A, week of Monday 2 November 2026: the programme starts on the Tuesday; an earlier one ended on
-- the Monday; a draft never counts. Sit daily, Breathe on weekdays, Chant twice a week.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b1', 'A', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000006e2', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b1', 'Before', '2026-11-01', '2026-11-02', 'ended'),
  ('00000000-0000-4000-8000-0000000006e3', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b1', 'Draft', '2026-11-03', '2026-11-30', 'draft'),
  ('00000000-0000-4000-8000-0000000006e4', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b3', 'N', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000006e5', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b4', 'W', '2026-11-03', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000006e6', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b7', 'E', '2026-11-03', '2026-11-04', 'ended'),
  ('00000000-0000-4000-8000-0000000006e7', '00000000-0000-4000-8000-0000000006c9', '00000000-0000-4000-8000-0000000006b7', 'E2', '2026-11-10', '2026-11-30', 'active'),
  ('00000000-0000-4000-8000-0000000006e8', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b2', 'P', '2026-11-03', '2026-11-30', 'ended'),
  ('00000000-0000-4000-8000-0000000006ea', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b8', 'Z', '2026-11-01', '2026-11-30', 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, days_of_week, times_per_week, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000006d1', '00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d2', '00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-0000000006f2', 'weekdays', null, null, 'evening', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d3', '00000000-0000-4000-8000-0000000006e1', '00000000-0000-4000-8000-0000000006f4', 'times_per_week', null, 2, 'anytime', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d4', '00000000-0000-4000-8000-0000000006e2', '00000000-0000-4000-8000-0000000006f3', 'daily', null, null, 'morning', 1, '2026-11-01'),
  ('00000000-0000-4000-8000-0000000006d5', '00000000-0000-4000-8000-0000000006e3', '00000000-0000-4000-8000-0000000006f3', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d6', '00000000-0000-4000-8000-0000000006e4', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d7', '00000000-0000-4000-8000-0000000006e5', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d8', '00000000-0000-4000-8000-0000000006e6', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006d9', '00000000-0000-4000-8000-0000000006e7', '00000000-0000-4000-8000-0000000006f5', 'daily', null, null, 'morning', 1, '2026-11-10'),
  ('00000000-0000-4000-8000-0000000006da', '00000000-0000-4000-8000-0000000006e8', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-03'),
  ('00000000-0000-4000-8000-0000000006db', '00000000-0000-4000-8000-0000000006ea', '00000000-0000-4000-8000-0000000006f1', 'daily', null, null, 'morning', 1, '2026-11-01');
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (600001, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d4', '2026-11-02', 'UTC', 'done', '2026-11-02 08:00Z', gen_random_uuid()),
  (600002, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d1', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  (600003, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d2', '2026-11-03', 'UTC', 'done', '2026-11-03 18:00Z', gen_random_uuid()),
  (600004, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d3', '2026-11-03', 'UTC', 'partial', '2026-11-03 12:00Z', gen_random_uuid()),
  (600005, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d1', '2026-11-04', 'UTC', 'done', '2026-11-04 08:00Z', gen_random_uuid()),
  (600006, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d3', '2026-11-05', 'UTC', 'done', '2026-11-05 12:00Z', gen_random_uuid()),
  -- Breathe on a Saturday, when it isn't due: not counted.
  (600007, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d2', '2026-11-07', 'UTC', 'done', '2026-11-07 18:00Z', gen_random_uuid()),
  (600008, '00000000-0000-4000-8000-0000000006b3', '00000000-0000-4000-8000-0000000006d6', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  (600009, '00000000-0000-4000-8000-0000000006b4', '00000000-0000-4000-8000-0000000006d7', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  (600010, '00000000-0000-4000-8000-0000000006b7', '00000000-0000-4000-8000-0000000006d8', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  (600011, '00000000-0000-4000-8000-0000000006b7', '00000000-0000-4000-8000-0000000006d8', '2026-11-04', 'UTC', 'done', '2026-11-04 08:00Z', gen_random_uuid()),
  (600012, '00000000-0000-4000-8000-0000000006b7', '00000000-0000-4000-8000-0000000006d9', '2026-11-10', 'UTC', 'done', '2026-11-10 08:00Z', gen_random_uuid()),
  -- Sit ticked for the 18th once logging reopened, a day logging was paused: scores nothing.
  (600013, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006d1', '2026-11-18', 'UTC', 'done', '2026-11-20 08:00Z', gen_random_uuid()),
  (600014, '00000000-0000-4000-8000-0000000006b2', '00000000-0000-4000-8000-0000000006da', '2026-11-03', 'UTC', 'done', '2026-11-03 08:00Z', gen_random_uuid());
-- Feelings: Sit on the 3rd with a note, Breathe on the 3rd with a voice note only, Chant on the
-- 3rd with neither, Sit on the 4th with a voice note that stands alone (not on this feeling).
insert into public.feedback (id, completion_id, client_id, mood, note, client_generated_id, created_at)
overriding system value values
  (600101, 600002, '00000000-0000-4000-8000-0000000006b1', 4, 'Calm', gen_random_uuid(), '2026-11-03 08:05Z'),
  (600102, 600003, '00000000-0000-4000-8000-0000000006b1', 3, null, gen_random_uuid(), '2026-11-03 18:05Z'),
  (600103, 600004, '00000000-0000-4000-8000-0000000006b1', 2, null, gen_random_uuid(), '2026-11-03 12:05Z'),
  (600104, 600010, '00000000-0000-4000-8000-0000000006b7', 4, null, gen_random_uuid(), '2026-11-03 08:05Z'),
  (600105, 600011, '00000000-0000-4000-8000-0000000006b7', 4, null, gen_random_uuid(), '2026-11-05 08:05Z'),
  (600106, 600012, '00000000-0000-4000-8000-0000000006b7', 5, null, gen_random_uuid(), '2026-11-10 08:05Z'),
  (600107, 600013, '00000000-0000-4000-8000-0000000006b1', 4, 'Late', gen_random_uuid(), '2026-11-20 08:05Z');
insert into public.voice_notes (feedback_id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  (600102, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006b1/00000000-0000-4000-8000-000000000601.m4a', 10, 'audio/mp4', gen_random_uuid(), '2026-11-03 18:06Z'),
  (null, '00000000-0000-4000-8000-0000000006b1', '00000000-0000-4000-8000-0000000006b1/00000000-0000-4000-8000-000000000602.m4a', 10, 'audio/mp4', gen_random_uuid(), '2026-11-04 09:00Z'),
  (600106, '00000000-0000-4000-8000-0000000006b7', '00000000-0000-4000-8000-0000000006b7/00000000-0000-4000-8000-000000000603.m4a', 10, 'audio/mp4', gen_random_uuid(), '2026-11-10 08:06Z');
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-0000000006b1', '2026-11-08', '2026-11-08 07:00Z'),
  ('00000000-0000-4000-8000-0000000006b7', '2026-11-04', '2026-11-04 07:00Z'),
  ('00000000-0000-4000-8000-0000000006b7', '2026-11-11', '2026-11-11 07:00Z'),
  -- And a rest day for it: scores nothing either.
  ('00000000-0000-4000-8000-0000000006b1', '2026-11-18', '2026-11-20 08:00Z');

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- Days as day:due/done/partial/feelings/notes:rest strings.
create function pg_temp.progress(client uuid, from_day date, to_day date) returns text[] language sql as $$
  select coalesce(array_agg(p.day || ':' || p.due || '/' || p.done || '/' || p.partial || '/' || p.feelings || '/' || p.notes
                            || ':' || p.rest order by p.day), '{}')
    from public.progress_days(client, from_day, to_day) p
$$;
-- week_items per day: rows, done and partial, rest flag left out (it rides on rows).
create function pg_temp.week_counts(client uuid, from_day date, to_day date) returns text[] language sql as $$
  select coalesce(array_agg(x.c order by x.d), '{}') from (
    select d, d::date || ':' || count(w.item_id) || '/' || count(*) filter (where w.status = 'done')
              || '/' || count(*) filter (where w.status = 'partial') as c
      from pg_catalog.generate_series(from_day, to_day, interval '1 day') d
      left join public.week_items(client, greatest(from_day, d::date), least(to_day, d::date)) w on w.day = d::date
     group by d) x
$$;
create function pg_temp.progress_counts(client uuid, from_day date, to_day date) returns text[] language sql as $$
  select coalesce(array_agg(p.day || ':' || p.due || '/' || p.done || '/' || p.partial order by p.day), '{}')
    from public.progress_days(client, from_day, to_day) p
$$;
grant execute on function pg_temp.progress(uuid, date, date), pg_temp.week_counts(uuid, date, date),
  pg_temp.progress_counts(uuid, date, date) to public;
update public.profiles set timezone = 'Europe/London' where id::text like '00000000-0000-4000-8000-0000000006%';
update public.profiles set timezone = 'Pacific/Auckland' where id = '00000000-0000-4000-8000-0000000006b8';
-- P's second programme runs from two days ago, Sit and Breathe daily; Sit is ticked today. The
-- coach ends it today (programmes_settle_end brings ends_on to today, London time).
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000006eb', '00000000-0000-4000-8000-0000000006c0', '00000000-0000-4000-8000-0000000006b2', 'P2',
   (now() at time zone 'Europe/London')::date - 2, (now() at time zone 'Europe/London')::date + 10, 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000006dc', '00000000-0000-4000-8000-0000000006eb', '00000000-0000-4000-8000-0000000006f1', 'daily', 'morning', 1,
   (now() at time zone 'Europe/London')::date - 2),
  ('00000000-0000-4000-8000-0000000006dd', '00000000-0000-4000-8000-0000000006eb', '00000000-0000-4000-8000-0000000006f2', 'daily', 'evening', 1,
   (now() at time zone 'Europe/London')::date - 2);
insert into public.completions (client_id, programme_item_id, scheduled_for, tz, status, client_generated_id) values
  ('00000000-0000-4000-8000-0000000006b2', '00000000-0000-4000-8000-0000000006dc', (now() at time zone 'Europe/London')::date,
   'Europe/London', 'done', gen_random_uuid());
update public.programmes set status = 'ended' where id = '00000000-0000-4000-8000-0000000006eb';
create function pg_temp.london_today() returns date language sql as $$ select (now() at time zone 'Europe/London')::date $$;
grant execute on function pg_temp.london_today() to public;
create function pg_temp.settings(client uuid) returns text language sql as $$
  select concat_ws(',', s.streak_mode, s.weekly_target, s.pause_days) from public.client_settings s where s.client_id = client
$$;
grant execute on function pg_temp.settings(uuid) to public;

-- ---------------------------------------------------------------------------------------------
-- The columns and their defaults
select is(pg_temp.settings('00000000-0000-4000-8000-0000000006b1'), 'weekly,5,2', 'defaults: weekly streak, 5 a week, 2 pauses');
select throws_ok($$update public.client_settings set streak_mode = 'sometimes' where client_id = '00000000-0000-4000-8000-0000000006b1'$$,
  '23514', null, 'an unknown streak mode is refused by the table');
select throws_ok($$update public.client_settings set weekly_target = 8 where client_id = '00000000-0000-4000-8000-0000000006b1'$$,
  '23514', null, 'a weekly target over 7 is refused by the table');
select throws_ok($$update public.client_settings set pause_days = 5 where client_id = '00000000-0000-4000-8000-0000000006b1'$$,
  '23514', null, 'more than 4 pauses is refused by the table');

-- ---------------------------------------------------------------------------------------------
-- As A
select pg_temp.login('00000000-0000-4000-8000-0000000006b1');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-08'),
  array['2026-11-02:1/1/0/0/0:false',  -- the programme that ended still counts on its day
        '2026-11-03:3/2/1/3/2:false',  -- a written note and a voice note on a feeling; Chant felt, no note
        '2026-11-04:3/1/0/0/0:false',  -- a voice note that stands alone is not a note on a tick
        '2026-11-05:3/1/0/0/0:false',
        '2026-11-06:2/0/0/0/0:false',  -- Chant done twice already, so no longer asked
        '2026-11-07:1/0/0/0/0:false',  -- Breathe done on a Saturday isn't counted: it wasn't due
        '2026-11-08:1/0/0/0/0:true'],
  'a worked week: due, done, partial, feelings, notes and rest, day by day');
select is(pg_temp.progress_counts('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-15'),
          pg_temp.week_counts('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-15'),
          'due, done and partial match what the Week screen lists');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-10-30', '2026-10-31'),
  array['2026-10-30:0/0/0/0/0:false', '2026-10-31:0/0/0/0/0:false'], 'days with nothing asked still come back, with due 0');
select is((select count(*) from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-01-01', '2027-01-01')),
  366::bigint, 'a full 366-day range comes back, one row per day, across due_items'' 91-day chunks');
select is((select count(distinct p.day) from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-01-01', '2027-01-01') p),
  366::bigint, 'no day twice at the chunk edges');
select is((select sum(p.due) from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-08-01', '2026-12-31') p),
  (select sum(p.due) from (select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-08-01', '2026-10-30')
                          union all select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-10-31', '2026-12-31')) p),
  'chunked and split ranges agree');
select is(array(select x from unnest(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-08-06', '2026-12-31')) x
                 where left(x, 10) between '2026-11-02' and '2026-11-08' order by x),
  array['2026-11-02:1/1/0/0/0:false', '2026-11-03:3/2/1/3/2:false', '2026-11-04:3/1/0/0/0:false',
        '2026-11-05:3/1/0/0/0:false', '2026-11-06:2/0/0/0/0:false', '2026-11-07:1/0/0/0/0:false',
        '2026-11-08:1/0/0/0/0:true'],
  'a chunk edge mid-week (4/5 November) changes nothing, twice-a-week practice included');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-16', '2026-11-20'),
  array['2026-11-16:3/0/0/0/0:false',
        '2026-11-17:3/0/0/0/0:false',  -- logging open as the day began
        '2026-11-18:0/0/0/0/0:false',  -- paused all day: nothing asked, never missed
        '2026-11-19:3/0/0/0/0:false',  -- open again during the day
        '2026-11-20:3/0/0/0/0:false'],
  'days logging was paused all day ask nothing');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b3', '2026-11-03', '2026-11-03'), '{}'::text[],
  'A doesn''t see N''s days');
select throws_ok($$select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-11-08', '2026-11-02')$$,
  '22023', 'pick a range of 1 to 366 days', 'a backwards range is refused');
select throws_ok($$select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-01-01', '2027-01-02')$$,
  '22023', 'pick a range of 1 to 366 days', 'more than 366 days is refused');
select throws_ok($$select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', null, '2026-11-02')$$,
  '22023', 'pick a range of 1 to 366 days', 'a missing start is refused');
select throws_ok($$select * from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-11-02', 'infinity')$$,
  '22023', 'pick a range of 1 to 366 days', 'an endless range is refused');
select is(pg_temp.settings('00000000-0000-4000-8000-0000000006b1'), 'weekly,5,2', 'A reads their own game settings');
select throws_ok($$update public.client_settings set streak_mode = 'daily' where client_id = '00000000-0000-4000-8000-0000000006b1'$$,
  '42501', null, 'A can''t change their streak mode');
select throws_ok($$update public.client_settings set weekly_target = 1, pause_days = 4 where client_id = '00000000-0000-4000-8000-0000000006b1'$$,
  '42501', null, 'A can''t change their target or pauses');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'A can''t set their own game settings through the RPC');
select is((select count(*) from public.progress_days(null, '2026-11-02', '2026-11-08')), 0::bigint, 'no client: no rows');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006b1', 'aal2');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'nor at AAL2: only a coach may');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006b2');
select throws_ok($$insert into public.client_settings (client_id, streak_mode) values ('00000000-0000-4000-8000-0000000006b2', 'daily')
                   on conflict (client_id) do update set streak_mode = excluded.streak_mode$$,
  '42501', null, 'P (no settings row yet) can''t create one with a streak mode');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006b7');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b7', '2026-11-03', '2026-11-04'),
  array['2026-11-03:1/1/0/1/0:false', '2026-11-04:1/1/0/1/0:true'], 'an ended client still reads their own days, in full');
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.progress_days('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-08')), 0::bigint,
  'a token with no subject: no rows, not a run of missed days');
select is((select row(practised_days, scheduled_days)::text from public.consistency('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-08')),
  '(,)', 'and consistency answers nulls for it, as documented, not 0 of 0');
reset role;

-- ---------------------------------------------------------------------------------------------
-- The coach
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006c0', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-02', '2026-11-08'),
  array['2026-11-02:1/1/0/0/0:false', '2026-11-03:3/2/1/3/2:false', '2026-11-04:3/1/0/0/0:false',
        '2026-11-05:3/1/0/0/0:false', '2026-11-06:2/0/0/0/0:false', '2026-11-07:1/0/0/0/0:false',
        '2026-11-08:1/0/0/0/0:true'],
  'the coach sees a consenting client''s days as the client does');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-18', '2026-11-18'),
  array['2026-11-18:0/0/0/0/0:false'], 'and the paused day the same way');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b3', '2026-11-03', '2026-11-04'), '{}'::text[],
  'without consent: no rows, not a run of missed days');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b5', '2026-11-03', '2026-11-04'), '{}'::text[],
  'an invited client (profile and status only): no rows, consent or not');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b2', '2026-11-03', '2026-11-04'),
  array['2026-11-03:1/1/0/0/0:false', '2026-11-04:1/0/0/0/0:false'], 'a paused client''s days count like any other');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b2', pg_temp.london_today() - 1, pg_temp.london_today()),
  array[(pg_temp.london_today() - 1) || ':2/0/0/0/0:false', pg_temp.london_today() || ':1/1/0/0/0:false'],
  'a programme ended today: its last day counts only what was ticked (the day before, in full)');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b8', '2026-11-17', '2026-11-19'),
  array['2026-11-17:1/0/0/0/0:false', '2026-11-18:0/0/0/0/0:false', '2026-11-19:1/0/0/0/0:false'],
  'paused days are read in the client''s zone, a grant at local midnight opening the day it starts');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b4', '2026-11-03', '2026-11-04'), '{}'::text[],
  'consent withdrawn later: the same');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b7', '2026-11-03', '2026-11-05'),
  array['2026-11-03:1/1/0/1/0:false', '2026-11-04:1/1/0/0/0:true', '2026-11-05:0/0/0/0/0:false'],
  'an ended link: what was recorded before it ended (a feeling saved after it is not counted)');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b7', '2026-11-09', '2026-11-11'),
  array['2026-11-09:0/0/0/0/0:false', '2026-11-10:0/0/0/0/0:false', '2026-11-11:0/0/0/0/0:false'],
  'nothing from the next coach''s time: no practice, tick, feeling, note or rest day after the end');
select lives_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'protected', 3::smallint, 4::smallint)$$,
  'the coach sets an active client''s game settings');
select is(pg_temp.settings('00000000-0000-4000-8000-0000000006b1'), 'protected,3,4', 'and they are stored');
select lives_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b2', 'none', 7::smallint, 0::smallint)$$,
  'a paused client''s too, which creates the row');
select is(pg_temp.settings('00000000-0000-4000-8000-0000000006b2'), 'none,7,0', 'with what was set');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'sometimes', 3::smallint, 1::smallint)$$,
  '22023', 'streak must be weekly, protected, daily or none', 'an unknown mode is refused');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', null, 3::smallint, 1::smallint)$$,
  '22023', 'streak must be weekly, protected, daily or none', 'a missing mode is refused');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 0::smallint, 1::smallint)$$,
  '22023', 'weekly target must be 1 to 7', 'a target of 0 is refused');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 3::smallint, null)$$,
  '22023', 'pause days must be 0 to 4', 'missing pauses are refused');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b5', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'not for an invited client');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b7', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'not for an ended client');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b6', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'not for a stranger');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006c0');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'not without MFA');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-03', '2026-11-03'), '{}'::text[],
  'and the coach without MFA reads no days');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000006c9', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b7', '2026-11-09', '2026-11-11'),
  array['2026-11-09:0/0/0/0/0:false', '2026-11-10:1/1/0/1/1:false', '2026-11-11:1/0/0/0/0:true'],
  'E''s next coach counts their own programme, with its feeling, voice note and rest day');
select is(pg_temp.progress_counts('00000000-0000-4000-8000-0000000006b7', '2026-11-03', '2026-11-04'),
  array['2026-11-03:0/0/0', '2026-11-04:0/0/0'], 'and none of the former coach''s programme');
select throws_ok($$select public.set_game_settings('00000000-0000-4000-8000-0000000006b1', 'daily', 3::smallint, 1::smallint)$$,
  '42501', null, 'another coach can''t set them');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-03', '2026-11-03'), '{}'::text[],
  'nor read the days');
reset role;
select is(pg_temp.settings('00000000-0000-4000-8000-0000000006b1'), 'protected,3,4', 'nothing refused changed anything');
-- A withdraws voice-note consent: the coach can no longer hear that note, so it no longer counts
-- for them (the count says nothing about notes they can't hear).
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000006b1', 'voice_notes', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000006c0', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000006b1', '2026-11-03', '2026-11-03'),
  array['2026-11-03:3/2/1/3/1:false'], 'a voice note the coach may no longer hear doesn''t count for the coach');
reset role;

select ok(not has_function_privilege('service_role', 'public.progress_days(uuid, date, date)', 'execute'),
  'service_role (which skips RLS) can''t call progress_days');
select ok(not has_function_privilege('service_role', 'public.set_game_settings(uuid, text, smallint, smallint)', 'execute'),
  'nor set_game_settings');

select * from finish();
rollback;
