-- Weekly check-in questions (DECISIONS 2026-12-30): the coach's own questions for a client, written
-- at AAL2 while coaching is open, at most three, read by the client while that coaching is open;
-- the client's answers, health data as reflections are (written while they may log, for this week
-- or last; the coach reads them with consent, within an ended link's window), each keeping the
-- question's words as it was answered; the roster's pulse; the link and the account taking what is
-- theirs; the export; and the Sunday reflection reminder counting an answered week. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(85);

-- Coach C with A (active), P (paused), I (invited, no consent yet), E (ended 10 days ago), N (active,
-- health-data consent withdrawn), R (active, answers nothing) and W (a withdrawn invite); coach D with
-- their own client X.
insert into auth.users (id, email)
select ('00000000-0000-4000-8000-0000000065' || x)::uuid, x || '@checkin.example.test'
  from unnest(array['c0', 'd0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']) x;
insert into public.profiles (id, role, full_name, timezone, locale, reminder_time)
select ('00000000-0000-4000-8000-0000000065' || x)::uuid, r, n, 'Europe/London', loc, null
  from (values ('c0', 'coach', 'C', 'en'), ('d0', 'coach', 'D', 'en'), ('a1', 'client', 'A', 'en'),
               ('a2', 'client', 'P', 'es'), ('a3', 'client', 'I', 'en'), ('a4', 'client', 'E', 'en'),
               ('a5', 'client', 'N', 'en'), ('a6', 'client', 'X', 'en'), ('a7', 'client', 'W', 'en'),
               ('a8', 'client', 'R', 'en')) v(x, r, n, loc);
create function pg_temp.id(name text) returns uuid language sql stable as $$
  select id from public.profiles where full_name = name and id::text like '00000000-0000-4000-8000-0000000065%'
$$;
-- As the owner: a client or coach reads only some of these profiles.
alter function pg_temp.id(text) security definer;
grant execute on function pg_temp.id(text) to public;
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at)
select pg_temp.id(c), pg_temp.id(n), s, now() - interval '60 days',
       case when s in ('invited', 'withdrawn') then null else current_date - 50 end,
       case when s = 'ended' then current_date - 10 end,
       case when s = 'ended' then now() - interval '10 days' end
  from (values ('C', 'A', 'active'), ('C', 'P', 'paused'), ('C', 'I', 'invited'), ('C', 'E', 'ended'),
               ('C', 'N', 'active'), ('C', 'R', 'active'), ('C', 'W', 'withdrawn'), ('D', 'X', 'active')) v(c, n, s);
insert into public.consents (user_id, kind, granted, policy_version)
select pg_temp.id(n), 'health_data', true, '2026-12' from unnest(array['A', 'P', 'E', 'N', 'R', 'X']) n;
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('N'), 'health_data', false, '2026-12');

-- Questions from before: C's for E (asked while coaching), N, I and W (before withdrawing), D's for X.
insert into public.checkin_questions (coach_id, client_id, kind, prompt) values
  (pg_temp.id('C'), pg_temp.id('E'), 'text', 'How was the week?'),
  (pg_temp.id('C'), pg_temp.id('N'), 'text', 'Anything new?'),
  (pg_temp.id('C'), pg_temp.id('I'), 'text', 'What brings you here?'),
  (pg_temp.id('C'), pg_temp.id('W'), 'text', 'Before?'),
  (pg_temp.id('D'), pg_temp.id('X'), 'text', 'D asks.');
-- Answers from before (as the owner, at their own times): E's, one recorded while coaching and one
-- changed after it ended; N's; I's; X's.
insert into public.checkin_answers (client_id, week_start, question_id, answer, created_at, updated_at)
select pg_temp.id(v.n), date_trunc('week', current_date)::date - v.weeks * 7, q.id, v.answer, v.at, v.at
  from (values ('E', 3, 'While coaching.', now() - interval '20 days'),
               ('E', 0, 'After it ended.', now() - interval '1 day'),
               ('N', 0, 'Mine.', now()), ('I', 0, 'Early.', now()), ('X', 0, 'For D.', now())) v(n, weeks, answer, at)
  join public.checkin_questions q on q.client_id = pg_temp.id(v.n);

