-- Private coach notes: the coach's own, never the client's to read; written only while coaching is
-- open, read-only once it ends; only the text changes; gone with the client's account. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(57);

-- Coach C with A (active), P (paused), I (invited), E (ended), W (a withdrawn invite); coach D with
-- their own client X and a link with A that ended last year. A has a programme with C and a draft
-- from D's time; P has a draft with C; X has one with D. D wrote notes on X and, back then, on A.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000034c0', 'c@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034d0', 'd@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a1', 'a@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a2', 'p@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a3', 'i@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a4', 'e@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a5', 'x@notes.example.test'),
  ('00000000-0000-4000-8000-0000000034a6', 'w@notes.example.test');
insert into public.profiles (id, role, full_name) values
  ('00000000-0000-4000-8000-0000000034c0', 'coach', 'C'),
  ('00000000-0000-4000-8000-0000000034d0', 'coach', 'D'),
  ('00000000-0000-4000-8000-0000000034a1', 'client', 'A'),
  ('00000000-0000-4000-8000-0000000034a2', 'client', 'P'),
  ('00000000-0000-4000-8000-0000000034a3', 'client', 'I'),
  ('00000000-0000-4000-8000-0000000034a4', 'client', 'E'),
  ('00000000-0000-4000-8000-0000000034a5', 'client', 'X'),
  ('00000000-0000-4000-8000-0000000034a6', 'client', 'W');
insert into public.coach_clients (coach_id, client_id, status, invited_at, started_on, ends_on, ended_at) values
  ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', 'active', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a2', 'paused', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a3', 'invited', now() - interval '1 day', null, null, null),
  ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a4', 'ended', now() - interval '90 days', current_date - 80, current_date - 10, now() - interval '10 days'),
  ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a6', 'withdrawn', now() - interval '5 days', null, null, null),
  ('00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a5', 'active', now() - interval '40 days', current_date - 30, null, null),
  ('00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a1', 'ended', now() - interval '500 days', current_date - 490, current_date - 400, now() - interval '400 days');
insert into public.programmes (id, coach_id, client_id, title, starts_on, ends_on, status) values
  ('00000000-0000-4000-8000-0000000034e1', '00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1',
   'Steady', current_date - 30, current_date + 30, 'active'),
  ('00000000-0000-4000-8000-0000000034e5', '00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a5',
   'Theirs', current_date - 30, current_date + 30, 'active'),
  ('00000000-0000-4000-8000-0000000034e2', '00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a2',
   'For P', current_date + 10, current_date + 40, 'draft'),
  ('00000000-0000-4000-8000-0000000034e6', '00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a1',
   'D''s for A', current_date - 480, current_date - 410, 'draft');
-- Fixture notes keep the times they were written (the stamp trigger would make them now).
alter table public.coach_notes disable trigger coach_notes_stamp;
insert into public.coach_notes (id, coach_id, client_id, body, created_at) overriding system value values
  (3401, '00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a4', 'From when we worked together.', now() - interval '20 days'),
  (3402, '00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a5', 'D''s own.', now()),
  (3403, '00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a1', 'D''s, from before.', now() - interval '450 days'),
  (3404, '00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a6', 'Before withdrawing.', now() - interval '5 days'),
  (3405, '00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a2', 'On P''s draft.', now() - interval '2 days');
update public.coach_notes set programme_id = '00000000-0000-4000-8000-0000000034e2' where id = 3405;
update public.coach_notes set updated_at = created_at;
alter table public.coach_notes enable trigger coach_notes_stamp;

create function pg_temp.as_(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to public;

-- ---------------------------------------------------------------- coach C at AAL2
select pg_temp.as_('00000000-0000-4000-8000-0000000034c0', 'aal2');
select lives_ok($$ insert into public.coach_notes (coach_id, client_id, programme_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1',
          '00000000-0000-4000-8000-0000000034e1', 'Ask about sleep.') $$,
  'the coach writes a note about an active client, during their programme');
select lives_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a2', 'On a break.') $$,
  'and about a paused client');
