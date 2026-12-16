-- The coach's roster view (brief §7, §10): who sees which rows, and the facts each row carries for
-- the attention flags and sparklines. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- Coach X: A (active, Kolkata), B (active, health consent withdrawn), C (invited), E (ended two days
-- ago), F (active for 9 days; before that Y's, ended 10 days ago), G (invite withdrawn), H (paused),
-- I (active, voice-note consent withdrawn, health consent kept). Coach Y: D, and F's ended link.
-- A's single practice is due every day of a programme that started 30 days ago.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000031c0', 'x@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031c1', 'y@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a1', 'a@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a2', 'b@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a3', 'c@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a4', 'd@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a5', 'e@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a6', 'f@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a7', 'g@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a8', 'h@summary.example.test'),
  ('00000000-0000-4000-8000-0000000031a9', 'i@summary.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000031c0', 'coach', 'X', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031c1', 'coach', 'Y', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a1', 'client', 'A', 'Asia/Kolkata'),
  ('00000000-0000-4000-8000-0000000031a2', 'client', 'B', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a3', 'client', 'C', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a4', 'client', 'D', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a5', 'client', 'E', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a6', 'client', 'F', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a7', 'client', 'G', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a8', 'client', 'H', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000031a9', 'client', 'I', 'Europe/London');

-- A's local days, counted back from their today.
create function pg_temp.kday(n integer) returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date + n
$$;
create function pg_temp.lday(n integer) returns date language sql stable as $$
  select (now() at time zone 'Europe/London')::date + n
$$;

insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on) values
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a1', 'active', now() - interval '31 days', pg_temp.kday(-30)),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a2', 'active', now() - interval '31 days', pg_temp.lday(-30)),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a3', 'invited', now() - interval '4 days', null),
  ('00000000-0000-4000-8000-0000000031c1', '00000000-0000-4000-8000-0000000031a4', 'active', now() - interval '31 days', pg_temp.lday(-30)),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a6', 'active', now() - interval '9 days', pg_temp.lday(-9)),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a7', 'withdrawn', now() - interval '5 days', null),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a8', 'paused', now() - interval '31 days', pg_temp.lday(-30)),
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a9', 'active', now() - interval '31 days', pg_temp.lday(-30));
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a5', 'ended', now() - interval '31 days',
   pg_temp.lday(-30), pg_temp.lday(-2), now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000031c1', '00000000-0000-4000-8000-0000000031a6', 'ended', now() - interval '40 days',
   pg_temp.lday(-39), pg_temp.lday(-10), now() - interval '10 days');
insert into public.consents (user_id, kind, granted, policy_version)
select c, 'health_data', true, '2026-12' from unnest(array[
  '00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031a2', '00000000-0000-4000-8000-0000000031a4',
  '00000000-0000-4000-8000-0000000031a5', '00000000-0000-4000-8000-0000000031a3', '00000000-0000-4000-8000-0000000031a6',
  '00000000-0000-4000-8000-0000000031a7', '00000000-0000-4000-8000-0000000031a8', '00000000-0000-4000-8000-0000000031a9']::uuid[]) c;
insert into public.consents (user_id, kind, granted, policy_version)
select c, 'voice_notes', true, '2026-12' from unnest(array[
  '00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031a2', '00000000-0000-4000-8000-0000000031a3',
  '00000000-0000-4000-8000-0000000031a5', '00000000-0000-4000-8000-0000000031a9']::uuid[]) c;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000031a2', 'health_data', false, '2026-12'),
  ('00000000-0000-4000-8000-0000000031a9', 'voice_notes', false, '2026-12');

insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000031f1', '00000000-0000-4000-8000-0000000031c0', 'meditation', 'Sit', 'Sentarse', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000031b1', '00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a1',
   'Steady', pg_temp.kday(-30), pg_temp.kday(59), 'active'),
  ('00000000-0000-4000-8000-0000000031b2', '00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a2',
   'Quiet', pg_temp.lday(-30), pg_temp.lday(59), 'active'),
  ('00000000-0000-4000-8000-0000000031b5', '00000000-0000-4000-8000-0000000031c0', '00000000-0000-4000-8000-0000000031a5',
   'Done', pg_temp.lday(-30), pg_temp.lday(-2), 'ended');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000031e1', '00000000-0000-4000-8000-0000000031b1', '00000000-0000-4000-8000-0000000031f1',
   'daily', 'morning', 1, pg_temp.kday(-30)),
  ('00000000-0000-4000-8000-0000000031e2', '00000000-0000-4000-8000-0000000031b2', '00000000-0000-4000-8000-0000000031f1',
   'daily', 'morning', 1, pg_temp.lday(-30)),
  ('00000000-0000-4000-8000-0000000031e5', '00000000-0000-4000-8000-0000000031b5', '00000000-0000-4000-8000-0000000031f1',
   'daily', 'morning', 1, pg_temp.lday(-30));