create function pg_temp.as_(name text, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(name), 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
grant execute on function pg_temp.as_(text, text) to public;
create function pg_temp.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to public;
-- The names of the clients whose rows of `rel` the caller reads (names from a table of this file's,
-- since a caller reads only some profiles).
create temp table names on commit drop as
select id, full_name from public.profiles where id::text like '00000000-0000-4000-8000-0000000065%';
grant select on names to public;
create function pg_temp.seen_as(rel text) returns text language plpgsql as $$
declare
  ids uuid[];
  got text;
begin
  execute format('select array_agg(t.client_id) from %s t', rel) into ids;
  select coalesce(string_agg(distinct n.full_name, ' ' order by n.full_name), '') into got
    from names n where n.id = any (coalesce(ids, '{}'));
  return got;
end $$;
grant execute on function pg_temp.seen_as(text) to public;

-- ---------------------------------------------------------------------------------- privileges
select ok((select bool_and(c.relrowsecurity) from pg_class c
            where c.oid in ('public.checkin_questions'::regclass, 'public.checkin_answers'::regclass)),
  'RLS is on for both tables');
select ok(not has_table_privilege('anon', 'public.checkin_questions', 'select, insert, update, delete')
          and not has_table_privilege('anon', 'public.checkin_answers', 'select, insert, update, delete')
          and not has_any_column_privilege('anon', 'public.checkin_questions', 'select, insert, update')
          and not has_any_column_privilege('anon', 'public.checkin_answers', 'select, insert, update'),
  'anon reaches neither table');
select set_eq(
  $$ select privilege_type || ' ' || column_name from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'checkin_questions' and grantee = 'authenticated'
        and privilege_type in ('INSERT', 'UPDATE') $$,
  array['INSERT coach_id', 'INSERT client_id', 'INSERT kind', 'INSERT prompt', 'INSERT low_label', 'INSERT high_label',
        'UPDATE kind', 'UPDATE prompt', 'UPDATE low_label', 'UPDATE high_label'],
  'the coach names whose question and for whom only when adding it; afterwards only its words change');
select set_eq(
  $$ select distinct column_name::text from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'checkin_answers' and grantee = 'authenticated'
        and privilege_type in ('INSERT', 'UPDATE') $$,
  array['client_id', 'week_start', 'question_id', 'scale', 'answer'],
  'a client writes an answer''s week, question and answer, never the question''s words or the times');
select ok(not has_table_privilege('service_role', 'public.checkin_questions', 'select, insert, update, delete'),
  'the questions are the coach''s: no service-role access');
select ok(has_table_privilege('service_role', 'public.checkin_answers', 'select, delete')
          and not has_table_privilege('service_role', 'public.checkin_answers', 'insert')
          and not has_table_privilege('service_role', 'public.checkin_answers', 'update')
          and not has_any_column_privilege('service_role', 'public.checkin_answers', 'insert, update'),
  'server code reads and deletes answers, never writes one');

-- ------------------------------------------------------------------------------ coach C at AAL2
select pg_temp.as_('C', 'aal2');
select lives_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label)
  values (pg_temp.id('C'), pg_temp.id('A'), 'scale', 'How well did you sleep?', 'Poorly', 'Very well') $$,
  'the coach asks an active client a scale question, with a word for each end');
select lives_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('A'), 'text', 'What got in the way?') $$,
  'and a question with a short answer');
select lives_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label)
  values (pg_temp.id('C'), pg_temp.id('P'), 'scale', '¿Cuánta energía?', 'Poca', 'Mucha') $$,
  'a paused client, in their own language');
select lives_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('I'), 'text', 'Anything I should know?') $$,
  'an invited client');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('E'), 'text', 'Late?') $$, '42501', null,
  'not once coaching has ended');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('W'), 'text', 'Withdrawn?') $$, '42501', null,
  'nor under a withdrawn invite');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('X'), 'text', 'Not mine?') $$, '42501', null,
  'nor for another coach''s client');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('D'), pg_temp.id('A'), 'text', 'In D''s name?') $$, '42501', null,
  'nor in another coach''s name');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('P'), 'scale', 'No ends?') $$, '23514', null,
  'a scale needs both end words');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label)
  values (pg_temp.id('C'), pg_temp.id('P'), 'text', 'Ends?', 'a', 'b') $$, '23514', null,
  'a short-answer question has none');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('P'), 'text', '   ') $$, '23514', null,
  'a question isn''t blank');
select throws_ok(format($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('P'), 'text', %L) $$, repeat('a', 141)), '23514', null,
  'and runs to 140 characters at most');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  select pg_temp.id('C'), pg_temp.id('R'), 'text', 'Question ' || n from generate_series(1, 4) n $$,
  '23514', 'three questions at most', 'four in one statement: refused');