select lives_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a3', 'Met at the workshop.') $$,
  'and about someone invited');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a4', 'Later.') $$,
  '42501', null, 'not about a client whose coaching ended (read-only)');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a5', 'Not mine.') $$,
  '42501', null, 'not about another coach''s client');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034d0', '00000000-0000-4000-8000-0000000034a1', 'As D.') $$,
  '42501', null, 'not in another coach''s name');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, programme_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1',
          '00000000-0000-4000-8000-0000000034e5', 'Wrong programme.') $$,
  '42501', null, 'not naming a programme that isn''t theirs for this client');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, programme_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1',
          '00000000-0000-4000-8000-0000000034e2', 'P''s programme.') $$,
  '42501', null, 'not naming their own programme for another client');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, programme_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1',
          '00000000-0000-4000-8000-0000000034e6', 'D''s programme.') $$,
  '42501', null, 'not naming another coach''s programme for this client');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a6', 'After.') $$,
  '42501', null, 'not about someone whose invite was withdrawn');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body, created_at)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', 'Backdated.', '2020-01-01') $$,
  '42501', null, 'nor with a time of their choosing');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', '   ') $$,
  '23514', null, 'not an empty note');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', repeat('a', 4001)) $$,
  '23514', null, 'nor one over 4,000 characters');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', E'\n\t\n') $$,
  '23514', null, 'nor one of only line breaks and tabs');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', 'a' || repeat(' ', 4000)) $$,
  '23514', null, 'nor a short one padded past 4,000');
select lives_ok($$ insert into public.coach_notes (coach_id, client_generated_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034f1',
          '00000000-0000-4000-8000-0000000034a2', 'Sent twice.') $$, 'a note with its write id');
select throws_ok($$ insert into public.coach_notes (coach_id, client_generated_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034f1',
          '00000000-0000-4000-8000-0000000034a2', 'Sent twice.') $$,
  '23505', null, 'sent again (a lost answer) is a duplicate, so it lands once');
select is(pg_temp.affected($$ delete from public.coach_notes where body = 'Sent twice.' $$), 1::bigint, '(one landed)');
select is((select array_agg(body order by body) from public.coach_notes),
  array['Ask about sleep.', 'From when we worked together.', 'Met at the workshop.', 'On a break.', 'On P''s draft.'],
  'the coach reads their own notes, an ended client''s included; none of another coach''s (D''s on A from before included) nor a withdrawn invite''s');
select is((select created_at > now() - interval '1 minute' from public.coach_notes where body = 'Ask about sleep.'), true,
  'the time a note was written is the database''s');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Ask about sleep and stress.' where body = 'Ask about sleep.' $$),
  1::bigint, 'the coach changes a note''s text');
select is((select updated_at = created_at from public.coach_notes where body = 'Ask about sleep and stress.'), true,
  '(written and changed in the same transaction: one time)');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Met at the workshop in May.' where body = 'Met at the workshop.' $$),
  1::bigint, 'an invite''s notes can be changed too');
select throws_ok($$ update public.coach_notes set client_id = '00000000-0000-4000-8000-0000000034a2' where body = 'On a break.' $$,
  '42501', null, 'but nothing else about it (not whose it is)');
select throws_ok($$ update public.coach_notes set created_at = now() - interval '1 year' where body = 'On a break.' $$,
  '42501', null, 'nor when it was written');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Edited.' where id = 3401 $$), 0::bigint,
  'an ended client''s notes are read-only');
select is(pg_temp.affected($$ delete from public.coach_notes where id = 3401 $$), 0::bigint,
  'and stay');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Mine now.' where id = 3402 $$), 0::bigint,
  'another coach''s note can''t be changed');
select is(pg_temp.affected($$ delete from public.coach_notes where id = 3402 $$), 0::bigint,
  'nor deleted');
select is(pg_temp.affected($$ delete from public.coach_notes where body = 'On a break.' $$), 1::bigint,
  'the coach deletes their own note while coaching is open');
select is(pg_temp.affected($$ delete from public.coach_notes where body = 'Met at the workshop in May.' $$), 1::bigint,
  'an invite''s too');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Edited.' $$), 2::bigint,
  'an update with no WHERE touches only the notes the coach may still write');
select is((select updated_at > created_at + interval '1 day' from public.coach_notes where id = 3405), true,
  'a change is stamped with when it was made');
select is(pg_temp.affected($$ update public.coach_notes set body = 'On P''s draft.' where id = 3405 $$), 1::bigint,
  'put back');

-- ---------------------------------------------------------------- without TOTP, clients, anon
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000034c0', 'aal1');
select is((select count(*) from public.coach_notes), 0::bigint, 'the coach without TOTP reads none');
select is(pg_temp.affected($$ update public.coach_notes set body = 'At AAL1.' $$), 0::bigint, 'changes none');
select is(pg_temp.affected($$ delete from public.coach_notes $$), 0::bigint, 'deletes none');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', 'At AAL1.') $$,
  '42501', null, 'and writes none');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000034a1', 'aal2');