-- A: done yesterday (feeling 4), partly three days ago, a rest day two days ago, two voice notes
-- (one heard), and a second screening version. B: a tick, a feeling, a voice note and a second
-- screening, all hidden by the withdrawal. C: a rest day and a voice note while invited. E: a tick in
-- the coaching; after it ended, a rest day, a feeling on that tick, a voice note and a reflection.
-- F: a rest day in Y's time and one in X's. G: a rest day. H: a rest day yesterday. I: a voice note
-- from before the voice-note withdrawal.
set local session_replication_role = replica; -- dated rows, as the client made them back then
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (3101, '00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031e1', pg_temp.kday(-1), 'Asia/Kolkata', 'done',
   now() - interval '20 hours', gen_random_uuid()),
  (3102, '00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031e1', pg_temp.kday(-3), 'Asia/Kolkata', 'partial',
   now() - interval '68 hours', gen_random_uuid()),
  (3103, '00000000-0000-4000-8000-0000000031a2', '00000000-0000-4000-8000-0000000031e2', pg_temp.lday(-1), 'Europe/London', 'done',
   now() - interval '20 hours', gen_random_uuid()),
  (3104, '00000000-0000-4000-8000-0000000031a5', '00000000-0000-4000-8000-0000000031e5', pg_temp.lday(-4), 'Europe/London', 'done',
   now() - interval '4 days', gen_random_uuid());
insert into public.feedback (completion_id, client_id, mood, client_generated_id, created_at) values
  (3101, '00000000-0000-4000-8000-0000000031a1', 4, gen_random_uuid(), now() - interval '19 hours'),
  (3103, '00000000-0000-4000-8000-0000000031a2', 2, gen_random_uuid(), now() - interval '19 hours');
insert into public.rest_days (client_id, local_date, created_at) values
  ('00000000-0000-4000-8000-0000000031a1', pg_temp.kday(-2), now() - interval '44 hours'),
  ('00000000-0000-4000-8000-0000000031a5', pg_temp.lday(-1), now() - interval '20 hours'),
  ('00000000-0000-4000-8000-0000000031a3', pg_temp.lday(-1), now() - interval '20 hours'),
  ('00000000-0000-4000-8000-0000000031a6', pg_temp.lday(-12), now() - interval '12 days'),
  ('00000000-0000-4000-8000-0000000031a6', pg_temp.lday(-3), now() - interval '3 days'),
  ('00000000-0000-4000-8000-0000000031a7', pg_temp.lday(-1), now() - interval '20 hours'),
  ('00000000-0000-4000-8000-0000000031a8', pg_temp.lday(-1), now() - interval '20 hours');
insert into public.feedback (completion_id, client_id, mood, client_generated_id, created_at) values
  (3104, '00000000-0000-4000-8000-0000000031a5', 3, gen_random_uuid(), now() - interval '20 hours');
insert into public.reflections (client_id, week_start, mood, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000031a5', pg_temp.lday(-1) - (extract(isodow from pg_temp.lday(-1))::int - 1), 3,
   now() - interval '20 hours', now() - interval '20 hours');
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at)
select c, c || '/' || gen_random_uuid() || '.m4a', 5, 'audio/mp4', gen_random_uuid(), now() - interval '18 hours'
  from unnest(array['00000000-0000-4000-8000-0000000031a2', '00000000-0000-4000-8000-0000000031a3',
                    '00000000-0000-4000-8000-0000000031a5', '00000000-0000-4000-8000-0000000031a9']::uuid[]) c;
insert into public.voice_notes (client_id, storage_path, duration_sec, mime_type, heard_by_coach_at, client_generated_id, created_at)
select '00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031a1/' || gen_random_uuid() || '.m4a', 5,
       'audio/mp4', h, gen_random_uuid(), now() - interval '18 hours'
  from (values (null::timestamptz), (now() - interval '1 hour')) v(h);