select is((select count(*) from public.checkin_questions where client_id = pg_temp.id('R')), 0::bigint,
  'and none of them lands');
select lives_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt, low_label, high_label)
  values (pg_temp.id('C'), pg_temp.id('A'), 'scale', 'How stressed?', 'Calm', 'Very') $$,
  'a third question');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('A'), 'text', 'A fourth?') $$, '23514', 'three questions at most',
  'but not a fourth');
select is(pg_temp.affected($$ update public.checkin_questions set prompt = 'How stressed did you feel?'
  where client_id = pg_temp.id('A') and prompt = 'How stressed?' $$), 1::bigint,
  'the coach changes a question''s words');
select throws_ok($$ update public.checkin_questions set client_id = pg_temp.id('P') where client_id = pg_temp.id('A') $$,
  '42501', null, 'but never whom it is for');
select is(pg_temp.affected($$ update public.checkin_questions set prompt = 'Changed.' where client_id = pg_temp.id('E') $$),
  0::bigint, 'an ended client''s questions are read-only');
select is(pg_temp.seen_as('public.checkin_questions'), 'A E I N P',
  'the coach reads their own questions while they have the person: not a withdrawn invite''s, not another coach''s');

select pg_temp.as_('C', 'aal1');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('P'), 'text', 'At AAL1?') $$, '42501', null,
  'nothing without the second factor');
select is(pg_temp.seen_as('public.checkin_questions'), '', 'not even reading');

select pg_temp.as_('D', 'aal2');
select is(pg_temp.affected($$ update public.checkin_questions set prompt = 'Mine now.' where client_id = pg_temp.id('A') $$),
  0::bigint, 'another coach changes none of them');
select is(pg_temp.seen_as('public.checkin_questions'), 'X', 'and reads only their own');

-- ------------------------------------------------------------------------------ the clients
select pg_temp.as_('A', 'aal1');
select is((select count(*) from public.checkin_questions), 3::bigint, 'a client reads their coach''s questions');
select throws_ok($$ insert into public.checkin_questions (coach_id, client_id, kind, prompt)
  values (pg_temp.id('C'), pg_temp.id('A'), 'text', 'My own?') $$, '42501', null,
  'and writes none');
select is(pg_temp.affected($$ delete from public.checkin_questions $$), 0::bigint, 'nor removes one');
select pg_temp.as_('E', 'aal1');
select is((select count(*) from public.checkin_questions), 0::bigint, 'once coaching has ended, the questions go from the client''s sight');

-- -------------------------------------------------------------------------------- answers
reset role;
create temp table q on commit drop as
select prompt, id from public.checkin_questions where client_id in (pg_temp.id('A'), pg_temp.id('P'));
grant select on q to public;
select pg_temp.as_('A', 'aal1');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date,
          (select id from q where prompt = 'How well did you sleep?'), 4) $$,
  'a client answers a scale question for this week');
select results_eq(
  $$ select kind, prompt, low_label, high_label, scale from public.checkin_answers
      where question_id = (select id from q where prompt = 'How well did you sleep?') $$,
  $$ values ('scale'::text, 'How well did you sleep?'::text, 'Poorly'::text, 'Very well'::text, 4::smallint) $$,
  'the answer keeps the question''s words');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale, prompt)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'How stressed did you feel?'),
          3, 'Something else') $$, '42501', null,
  'which are the database''s to copy, never the client''s to write');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'What got in the way?'), 3) $$,
  '23514', null, 'a short-answer question takes words, not a number');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date + 14, (select id from q where prompt = 'How stressed did you feel?'), 3) $$,
  '23514', 'an answer is for this week or last', 'not for a week still to come');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date - 14, (select id from q where prompt = 'How stressed did you feel?'), 3) $$,
  '23514', 'an answer is for this week or last', 'nor for one two weeks back');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date - 7, (select id from q where prompt = 'How stressed did you feel?'), 2) $$,
  'last week''s, yes');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = '¿Cuánta energía?'), 3) $$,
  '23514', 'that question isn''t yours to answer', 'never someone else''s question');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'How well did you sleep?'), 2)
  on conflict (client_id, week_start, question_id) do update set scale = excluded.scale $$,
  'answering again changes the answer (an upsert)');
select is((select scale from public.checkin_answers where question_id = (select id from q where prompt = 'How well did you sleep?')),
  2::smallint, 'to the new one');

