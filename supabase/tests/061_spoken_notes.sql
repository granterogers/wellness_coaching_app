-- A voice or video note earns a note's points (DECISIONS 2026-12-28): feedback.spoken, written by
-- the client on their own feeling (kept only while they may send a recording), and progress_days counting
-- it as that tick's note, for every reader who may read the feeling, whatever became of the
-- recording. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

-- Coach C coaches A and B (health data agreed; A also voice notes). Coach D coaches nobody here.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000061c0', 'coach@spoken.example.test'),
  ('00000000-0000-4000-8000-0000000061d0', 'other@spoken.example.test'),
  ('00000000-0000-4000-8000-0000000061a1', 'a@spoken.example.test'),
  ('00000000-0000-4000-8000-0000000061a2', 'b@spoken.example.test');
insert into public.profiles (id, role, full_name, timezone) values
  ('00000000-0000-4000-8000-0000000061c0', 'coach', 'Coach', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000061d0', 'coach', 'Other', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000061a1', 'client', 'Ana', 'Europe/London'),
  ('00000000-0000-4000-8000-0000000061a2', 'client', 'Ben', 'Europe/London');
insert into public.coach_clients (coach_id, client_id, status, started_on) values
  ('00000000-0000-4000-8000-0000000061c0', '00000000-0000-4000-8000-0000000061a1', 'active', '2026-10-01'),
  ('00000000-0000-4000-8000-0000000061c0', '00000000-0000-4000-8000-0000000061a2', 'active', '2026-10-01');
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000061a1', 'voice_notes', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000061a2', 'health_data', true, '2026-12');
-- Agreed on 1 October (consents_stamp stamps now(), so set with triggers off).
set local session_replication_role = replica;
update public.consents set granted_at = '2026-10-01 09:00Z' where user_id::text like '00000000-0000-4000-8000-0000000061%';
set local session_replication_role = origin;
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min) values
  ('00000000-0000-4000-8000-0000000061f1', '00000000-0000-4000-8000-0000000061c0', 'meditation', 'Sit', 'Sentarse', 10),
  ('00000000-0000-4000-8000-0000000061f2', '00000000-0000-4000-8000-0000000061c0', 'breathwork', 'Breathe', 'Respirar', 5);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000061e1', '00000000-0000-4000-8000-0000000061c0', '00000000-0000-4000-8000-0000000061a1', 'A',
   '2026-11-02', '2026-11-30', 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000061d1', '00000000-0000-4000-8000-0000000061e1', '00000000-0000-4000-8000-0000000061f1', 'daily', 'morning', 1, '2026-11-02'),
  ('00000000-0000-4000-8000-0000000061d2', '00000000-0000-4000-8000-0000000061e1', '00000000-0000-4000-8000-0000000061f2', 'daily', 'evening', 1, '2026-11-02');
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (610001, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-03', 'Europe/London', 'done', '2026-11-03 08:00Z', gen_random_uuid()),
  (610002, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d2', '2026-11-03', 'Europe/London', 'done', '2026-11-03 18:00Z', gen_random_uuid()),
  (610003, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-04', 'Europe/London', 'done', '2026-11-04 08:00Z', gen_random_uuid()),
  (610004, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-05', 'Europe/London', 'partial', '2026-11-05 08:00Z', gen_random_uuid()),
  (610005, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-06', 'Europe/London', 'done', '2026-11-06 08:00Z', gen_random_uuid()),
  (610007, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-07', 'Europe/London', 'done', '2026-11-07 08:00Z', gen_random_uuid());
-- B (health data only, no consent to voice or video notes) has a programme and a tick too.
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000061e2', '00000000-0000-4000-8000-0000000061c0', '00000000-0000-4000-8000-0000000061a2', 'B',
   '2026-11-02', '2026-11-30', 'active');
insert into public.programme_items (id, programme_id, practice_id, cadence, time_of_day, sort_order, valid_from) values
  ('00000000-0000-4000-8000-0000000061d3', '00000000-0000-4000-8000-0000000061e2', '00000000-0000-4000-8000-0000000061f1', 'daily', 'morning', 1, '2026-11-02');
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (610006, '00000000-0000-4000-8000-0000000061a2', '00000000-0000-4000-8000-0000000061d3', '2026-11-03', 'Europe/London', 'done', '2026-11-03 08:00Z', gen_random_uuid());
-- Feelings: on the 3rd, Sit with a recording and no words (and no voice_notes row left: removed, or
-- purged), Breathe with both words and a recording; on the 4th, Sit with neither, beside a voice
-- note recorded that day but sent with no feeling; on the 5th, a partly done Sit with a recording.
insert into public.feedback (id, completion_id, client_id, mood, note, spoken, client_generated_id, created_at)
overriding system value values
  (610101, 610001, '00000000-0000-4000-8000-0000000061a1', 4, null, true, gen_random_uuid(), '2026-11-03 08:05Z'),
  (610102, 610002, '00000000-0000-4000-8000-0000000061a1', 3, 'Easy', true, gen_random_uuid(), '2026-11-03 18:05Z'),
  (610103, 610003, '00000000-0000-4000-8000-0000000061a1', 3, null, false, gen_random_uuid(), '2026-11-04 08:05Z'),
  (610104, 610004, '00000000-0000-4000-8000-0000000061a1', 2, null, true, gen_random_uuid(), '2026-11-05 08:05Z'),
  (610105, 610007, '00000000-0000-4000-8000-0000000061a1', 3, null, false, gen_random_uuid(), '2026-11-07 08:05Z');
insert into public.voice_notes (feedback_id, client_id, storage_path, duration_sec, mime_type, client_generated_id, created_at) values
  (null, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a1/00000000-0000-4000-8000-000000006101.m4a', 9,
   'audio/mp4', gen_random_uuid(), '2026-11-04 08:06Z');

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
-- How many feelings an UPDATE of `spoken` reached, as the caller.
create function pg_temp.set_spoken(feeling bigint, value boolean) returns integer language plpgsql as $$
declare n integer;
begin
  update public.feedback set spoken = value where id = feeling;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.progress(uuid, date, date), pg_temp.set_spoken(bigint, boolean) to public;

-- ---------------------------------------------------------------------------------------------
-- The column and who may write it
select col_type_is('public', 'feedback', 'spoken', 'boolean', 'feedback.spoken is a boolean');
select col_not_null('public', 'feedback', 'spoken', 'never null');
select col_default_is('public', 'feedback', 'spoken', 'false', 'false unless the client says a recording went with it');
select ok(has_column_privilege('authenticated', 'public.feedback', 'spoken', 'INSERT')
          and has_column_privilege('authenticated', 'public.feedback', 'spoken', 'UPDATE'),
  'the signed-in role may write it, as mood and note (the policies decide whose)');
select ok(not has_column_privilege('anon', 'public.feedback', 'spoken', 'INSERT')
          and not has_column_privilege('anon', 'public.feedback', 'spoken', 'UPDATE')
          and not has_column_privilege('anon', 'public.feedback', 'spoken', 'SELECT'),
  'anon may neither write nor read it');

-- ---------------------------------------------------------------------------------------------
-- As A
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-05'),
  array['2026-11-03:2/2/0/2/2:false',  -- a recording with no words is a note; words and a recording, one note
        '2026-11-04:2/1/0/1/0:false',  -- a voice note sent with no feeling is still not a tick's note
        '2026-11-05:2/0/1/1/1:false'], -- a partly done practice's feeling with a recording
  'a feeling a recording went with is noted, once per tick, with no voice_notes row needed');
select lives_ok($$insert into public.feedback (completion_id, client_id, mood, note, spoken, client_generated_id)
                  values (610005, '00000000-0000-4000-8000-0000000061a1', 4, null, true, gen_random_uuid())$$,
  'A saves a feeling saying a recording went with it, as the app does');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-06', '2026-11-06'),
  array['2026-11-06:2/1/0/1/1:false'], 'and it counts as that tick''s note');
select is(pg_temp.set_spoken(610103, true), 1, 'A says so of an earlier feeling of their own (a replay from another device)');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-04', '2026-11-04'),
  array['2026-11-04:2/1/0/1/1:false'], 'which then counts too');
select throws_ok($$update public.feedback set completion_id = 610005, spoken = true where id = 610101$$,
  '42501', null, 'writing it moves no feeling to another tick (no grant on the tick)');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Nobody else writes it
select pg_temp.login('00000000-0000-4000-8000-0000000061a2');
select is(pg_temp.set_spoken(610101, false), 0, 'B reaches none of A''s feelings');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-03'), '{}'::text[],
  'nor A''s days');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000061c0', 'aal2');
select is(pg_temp.set_spoken(610101, false), 0, 'A''s coach reaches none of A''s feelings to write');
reset role;
select is((select spoken from public.feedback where id = 610101), true, 'so A''s feeling still says a recording went with it');

-- ---------------------------------------------------------------------------------------------
-- Only a client who could send a recording says one went with a feeling (rls-auditor, PR #170):
-- from anyone else the feeling is kept and spoken isn't, never a refusal
select pg_temp.login('00000000-0000-4000-8000-0000000061a2');
select lives_ok($$insert into public.feedback (completion_id, client_id, mood, note, spoken, client_generated_id)
                  values (610006, '00000000-0000-4000-8000-0000000061a2', 4, null, true, gen_random_uuid())$$,
  'B, with no consent to voice or video notes, still saves a feeling that says a recording went with it');
select is((select mood::text || '/' || spoken::text from public.feedback where completion_id = 610006), '4/false',
  'with its mood, but saying none did: the feeling is kept, the note unearned');
select is(pg_temp.set_spoken((select id from public.feedback where completion_id = 610006), true), 1,
  'saying so afterwards reaches B''s feeling (nothing is refused)');
select is((select spoken from public.feedback where completion_id = 610006), false, 'but leaves it as it was');
-- The app's own path after a 23505: mood, note and spoken in one update, from a client without note
-- consent. Mood and note land; spoken doesn't (still signed in as B).
update public.feedback set mood = 5, note = 'hi', spoken = true where completion_id = 610006;
reset role;
select is((select mood || '/' || note || '/' || spoken from public.feedback where completion_id = 610006),
  '5/hi/false', 'a combined update keeps mood and note and drops spoken');
reset role;
-- B agrees to video notes only: either kind of recording will do.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a2', 'video_notes', true, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000061a2');
select is(pg_temp.set_spoken((select id from public.feedback where completion_id = 610006), true), 1,
  'with consent to video notes alone, B says a recording went with the feeling');
select is((select spoken from public.feedback where completion_id = 610006), true, 'and it is kept');
reset role;
-- A withdraws consent to voice notes (and never agreed to video notes).
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'voice_notes', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select is(pg_temp.set_spoken(610105, true), 1, 'after withdrawing consent to voice notes, A still reaches a feeling');
select is((select spoken from public.feedback where id = 610105), false, 'but can''t say a recording went with it');
select lives_ok($$update public.feedback set mood = 5 where id = 610101$$,
  'a feeling that already says so still takes a new mood: what it earned stays');
reset role;
select is((select spoken from public.feedback where id = 610101), true, 'and keeps spoken');
-- A recording that landed while consent held, its feeling arriving after the withdrawal (rls-auditor).
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (610008, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-08', 'Europe/London', 'done', '2026-11-08 08:00Z', gen_random_uuid());
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select lives_ok($$insert into public.feedback (completion_id, client_id, mood, spoken, client_generated_id)
                  values (610008, '00000000-0000-4000-8000-0000000061a1', 4, true, gen_random_uuid())$$,
  'a feeling whose recording landed, sent after a withdrawal, still saves');
select throws_ok($$insert into public.feedback (completion_id, client_id, mood, spoken, client_generated_id)
                   values (610001, '00000000-0000-4000-8000-0000000061a1', 5, true, gen_random_uuid())$$,
  '23505', null, 'a replay of a spoken feeling already stored is a duplicate (the app then updates), not a refusal');
reset role;
select is((select mood::text || '/' || spoken::text from public.feedback where completion_id = 610008), '4/false',
  'its mood is kept and it earns no note');
-- Decided (DECISIONS 2026-12-28): the coach knew a recording was sent when it was sent; the
-- feeling keeps saying so after the recording itself is withdrawn, revealing nothing of it.
select pg_temp.login('00000000-0000-4000-8000-0000000061c0', 'aal2');
select is((select spoken from public.feedback where id = 610101), true,
  'A''s coach still sees that a recording went with the feeling after A withdrew consent to voice notes');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Who reads the count: whoever may read the feeling, the recording's fate aside
select pg_temp.login('00000000-0000-4000-8000-0000000061c0', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-06'),
  array['2026-11-03:2/2/0/2/2:false', '2026-11-04:2/1/0/1/1:false', '2026-11-05:2/0/1/1/1:false',
        '2026-11-06:2/1/0/1/1:false'],
  'the coach (AAL2, health-data consent) counts the notes as the client does, so their points agree');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000061c0', 'aal1');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-06'), '{}'::text[],
  'the coach at AAL1: no rows');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000061d0', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-06'), '{}'::text[],
  'another coach: no rows');