insert into public.screenings (id, client_id, based_on_id, has_injury, has_condition, is_pregnant, policy_version, created_at)
overriding system value values
  (3111, '00000000-0000-4000-8000-0000000031a1', null, false, false, false, '2026-12', now() - interval '30 days'),
  (3112, '00000000-0000-4000-8000-0000000031a1', 3111, true, false, false, '2026-12', now() - interval '3 days'),
  (3113, '00000000-0000-4000-8000-0000000031a2', null, false, false, false, '2026-12', now() - interval '30 days'),
  (3114, '00000000-0000-4000-8000-0000000031a2', 3113, true, false, false, '2026-12', now() - interval '3 days');
set local session_replication_role = origin;

create function pg_temp.login(uid uuid, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  set local role authenticated;
$$;
-- One of A's days, as the view reports it.
create function pg_temp.a_day(n integer) returns jsonb language sql stable as $$
  select d from public.coach_client_summary s, jsonb_array_elements(s.days) d
   where s.client_id = '00000000-0000-4000-8000-0000000031a1' and (d ->> 'day')::date = pg_temp.kday(n)
$$;

grant execute on function pg_temp.kday(integer), pg_temp.lday(integer), pg_temp.a_day(integer) to authenticated;

-- Who sees which rows.
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal2');
select set_eq($$ select client_id from public.coach_client_summary $$,
  array['00000000-0000-4000-8000-0000000031a1', '00000000-0000-4000-8000-0000000031a2', '00000000-0000-4000-8000-0000000031a3',
        '00000000-0000-4000-8000-0000000031a5', '00000000-0000-4000-8000-0000000031a6', '00000000-0000-4000-8000-0000000031a7',
        '00000000-0000-4000-8000-0000000031a8', '00000000-0000-4000-8000-0000000031a9']::uuid[],
  'a coach at AAL2 sees a row for each of their clients, and no one else''s');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal1');
select is((select count(*) from public.coach_client_summary), 0::bigint, 'a coach at AAL1 sees nothing');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000031a1');
select set_eq($$ select client_id from public.coach_client_summary $$,
  array['00000000-0000-4000-8000-0000000031a1']::uuid[], 'a client sees only their own row');
select is((select health_updated from public.coach_client_summary), null::boolean,
  'the coach''s review state is not the client''s: null on their own row');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000031c1', 'aal2');
select set_eq($$ select client_id from public.coach_client_summary $$,
  array['00000000-0000-4000-8000-0000000031a4', '00000000-0000-4000-8000-0000000031a6']::uuid[],
  'the other coach sees only their own clients, past and present');
select is((select row((select bool_or((d ->> 'rest')::boolean) from jsonb_array_elements(s.days) d where d ->> 'day' = pg_temp.lday(-12)::text),
                      (select bool_or((d ->> 'rest')::boolean) from jsonb_array_elements(s.days) d where d ->> 'day' = pg_temp.lday(-3)::text),
                      s.last_active_at < s.ended_at)::text
             from public.coach_client_summary s where s.client_id = '00000000-0000-4000-8000-0000000031a6'),
  row(true, false, true)::text, 'a former coach whose client moved on: only what came before the end');
reset role;
set local role anon;
select throws_ok($$ select * from public.coach_client_summary $$, '42501', null, 'anonymous callers can''t read it');
reset role;

-- A, through coach X.
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal2');
select is((select today from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  pg_temp.kday(0), 'today is the client''s own local date');
-- Kiritimati (UTC+14) and Pago Pago (UTC−11) are never on the same date, so a view that used any
-- one fixed zone gets at least one of them wrong, whatever the time of day.
reset role;
update public.profiles set timezone = 'Pacific/Kiritimati' where id = '00000000-0000-4000-8000-0000000031a3';
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal2');
select set_config('summary.kiritimati',
  (select today::text from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a3'), true);
reset role;
update public.profiles set timezone = 'Pacific/Pago_Pago' where id = '00000000-0000-4000-8000-0000000031a3';
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal2');
select is(array[current_setting('summary.kiritimati'),
                (select today::text from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a3')],
  array[(now() at time zone 'Pacific/Kiritimati')::date::text, (now() at time zone 'Pacific/Pago_Pago')::date::text],
  'today follows each client''s own zone, a day apart across the date line');
reset role;
update public.profiles set timezone = 'Europe/London' where id = '00000000-0000-4000-8000-0000000031a3';
select pg_temp.login('00000000-0000-4000-8000-0000000031c0', 'aal2');
select is((select array[jsonb_array_length(days)::text, days -> 0 ->> 'day', days -> 27 ->> 'day']
             from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  array['28', pg_temp.kday(-27)::text, pg_temp.kday(0)::text], 'days are the last 28, oldest first, ending today');
select is(pg_temp.a_day(-1), jsonb_build_object('day', pg_temp.kday(-1), 'due', 1, 'done', 1, 'rest', false,
  'mood_sum', 4, 'mood_count', 1), 'a day done, with its feeling');
select is(pg_temp.a_day(-3) ->> 'done', '1', 'partly done counts as done');
select is(pg_temp.a_day(-2) ->> 'rest', 'true', 'a rest day is marked');
select is(pg_temp.a_day(-4) - 'day', '{"due": 1, "done": 0, "rest": false, "mood_sum": 0, "mood_count": 0}'::jsonb,
  'a missed day: due, not done');
select is((select array[programme_title, programme_starts_on::text, programme_ends_on::text]
             from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  array['Steady', pg_temp.kday(-30)::text, pg_temp.kday(59)::text], 'the live programme and its dates');
select is((select last_active_at from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  now() - interval '18 hours', 'last active is the latest thing the client did (the voice note, 18 hours ago)');
select is((select unheard_voice_notes from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  1, 'voice notes not yet heard are counted');
select is((select health_updated from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  true, 'a newer screening the coach hasn''t opened shows as updated');
select public.mark_health_seen('00000000-0000-4000-8000-0000000031a1', 3112);
select is((select health_updated from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a1'),
  false, 'once opened, it no longer does');

-- B: consent withdrawn hides the data, not the row.
select is((select row(health_consent, sees_logs, last_active_at, unheard_voice_notes)::text
             from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a2'),
  row(false, false, null::timestamptz, 0)::text, 'consent withdrawn: no activity, no voice notes');
select is((select days from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a2'),
  '[]'::jsonb, 'consent withdrawn: no days at all, rather than days of zeros');
select is((select health_updated from public.coach_client_summary where client_id = '00000000-0000-4000-8000-0000000031a2'),
  false, 'consent withdrawn: a newer screening the coach can''t read doesn''t show as updated');

-- C: an invite is a profile and a status, whatever the person has done.
select is((select row(status, programme_id, days, last_active_at, unheard_voice_notes)::text from public.coach_client_summary
            where client_id = '00000000-0000-4000-8000-0000000031a3'),
  row('invited', null::uuid, '[]'::jsonb, null::timestamptz, 0)::text, 'an invited client: no programme, days, activity or voice notes');

-- G: so is a withdrawn invite.
select is((select row(status, days, last_active_at, unheard_voice_notes)::text from public.coach_client_summary
            where client_id = '00000000-0000-4000-8000-0000000031a7'),
  row('withdrawn', '[]'::jsonb, null::timestamptz, 0)::text, 'a withdrawn invite: no days, activity or voice notes');

-- H: a pause keeps the data in view.
select is((select row(status, sees_logs, last_active_at is not null, days -> 26 ->> 'rest')::text from public.coach_client_summary
            where client_id = '00000000-0000-4000-8000-0000000031a8'),
  row('paused', true, true, 'true')::text, 'a paused link: the coach still sees the days and activity');

-- I: withdrawing voice-note consent hides the notes, not the rest.
select is((select row(health_consent, sees_logs, unheard_voice_notes, last_active_at)::text from public.coach_client_summary
            where client_id = '00000000-0000-4000-8000-0000000031a9'),
  row(true, true, 0, null::timestamptz)::text, 'voice-note consent withdrawn: the notes are neither counted nor activity');

-- E: an ended link counts only what came before its end.
select is((select row((select sum((d ->> 'done')::int) from jsonb_array_elements(s.days) d),
                      (select bool_or((d ->> 'rest')::boolean) from jsonb_array_elements(s.days) d),
                      (select sum((d ->> 'mood_count')::int) from jsonb_array_elements(s.days) d),
                      s.unheard_voice_notes,
                      s.last_active_at < s.ended_at)::text
             from public.coach_client_summary s where s.client_id = '00000000-0000-4000-8000-0000000031a5'),
  row(1, false, 0, 0, true)::text,
  'an ended link: the tick from the coaching counts; the rest day, feeling, voice note and reflection after the end are neither shown nor activity');
reset role;

select * from finish();
rollback;