-- The coach changes the stress question's words: last week's answer keeps the words it answered.
select pg_temp.as_('C', 'aal2');
select lives_ok($$ update public.checkin_questions set prompt = 'How tense were you?', low_label = 'Relaxed'
  where id = (select id from q where prompt = 'How stressed did you feel?') $$, 'the coach rewords a question');
select pg_temp.as_('A', 'aal1');
select results_eq($$ select prompt, low_label from public.checkin_answers where week_start = date_trunc('week', current_date)::date - 7 $$,
  $$ values ('How stressed did you feel?'::text, 'Calm'::text) $$, 'an earlier answer keeps the words it answered');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'How stressed did you feel?'), 3) $$,
  'this week''s answer to it');
select results_eq($$ select prompt, low_label from public.checkin_answers
                      where week_start = date_trunc('week', current_date)::date
                        and question_id = (select id from q where prompt = 'How stressed did you feel?') $$,
  $$ values ('How tense were you?'::text, 'Relaxed'::text) $$, 'takes the words as they read now');
-- The coach rewords the sleep question, then makes it a short-answer one: the same answer sent again
-- (Week saving the reflection) keeps the words it answered; a scale answer to it now is refused.
select pg_temp.as_('C', 'aal2');
select lives_ok($$ update public.checkin_questions set prompt = 'Did you sleep well?'
  where id = (select id from q where prompt = 'How well did you sleep?') $$, 'the coach rewords another question');
select pg_temp.as_('A', 'aal1');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'How well did you sleep?'), 2)
  on conflict (client_id, week_start, question_id) do update set scale = excluded.scale, answer = excluded.answer $$,
  'the client sends the same answer again');
select results_eq($$ select kind, prompt, scale from public.checkin_answers
                      where question_id = (select id from q where prompt = 'How well did you sleep?') $$,
  $$ values ('scale'::text, 'How well did you sleep?'::text, 2::smallint) $$,
  'which keeps the words it answered: the reworded question doesn''t rewrite it');
select pg_temp.as_('C', 'aal2');
select lives_ok($$ update public.checkin_questions set kind = 'text', low_label = null, high_label = null
  where id = (select id from q where prompt = 'How well did you sleep?') $$, 'the coach makes it a short-answer question');
select pg_temp.as_('A', 'aal1');
select lives_ok($$ update public.checkin_answers set scale = 2
  where question_id = (select id from q where prompt = 'How well did you sleep?') $$,
  'the same scale answer sent again');
select results_eq($$ select kind, prompt, low_label, scale from public.checkin_answers
                      where question_id = (select id from q where prompt = 'How well did you sleep?') $$,
  $$ values ('scale'::text, 'How well did you sleep?'::text, 'Poorly'::text, 2::smallint) $$,
  'stays the scale answer it was, with its words');
select throws_ok($$ update public.checkin_answers set scale = 3
  where question_id = (select id from q where prompt = 'How well did you sleep?') $$, '23514', null,
  'but a new scale answer to what is now a short-answer question is refused');
select pg_temp.as_('C', 'aal2');
select lives_ok($$ update public.checkin_questions set kind = 'scale', prompt = 'How well did you sleep?',
  low_label = 'Poorly', high_label = 'Very well' where id = (select id from q where prompt = 'How well did you sleep?') $$,
  'the coach puts it back');
select pg_temp.as_('A', 'aal1');
select throws_ok($$ update public.checkin_answers set week_start = week_start - 7
  where week_start = date_trunc('week', current_date)::date and scale = 2 $$, '23514', 'an answer stays with its week and question',
  'an answer stays with its week');
select throws_ok($$ update public.checkin_answers set question_id = null where scale = 2 $$, '23514',
  'an answer stays with its week and question', 'and its question: a client never unties it');

-- An answer from four weeks back (recorded then) is the past: not changed now, but the client may
-- remove it.
reset role;
insert into public.checkin_answers (client_id, week_start, question_id, answer)
values (pg_temp.id('A'), date_trunc('week', current_date)::date - 28, (select id from q where prompt = 'What got in the way?'), 'Old.');
select pg_temp.as_('A', 'aal1');
select throws_ok($$ update public.checkin_answers set answer = 'Rewritten.' where answer = 'Old.' $$, '23514',
  'an answer is for this week or last', 'an answer from four weeks back isn''t changed');
select is(pg_temp.affected($$ delete from public.checkin_answers where answer = 'Old.' $$), 1::bigint,
  'but the client can remove it');