select is((select count(*) from public.coach_notes), 0::bigint, 'the client never reads the notes about them');
select is(pg_temp.affected($$ update public.coach_notes set body = 'Mine.' $$), 0::bigint, 'nor changes them');
select is(pg_temp.affected($$ delete from public.coach_notes $$), 0::bigint, 'nor deletes them');
select throws_ok($$ insert into public.coach_notes (coach_id, client_id, body)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a1', 'Forged.') $$,
  '42501', null, 'nor writes one');
reset role;
select pg_temp.as_('00000000-0000-4000-8000-0000000034a4', 'aal1');
select is((select count(*) from public.coach_notes), 0::bigint, 'an ended client reads none either');
reset role;
set local role anon;
select throws_ok($$ select count(*) from public.coach_notes $$, '42501', null, 'anon has no access at all');
reset role;

-- ---------------------------------------------------------------- stamps, rights
reset role;
insert into public.coach_notes (coach_id, client_id, body, created_at, updated_at)
  values ('00000000-0000-4000-8000-0000000034c0', '00000000-0000-4000-8000-0000000034a2', 'Backdated?', '2020-01-01', '2020-01-01');
select is((select created_at = now() and updated_at = now() from public.coach_notes where body = 'Backdated?'), true,
  'a note is stamped with when it was written, whatever the insert says');
select is(pg_temp.affected($$ update public.coach_notes set created_at = '2020-01-01' where body = 'Backdated?' $$), 1::bigint, '(owner)');
select is((select created_at = now() from public.coach_notes where body = 'Backdated?'), true, 'and keeps it');
alter table public.coach_notes disable trigger coach_notes_stamp;
update public.coach_notes set updated_at = '2020-01-01' where id = 3405;
alter table public.coach_notes enable trigger coach_notes_stamp;
delete from public.programmes where id = '00000000-0000-4000-8000-0000000034e2';
select is((select programme_id is null and updated_at = '2020-01-01' from public.coach_notes where id = 3405), true,
  'a deleted draft programme clears the note''s programme without marking it changed');
select is(array(select c.column_name::text from information_schema.columns c
                 where c.table_schema = 'public' and c.table_name = 'coach_notes'
                   and has_column_privilege('authenticated', 'public.coach_notes', c.column_name, 'update')
                 order by c.column_name), array['body'], 'only the text can be changed');
select is(array(select c.column_name::text from information_schema.columns c
                 where c.table_schema = 'public' and c.table_name = 'coach_notes'
                   and has_column_privilege('authenticated', 'public.coach_notes', c.column_name, 'insert')
                 order by c.column_name), array['body', 'client_generated_id', 'client_id', 'coach_id', 'programme_id'],
  'a new note names only whose it is, its write id, the programme and the text');
select table_privs_are('public', 'coach_notes', 'anon', array[]::text[], 'anon has no rights on coach_notes');
select table_privs_are('public', 'coach_notes', 'service_role', array[]::text[], 'nor the service role');

-- ---------------------------------------------------------------- the link goes, its notes go
delete from public.coach_clients
 where coach_id = '00000000-0000-4000-8000-0000000034c0' and client_id = '00000000-0000-4000-8000-0000000034a6';
select is((select count(*) from public.coach_notes where client_id = '00000000-0000-4000-8000-0000000034a6'), 0::bigint,
  'deleting a withdrawn invite deletes the coach''s notes about that person');
delete from public.coach_clients
 where coach_id = '00000000-0000-4000-8000-0000000034d0' and client_id = '00000000-0000-4000-8000-0000000034a1';
select is((select array_agg(id order by id) from public.coach_notes where client_id = '00000000-0000-4000-8000-0000000034a1'),
  (select array_agg(id order by id) from public.coach_notes where client_id = '00000000-0000-4000-8000-0000000034a1' and coach_id = '00000000-0000-4000-8000-0000000034c0'),
  'purging an ended link deletes that coach''s notes only, not the current coach''s');
select is((select count(*) from public.coach_notes where id = 3403), 0::bigint, '(D''s note on A is gone)');

-- ---------------------------------------------------------------- the account goes, its notes go
delete from auth.users where id = '00000000-0000-4000-8000-0000000034a4';
select is((select count(*) from public.coach_notes where client_id = '00000000-0000-4000-8000-0000000034a4'), 0::bigint,
  'deleting the client''s account deletes the notes about them');
select policies_are('public', 'coach_notes', array['coach_notes_select_coach', 'coach_notes_insert_coach',
  'coach_notes_update_coach', 'coach_notes_delete_coach'], 'coach_notes has only coach policies (none for clients)');

select * from finish();
rollback;