select is(pg_temp.set_spoken(610101, false), 0, 'nor any feeling to write');
reset role;
-- A withdraws health-data consent: the coach reads no feelings, so no notes either.
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'health_data', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000061c0', 'aal2');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-06'), '{}'::text[],
  'with health-data consent withdrawn the coach gets no rows');
reset role;
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select is(pg_temp.progress('00000000-0000-4000-8000-0000000061a1', '2026-11-03', '2026-11-03'),
  array['2026-11-03:2/2/0/2/2:false'], 'while A still reads their past days in full: nothing is taken away');
reset role;

-- ---------------------------------------------------------------------------------------------
-- Once coaching ends, nothing is written (A agrees to health data and voice notes again first)
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'health_data', true, '2026-12'),
  ('00000000-0000-4000-8000-0000000061a1', 'voice_notes', true, '2026-12');
-- With logging closed (health data withdrawn again), a spoken feeling is refused as any other is.
insert into public.completions (id, client_id, programme_item_id, scheduled_for, tz, status, completed_at, client_generated_id)
overriding system value values
  (610009, '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061d1', '2026-11-09', 'Europe/London', 'done', '2026-11-09 08:00Z', gen_random_uuid());
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'health_data', false, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select throws_ok($$insert into public.feedback (completion_id, client_id, mood, spoken, client_generated_id)
                   values (610009, '00000000-0000-4000-8000-0000000061a1', 2, true, gen_random_uuid())$$,
  '42501', null, 'with logging closed, a spoken feeling is refused as logging closed, like any other');
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000061a1', 'health_data', true, '2026-12');
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select is(pg_temp.set_spoken(610105, false), 1, 'while coaching is open, A reaches their feeling');
reset role;
update public.coach_clients set status = 'ended', ends_on = current_date - 1
 where client_id = '00000000-0000-4000-8000-0000000061a1';
select pg_temp.login('00000000-0000-4000-8000-0000000061a1');
select is(pg_temp.set_spoken(610105, true), 0, 'once it has ended, A reaches no feeling to say a recording went with it');
reset role;
select is((select spoken from public.feedback where id = 610105), false, 'so it still says none did');

select ok(not has_function_privilege('service_role', 'public.progress_days(uuid, date, date)', 'execute'),
  'service_role (which skips RLS) still can''t call progress_days');

-- Server code is left alone.
set local role service_role;
update public.feedback set spoken = true where completion_id = 610006;
reset role;
select is((select spoken from public.feedback where completion_id = 610006), true, 'service_role is not coerced');

select * from finish();
rollback;