-- The coach can't write an answer for the client.
select pg_temp.as_('C', 'aal2');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, answer)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date - 7, (select id from q where prompt = 'What got in the way?'), 'By C.') $$,
  '42501', null, 'the coach writes no answer');
select is(pg_temp.affected($$ update public.checkin_answers set scale = 1 where client_id = pg_temp.id('A') $$), 0::bigint,
  'changes none');
select is(pg_temp.affected($$ delete from public.checkin_answers where client_id = pg_temp.id('A') $$), 0::bigint,
  'and removes none');

-- The coach takes the stress question away: both answers stay, with their words and their times.
reset role;
create temp table before_removal on commit drop as
select id, updated_at, prompt from public.checkin_answers where question_id = (select id from q where prompt = 'How stressed did you feel?');
select pg_temp.as_('C', 'aal2');
select is(pg_temp.affected($$ delete from public.checkin_questions where id = (select id from q where prompt = 'How stressed did you feel?') $$),
  1::bigint, 'the coach removes a question');
reset role;
select results_eq($$ select a.id, a.updated_at, a.prompt, a.question_id from public.checkin_answers a
                       join before_removal b on b.id = a.id order by a.id $$,
  $$ select id, updated_at, prompt, null::bigint from before_removal order by id $$,
  'its answers stay, with their words and times, no longer tied to it');
select pg_temp.as_('A', 'aal1');
select throws_ok($$ update public.checkin_answers set scale = 5 where question_id is null $$, '23514', 'that question was taken away',
  'an answer to a question taken away isn''t changed any more');
select is(pg_temp.affected($$ delete from public.checkin_answers where question_id is null $$), 2::bigint,
  'but the client can remove it');

select pg_temp.as_('N', 'aal1');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, answer)
  values (pg_temp.id('N'), date_trunc('week', current_date)::date - 7, (select id from public.checkin_questions limit 1), 'Hi.') $$,
  '42501', null, 'with health-data consent withdrawn, logging is paused');
select pg_temp.as_('I', 'aal1');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, answer)
  values (pg_temp.id('I'), date_trunc('week', current_date)::date - 7, (select id from public.checkin_questions limit 1), 'Hi.') $$,
  '42501', null, 'and before it is given');
select pg_temp.as_('E', 'aal1');
select throws_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, answer)
  values (pg_temp.id('E'), date_trunc('week', current_date)::date - 7,
          (select question_id from public.checkin_answers where answer = 'While coaching.'), 'Late.') $$,
  '23514', null, 'once coaching has ended the questions can''t be answered');
select pg_temp.as_('P', 'aal1');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, scale)
  values (pg_temp.id('P'), date_trunc('week', current_date)::date, (select id from public.checkin_questions), 4) $$,
  'a paused client still answers');
select is(pg_temp.seen_as('public.checkin_answers'), 'P', 'and reads only their own answers');

-- ------------------------------------------------------------------------------ the coach reads
select pg_temp.as_('C', 'aal2');
select is(pg_temp.seen_as('public.checkin_answers'), 'A E P',
  'the coach reads answers with consent: not withdrawn (N), not an invite''s (I), not another coach''s client''s (X)');
select is((select string_agg(answer, ' ') from public.checkin_answers where client_id = pg_temp.id('E')), 'While coaching.',
  'an ended link''s: only what was recorded while coaching');
select pg_temp.as_('C', 'aal1');
select is(pg_temp.seen_as('public.checkin_answers'), '', 'nothing at AAL1');
select pg_temp.as_('D', 'aal2');
select is(pg_temp.seen_as('public.checkin_answers'), 'X', 'another coach reads only their own client''s');
reset role;
insert into public.consents (user_id, kind, granted, policy_version) values (pg_temp.id('N'), 'health_data', true, '2026-12');
select pg_temp.as_('C', 'aal2');
select is((select string_agg(answer, ' ') from public.checkin_answers where client_id = pg_temp.id('N')), 'Mine.',
  'consent given again: the coach reads the answers again');

-- ---------------------------------------------------------------------------- pulse and export
reset role;
create function pg_temp.sent(topic text) returns bigint language sql as $$
  select count(*) from realtime.messages m where m.topic = sent.topic
$$;
create temp table pulse_before on commit drop as select pg_temp.sent('roster:' || pg_temp.id('C')) as n;
select pg_temp.as_('A', 'aal1');
select lives_ok($$ insert into public.checkin_answers (client_id, week_start, question_id, answer)
  values (pg_temp.id('A'), date_trunc('week', current_date)::date, (select id from q where prompt = 'What got in the way?'), 'Work.') $$,
  'an answer to the short-answer question');
reset role;
select is(pg_temp.sent('roster:' || pg_temp.id('C')) - (select n from pulse_before), 1::bigint,
  'an answer pulses the client''s coach once');
select pg_temp.as_('A', 'aal1');
select results_eq(
  $$ select jsonb_array_length(j -> 'checkin_answers'), jsonb_array_length(j -> 'checkin_questions'),
            (select string_agg(a ->> 'prompt', ' | ' order by a ->> 'prompt') from jsonb_array_elements(j -> 'checkin_answers') a),
            j -> 'checkin_questions' -> 0 ? 'coach_id'
       from (select public.export_my_data() as j) e $$,
  $$ values (2, 2, 'How well did you sleep? | What got in the way?', false) $$,
  'Download my data holds the answers with their questions'' words, and the questions asked now');

-- ------------------------------------------------------------------- the reflection reminder
reset role;
insert into public.practices (id, coach_id, type, title_en, title_es, duration_min)
values ('00000000-0000-4000-8000-0000000065f0', pg_temp.id('C'), 'yoga', 'Flow', 'Flujo', 10);
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status)
select ('00000000-0000-4000-8000-00000000650' || x)::uuid, pg_temp.id('C'), pg_temp.id(n), 'P', current_date - 30, current_date + 30, 'active'
  from (values ('1', 'A'), ('8', 'R')) v(x, n);
insert into public.programme_items (programme_id, practice_id, cadence, valid_from)
select p.id, '00000000-0000-4000-8000-0000000065f0', 'daily', current_date - 30
  from public.programmes p where p.coach_id = pg_temp.id('C');
insert into public.client_settings (client_id, reminders_enabled)
select pg_temp.id(n), true from unnest(array['A', 'R']) n
on conflict (client_id) do update set reminders_enabled = true;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select pg_temp.id(n), 'https://fcm.googleapis.com/fcm/send/checkin-' || n, 'B' || repeat('A', 86), repeat('A', 22)
  from unnest(array['A', 'R']) n;
set local role service_role;
select is(
  (select string_agg(p.full_name || ' ' || c.kind, '; ' order by p.full_name)
     from public.claim_reminders(((date_trunc('week', current_date)::date + 6) + time '18:04') at time zone 'Europe/London') c
     join public.profiles p on p.id = c.user_id
    where p.id::text like '00000000-0000-4000-8000-0000000065%'),
  'R reflection',
  'on Sunday evening a client who answered the week''s questions (and wrote nothing else) isn''t reminded to reflect');
reset role;

-- ---------------------------------------------------------------- a new coach for the client
-- E, whose coaching with C ended, starts with D: as with reflections, D reads E's earlier answers,
-- with C's words.
reset role;
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on)
values (pg_temp.id('D'), pg_temp.id('E'), 'active', now() - interval '2 days', current_date - 1);
select pg_temp.as_('D', 'aal2');
select is((select string_agg(prompt || ' ' || answer, '; ' order by answer desc) from public.checkin_answers
            where client_id = pg_temp.id('E')),
  'How was the week? While coaching.; How was the week? After it ended.',
  'a client''s new coach reads their earlier answers, with the earlier coach''s question words');
select is((select count(*) from public.checkin_questions where client_id = pg_temp.id('E')), 0::bigint,
  'but not the earlier coach''s questions');
reset role;

-- ------------------------------------------------------------------------- links and accounts
delete from public.coach_clients where coach_id = pg_temp.id('C') and client_id = pg_temp.id('I');
select results_eq(
  $$ select (select count(*) from public.checkin_questions where client_id = pg_temp.id('I')),
            (select count(*) from public.checkin_answers where client_id = pg_temp.id('I')) $$,
  $$ values (0::bigint, 1::bigint) $$,
  'a deleted invite takes its coach''s questions; the client''s answers stay theirs');
delete from auth.users where id = pg_temp.id('A');
select results_eq(
  $$ select (select count(*) from public.checkin_questions where client_id = '00000000-0000-4000-8000-0000000065a1'),
            (select count(*) from public.checkin_answers where client_id = '00000000-0000-4000-8000-0000000065a1') $$,
  $$ values (0::bigint, 0::bigint) $$,
  'a deleted account takes its questions and answers');

select * from finish();
rollback;
